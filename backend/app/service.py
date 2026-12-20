"""Application operations used by HTTP routes and the stream handler."""

from __future__ import annotations

import logging
from typing import Any

from app.agent import explain_plan
from app.ai import analyze_photo, parse_need
from app.clock import now_iso
from app.config import join_code
from app.errors import ApiError, bad_request, conflict, forbidden, not_found, unprocessable
from app.geo import point_km
from app.ids import new_id
from app.items import add_counts, empty_counts, has_any, normalize_counts, total_items
from app.planner import (
    PlanError,
    open_needs_with_remaining,
    plan_run,
    remaining_need_counts,
    replan_run,
)
from app.store import (
    ConditionalFailed,
    active_runs,
    available_bundles,
    find_volunteer_by_name,
    get_bundle,
    get_need,
    get_point,
    get_run,
    get_shelter,
    get_store,
    get_volunteer,
    list_bundles,
    list_events,
    list_needs,
    list_points,
    list_runs,
    list_shelters,
    put_bundle,
    put_need,
    put_run,
    put_volunteer,
    write_event,
)

logger = logging.getLogger(__name__)


def _store():
    return get_store()


def _maps(store) -> tuple[dict[str, dict], dict[str, dict]]:
    points = {p["id"]: p for p in list_points(store)}
    shelters = {s["id"]: s for s in list_shelters(store)}
    return points, shelters


def health_payload(ai_available: bool) -> dict[str, Any]:
    from app import __version__

    return {"ok": True, "aiAvailable": ai_available, "version": __version__}


def join_volunteer(name: str, code: str) -> dict[str, Any]:
    if code != join_code():
        raise forbidden("Invalid join code")
    cleaned = name.strip()
    if not cleaned:
        raise bad_request("Name is required")
    store = _store()
    existing = find_volunteer_by_name(store, cleaned)
    if existing:
        return {"id": existing["id"], "name": existing["name"]}
    volunteer = {"id": new_id("vol_"), "name": cleaned}
    put_volunteer(store, volunteer)
    return volunteer


def board_snapshot() -> dict[str, Any]:
    store = _store()
    return {
        "points": list_points(store),
        "shelters": list_shelters(store),
        "bundles": list_bundles(store),
        "needs": list_needs(store),
        "serverTime": now_iso(),
    }


def events_feed(since: str | None, limit: int) -> dict[str, Any]:
    return {"events": list_events(_store(), since=since, limit=limit)}


def create_bundle(point_id: str, items: dict[str, Any], source: str, created_by: str | None) -> dict[str, Any]:
    store = _store()
    point = get_point(store, point_id)
    if not point:
        raise not_found(f"Collection point {point_id} was not found")
    counts = normalize_counts(items)
    if not has_any(counts):
        raise bad_request("Bundle must include at least one item")
    if source not in {"photo", "manual"}:
        raise bad_request("source must be photo or manual")
    bundle = {
        "id": new_id("bd_"),
        "pointId": point_id,
        "items": counts,
        "status": "AVAILABLE",
        "claimedBy": None,
        "claimedByName": None,
        "source": source,
        "createdAt": now_iso(),
        "version": 1,
    }
    put_bundle(store, bundle)
    write_event(
        store,
        "BUNDLE_CREATED",
        f"New stock at {point['name']}: {total_items(counts)} items",
        {"bundleId": bundle["id"], "pointId": point_id, "volunteerId": created_by or ""},
    )
    return bundle


def _claim_suggestions(store, wanted: dict[str, Any]) -> list[dict[str, Any]]:
    points, _ = _maps(store)
    origin = points.get(wanted.get("pointId") or "", None)
    candidates = []
    for bundle in available_bundles(store):
        if bundle["id"] == wanted.get("id"):
            continue
        point = points.get(bundle["pointId"])
        dist = point_km(origin, point) if origin and point else 0.0
        candidates.append((dist, bundle))
    candidates.sort(key=lambda row: row[0])
    return [row[1] for row in candidates[:3]]


