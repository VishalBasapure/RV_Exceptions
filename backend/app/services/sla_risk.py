from __future__ import annotations

import math
from datetime import datetime, timedelta

from app.config import get_health_rules
from .clock import ensure_utc


def compute_sla_risk(
    *,
    planned_km: float,
    route_progress_km: float,
    recent_speeds_kmh: list[float],
    promised_at: datetime,
    clock_now: datetime,
    has_open_exception: bool,
) -> tuple[int, float, float]:
    """Return (sla_risk_pct, slack_min, eff_speed_kmh) per PLAN section 9.4."""
    rules = get_health_rules()
    penalty_min = float(rules.get("exception_penalty_minutes", 30))

    remaining_km = max(0.0, float(planned_km) - float(route_progress_km))
    avg_speed = sum(recent_speeds_kmh) / len(recent_speeds_kmh) if recent_speeds_kmh else 65.0
    eff_speed = max(avg_speed, 10.0)

    remaining_hours = remaining_km / eff_speed
    remaining_minutes = remaining_hours * 60.0
    projected_arrival = ensure_utc(clock_now) + timedelta(hours=remaining_hours)

    slack_min = (ensure_utc(promised_at) - projected_arrival).total_seconds() / 60.0
    if has_open_exception:
        slack_min -= penalty_min

    scale = max(15.0, 0.1 * remaining_minutes)
    exponent = max(-60.0, min(60.0, slack_min / scale))
    risk = round(100.0 / (1.0 + math.exp(exponent)))
    return max(0, min(100, int(risk))), round(slack_min, 1), round(eff_speed, 1)
