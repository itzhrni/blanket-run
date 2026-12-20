from __future__ import annotations

import json
import os
import sys
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
sys.path.insert(0, str(ROOT))

os.environ["USE_MEMORY_STORE"] = "1"
os.environ["JOIN_CODE"] = "WINTER26"
os.environ["BEDROCK_MODEL_ID"] = ""
os.environ.setdefault("BEDROCK_REGION", "us-east-1")

from app.clock import to_iso, utcnow  # noqa: E402
from app.items import empty_counts, normalize_counts  # noqa: E402
from app.main import app  # noqa: E402
from app.store import put_bundle, put_need, put_point, put_shelter, reset_store_for_tests  # noqa: E402


def load_seed() -> dict:
    with (REPO / "contract" / "seed.json").open(encoding="utf-8") as fh:
        return json.load(fh)


def seed_memory() -> dict:
    store = reset_store_for_tests()
    data = load_seed()
    created = to_iso(utcnow())
    now = utcnow()
    for point in data["points"]:
        put_point(store, point)
    for shelter in data["shelters"]:
        put_shelter(store, shelter)
    for bundle in data["bundles"]:
        put_bundle(
            store,
            {
                "id": bundle["id"],
                "pointId": bundle["pointId"],
                "items": normalize_counts(bundle.get("items")),
                "status": "AVAILABLE",
                "claimedBy": None,
                "claimedByName": None,
                "source": "seed",
                "createdAt": created,
                "version": 1,
            },
        )
    for need in data["needs"]:
        put_need(
            store,
            {
                "id": need["id"],
                "shelterId": need["shelterId"],
                "items": normalize_counts(need.get("items")),
                "itemsDelivered": empty_counts(),
                "deadline": to_iso(now + timedelta(minutes=int(need["deadlineInMinutes"]))),
                "status": "OPEN",
                "rawMessage": need.get("rawMessage"),
                "createdAt": created,
                "updatedAt": created,
                "version": 1,
            },
        )
    return data


@pytest.fixture
def client():
    seed_memory()
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def seed():
    return load_seed()