def claim_bundle(bundle_id: str, volunteer_id: str) -> dict[str, Any]:
    store = _store()
    volunteer = get_volunteer(store, volunteer_id)
    if not volunteer:
        raise not_found(f"Volunteer {volunteer_id} was not found")
    existing = get_bundle(store, bundle_id)
    if not existing:
        raise not_found(f"Bundle {bundle_id} was not found")
    try:
        claimed = store.claim_bundle(bundle_id, volunteer_id, volunteer["name"])
    except KeyError:
        raise not_found(f"Bundle {bundle_id} was not found") from None
    except ConditionalFailed:
        current = get_bundle(store, bundle_id) or existing
        write_event(
            store,
            "CLAIM_REJECTED",
            f"{volunteer['name']} missed bundle {bundle_id}; {current.get('claimedByName') or 'someone else'} claimed it",
            {"bundleId": bundle_id, "volunteerId": volunteer_id},
        )
        raise ApiError(
            409,
            "ALREADY_CLAIMED",
            "Someone else claimed this bundle first",
            extra={
                "claimedByName": current.get("claimedByName"),
                "suggestions": _claim_suggestions(store, current),
            },
        ) from None
    public = get_bundle(store, bundle_id) or claimed
    point = get_point(store, public["pointId"])
    place = point["name"] if point else public["pointId"]
    write_event(
        store,
        "BUNDLE_CLAIMED",
        f"{volunteer['name']} claimed {total_items(public['items'])} items at {place}",
        {"bundleId": bundle_id, "volunteerId": volunteer_id},
    )
    return public


def analyze_photo_request(image_base64: str, media_type: str) -> dict[str, Any]:
    if media_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise bad_request("mediaType must be image/jpeg, image/png, or image/webp")
    if not image_base64 or image_base64.startswith("data:"):
        raise bad_request("imageBase64 must be raw base64 without a data: prefix")
    return analyze_photo(image_base64, media_type)


def parse_need_request(message: str, shelter_id: str | None) -> dict[str, Any]:
    if not message or not message.strip():
        raise bad_request("message is required")
    store = _store()
    if shelter_id and not get_shelter(store, shelter_id):
        raise not_found(f"Shelter {shelter_id} was not found")
    return parse_need(message.strip(), list_shelters(store), shelter_id)


def create_need(shelter_id: str, items: dict[str, Any], deadline: str, raw_message: str | None) -> dict[str, Any]:
    store = _store()
    shelter = get_shelter(store, shelter_id)
    if not shelter:
        raise not_found(f"Shelter {shelter_id} was not found")
    counts = normalize_counts(items)
    if not has_any(counts):
        raise bad_request("Need must include at least one item")
    if not deadline:
        raise bad_request("deadline is required")
    ts = now_iso()
    need = {
        "id": new_id("nd_"),
        "shelterId": shelter_id,
        "items": counts,
        "itemsDelivered": empty_counts(),
        "deadline": deadline,
        "status": "OPEN",
        "rawMessage": raw_message,
        "createdAt": ts,
        "updatedAt": ts,
        "version": 1,
    }
    put_need(store, need)
    write_event(
        store,
        "NEED_CREATED",
        f"{shelter['name']} needs {total_items(counts)} items",
        {"needId": need["id"], "shelterId": shelter_id},
    )
    return need


def update_need(need_id: str, items: dict | None, deadline: str | None, status: str | None) -> dict[str, Any]:
    store = _store()
    current = get_need(store, need_id)
    if not current:
        raise not_found(f"Need {need_id} was not found")
    fields: dict[str, Any] = {"updatedAt": now_iso()}
    if items is not None:
        fields["items"] = normalize_counts(items)
    if deadline is not None:
        fields["deadline"] = deadline
    if status is not None:
        if status not in {"OPEN", "CANCELLED"}:
            raise bad_request("status must be OPEN or CANCELLED")
        fields["status"] = status
    try:
        updated_raw = store.update_need(need_id, fields)
    except KeyError:
        raise not_found(f"Need {need_id} was not found") from None
    updated = get_need(store, need_id) or updated_raw
    shelter = get_shelter(store, updated["shelterId"])
    name = shelter["name"] if shelter else updated["shelterId"]
    write_event(
        store,
        "NEED_UPDATED",
        f"{name} updated its need",
        {"needId": need_id, "shelterId": updated["shelterId"]},
    )
    return updated


