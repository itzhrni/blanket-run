"""Item count helpers. Omitted keys mean zero."""

from __future__ import annotations

from typing import Any, Mapping

ITEM_TYPES = ("blanket", "jacket", "sweater", "other")


def empty_counts() -> dict[str, int]:
    return {k: 0 for k in ITEM_TYPES}


def normalize_counts(raw: Mapping[str, Any] | None) -> dict[str, int]:
    src = raw or {}
    out = empty_counts()
    for key in ITEM_TYPES:
        value = src.get(key, 0) or 0
        try:
            n = int(value)
        except (TypeError, ValueError):
            n = 0
        out[key] = max(0, n)
    return out


def add_counts(a: Mapping[str, int], b: Mapping[str, int]) -> dict[str, int]:
    left, right = normalize_counts(a), normalize_counts(b)
    return {k: left[k] + right[k] for k in ITEM_TYPES}


def sub_counts(a: Mapping[str, int], b: Mapping[str, int]) -> dict[str, int]:
    left, right = normalize_counts(a), normalize_counts(b)
    return {k: max(0, left[k] - right[k]) for k in ITEM_TYPES}


def min_counts(a: Mapping[str, int], b: Mapping[str, int]) -> dict[str, int]:
    left, right = normalize_counts(a), normalize_counts(b)
    return {k: min(left[k], right[k]) for k in ITEM_TYPES}


def total_items(counts: Mapping[str, Any] | None) -> int:
    return sum(normalize_counts(counts).values())


def has_any(counts: Mapping[str, Any] | None) -> bool:
    return total_items(counts) > 0
