"""Agent tools: small, deterministic functions the Gemini agent can call.

Golden rule: the CODE computes facts (ETA, delay, risk, stock), the LLM only explains
and drafts. Write-actions never execute here — they only create PENDING proposals
that a human must approve.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Callable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import InventoryLevel, Location, Shipment, ShipmentEvent
from app.services.clock import clock_for, ensure_utc

from . import proposals

IST = timezone(timedelta(hours=5, minutes=30))
ACTIVE_EXCLUDED = ("DELIVERED", "CANCELLED")


class ToolError(Exception):
    """Raised for bad tool input; returned to the model as an error payload."""


# ---------------------------------------------------------------- helpers


def _ist(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return ensure_utc(dt).astimezone(IST).strftime("%d %b, %I:%M %p IST")


def resolve_shipment(db: Session, ref: str) -> Shipment:
    ref = (ref or "").strip()
    if not ref:
        raise ToolError("shipment reference is required (tracking code like DM-2026-000123 or id)")
    ship: Shipment | None = None
    try:
        ship = db.get(Shipment, UUID(ref))
    except (ValueError, AttributeError):
        ship = db.scalar(select(Shipment).where(Shipment.tracking_code == ref.upper()))
    if ship is None or ship.archived_at is not None:
        raise ToolError(f"Shipment '{ref}' not found")
    return ship


def _serialize(db: Session, ship: Shipment) -> dict[str, Any]:
    # Reuse the exact same serializer the dashboard uses, so AI and UI never disagree.
    from app.api.shipments import _serialize_shipment

    return _serialize_shipment(db, ship, include_route=False)


def compute_eta(db: Session, ship: Shipment) -> dict[str, Any]:
    """Deterministic ETA projection (same physics as sla_risk.py)."""
    clock_now = clock_for(ship.data_source, db)
    promised = ensure_utc(ship.promised_at)
    if ship.current_status == "DELIVERED" and ship.delivered_at:
        arrival = ensure_utc(ship.delivered_at)
        return {
            "clock_now": clock_now,
            "projected_arrival": arrival,
            "delay_minutes": round(max(0.0, (arrival - promised).total_seconds() / 60.0)),
            "remaining_km": 0.0,
            "effective_speed_kmh": None,
        }
    remaining_km = max(0.0, float(ship.planned_distance_km) - float(ship.route_progress_km))
    speed = float(ship.speed_kmh) if ship.speed_kmh else 0.0
    eff_speed = max(speed if speed > 0 else 45.0, 10.0)
    hours = remaining_km / eff_speed
    if ship.current_status == "EXCEPTION":
        hours += 0.5  # open exception penalty (health_rules default 30 min)
    if ship.signal_lost:
        hours += 0.25
    arrival = clock_now + timedelta(hours=hours)
    return {
        "clock_now": clock_now,
        "projected_arrival": arrival,
        "delay_minutes": round((arrival - promised).total_seconds() / 60.0),
        "remaining_km": round(remaining_km, 1),
        "effective_speed_kmh": round(eff_speed, 1),
    }


# ---------------------------------------------------------------- read tools


def get_shipment_status(db: Session, shipment: str) -> dict[str, Any]:
    ship = resolve_shipment(db, shipment)
    s = _serialize(db, ship)
    eta = compute_eta(db, ship)
    last_sig_min = None
    if ship.last_telemetry_at:
        last_sig_min = round((eta["clock_now"] - ensure_utc(ship.last_telemetry_at)).total_seconds() / 60.0)
    delay = eta["delay_minutes"]
    return {
        "shipment_id": s["id"],
        "tracking_code": s["tracking_code"],
        "route": f"{s['origin_name']} ({s['origin_code']}) -> {s['destination_name']} ({s['destination_code']})",
        "destination_code": s["destination_code"],
        "corridor": s["corridor_label"],
        "priority": s["priority"],
        "cargo": f"{s['quantity_cases']} cases of {s['product_sku']} ({s['weight_kg']} kg)",
        "product_sku": s["product_sku"],
        "truck": s["truck_code"],
        "driver": s["driver_name"],
        "status": s["current_status"],
        "display_status": s["display_status"],
        "open_exception": s["exception_type"],
        "speed_kmh": s["speed_kmh"],
        "progress_km": f"{s['route_progress_km']} of {s['planned_distance_km']} km",
        "remaining_km": eta["remaining_km"],
        "signal_lost": s["signal_lost"],
        "minutes_since_last_gps": last_sig_min,
        "now": _ist(eta["clock_now"]),
        "promised_by": _ist(ship.promised_at),
        "projected_arrival": _ist(eta["projected_arrival"]),
        "delay_minutes": delay,
        "is_late": delay > 0,
        "sla_risk_pct": s["sla_risk_pct"],
        "health_score": s["health_score"],
        "health_band": s["health_band"],
        "risk_reasons": [r.get("detail") for r in (s["health_reasons"] or []) if isinstance(r, dict)],
        "rule_engine_summary": s["why_late_summary"],
        "rule_engine_recommended_action": s["recommended_action"],
        "carbon_estimate_kg": s["carbon_estimate_kg"],
    }


def get_shipment_timeline(db: Session, shipment: str, limit: int = 12) -> dict[str, Any]:
    ship = resolve_shipment(db, shipment)
    limit = max(1, min(int(limit or 12), 30))
    events = list(
        db.scalars(
            select(ShipmentEvent)
            .where(ShipmentEvent.shipment_id == ship.id)
            .order_by(ShipmentEvent.occurred_at.desc(), ShipmentEvent.shipment_seq.desc())
            .limit(limit)
        )
    )
    events.reverse()
    return {
        "tracking_code": ship.tracking_code,
        "events": [
            {
                "seq": ev.shipment_seq,
                "at": _ist(ev.occurred_at),
                "type": ev.event_type,
                "status_after": ev.status_after,
                "where": ev.location_name,
                "exception": (ev.payload or {}).get("exception_type"),
                "note": (ev.payload or {}).get("note"),
                "reported_late": ev.is_late,
                "by": ev.actor_label,
            }
            for ev in events
        ],
    }


def check_inventory(db: Session, location_code: str, sku: str | None = None) -> dict[str, Any]:
    from app.services.inventory import list_inventory_projections

    code = (location_code or "").strip().upper()
    if not code:
        raise ToolError("location_code is required")
    items = list_inventory_projections(db, location_code=code, sku=(sku or None))
    if not items:
        raise ToolError(f"No inventory found for location '{code}'" + (f" and SKU '{sku}'" if sku else ""))
    return {
        "location_code": code,
        "items": [
            {
                "location": i["location_name"],
                "sku": i["product_sku"],
                "available_cases": i["available_cases"],
                "daily_demand_cases": i["daily_demand_cases"],
                "days_of_supply": i["days_of_supply"],
                "hours_to_stockout": i["hours_to_stockout"],
                "stockout_risk_pct": i["stockout_risk_pct"],
                "status_band": i["status_band"],
                "inbound_cases": i["inbound_cases"],
                "inbound_delayed_cases": i["inbound_delayed_cases"],
                "recommended_restock_cases": i["recommended_cases"],
                "recommended_priority": i["recommended_priority"],
                "restock_source": i["source_location_code"],
                "rationale": i["rationale"],
            }
            for i in items[:6]
        ],
    }


def list_at_risk_shipments(db: Session, limit: int = 5) -> dict[str, Any]:
    limit = max(1, min(int(limit or 5), 15))
    ships = list(
        db.scalars(
            select(Shipment).where(Shipment.archived_at.is_(None), Shipment.current_status.notin_(ACTIVE_EXCLUDED))
        )
    )
    rows = []
    for ship in ships:
        s = _serialize(db, ship)
        rows.append(
            {
                "tracking_code": s["tracking_code"],
                "route": f"{s['origin_code']} -> {s['destination_code']}",
                "display_status": s["display_status"],
                "sla_risk_pct": s["sla_risk_pct"],
                "health_band": s["health_band"],
                "summary": s["why_late_summary"],
            }
        )
    rows.sort(key=lambda r: -(r["sla_risk_pct"] or 0))
    return {"active_shipments": len(rows), "top_at_risk": rows[:limit]}


# ---------------------------------------------------------------- proposal (write) tools


def propose_restock(
    db: Session,
    location_code: str,
    sku: str,
    cases: int,
    reason: str,
    priority: str = "RUSH",
    shipment: str | None = None,
) -> dict[str, Any]:
    code = (location_code or "").strip().upper()
    loc = db.scalar(select(Location).where(Location.code == code))
    if loc is None:
        raise ToolError(f"Unknown location '{code}'")
    inv = db.scalar(select(InventoryLevel).where(InventoryLevel.location_id == loc.id, InventoryLevel.product_sku == sku))
    if inv is None:
        raise ToolError(f"No inventory record for {sku} at {code}")
    cases = int(cases)
    if cases < 1 or cases > 2000:
        raise ToolError("cases must be between 1 and 2000")
    priority = (priority or "RUSH").upper()
    if priority not in {"STANDARD", "RUSH", "CRITICAL"}:
        priority = "RUSH"
    ship = resolve_shipment(db, shipment) if shipment else None
    p = proposals.create_proposal(
        kind="RESTOCK",
        title=f"Restock {cases} cases of {sku} to {loc.name}",
        summary=reason or f"Agent recommends a {priority} restock.",
        params={
            "location_id": str(loc.id),
            "location_code": code,
            "product_sku": sku,
            "cases": cases,
            "priority": priority,
        },
        shipment_id=str(ship.id) if ship else None,
        tracking_code=ship.tracking_code if ship else None,
    )
    return {"proposal_id": p["id"], "status": "PENDING_HUMAN_APPROVAL", "title": p["title"]}


def draft_customer_message(db: Session, shipment: str, message: str) -> dict[str, Any]:
    ship = resolve_shipment(db, shipment)
    message = (message or "").strip()
    if len(message) < 10:
        raise ToolError("message is too short")
    eta = compute_eta(db, ship)
    dest = db.get(Location, ship.destination_id)
    p = proposals.create_proposal(
        kind="NOTIFY_CUSTOMER",
        title=f"Notify {dest.name if dest else 'customer'} about {ship.tracking_code}",
        summary=message[:1200],
        params={
            "message": message[:1200],
            "recipient": dest.name if dest else "Customer",
            "new_eta": _ist(eta["projected_arrival"]),
            "delay_minutes": eta["delay_minutes"],
        },
        shipment_id=str(ship.id),
        tracking_code=ship.tracking_code,
    )
    return {"proposal_id": p["id"], "status": "DRAFT_PENDING_HUMAN_APPROVAL", "new_eta": p["params"]["new_eta"]}


# ---------------------------------------------------------------- ML & NetworkX tools (Checkpoint 4)


def predict_eta_ml(
    db: Session,
    shipment: str,
    traffic_level: str | None = None,
    weather: str = "CLEAR",
) -> dict[str, Any]:
    from app.ml import predict_eta_and_risk
    from app.services.routes import get_route_by_key

    ship = resolve_shipment(db, shipment)
    route = get_route_by_key(ship.route_key)
    res = predict_eta_and_risk(
        planned_distance_km=float(ship.planned_distance_km),
        route_progress_km=float(ship.route_progress_km),
        weight_kg=float(ship.weight_kg),
        quantity_cases=int(ship.quantity_cases),
        priority=ship.priority,
        transport_mode=ship.transport_mode,
        corridor_label=route.get("corridor_label") if route else None,
        current_speed_kmh=float(ship.speed_kmh) if ship.speed_kmh is not None else None,
        deviation_km=float(ship.deviation_km) if ship.deviation_km is not None else 0.0,
        signal_lost=bool(ship.signal_lost),
        exception_type=ship.exception_type,
        traffic_level=traffic_level,
        weather=weather,
    )
    return {"tracking_code": ship.tracking_code, **res}


def recommend_best_route(
    db: Session,
    origin_code: str,
    destination_code: str,
    weight_kg: float = 950.0,
    failed_nodes: list[str] | None = None,
    traffic_level: str | None = None,
    weather: str = "CLEAR",
) -> dict[str, Any]:
    from app.services.optimizer import recommend_routes

    locs = [
        {"id": str(l.id), "code": l.code, "name": l.name, "kind": l.kind, "lat": l.lat, "lng": l.lng}
        for l in db.scalars(select(Location))
    ]
    try:
        plan = recommend_routes(
            origin_code=origin_code,
            destination_code=destination_code,
            custom_nodes=locs,
            failed_nodes=failed_nodes or [],
            weight_kg=float(weight_kg or 950.0),
            traffic_level=traffic_level,
            weather=weather,
            k_paths=3,
        )
    except ValueError as exc:
        raise ToolError(str(exc)) from exc
    rec = plan.get("recommended") or {}
    return {
        "reachable": plan["reachable"],
        "rerouted_due_to_disruption": plan.get("rerouted_due_to_disruption", False),
        "recommended_via": rec.get("via_summary"),
        "corridors": rec.get("corridors_summary"),
        "eta_minutes": rec.get("predicted_eta_minutes"),
        "distance_km": rec.get("total_distance_km"),
        "co2_kg": rec.get("co2_kg"),
        "cost_inr": rec.get("cost_inr"),
        "delay_risk_pct": rec.get("delay_risk_pct"),
        "alternatives": [
            {
                "via": a["via_summary"],
                "badges": a.get("badges", []),
                "eta_minutes": a["predicted_eta_minutes"],
                "co2_kg": a["co2_kg"],
                "delay_risk_pct": a["delay_risk_pct"],
            }
            for a in plan.get("alternatives", [])
        ],
        "savings": plan.get("savings"),
    }


# ---------------------------------------------------------------- registry (schemas for Gemini)

_SHIP = {"type": "string", "description": "Tracking code (e.g. DM-2026-000123) or shipment UUID."}

TOOLS: dict[str, dict[str, Any]] = {
    "get_shipment_status": {
        "fn": get_shipment_status,
        "description": "Live facts for one shipment: status, speed, progress, promised vs projected arrival, delay minutes, SLA risk %, risk reasons. Always call this before explaining a delay.",
        "parameters": {"type": "object", "properties": {"shipment": _SHIP}, "required": ["shipment"]},
    },
    "get_shipment_timeline": {
        "fn": get_shipment_timeline,
        "description": "Recent audit events (scans, exceptions, notes) for a shipment, oldest first. Use to find WHEN and WHERE the problem started.",
        "parameters": {
            "type": "object",
            "properties": {"shipment": _SHIP, "limit": {"type": "integer", "description": "Max events (default 12)."}},
            "required": ["shipment"],
        },
    },
    "check_inventory": {
        "fn": check_inventory,
        "description": "Stock projection at a branch/warehouse: available cases, days of supply, hours to stock-out, stock-out risk, recommended restock. Use the shipment's destination_code to see the impact of a delay.",
        "parameters": {
            "type": "object",
            "properties": {
                "location_code": {"type": "string", "description": "Location code, e.g. BLR, MYS."},
                "sku": {"type": "string", "description": "Optional product SKU filter."},
            },
            "required": ["location_code"],
        },
    },
    "list_at_risk_shipments": {
        "fn": list_at_risk_shipments,
        "description": "Active shipments ranked by SLA risk. Use for fleet-wide questions like 'what is at risk right now?'.",
        "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}},
    },
    "propose_restock": {
        "fn": propose_restock,
        "description": "Create a PENDING restock proposal (does NOT execute; a human must approve). Only propose when check_inventory shows LOW_STOCK/CRITICAL/OUT_OF_STOCK; use its recommended_restock_cases.",
        "parameters": {
            "type": "object",
            "properties": {
                "location_code": {"type": "string"},
                "sku": {"type": "string"},
                "cases": {"type": "integer"},
                "priority": {"type": "string", "enum": ["STANDARD", "RUSH", "CRITICAL"]},
                "reason": {"type": "string", "description": "One-sentence justification shown to the approver."},
                "shipment": {"type": "string", "description": "Optional related shipment tracking code."},
            },
            "required": ["location_code", "sku", "cases", "reason"],
        },
    },
    "draft_customer_message": {
        "fn": draft_customer_message,
        "description": "Save a DRAFT customer notification about a delay (NOT sent until a human approves). Message must be polite, short, include the new ETA from get_shipment_status, and must not blame individuals.",
        "parameters": {
            "type": "object",
            "properties": {"shipment": _SHIP, "message": {"type": "string"}},
            "required": ["shipment", "message"],
        },
    },
    "predict_eta_ml": {
        "fn": predict_eta_ml,
        "description": "Run our trained XGBoost ETA & Delay-Risk ML models on a shipment to get predicted_eta_minutes, optimistic/pessimistic bounds, ml_delay_risk_pct, and factor attribution.",
        "parameters": {
            "type": "object",
            "properties": {
                "shipment": _SHIP,
                "traffic_level": {"type": "string", "enum": ["LOW", "MODERATE", "HIGH"]},
                "weather": {"type": "string", "enum": ["CLEAR", "RAIN", "STORM"]},
            },
            "required": ["shipment"],
        },
    },
    "recommend_best_route": {
        "fn": recommend_best_route,
        "description": "Run NetworkX + XGBoost multi-objective route optimizer between origin_code and destination_code (optionally avoiding failed_nodes) to find Fastest, Greenest, and Most Reliable routes plus CO2/time savings.",
        "parameters": {
            "type": "object",
            "properties": {
                "origin_code": {"type": "string"},
                "destination_code": {"type": "string"},
                "weight_kg": {"type": "number"},
                "failed_nodes": {"type": "array", "items": {"type": "string"}},
                "traffic_level": {"type": "string", "enum": ["LOW", "MODERATE", "HIGH"]},
                "weather": {"type": "string", "enum": ["CLEAR", "RAIN", "STORM"]},
            },
            "required": ["origin_code", "destination_code"],
        },
    },
}


def run_tool(db: Session, name: str, args: dict[str, Any] | None) -> dict[str, Any]:
    spec = TOOLS.get(name)
    if spec is None:
        return {"error": f"Unknown tool '{name}'"}
    fn: Callable[..., dict[str, Any]] = spec["fn"]
    allowed = set(spec["parameters"].get("properties", {}).keys())
    clean = {k: v for k, v in (args or {}).items() if k in allowed and v is not None}
    try:
        return fn(db, **clean)
    except ToolError as exc:
        return {"error": str(exc)}
    except TypeError as exc:
        return {"error": f"Bad arguments for {name}: {exc}"}