def _require_claimed_bundles(store, volunteer_id: str, bundle_ids: list[str]) -> list[dict[str, Any]]:
    bundles = []
    for bundle_id in bundle_ids:
        bundle = get_bundle(store, bundle_id)
        if not bundle:
            raise not_found(f"Bundle {bundle_id} was not found")
        if bundle.get("status") != "CLAIMED" or bundle.get("claimedBy") != volunteer_id:
            raise conflict("BUNDLE_NOT_CLAIMED", f"Bundle {bundle_id} is not claimed by this volunteer")
        bundles.append(bundle)
    return bundles


def plan_new_run(volunteer_id: str, lat: float, lng: float, van_capacity: int, bundle_ids: list[str]) -> dict[str, Any]:
    store = _store()
    volunteer = get_volunteer(store, volunteer_id)
    if not volunteer:
        raise not_found(f"Volunteer {volunteer_id} was not found")
    if van_capacity < 1:
        raise bad_request("vanCapacity must be at least 1")
    if not bundle_ids:
        raise bad_request("bundleIds must not be empty")
    bundles = _require_claimed_bundles(store, volunteer_id, bundle_ids)
    points, shelters = _maps(store)
    needs = open_needs_with_remaining(list_needs(store), list_runs(store))
    try:
        planned = plan_run(
            {"lat": lat, "lng": lng},
            van_capacity,
            bundles,
            needs,
            points,
            shelters,
        )
    except PlanError as exc:
        raise unprocessable(exc.code, exc.message) from exc
    ts = now_iso()
    run = {
        "id": new_id("rn_"),
        "volunteerId": volunteer_id,
        "volunteerName": volunteer["name"],
        "status": "PLANNED",
        "vanCapacity": van_capacity,
        "start": {"lat": lat, "lng": lng},
        "stops": planned["stops"],
        "unallocated": planned["unallocated"],
        "explanation": "",
        "lastChange": None,
        "aiMode": "fallback",
        "version": 1,
        "createdAt": ts,
        "updatedAt": ts,
    }
    explanation, _, ai_mode = explain_plan(
        run,
        list_needs(store),
        lambda: open_needs_with_remaining(list_needs(store), list_runs(store)),
        lambda: available_bundles(store),
    )
    run["explanation"] = explanation
    run["aiMode"] = ai_mode
    put_run(store, run)
    write_event(
        store,
        "RUN_PLANNED",
        f"{volunteer['name']} planned a run with {len(run['stops'])} stops",
        {"runId": run["id"], "volunteerId": volunteer_id},
    )
    return run


def read_run(run_id: str) -> dict[str, Any]:
    run = get_run(_store(), run_id)
    if not run:
        raise not_found(f"Run {run_id} was not found")
    return run


def _claim_for_replan(store, volunteer_id: str, volunteer_name: str, bundle_id: str) -> dict[str, Any] | None:
    try:
        store.claim_bundle(bundle_id, volunteer_id, volunteer_name)
        return get_bundle(store, bundle_id)
    except (ConditionalFailed, KeyError):
        return None


