from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.config import get_skus_config
from app.models import InventoryLevel, Location, RestockOrder, Shipment, User, Vehicle
from .broker import broker
from .carbon import estimate_carbon_kg
from .clock import clock_for, ensure_utc
from .ingest_events import ingest_event
from .routes import get_route
from .state_machine import derive_display_status


def _next_tracking_code(db: Session) -> str:
    if db.bind and db.bind.dialect.name == "postgresql":
        seq_val = db.scalar(text("SELECT nextval('tracking_code_seq')"))
        return f"DM-2026-{int(seq_val):06d}"
    count = db.scalar(select(func.count(Shipment.id))) or 0
    return f"DM-2026-{int(count) + 1:06d}"


def _project_item(
    db: Session,
    inv: InventoryLevel,
    loc: Location,
    active_shipments: list[Shipment],
    blr_hub: Location | None,
) -> dict[str, Any]:
    available = max(0, int(inv.on_hand_cases) - int(inv.reserved_cases))
    daily_demand = max(0.5, float(inv.daily_demand_cases))
    demand_std = max(0.0, float(inv.demand_std_cases))
    lead_hours = max(1.0, float(inv.lead_time_hours))
    lead_days = lead_hours / 24.0

    # 95% service-level statistical safety stock & dynamic ROP
    calc_safety = math.ceil(1.65 * demand_std * math.sqrt(lead_days))
    safety_stock = max(int(inv.safety_stock_cases), calc_safety)
    rop = max(int(inv.reorder_point_cases), math.ceil(daily_demand * lead_days + safety_stock))

    days_of_supply = round(available / daily_demand, 2)
    hours_to_stockout = round(days_of_supply * 24.0, 1)

    inbound = [s for s in active_shipments if s.destination_id == inv.location_id and s.product_sku == inv.product_sku]
    inbound_cases = sum(s.quantity_cases for s in inbound)
    delayed_ships: list[Shipment] = []
    healthy_inbound = 0
    earliest_eta_hours: float | None = None

    for s in inbound:
        ref_clock = clock_for(s.data_source, db)
        ds = derive_display_status(s.current_status, s.signal_lost, s.promised_at, ref_clock, s.exception_type)
        remaining_km = max(0.0, float(s.planned_distance_km) - float(s.route_progress_km))
        eff_speed = max(float(s.speed_kmh) if s.speed_kmh else 50.0, 12.0)
        eta_h = remaining_km / eff_speed
        if s.current_status == "EXCEPTION":
            eta_h += 1.5
        if earliest_eta_hours is None or eta_h < earliest_eta_hours:
            earliest_eta_hours = eta_h

        if ds in {"DELAYED", "SIGNAL_LOST", "EXCEPTION"}:
            delayed_ships.append(s)
        else:
            healthy_inbound += s.quantity_cases

    inbound_delayed_cases = sum(s.quantity_cases for s in delayed_ships)
    missed_window = bool(
        (earliest_eta_hours is not None and hours_to_stockout < earliest_eta_hours)
        or (inbound_cases == 0 and hours_to_stockout <= lead_hours)
    )

    # 7-day projection curve (Day 0 .. Day 7)
    arrival_day = math.ceil(earliest_eta_hours / 24.0) if earliest_eta_hours is not None else None
    projection_7d: list[dict[str, Any]] = []
    cur_mid = float(available)
    cur_low = float(available)
    cur_high = float(available)
    predicted_stockout_day: int | None = 0 if available == 0 else None

    for d in range(0, 8):
        arriving = inbound_cases if (arrival_day is not None and d == max(1, arrival_day)) else 0
        if d > 0:
            cur_mid = max(0.0, cur_mid - daily_demand + arriving)
            cur_low = max(0.0, cur_low - (daily_demand + demand_std) + arriving)
            cur_high = max(0.0, cur_high - max(0.5, daily_demand - demand_std) + arriving)
        if predicted_stockout_day is None and cur_mid <= 0:
            predicted_stockout_day = d
        projection_7d.append(
            {
                "day": d,
                "label": f"D+{d}",
                "projected_cases": round(cur_mid),
                "low_band": round(cur_low),
                "high_band": round(cur_high),
                "inbound_arriving": arriving,
            }
        )

    # Stockout risk % (0-100)
    if available == 0:
        risk_pct = 100
    else:
        slack_days = days_of_supply - lead_days + (healthy_inbound / daily_demand) * 0.5
        risk_pct = round(100.0 / (1.0 + math.exp(max(-20.0, min(20.0, slack_days * 1.4)))))
        if delayed_ships:
            risk_pct = min(99, risk_pct + 22)
        if missed_window:
            risk_pct = max(risk_pct, 82)
    risk_pct = max(2, min(100, int(risk_pct)))

    if available == 0:
        status_band = "OUT_OF_STOCK"
    elif risk_pct >= 75 or hours_to_stockout <= lead_hours:
        status_band = "CRITICAL"
    elif available <= rop or len(delayed_ships) > 0:
        status_band = "LOW_STOCK"
    else:
        status_band = "HEALTHY"

    # Restock recommendation
    net_position = available + healthy_inbound
    if status_band == "HEALTHY" and net_position > rop:
        recommended_cases = 0
    else:
        raw_needed = max(0, int(inv.target_stock_cases) - net_position)
        recommended_cases = int(math.ceil(raw_needed / 10.0) * 10) if raw_needed > 0 else 0

    recommended_priority = (
        "CRITICAL"
        if status_band in {"OUT_OF_STOCK", "CRITICAL"}
        else "RUSH"
        if status_band == "LOW_STOCK"
        else "STANDARD"
    )

    source_code = "SUPPLIER" if loc.code == "BLR" else "BLR"
    route = get_route("BLR", loc.code) if loc.code != "BLR" else None
    skus = get_skus_config()
    unit_weight = float(skus.get(inv.product_sku, {}).get("case_weight_kg", 10.0))
    planned_km = float(route["distance_km"]) if route else 35.0
    est_co2 = estimate_carbon_kg(recommended_cases * unit_weight, planned_km, "ROAD") if recommended_cases > 0 else 0.0

    if recommended_cases > 0:
        if available == 0:
            headline = f"{inv.product_sku} is completely out of stock at {loc.name}."
        else:
            headline = (
                f"{inv.product_sku} at {loc.name} will run out in {days_of_supply:.1f} days "
                f"({available} cases left at ~{round(daily_demand)}/day)."
            )
        delay_note = (
            f" Incoming truck {delayed_ships[0].tracking_code} is currently delayed."
            if delayed_ships
            else f" {inbound_cases} cases are already on the way."
            if inbound_cases > 0
            else f" Restocking takes ~{lead_days:.1f} days to arrive."
        )
        rationale = f"{headline}{delay_note} Order {recommended_cases} cases to stay stocked."
    else:
        rationale = (
            f"Healthy buffer: {available} cases on hand (~{days_of_supply:.1f} days of supply at "
            f"{round(daily_demand)}/day)."
        )

    return {
        "id": str(inv.id),
        "location_id": str(loc.id),
        "location_code": loc.code,
        "location_name": loc.name,
        "product_sku": inv.product_sku,
        "on_hand_cases": int(inv.on_hand_cases),
        "reserved_cases": int(inv.reserved_cases),
        "available_cases": available,
        "daily_demand_cases": round(daily_demand, 1),
        "demand_std_cases": round(demand_std, 1),
        "safety_stock_cases": safety_stock,
        "reorder_point_cases": rop,
        "target_stock_cases": int(inv.target_stock_cases),
        "lead_time_hours": round(lead_hours, 1),
        "days_of_supply": days_of_supply,
        "hours_to_stockout": hours_to_stockout,
        "predicted_stockout_day": predicted_stockout_day,
        "stockout_risk_pct": risk_pct,
        "status_band": status_band,
        "inbound_cases": inbound_cases,
        "inbound_delayed_cases": inbound_delayed_cases,
        "effective_eta_hours": round(earliest_eta_hours, 1) if earliest_eta_hours is not None else None,
        "missed_window": missed_window,
        "recommended_cases": recommended_cases,
        "recommended_priority": recommended_priority,
        "source_location_id": str(blr_hub.id) if (blr_hub and loc.code != "BLR") else str(loc.id),
        "source_location_code": source_code,
        "est_restock_co2e_kg": est_co2,
        "rationale": rationale,
        "projection_7d": projection_7d,
    }


