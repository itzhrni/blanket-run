from __future__ import annotations


def test_health(client):
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ok"] is True
    assert body["aiAvailable"] is False
    assert "version" in body


def test_join_rejects_bad_code(client):
    resp = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "NOPE"})
    assert resp.status_code == 403
    assert resp.json()["error"]["code"] == "FORBIDDEN"


def test_join_reuses_name(client):
    a = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "WINTER26"}).json()
    b = client.post("/volunteers/join", json={"name": "riya", "joinCode": "WINTER26"}).json()
    assert a["id"] == b["id"]


def test_board_shape(client):
    resp = client.get("/board")
    assert resp.status_code == 200
    body = resp.json()
    for key in ("points", "shelters", "bundles", "needs", "serverTime"):
        assert key in body
    assert len(body["points"]) == 4
    assert len(body["bundles"]) == 5
    bundle = body["bundles"][0]
    for key in ("id", "pointId", "items", "status", "source", "createdAt", "version"):
        assert key in bundle


def test_create_bundle_and_events(client):
    resp = client.post(
        "/bundles",
        json={"pointId": "pt_saket", "items": {"blanket": 3}, "source": "manual"},
    )
    assert resp.status_code == 201
    bundle = resp.json()
    assert bundle["status"] == "AVAILABLE"
    events = client.get("/events").json()["events"]
    assert any(e["type"] == "BUNDLE_CREATED" for e in events)


def test_create_bundle_unknown_point(client):
    resp = client.post(
        "/bundles",
        json={"pointId": "pt_missing", "items": {"blanket": 3}, "source": "manual"},
    )
    assert resp.status_code == 404


def test_analyze_photo_fallback(client):
    resp = client.post(
        "/bundles/analyze-photo",
        json={"imageBase64": "aaaa", "mediaType": "image/jpeg"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["aiMode"] == "fallback"
    assert body["confidence"] == 0
    assert "manually" in body["notes"].lower()


def test_parse_need_fallback_sample_messages(client, seed):
    for message in seed["sampleMessages"]:
        resp = client.post("/needs/parse", json={"message": message})
        assert resp.status_code == 200
        body = resp.json()
        assert body["aiMode"] == "fallback"
        assert body["drafts"]
        draft = body["drafts"][0]
        assert sum(draft["items"].values()) > 0
        assert draft["shelterId"] is not None


def test_plan_and_replan_flow(client):
    vid = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "WINTER26"}).json()["id"]
    claim = client.post("/bundles/bd_seed1/claim", json={"volunteerId": vid})
    assert claim.status_code == 200
    planned = client.post(
        "/runs/plan",
        json={
            "volunteerId": vid,
            "lat": 28.5245,
            "lng": 77.2066,
            "vanCapacity": 40,
            "bundleIds": ["bd_seed1"],
        },
    )
    assert planned.status_code == 201, planned.text
    run = planned.json()
    assert run["status"] == "PLANNED"
    assert run["stops"]
    assert run["explanation"]
    assert run["aiMode"] == "fallback"
    run_id = run["id"]

    patched = client.patch("/needs/nd_seed1", json={"items": {"blanket": 35}})
    assert patched.status_code == 200

    replanned = client.post(f"/runs/{run_id}/replan", json={"reason": "Kashmere Gate raised its need to 35 blankets"})
    assert replanned.status_code == 200
    new_run = replanned.json()
    assert new_run["version"] > run["version"]
    assert new_run["lastChange"]
    pickup_ids = [s["bundleId"] for s in new_run["stops"] if s["type"] == "pickup"]
    assert "bd_seed5" in pickup_ids

    fetched = client.get(f"/runs/{run_id}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == run_id


def test_plan_capacity_exceeded(client):
    vid = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "WINTER26"}).json()["id"]
    client.post("/bundles/bd_seed1/claim", json={"volunteerId": vid})
    client.post("/bundles/bd_seed2/claim", json={"volunteerId": vid})
    resp = client.post(
        "/runs/plan",
        json={
            "volunteerId": vid,
            "lat": 28.52,
            "lng": 77.21,
            "vanCapacity": 5,
            "bundleIds": ["bd_seed1", "bd_seed2"],
        },
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "CAPACITY_EXCEEDED"


def test_complete_stops_until_done(client):
    vid = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "WINTER26"}).json()["id"]
    client.post("/bundles/bd_seed5/claim", json={"volunteerId": vid})
    planned = client.post(
        "/runs/plan",
        json={
            "volunteerId": vid,
            "lat": 28.5245,
            "lng": 77.2066,
            "vanCapacity": 40,
            "bundleIds": ["bd_seed5"],
        },
    )
    assert planned.status_code == 201, planned.text
    run = planned.json()
    for stop in run["stops"]:
        resp = client.post(f"/runs/{run['id']}/stops/{stop['idx']}/complete")
        assert resp.status_code == 200, resp.text
        run = resp.json()
    assert run["status"] == "DONE"