def replan_existing_run(run_id: str, reason: str | None = None) -> dict[str, Any]:
    store = _store()
    run = get_run(store, run_id)
    if not run:
        raise not_found(f"Run {run_id} was not found")
    if run.get("status") == "DONE":
        return run
    volunteer = get_volunteer(store, run["volunteerId"]) or {"id": run["volunteerId"], "name": run.get("volunteerName") or "Volunteer"}
    points, shelters = _maps(store)
    needs = open_needs_with_remaining(list_needs(store), list_runs(store), exclude_run_id=run_id)
    result = replan_run(
        run,
        needs,
        available_bundles(store),
        points,
        shelters,
        claim_fn=lambda bid: _claim_for_replan(store, volunteer["id"], volunteer["name"], bid),
        reason=reason,
    )
    explanation, last_change, ai_mode = explain_plan(
        {**run, "stops": result["stops"], "unallocated": result["unallocated"]},
        list_needs(store),
        lambda: open_needs_with_remaining(list_needs(store), list_runs(store), exclude_run_id=run_id),
        lambda: available_bundles(store),
        replan=True,
        reason=reason or result["lastChange"],
        claimed_extra=result.get("claimedExtra"),
    )
    fields = {
        "stops": result["stops"],
        "unallocated": result["unallocated"],
        "lastChange": last_change or result["lastChange"],
        "explanation": explanation,
        "aiMode": ai_mode,
        "updatedAt": now_iso(),
        "status": run.get("status") if run.get("status") != "PLANNED" else "PLANNED",
    }
    try:
        store.update_run(run_id, fields, expected_version=int(run.get("version", 1)))
    except ConditionalFailed:
        # Another replan won; return the latest snapshot.
        latest = get_run(store, run_id)
        if latest:
            return latest
        raise
    updated = get_run(store, run_id)
    write_event(
        store,
        "RUN_REPLANNED",
        updated.get("lastChange") or f"Run {run_id} was replanned",
        {"runId": run_id, "volunteerId": run["volunteerId"]},
    )
    return updated


def complete_stop(run_id: str, idx: int) -> dict[str, Any]:
    store = _store()
    run = get_run(store, run_id)
    if not run:
        raise not_found(f"Run {run_id} was not found")
    stops = [dict(s) for s in run.get("stops") or []]
    if idx < 0 or idx >= len(stops):
        raise not_found(f"Stop {idx} was not found")
    if stops[idx].get("done"):
        raise conflict("STOP_ALREADY_DONE", "This stop is already complete")
    if any(not stops[i].get("done") for i in range(idx)):
        raise conflict("STOP_OUT_OF_ORDER", "Complete earlier stops first")

    stop = stops[idx]
    stop["done"] = True
    stops[idx] = stop

    if stop.get("type") == "pickup" and stop.get("bundleId"):
        try:
            store.update_bundle_status(stop["bundleId"], "PICKED_UP")
        except KeyError:
            pass
    elif stop.get("type") == "dropoff" and stop.get("needId"):
        need = get_need(store, stop["needId"])
        if need:
            delivered = add_counts(need.get("itemsDelivered"), stop.get("items"))
            remaining = remaining_need_counts({**need, "itemsDelivered": delivered})
            status = need.get("status")
            if status != "CANCELLED":
                status = "FULFILLED" if not has_any(remaining) else "PARTIAL"
            store.update_need(
                need["id"],
                {"itemsDelivered": delivered, "status": status, "updatedAt": now_iso()},
            )

    status = "IN_PROGRESS"
    if all(s.get("done") for s in stops):
        status = "DONE"
        for s in stops:
            if s.get("type") == "pickup" and s.get("bundleId"):
                try:
                    store.update_bundle_status(s["bundleId"], "DELIVERED")
                except KeyError:
                    pass

    store.update_run(
        run_id,
        {"stops": stops, "status": status, "updatedAt": now_iso()},
        expected_version=int(run.get("version", 1)),
    )
    updated = get_run(store, run_id)
    write_event(
        store,
        "STOP_COMPLETED",
        f"Completed {stop.get('type')} at {stop.get('name')}",
        {"runId": run_id, "stopIdx": str(idx)},
    )
    return updated


def replan_runs_for_need(need: dict[str, Any], reason: str | None = None) -> list[str]:
    store = _store()
    shelter_id = need.get("shelterId")
    changed = []
    for run in active_runs(store):
        pending = [
            s
            for s in run.get("stops") or []
            if s.get("type") == "dropoff" and not s.get("done") and s.get("placeId") == shelter_id
        ]
        if not pending:
            continue
        replan_existing_run(run["id"], reason=reason or f"Need {need.get('id')} changed")
        changed.append(run["id"])
    return changed
