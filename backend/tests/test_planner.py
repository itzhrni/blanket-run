from __future__ import annotations

from datetime import timedelta

from app.clock import to_iso, utcnow
from app.items import normalize_counts, total_items
from app.planner import PlanError, plan_run, replan_run

POINTS = {
    "pt_saket": {"id": "pt_saket", "name": "Saket RWA Collection Desk", "lat": 28.5245, "lng": 77.2066},
    "pt_karolbagh": {"id": "pt_karolbagh", "name": "Karol Bagh Community Hall", "lat": 28.6519, "lng": 77.1909},
    "pt_lajpat": {"id": "pt_lajpat", "name": "Lajpat Nagar Market Drop Box", "lat": 28.5677, "lng": 77.2433},
}
SHELTERS = {
    "sh_kashmere": {"id": "sh_kashmere", "name": "Kashmere Gate Night Shelter", "lat": 28.667, "lng": 77.228},
    "sh_cp": {"id": "sh_cp", "name": "Connaught Place Rain Basera", "lat": 28.6315, "lng": 77.2167},
    "sh_rohini": {"id": "sh_rohini", "name": "Rohini Sector 7 Shelter", "lat": 28.7495, "lng": 77.0565},
}


def _need(need_id: str, shelter_id: str, items: dict, minutes: int) -> dict:
    return {
        "id": need_id,
        "shelterId": shelter_id,
        "items": normalize_counts(items),
        "itemsDelivered": normalize_counts({}),
        "deadline": to_iso(utcnow() + timedelta(minutes=minutes)),
        "status": "OPEN",
        "remaining": normalize_counts(items),
    }


def test_capacity_exceeded():
    bundles = [
        {"id": "bd_a", "pointId": "pt_saket", "items": {"blanket": 20, "jacket": 4}},
        {"id": "bd_b", "pointId": "pt_lajpat", "items": {"blanket": 15}},
    ]
    needs = [_need("nd_1", "sh_kashmere", {"blanket": 30}, 150)]
    try:
        plan_run({"lat": 28.52, "lng": 77.21}, 10, bundles, needs, POINTS, SHELTERS)
        assert False, "expected CAPACITY_EXCEEDED"
    except PlanError as exc:
        assert exc.code == "CAPACITY_EXCEEDED"


def test_allocation_by_deadline():
    bundles = [{"id": "bd_a", "pointId": "pt_saket", "items": {"blanket": 20}}]
    needs = [
        _need("nd_late", "sh_cp", {"blanket": 15}, 300),
        _need("nd_early", "sh_kashmere", {"blanket": 15}, 60),
    ]
    plan = plan_run({"lat": 28.52, "lng": 77.21}, 40, bundles, needs, POINTS, SHELTERS)
    dropoffs = [s for s in plan["stops"] if s["type"] == "dropoff"]
    by_need = {s["needId"]: s for s in dropoffs}
    assert by_need["nd_early"]["items"]["blanket"] == 15
    assert by_need["nd_late"]["items"]["blanket"] == 5
    assert plan["unallocated"]["blanket"] == 0


def test_late_risk_when_eta_after_deadline():
    bundles = [{"id": "bd_a", "pointId": "pt_saket", "items": {"blanket": 10}}]
    needs = [_need("nd_soon", "sh_rohini", {"blanket": 10}, 1)]
    plan = plan_run({"lat": 28.52, "lng": 77.21}, 20, bundles, needs, POINTS, SHELTERS)
    drop = next(s for s in plan["stops"] if s["type"] == "dropoff")
    assert drop["lateRisk"] is True
    assert drop["etaMin"] >= 5


def test_replan_adds_pickup_when_need_grows():
    start = {"lat": 28.5245, "lng": 77.2066}
    bundles = [{"id": "bd_a", "pointId": "pt_saket", "items": {"blanket": 10}}]
    needs = [_need("nd_1", "sh_kashmere", {"blanket": 10}, 180)]
    plan = plan_run(start, 40, bundles, needs, POINTS, SHELTERS)
    run = {
        "id": "rn_test",
        "vanCapacity": 40,
        "start": start,
        "stops": plan["stops"],
        "status": "PLANNED",
    }
    grown = [_need("nd_1", "sh_kashmere", {"blanket": 25}, 180)]
    extra = {"id": "bd_extra", "pointId": "pt_saket", "items": {"blanket": 15}, "status": "AVAILABLE"}

    claimed = []

    def claim_fn(bundle_id: str):
        claimed.append(bundle_id)
        return extra if bundle_id == "bd_extra" else None

    result = replan_run(
        run,
        grown,
        [extra],
        POINTS,
        SHELTERS,
        claim_fn=claim_fn,
        reason="Kashmere Gate Night Shelter raised its need to 25 blankets",
    )
    pickup_ids = [s["bundleId"] for s in result["stops"] if s["type"] == "pickup"]
    assert "bd_extra" in pickup_ids
    assert claimed == ["bd_extra"]
    drop = next(s for s in result["stops"] if s["type"] == "dropoff")
    assert drop["items"]["blanket"] == 25
    assert "pickup" in result["lastChange"].lower() or "added" in result["lastChange"].lower()


def test_no_open_needs():
    bundles = [{"id": "bd_a", "pointId": "pt_saket", "items": {"blanket": 10}}]
    try:
        plan_run({"lat": 28.52, "lng": 77.21}, 20, bundles, [], POINTS, SHELTERS)
        assert False, "expected NO_OPEN_NEEDS"
    except PlanError as exc:
        assert exc.code == "NO_OPEN_NEEDS"


def test_pickup_then_dropoff_order():
    bundles = [
        {"id": "bd_a", "pointId": "pt_karolbagh", "items": {"blanket": 12}},
        {"id": "bd_b", "pointId": "pt_saket", "items": {"blanket": 10}},
    ]
    needs = [_need("nd_1", "sh_cp", {"blanket": 15}, 200)]
    plan = plan_run({"lat": 28.5245, "lng": 77.2066}, 40, bundles, needs, POINTS, SHELTERS)
    types = [s["type"] for s in plan["stops"]]
    assert types[0] == "pickup"
    assert "dropoff" in types
    first_drop = types.index("dropoff")
    assert all(t == "pickup" for t in types[:first_drop])
    assert total_items(plan["carried"]) == 22