def list_inventory_projections(
    db: Session,
    *,
    location_code: str | None = None,
    sku: str | None = None,
    status_band: str | None = None,
) -> list[dict[str, Any]]:
    locs = {l.id: l for l in db.scalars(select(Location))}
    blr_hub = next((l for l in locs.values() if l.code == "BLR"), None)
    active_ships = list(
        db.scalars(
            select(Shipment).where(
                Shipment.archived_at.is_(None),
                Shipment.current_status.notin_(["DELIVERED", "CANCELLED"]),
            )
        )
    )
    invs = list(db.scalars(select(InventoryLevel)))
    items: list[dict[str, Any]] = []
    for inv in invs:
        loc = locs.get(inv.location_id)
        if not loc:
            continue
        if location_code and loc.code != location_code:
            continue
        if sku and inv.product_sku != sku:
            continue
        proj = _project_item(db, inv, loc, active_ships, blr_hub)
        if status_band and proj["status_band"] != status_band:
            continue
        items.append(proj)

    items.sort(key=lambda x: (-x["stockout_risk_pct"], x["days_of_supply"]))
    return items


def get_inventory_forecast_summary(db: Session) -> dict[str, Any]:
    items = list_inventory_projections(db)
    healthy = sum(1 for i in items if i["status_band"] == "HEALTHY")
    low = sum(1 for i in items if i["status_band"] == "LOW_STOCK")
    critical = sum(1 for i in items if i["status_band"] == "CRITICAL")
    oos = sum(1 for i in items if i["status_band"] == "OUT_OF_STOCK")

    total_daily_demand = sum(i["daily_demand_cases"] for i in items)
    # 7-day aggregate demand forecast vs baseline
    demand_series = []
    for d in range(1, 8):
        factor = 1.0 + 0.06 * math.sin(d * 0.9)
        projected = round(total_daily_demand * factor)
        actual = round(total_daily_demand * (0.94 + 0.05 * math.cos(d))) if d <= 4 else None
        demand_series.append({"label": f"D+{d}", "actual": actual, "forecast": projected})

    recent_orders = list(db.scalars(select(RestockOrder).order_by(RestockOrder.created_at.desc()).limit(20)))
    locs = {l.id: l for l in db.scalars(select(Location))}

    return {
        "total_sku_nodes": len(items),
        "counts": {
            "healthy": healthy,
            "low_stock": low,
            "critical": critical,
            "out_of_stock": oos,
        },
        "total_on_hand_cases": sum(i["on_hand_cases"] for i in items),
        "total_recommended_cases": sum(i["recommended_cases"] for i in items),
        "demand_series": demand_series,
        "top_recommendations": [i for i in items if i["recommended_cases"] > 0][:6],
        "recent_restock_orders": [
            {
                "id": str(o.id),
                "location_code": locs[o.location_id].code if o.location_id in locs else "",
                "source_code": locs[o.source_location_id].code if o.source_location_id in locs else "",
                "product_sku": o.product_sku,
                "recommended_cases": o.recommended_cases,
                "status": o.status,
                "shipment_id": str(o.shipment_id) if o.shipment_id else None,
                "rationale": o.rationale,
                "created_at": ensure_utc(o.created_at).isoformat(),
            }
            for o in recent_orders
        ],
    }


