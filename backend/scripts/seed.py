"""Load contract/seed.json into the BlanketRun table. Idempotent. Use --reset to wipe first."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
sys.path.insert(0, str(ROOT))

from app.clock import now_iso, to_iso, utcnow  # noqa: E402
from app.items import empty_counts, normalize_counts  # noqa: E402
from app.store import (  # noqa: E402
    get_bundle,
    get_need,
    get_point,
    get_shelter,
    get_store,
    put_bundle,
    put_need,
    put_point,
    put_shelter,
)


def load_seed(path: Path) -> dict:
    with path.open(encoding="utf-8") as fh:
        return json.load(fh)


def seed(reset: bool = False, seed_path: Path | None = None) -> None:
    store = get_store()
    if reset:
        store.reset()
    data = load_seed(seed_path or (REPO / "contract" / "seed.json"))
    now = utcnow()
    created = now_iso()

    for point in data.get("points") or []:
        if get_point(store, point["id"]) and not reset:
            continue
        put_point(store, point)

    for shelter in data.get("shelters") or []:
        if get_shelter(store, shelter["id"]) and not reset:
            continue
        put_shelter(store, shelter)

    for bundle in data.get("bundles") or []:
        if get_bundle(store, bundle["id"]) and not reset:
            continue
        put_bundle(
            store,
            {
                "id": bundle["id"],
                "pointId": bundle["pointId"],
                "items": normalize_counts(bundle.get("items")),
                "status": "AVAILABLE",
                "claimedBy": None,
                "claimedByName": None,
                "source": bundle.get("source") or "seed",
                "createdAt": created,
                "version": 1,
            },
        )

    for need in data.get("needs") or []:
        if get_need(store, need["id"]) and not reset:
            continue
        minutes = int(need.get("deadlineInMinutes") or 180)
        deadline = to_iso(now + timedelta(minutes=minutes))
        put_need(
            store,
            {
                "id": need["id"],
                "shelterId": need["shelterId"],
                "items": normalize_counts(need.get("items")),
                "itemsDelivered": empty_counts(),
                "deadline": deadline,
                "status": "OPEN",
                "rawMessage": need.get("rawMessage"),
                "createdAt": created,
                "updatedAt": created,
                "version": 1,
            },
        )
    print("Seed complete.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed Blanket Run demo data")
    parser.add_argument("--reset", action="store_true", help="Delete all table items before seeding")
    parser.add_argument("--seed-file", type=Path, default=None)
    args = parser.parse_args()
    if not os.environ.get("TABLE_NAME") and os.environ.get("USE_MEMORY_STORE", "").lower() not in {"1", "true", "yes"}:
        print("TABLE_NAME is required unless USE_MEMORY_STORE=1", file=sys.stderr)
        sys.exit(1)
    seed(reset=args.reset, seed_path=args.seed_file)


if __name__ == "__main__":
    main()
