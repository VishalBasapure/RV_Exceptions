from __future__ import annotations

import math
from typing import Any


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    )
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    d_lng = math.radians(lng2 - lng1)
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    y = math.sin(d_lng) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(d_lng)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def snap_to_route(lat: float, lng: float, points: list[dict[str, Any]]) -> tuple[float, float]:
    """Return (route_progress_km, deviation_km) by snapping to nearest polyline vertex."""
    if not points:
        return 0.0, 0.0

    best_dist = float("inf")
    best_cum = 0.0
    for pt in points:
        d = haversine_km(lat, lng, float(pt["lat"]), float(pt["lng"]))
        if d < best_dist:
            best_dist = d
            best_cum = float(pt["cum_km"])
    return round(best_cum, 2), round(best_dist, 3)


def position_along_route(points: list[dict[str, Any]], progress_km: float) -> tuple[float, float, float]:
    """Return (lat, lng, heading_deg) interpolated along route points."""
    if not points:
        return 12.9716, 77.5946, 0.0
    if len(points) == 1 or progress_km <= 0:
        nxt = points[1] if len(points) > 1 else points[0]
        return float(points[0]["lat"]), float(points[0]["lng"]), round(
            bearing_deg(float(points[0]["lat"]), float(points[0]["lng"]), float(nxt["lat"]), float(nxt["lng"])), 2
        )

    last = points[-1]
    if progress_km >= float(last["cum_km"]):
        prev = points[-2]
        return float(last["lat"]), float(last["lng"]), round(
            bearing_deg(float(prev["lat"]), float(prev["lng"]), float(last["lat"]), float(last["lng"])), 2
        )

    for i in range(len(points) - 1):
        a = points[i]
        b = points[i + 1]
        if float(a["cum_km"]) <= progress_km <= float(b["cum_km"]):
            span = max(0.0001, float(b["cum_km"]) - float(a["cum_km"]))
            t = (progress_km - float(a["cum_km"])) / span
            lat = float(a["lat"]) + (float(b["lat"]) - float(a["lat"])) * t
            lng = float(a["lng"]) + (float(b["lng"]) - float(a["lng"])) * t
            hdg = bearing_deg(float(a["lat"]), float(a["lng"]), float(b["lat"]), float(b["lng"]))
            return round(lat, 6), round(lng, 6), round(hdg, 2)

    return float(last["lat"]), float(last["lng"]), 0.0
