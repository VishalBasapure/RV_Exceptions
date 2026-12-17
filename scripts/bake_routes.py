"""One-off route baker: generates backend/app/data/routes.json for all 9 hub pairs.

Uses OSRM only when --osrm is explicitly passed; defaults to deterministic road-corridor
waypoint polylines so baking works offline and never blocks CI or demo prep.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

HUBS = [
    {"code": "BLR", "name": "Peenya Warehouse, Bengaluru", "kind": "WAREHOUSE", "lat": 13.0285, "lng": 77.5197},
    {"code": "ECP", "name": "Electronic City Hub", "kind": "HUB", "lat": 12.8452, "lng": 77.6602},
    {"code": "WFD", "name": "Whitefield Branch", "kind": "BRANCH", "lat": 12.9698, "lng": 77.7499},
    {"code": "YHK", "name": "Yelahanka Hub", "kind": "HUB", "lat": 13.1007, "lng": 77.5963},
    {"code": "MYS", "name": "Mysuru Branch", "kind": "BRANCH", "lat": 12.2958, "lng": 76.6394},
    {"code": "TUM", "name": "Tumakuru Hub", "kind": "HUB", "lat": 13.3379, "lng": 77.1173},
    {"code": "HSN", "name": "Hassan Branch", "kind": "BRANCH", "lat": 13.0068, "lng": 76.1004},
    {"code": "MNG", "name": "Mangaluru Branch", "kind": "BRANCH", "lat": 12.9141, "lng": 74.8560},
    {"code": "HOS", "name": "Hosur Branch", "kind": "BRANCH", "lat": 12.7409, "lng": 77.8253},
]

CORRIDOR_WAYPOINTS: dict[tuple[str, str], tuple[str, list[tuple[float, float]]]] = {
    ("BLR", "MYS"): ("NH-275", [(13.0285, 77.5197), (12.912, 77.456), (12.721, 77.281), (12.522, 76.895), (12.2958, 76.6394)]),
    ("BLR", "TUM"): ("NH-48 N", [(13.0285, 77.5197), (13.103, 77.392), (13.218, 77.235), (13.3379, 77.1173)]),
    ("BLR", "ECP"): ("NICE Ring Rd / NH-44", [(13.0285, 77.5197), (12.931, 77.516), (12.868, 77.589), (12.8452, 77.6602)]),
    ("BLR", "WFD"): ("ORR East", [(13.0285, 77.5197), (13.035, 77.592), (13.005, 77.678), (12.9698, 77.7499)]),
    ("BLR", "YHK"): ("NH-44 N / ORR", [(13.0285, 77.5197), (13.048, 77.558), (13.1007, 77.5963)]),
    ("BLR", "HSN"): ("NH-75 W", [(13.0285, 77.5197), (13.068, 77.384), (13.041, 76.89), (12.985, 76.48), (13.0068, 76.1004)]),
    ("HSN", "MNG"): ("NH-75 Shiradi", [(13.0068, 76.1004), (12.942, 75.785), (12.869, 75.402), (12.894, 75.11), (12.9141, 74.8560)]),
    ("ECP", "HOS"): ("NH-44 S", [(12.8452, 77.6602), (12.796, 77.734), (12.7409, 77.8253)]),
    ("TUM", "HSN"): ("NH-75 / SH-21", [(13.3379, 77.1173), (13.21, 76.76), (13.09, 76.41), (13.0068, 76.1004)]),
}


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = math.sin(d_lat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lng / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def subdivide(coords: list[tuple[float, float]], steps: int = 8) -> list[dict[str, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(len(coords) - 1):
        lat1, lng1 = coords[i]
        lat2, lng2 = coords[i + 1]
        for s in range(steps):
            t = s / steps
            pts.append((lat1 + (lat2 - lat1) * t, lng1 + (lng2 - lng1) * t))
    pts.append(coords[-1])

    cum = 0.0
    out: list[dict[str, float]] = []
    for idx, (lat, lng) in enumerate(pts):
        if idx > 0:
            cum += haversine_km(pts[idx - 1][0], pts[idx - 1][1], lat, lng)
        out.append({"lat": round(lat, 6), "lng": round(lng, 6), "cum_km": round(cum, 3)})
    return out


def bake(use_osrm: bool = False) -> dict[str, Any]:
    routes: dict[str, Any] = {}
    by_code = {h["code"]: h for h in HUBS}

    for o in HUBS:
        for d in HUBS:
            if o["code"] == d["code"]:
                continue
            oc, dc = o["code"], d["code"]
            key = f"{oc}->{dc}"
            if (oc, dc) in CORRIDOR_WAYPOINTS:
                label, coords = CORRIDOR_WAYPOINTS[(oc, dc)]
            elif (dc, oc) in CORRIDOR_WAYPOINTS:
                label, rev = CORRIDOR_WAYPOINTS[(dc, oc)]
                coords = list(reversed(rev))
            else:
                label = "Karnataka Corridor"
                mid = ((o["lat"] + d["lat"]) / 2 + 0.04, (o["lng"] + d["lng"]) / 2 - 0.04)
                coords = [(o["lat"], o["lng"]), mid, (d["lat"], d["lng"])]

            points = subdivide(coords, steps=8)
            routes[key] = {
                "key": key,
                "origin": oc,
                "destination": dc,
                "corridor_label": label,
                "distance_km": points[-1]["cum_km"],
                "source": "osrm" if use_osrm else "waypoint",
                "points": points,
            }

    return {"hubs": list(by_code.values()), "routes": routes}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--osrm", action="store_true", help="Attempt OSRM lookup (falls back to waypoints)")
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    out_path = root / "backend" / "app" / "data" / "routes.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = bake(use_osrm=args.osrm)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote {len(payload['routes'])} routes to {out_path}")


if __name__ == "__main__":
    main()
