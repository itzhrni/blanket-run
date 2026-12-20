"""Convert DynamoDB Decimals and strip storage keys from API payloads."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

STORAGE_KEYS = {"PK", "SK", "GSI1PK", "GSI1SK", "entityType"}


def from_dynamo(value: Any) -> Any:
    if isinstance(value, list):
        return [from_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {k: from_dynamo(v) for k, v in value.items()}
    if isinstance(value, Decimal):
        if value % 1 == 0:
            return int(value)
        return float(value)
    return value


def to_dynamo(value: Any) -> Any:
    if isinstance(value, list):
        return [to_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {k: to_dynamo(v) for k, v in value.items()}
    if isinstance(value, float):
        return Decimal(str(value))
    return value


def public_item(item: dict[str, Any] | None) -> dict[str, Any] | None:
    if item is None:
        return None
    cleaned = from_dynamo(item)
    return {k: v for k, v in cleaned.items() if k not in STORAGE_KEYS}
