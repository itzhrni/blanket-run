"""Deterministic pickup-and-dropoff planner (CONTRACT section 8)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Callable, Mapping

from app.clock import parse_iso, plus_minutes, utcnow
from app.geo import STOP_MINUTES, point_km, travel_minutes
from app.items import (
    ITEM_TYPES,
    add_counts,
    empty_counts,
    has_any,
    min_counts,
    normalize_counts,
    sub_counts,
    total_items,
)


class PlanError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


ClaimFn = Callable[[str], dict[str, Any] | None]


def remaining_need_counts(
    need: Mapping[str, Any],
    allocated_elsewhere: Mapping[str, int] | None = None,
) -> dict[str, int]:
    requested = normalize_counts(need.get("items"))
    delivered = normalize_counts(need.get("itemsDelivered"))
    elsewhere = normalize_counts(allocated_elsewhere)
    leftover = sub_counts(sub_counts(requested, delivered), elsewhere)
    if need.get("status") in {"FULFILLED", "CANCELLED"}:
        return empty_counts()
    return leftover


def allocations_on_runs(
    runs: list[Mapping[str, Any]],
    exclude_run_id: str | None = None,
) -> dict[str, dict[str, int]]:
    allocated: dict[str, dict[str, int]] = {}
    for run in runs:
        if exclude_run_id and run.get("id") == exclude_run_id:
            continue
        if run.get("status") not in {"PLANNED", "IN_PROGRESS"}:
            continue
        for stop in run.get("stops") or []:
            if stop.get("type") != "dropoff" or stop.get("done"):
                continue
            need_id = stop.get("needId")
            if not need_id:
                continue
            allocated[need_id] = add_counts(allocated.get(need_id, empty_counts()), stop.get("items"))
    return allocated


def open_needs_with_remaining(
    needs: list[Mapping[str, Any]],
    runs: list[Mapping[str, Any]] | None = None,
    exclude_run_id: str | None = None,
) -> list[dict[str, Any]]:
    allocated = allocations_on_runs(runs or [], exclude_run_id=exclude_run_id)
    result = []
    for need in needs:
        remaining = remaining_need_counts(need, allocated.get(need["id"]))
        if has_any(remaining) and need.get("status") not in {"FULFILLED", "CANCELLED"}:
            copy = dict(need)
            copy["remaining"] = remaining
            result.append(copy)
    return result


def _nearest_neighbor(start: Mapping[str, float], items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    remaining = list(items)
    ordered: list[dict[str, Any]] = []
    pos = {"lat": float(start["lat"]), "lng": float(start["lng"])}
    while remaining:
        remaining.sort(key=lambda row: point_km(pos, row))
        nxt = remaining.pop(0)
        ordered.append(nxt)
        pos = {"lat": float(nxt["lat"]), "lng": float(nxt["lng"])}
    return ordered


def _assign_etas(
    start: Mapping[str, float],
    stops: list[dict[str, Any]],
    now: datetime,
    needs_by_id: Mapping[str, Mapping[str, Any]],
    elapsed_before: float = 0.0,
) -> list[dict[str, Any]]:
    pos = {"lat": float(start["lat"]), "lng": float(start["lng"])}
    elapsed = elapsed_before
    out = []
    for idx, stop in enumerate(stops):
        km = point_km(pos, stop)
        elapsed += travel_minutes(km) + STOP_MINUTES
        eta_min = int(round(elapsed))
        late = False
        if stop.get("type") == "dropoff" and stop.get("needId"):
            need = needs_by_id.get(stop["needId"])
            if need and need.get("deadline"):
                arrive = plus_minutes(now, eta_min)
                late = arrive > parse_iso(need["deadline"])
        updated = dict(stop)
        updated["idx"] = idx
        updated["etaMin"] = eta_min
        updated["lateRisk"] = bool(late)
        updated["done"] = bool(stop.get("done", False))
        out.append(updated)
        pos = {"lat": float(stop["lat"]), "lng": float(stop["lng"])}
    return out


def _allocate(
    carried: Mapping[str, int],
    needs: list[dict[str, Any]],
    last_pickup: Mapping[str, float],
    shelters_by_id: Mapping[str, Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    pool = normalize_counts(carried)
    ranked = []
    for need in needs:
        shelter = shelters_by_id.get(need["shelterId"], {})
        dist = point_km(last_pickup, shelter) if shelter else 0.0
        ranked.append((need.get("deadline") or "9999", dist, need))
    ranked.sort(key=lambda row: (row[0], row[1]))

    allocations: list[dict[str, Any]] = []
    for _, _, need in ranked:
        remaining = normalize_counts(need.get("remaining") or remaining_need_counts(need))
        take = min_counts(pool, remaining)
        if not has_any(take):
            continue
        pool = sub_counts(pool, take)
        shelter = shelters_by_id.get(need["shelterId"])
        if not shelter:
            continue
        allocations.append(
            {
                "need": need,
                "shelter": shelter,
                "items": take,
            }
        )
    return allocations, pool


def plan_run(
    start: Mapping[str, float],
    van_capacity: int,
    bundles: list[Mapping[str, Any]],
    open_needs: list[Mapping[str, Any]],
    points_by_id: Mapping[str, Mapping[str, Any]],
    shelters_by_id: Mapping[str, Mapping[str, Any]],
    now: datetime | None = None,
) -> dict[str, Any]:
    now = now or utcnow()
    carried = empty_counts()
    pickup_candidates: list[dict[str, Any]] = []
    for bundle in bundles:
        point = points_by_id.get(bundle["pointId"])
        if not point:
            raise PlanError("NOT_FOUND", f"Collection point {bundle['pointId']} was not found")
        items = normalize_counts(bundle.get("items"))
        carried = add_counts(carried, items)
        pickup_candidates.append(
            {
                "type": "pickup",
                "placeId": bundle["pointId"],
                "bundleId": bundle["id"],
                "needId": None,
                "name": point["name"],
                "lat": float(point["lat"]),
                "lng": float(point["lng"]),
                "items": items,
                "done": False,
            }
        )

    if total_items(carried) > int(van_capacity):
        raise PlanError("CAPACITY_EXCEEDED", "Total items across bundles exceed van capacity")

    usable_needs = []
    for need in open_needs:
        remaining = normalize_counts(need.get("remaining") or remaining_need_counts(need))
        if has_any(remaining):
            copy = dict(need)
            copy["remaining"] = remaining
            usable_needs.append(copy)
    if not usable_needs:
        raise PlanError("NO_OPEN_NEEDS", "No open need has remaining quantity")

    pickups = _nearest_neighbor(start, pickup_candidates)
    last_pickup = pickups[-1] if pickups else start
    allocations, unallocated = _allocate(carried, usable_needs, last_pickup, shelters_by_id)
    if not allocations:
        raise PlanError("NO_OPEN_NEEDS", "No open need could be matched to the carried items")

    dropoff_candidates = []
    needs_by_id = {n["id"]: n for n in usable_needs}
    for alloc in allocations:
        shelter = alloc["shelter"]
        need = alloc["need"]
        dropoff_candidates.append(
            {
                "type": "dropoff",
                "placeId": shelter["id"],
                "bundleId": None,
                "needId": need["id"],
                "name": shelter["name"],
                "lat": float(shelter["lat"]),
                "lng": float(shelter["lng"]),
                "items": alloc["items"],
                "done": False,
            }
        )
    dropoffs = _nearest_neighbor(last_pickup, dropoff_candidates)
    stops = _assign_etas(start, pickups + dropoffs, now, needs_by_id)
    return {
        "stops": stops,
        "unallocated": unallocated,
        "carried": carried,
    }


def _cargo_from_stops(stops: list[Mapping[str, Any]]) -> dict[str, int]:
    cargo = empty_counts()
    for stop in stops:
        if stop.get("type") == "pickup" and stop.get("done"):
            cargo = add_counts(cargo, stop.get("items"))
        elif stop.get("type") == "dropoff" and stop.get("done"):
            cargo = sub_counts(cargo, stop.get("items"))
    return cargo


def _future_pickup_items(stops: list[Mapping[str, Any]]) -> dict[str, int]:
    cargo = empty_counts()
    for stop in stops:
        if stop.get("type") == "pickup" and not stop.get("done"):
            cargo = add_counts(cargo, stop.get("items"))
    return cargo


def _route_points(start: Mapping[str, float], stops: list[Mapping[str, Any]]) -> list[dict[str, float]]:
    pts = [{"lat": float(start["lat"]), "lng": float(start["lng"])}]
    for stop in stops:
        pts.append({"lat": float(stop["lat"]), "lng": float(stop["lng"])})
    return pts


def _within_route(point: Mapping[str, float], route: list[Mapping[str, float]], km: float = 5.0) -> bool:
    return any(point_km(point, node) <= km for node in route)


def replan_run(
    run: Mapping[str, Any],
    open_needs: list[Mapping[str, Any]],
    available_bundles: list[Mapping[str, Any]],
    points_by_id: Mapping[str, Mapping[str, Any]],
    shelters_by_id: Mapping[str, Mapping[str, Any]],
    claim_fn: ClaimFn | None = None,
    now: datetime | None = None,
    reason: str | None = None,
) -> dict[str, Any]:
    now = now or utcnow()
    stops = [dict(s) for s in (run.get("stops") or [])]
    done_stops = [s for s in stops if s.get("done")]
    remaining_pickups = [s for s in stops if s.get("type") == "pickup" and not s.get("done")]

    if done_stops:
        origin = {"lat": float(done_stops[-1]["lat"]), "lng": float(done_stops[-1]["lng"])}
    else:
        origin = {"lat": float(run["start"]["lat"]), "lng": float(run["start"]["lng"])}

    cargo_now = _cargo_from_stops(stops)
    future = _future_pickup_items(stops)
    allocatable = add_counts(cargo_now, future)

    usable_needs = []
    for need in open_needs:
        remaining = normalize_counts(need.get("remaining") or remaining_need_counts(need))
        if has_any(remaining):
            copy = dict(need)
            copy["remaining"] = remaining
            usable_needs.append(copy)

    claimed_extra: dict[str, Any] | None = None
    last_change_bits: list[str] = []
    if reason:
        last_change_bits.append(reason.rstrip("."))

    van_capacity = int(run.get("vanCapacity") or 0)
    carried_total = total_items(allocatable)
    remaining_total = sum(total_items(n.get("remaining")) for n in usable_needs)
    spare = max(0, van_capacity - carried_total)

    if remaining_total > carried_total and spare > 0 and claim_fn is not None:
        route = _route_points(origin, remaining_pickups + [s for s in stops if not s.get("done")])
        candidates = []
        for bundle in available_bundles:
            point = points_by_id.get(bundle.get("pointId"))
            if not point:
                continue
            items_total = total_items(bundle.get("items"))
            if items_total <= 0 or items_total > spare:
                continue
            if _within_route(point, route, 5.0):
                dist = min(point_km(point, node) for node in route)
                candidates.append((dist, bundle, point))
        candidates.sort(key=lambda row: row[0])
        for _, bundle, point in candidates:
            claimed = claim_fn(bundle["id"])
            if not claimed:
                continue
            claimed_extra = claimed
            pickup = {
                "type": "pickup",
                "placeId": claimed["pointId"],
                "bundleId": claimed["id"],
                "needId": None,
                "name": point["name"],
                "lat": float(point["lat"]),
                "lng": float(point["lng"]),
                "items": normalize_counts(claimed.get("items")),
                "done": False,
            }
            remaining_pickups.append(pickup)
            allocatable = add_counts(allocatable, pickup["items"])
            last_change_bits.append(f"added a pickup at {point['name']}")
            break

    last_pickup = remaining_pickups[-1] if remaining_pickups else origin
    allocations, unallocated = _allocate(allocatable, usable_needs, last_pickup, shelters_by_id)
    needs_by_id = {n["id"]: n for n in usable_needs}
    dropoff_candidates = []
    for alloc in allocations:
        shelter = alloc["shelter"]
        need = alloc["need"]
        dropoff_candidates.append(
            {
                "type": "dropoff",
                "placeId": shelter["id"],
                "bundleId": None,
                "needId": need["id"],
                "name": shelter["name"],
                "lat": float(shelter["lat"]),
                "lng": float(shelter["lng"]),
                "items": alloc["items"],
                "done": False,
            }
        )
    dropoffs = _nearest_neighbor(last_pickup, dropoff_candidates) if dropoff_candidates else []

    rebuilt = []
    for stop in done_stops:
        rebuilt.append(dict(stop))
    rebuilt.extend(remaining_pickups)
    rebuilt.extend(dropoffs)

    # Preserve original ETAs on completed stops; recompute the rest from the last done stop.
    preserved = []
    pending = []
    for stop in rebuilt:
        if stop.get("done"):
            preserved.append(stop)
        else:
            pending.append(stop)
    elapsed_before = float(preserved[-1]["etaMin"]) if preserved else 0.0
    start_for_pending = origin if preserved else run["start"]
    pending = _assign_etas(start_for_pending, pending, now, needs_by_id, elapsed_before=elapsed_before)
    final_stops = []
    idx = 0
    for stop in preserved:
        item = dict(stop)
        item["idx"] = idx
        final_stops.append(item)
        idx += 1
    for stop in pending:
        item = dict(stop)
        item["idx"] = idx
        final_stops.append(item)
        idx += 1

    if not last_change_bits:
        last_change_bits.append("The remaining route was recalculated after a shelter need changed")
    last_change = last_change_bits[0]
    if len(last_change_bits) > 1:
        last_change = last_change_bits[0] + ", so I " + last_change_bits[1]
    if not last_change.endswith("."):
        last_change += "."

    return {
        "stops": final_stops,
        "unallocated": unallocated,
        "lastChange": last_change,
        "claimedExtra": claimed_extra,
    }


def critical_shelter_name(stops: list[Mapping[str, Any]], needs: list[Mapping[str, Any]]) -> str | None:
    drop_need_ids = [s.get("needId") for s in stops if s.get("type") == "dropoff" and s.get("needId")]
    relevant = [n for n in needs if n.get("id") in drop_need_ids]
    if not relevant:
        relevant = list(needs)
    if not relevant:
        return None
    relevant.sort(key=lambda n: n.get("deadline") or "9999")
    shelter_id = relevant[0].get("shelterId")
    for stop in stops:
        if stop.get("placeId") == shelter_id:
            return stop.get("name")
    return relevant[0].get("shelterId")
