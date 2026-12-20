from __future__ import annotations

from decimal import Decimal

from boto3.dynamodb.types import TypeSerializer

from app.store import get_need, get_store
from app.stream_handler import handler

_SER = TypeSerializer()


def _to_dynamo(value):
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _image(item: dict) -> dict:
    prepared = _to_dynamo(item)
    return {k: _SER.serialize(v) for k, v in prepared.items()}


def test_stream_replans_on_need_modify(client):
    vid = client.post("/volunteers/join", json={"name": "Riya", "joinCode": "WINTER26"}).json()["id"]
    client.post("/bundles/bd_seed1/claim", json={"volunteerId": vid})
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
    run = planned.json()
    store = get_store()
    old = store.get("NEED#nd_seed1")
    client.patch("/needs/nd_seed1", json={"items": {"blanket": 35}})
    new = store.get("NEED#nd_seed1")
    result = handler(
        {
            "Records": [
                {
                    "eventName": "MODIFY",
                    "dynamodb": {"OldImage": _image(old), "NewImage": _image(new)},
                }
            ]
        },
        None,
    )
    assert run["id"] in result["replanned"]
    updated = client.get(f"/runs/{run['id']}").json()
    assert updated["version"] > run["version"]
    events = client.get("/events").json()["events"]
    assert any(e["type"] == "RUN_REPLANNED" for e in events)
    assert get_need(store, "nd_seed1")["items"]["blanket"] == 35
