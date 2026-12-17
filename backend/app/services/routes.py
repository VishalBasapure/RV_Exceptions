from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

DATA_PATH = Path(__file__).resolve().parents[1] / "data" / "routes.json"


@lru_cache
def load_routes_data() -> dict[str, Any]:
    if not DATA_PATH.exists():
        return {"hubs": [], "routes": {}}
    return json.loads(DATA_PATH.read_text(encoding="utf-8"))


def get_route(origin_code: str, destination_code: str) -> dict[str, Any] | None:
    routes = load_routes_data().get("routes", {})
    return routes.get(f"{origin_code}->{destination_code}")


def get_route_by_key(route_key: str | None) -> dict[str, Any] | None:
    if not route_key:
        return None
    return load_routes_data().get("routes", {}).get(route_key)
