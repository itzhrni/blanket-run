from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed


def _join(client, name: str) -> str:
    resp = client.post("/volunteers/join", json={"name": name, "joinCode": "WINTER26"})
    assert resp.status_code == 200
    return resp.json()["id"]


def test_single_claim_succeeds(client):
    vid = _join(client, "Riya")
    resp = client.post("/bundles/bd_seed1/claim", json={"volunteerId": vid})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "CLAIMED"
    assert body["claimedBy"] == vid
    assert body["claimedByName"] == "Riya"
    assert body["version"] == 2


def test_second_claim_returns_409_with_suggestions(client):
    a = _join(client, "Riya")
    b = _join(client, "Aman")
    first = client.post("/bundles/bd_seed1/claim", json={"volunteerId": a})
    assert first.status_code == 200
    second = client.post("/bundles/bd_seed1/claim", json={"volunteerId": b})
    assert second.status_code == 409
    body = second.json()
    assert body["error"]["code"] == "ALREADY_CLAIMED"
    assert body["claimedByName"] == "Riya"
    assert isinstance(body["suggestions"], list)
    assert len(body["suggestions"]) <= 3
    assert all(s["status"] == "AVAILABLE" for s in body["suggestions"])


def test_twenty_concurrent_claims_one_winner(client):
    volunteer_ids = [_join(client, f"Racer{i:02d}") for i in range(20)]

    def claim(vid: str) -> int:
        return client.post("/bundles/bd_seed1/claim", json={"volunteerId": vid}).status_code

    statuses: list[int] = []
    with ThreadPoolExecutor(max_workers=20) as pool:
        futures = [pool.submit(claim, vid) for vid in volunteer_ids]
        for fut in as_completed(futures):
            statuses.append(fut.result())

    assert statuses.count(200) == 1
    assert statuses.count(409) == 19
    board = client.get("/board").json()
    bundle = next(b for b in board["bundles"] if b["id"] == "bd_seed1")
    assert bundle["status"] == "CLAIMED"