def consume_inventory_stock(
    db: Session,
    *,
    location_id: UUID,
    product_sku: str,
    cases: int,
) -> dict[str, Any]:
    inv = db.scalar(
        select(InventoryLevel).where(InventoryLevel.location_id == location_id, InventoryLevel.product_sku == product_sku)
    )
    if inv is None:
        raise ValueError("Inventory record not found for location & SKU")
    inv.on_hand_cases = max(0, int(inv.on_hand_cases) - int(cases))
    inv.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(inv)
    loc = db.get(Location, location_id)
    assert loc is not None
    blr_hub = db.scalar(select(Location).where(Location.code == "BLR"))
    active_ships = list(
        db.scalars(
            select(Shipment).where(
                Shipment.archived_at.is_(None),
                Shipment.current_status.notin_(["DELIVERED", "CANCELLED"]),
            )
        )
    )
    return _project_item(db, inv, loc, active_ships, blr_hub)


def execute_restock_order(
    db: Session,
    *,
    location_id: UUID,
    product_sku: str,
    cases: int,
    priority: str,
    user: User,
    source_location_id: UUID | None = None,
) -> dict[str, Any]:
    dest = db.get(Location, location_id)
    if not dest:
        raise ValueError("Destination location not found")

    src = db.get(Location, source_location_id) if source_location_id else None
    if src is None or src.id == dest.id:
        src = db.scalar(select(Location).where(Location.code == "BLR"))
        if src and src.id == dest.id:
            src = db.scalar(select(Location).where(Location.code == "ECP"))
    if src is None:
        raise ValueError("Source replenishment hub not found")

    skus = get_skus_config()
    unit_weight = float(skus.get(product_sku, {}).get("case_weight_kg", 10.0))
    weight_kg = round(cases * unit_weight, 2)

    busy_ids = set(
        db.scalars(
            select(Shipment.vehicle_id).where(
                Shipment.vehicle_id.is_not(None),
                Shipment.archived_at.is_(None),
                Shipment.current_status.notin_(["DELIVERED", "CANCELLED"]),
            )
        )
    )
    idle = db.scalar(select(Vehicle).where(Vehicle.id.notin_(busy_ids)) if busy_ids else select(Vehicle))
    if idle is None:
        idle = db.scalar(select(Vehicle))

    route = get_route(src.code, dest.code)
    planned_km = float(route["distance_km"]) if route else 120.0
    ref_clock = clock_for("SIMULATED", db)
    lead_hours = 4.0 if priority == "STANDARD" else 2.5 if priority == "RUSH" else 1.5

    ship = Shipment(
        id=uuid4(),
        tracking_code=_next_tracking_code(db),
        origin_id=src.id,
        destination_id=dest.id,
        vehicle_id=idle.id if idle else None,
        priority=priority if priority in {"STANDARD", "RUSH", "CRITICAL"} else "RUSH",
        product_sku=product_sku,
        quantity_cases=cases,
        weight_kg=weight_kg,
        transport_mode="ROAD",
        route_key=route["key"] if route else None,
        promised_at=ref_clock + timedelta(hours=lead_hours),
        planned_distance_km=planned_km,
        data_source="SIMULATED",
        sim_controlled=True,
        current_status="ORDER_PLACED",
        current_lat=src.lat,
        current_lng=src.lng,
        created_by=user.id,
    )
    db.add(ship)
    db.flush()

    ingest_event(
        db,
        shipment_id=ship.id,
        event_type="ORDER_PLACED",
        channel="SYSTEM",
        occurred_at=ref_clock,
        source="SIMULATED",
        idempotency_key=f"restock-gen:{ship.id}",
        lat=src.lat,
        lng=src.lng,
        location_name=src.name,
        location_id=src.id,
        actor_id=user.id,
        actor_label=user.full_name,
        extra_payload={"restock": True, "sku": product_sku, "cases": cases},
        publish=False,
        commit=False,
    )

    order = RestockOrder(
        id=uuid4(),
        location_id=dest.id,
        source_location_id=src.id,
        product_sku=product_sku,
        recommended_cases=cases,
        status="DISPATCHED",
        shipment_id=ship.id,
        rationale=f"CP2 Predictor auto-dispatched {cases} cases of {product_sku} from {src.code} to {dest.code}",
        created_by=user.id,
    )
    db.add(order)
    db.commit()
    db.refresh(ship)
    db.refresh(order)

    broker.publish("shipment.created", {"shipment_id": str(ship.id), "tracking_code": ship.tracking_code})
    return {
        "restock_order_id": str(order.id),
        "shipment_id": str(ship.id),
        "tracking_code": ship.tracking_code,
        "status": order.status,
    }
