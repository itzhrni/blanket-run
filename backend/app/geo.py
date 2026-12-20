"""Haversine distance helpers."""

from __future__ import annotations

import math
from typing import Mapping


EARTH_KM = 6371.0
SPEED_KMH = 20.0
STOP_MINUTES = 5


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_KM * math.asin(min(1.0, math.sqrt(a)))


def point_km(a: Mapping[str, float], b: Mapping[str, float]) -> float:
    return haversine_km(float(a["lat"]), float(a["lng"]), float(b["lat"]), float(b["lng"]))


def travel_minutes(km: float) -> float:
    return (km / SPEED_KMH) * 60.0
