"""DynamoDB stream handler: replan active runs when a need changes."""

from __future__ import annotations

import logging
from typing import Any

from boto3.dynamodb.types import TypeDeserializer

from app.serialize import from_dynamo, public_item
from app.service import replan_runs_for_need
from app.store import get_need, get_store

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

_DESER = TypeDeserializer()


def _deserialize(image: dict[str, Any] | None) -> dict[str, Any] | None:
    if not image:
        return None
    raw = {k: _DESER.deserialize(v) for k, v in image.items()}
    return from_dynamo(raw)


def _need_changed(old: dict[str, Any] | None, new: dict[str, Any] | None) -> bool:
    if not new:
        return False
    if not old:
        return True
    return (
        old.get("items") != new.get("items")
        or old.get("deadline") != new.get("deadline")
        or old.get("status") != new.get("status")
    )


def handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    processed = 0
    replanned: list[str] = []
    for record in event.get("Records") or []:
        if record.get("eventName") != "MODIFY":
            continue
        dynamodb = record.get("dynamodb") or {}
        new_image = _deserialize(dynamodb.get("NewImage"))
        old_image = _deserialize(dynamodb.get("OldImage"))
        if not new_image or new_image.get("entityType") != "NEED":
            # Fall back to PK prefix when entityType is missing.
            pk = (new_image or {}).get("PK") or ""
            if not str(pk).startswith("NEED#"):
                continue
        if not _need_changed(old_image, new_image):
            continue
        need = public_item(new_image) or get_need(get_store(), str(new_image.get("id")))
        if not need:
            continue
        shelter_name = need.get("shelterId")
        reason = f"Need {need.get('id')} at {shelter_name} changed"
        ids = replan_runs_for_need(need, reason=reason)
        replanned.extend(ids)
        processed += 1
        logger.info("need %s changed; replanned runs %s", need.get("id"), ids)
    return {"processed": processed, "replanned": replanned}
