from __future__ import annotations

from datetime import datetime
from typing import Any

from app.config import get_health_rules
from .clock import ensure_utc
from .sla_risk import compute_sla_risk
from .state_machine import TERMINAL_STATUSES


def evaluate_shipment_health(
    *,
    current_status: str,
    planned_km: float,
    route_progress_km: float,
    recent_speeds_kmh: list[float],
    promised_at: datetime,
    last_telemetry_at: datetime | None,
    expected_ping_seconds: int,
    clock_now: datetime,
    exception_type: str | None,
    recent_rejections_24h: int,
    corridor_label: str | None = None,
    truck_code: str | None = None,
    driver_name: str | None = None,
    destination_name: str | None = None,
    origin_code: str | None = None,
) -> dict[str, Any]:
    if current_status in TERMINAL_STATUSES:
        return {
            "sla_risk_pct": 0,
            "health_score": None,
            "health_band": None,
            "health_reasons": [],
            "telemetry_stale": False,
            "signal_lost": False,
            "why_late_summary": None,
            "recommended_action": None,
        }

    rules = get_health_rules()
    sla_cfg = rules.get("sla_deductions", {})
    silence_cfg = rules.get("telemetry_silence_multipliers", {})
    bands_cfg = rules.get("bands", {})

    now_utc = ensure_utc(clock_now)
    promised_utc = ensure_utc(promised_at)

    risk_pct, slack_min, eff_speed = compute_sla_risk(
        planned_km=planned_km,
        route_progress_km=route_progress_km,
        recent_speeds_kmh=recent_speeds_kmh,
        promised_at=promised_utc,
        clock_now=now_utc,
        has_open_exception=(current_status == "EXCEPTION"),
    )

    score = int(rules.get("initial_score", 100))
    reasons: list[dict[str, Any]] = []

    # Mutually exclusive SLA tier (highest matching penalty applies)
    if now_utc > promised_utc:
        pts = int(sla_cfg.get("past_promised_at", 40))
        score -= pts
        reasons.append({"rule": "PAST_PROMISED_AT", "points": -pts, "detail": "Shipment is past promised delivery time"})
    elif risk_pct >= 80:
        pts = int(sla_cfg.get("risk_ge_80", 30))
        score -= pts
        reasons.append({"rule": "SLA_RISK_HIGH", "points": -pts, "detail": f"SLA delay risk at {risk_pct}%"})
    elif risk_pct >= 50:
        pts = int(sla_cfg.get("risk_ge_50", 15))
        score -= pts
        reasons.append({"rule": "SLA_RISK_ELEVATED", "points": -pts, "detail": f"SLA delay risk at {risk_pct}%"})

    stale = False
    lost = False
    if last_telemetry_at is not None and current_status in {"IN_TRANSIT", "OUT_FOR_DELIVERY"}:
        silent_sec = (now_utc - ensure_utc(last_telemetry_at)).total_seconds()
        stale_thresh = expected_ping_seconds * float(silence_cfg.get("stale", 3))
        lost_thresh = expected_ping_seconds * float(silence_cfg.get("lost", 6))
        if silent_sec > lost_thresh:
            lost = True
            stale = True
            pts = int(silence_cfg.get("lost_deduction", 40))
            score -= pts
            reasons.append({"rule": "SIGNAL_LOST", "points": -pts, "detail": f"Silent for {round(silent_sec / 60)} min (>6x interval)"})
        elif silent_sec > stale_thresh:
            stale = True
            pts = int(silence_cfg.get("stale_deduction", 20))
            score -= pts
            reasons.append({"rule": "TELEMETRY_STALE", "points": -pts, "detail": "Telemetry delayed (>3x interval)"})

    if current_status == "EXCEPTION":
        pts = int(rules.get("exception_deduction", 20))
        score -= pts
        reasons.append({"rule": "OPEN_EXCEPTION", "points": -pts, "detail": f"Exception active: {exception_type or 'OTHER'}"})

    rej_thresh = int(rules.get("rejections_24h_threshold", 3))
    if recent_rejections_24h >= rej_thresh:
        pts = int(rules.get("rejections_24h_deduction", 5))
        score -= pts
        reasons.append({"rule": "DATA_QUALITY", "points": -pts, "detail": f"{recent_rejections_24h} rejected events in 24h"})

    score = max(0, score)
    healthy_min = int(bands_cfg.get("healthy_min", 80))
    watch_min = int(bands_cfg.get("watch_min", 50))
    band = "HEALTHY" if score >= healthy_min else "WATCH" if score >= watch_min else "AT_RISK"

    why_late_summary = None
    recommended_action = None
    if reasons:
        summary_parts: list[str] = []
        if lost:
            summary_parts.append(f"Signal lost from {truck_code or 'vehicle'}")
        if current_status == "EXCEPTION":
            summary_parts.append(f"{exception_type or 'Incident'} open")
        if risk_pct >= 50 or now_utc > promised_utc:
            summary_parts.append(f"Projected slack {round(slack_min)}m at {round(eff_speed)} km/h on {corridor_label or 'corridor'}")
        why_late_summary = " · ".join(summary_parts) if summary_parts else reasons[0]["detail"]

        if lost:
            recommended_action = f"Contact {driver_name or 'driver'} via radio and verify dead-zone corridor replay."
        elif current_status == "EXCEPTION":
            recommended_action = f"Dispatch relief truck from {origin_code or 'origin'} or resolve {exception_type or 'exception'}."
        else:
            recommended_action = f"Notify {destination_name or 'branch'} receiver of revised ETA and prioritize dock unloading."

    return {
        "sla_risk_pct": risk_pct,
        "health_score": score,
        "health_band": band,
        "health_reasons": reasons,
        "telemetry_stale": stale,
        "signal_lost": lost,
        "why_late_summary": why_late_summary,
        "recommended_action": recommended_action,
    }
