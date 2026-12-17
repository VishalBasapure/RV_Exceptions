from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.config import get_skus_config
from app.db import get_db
from app.models import Location, Shipment, ShipmentEvent, User, Vehicle
from app.schemas.domain import CreateShipmentRequest, PostEventRequest
from app.security import AuthPrincipal, get_current_user, get_ingest_principal, require_role
from app.services.broker import broker
from app.services.carbon import estimate_carbon_kg
from app.services.clock import clock_for, ensure_utc
from app.services.hashchain import verify_shipment_chain
from app.services.health import evaluate_shipment_health
from app.services.ingest_events import EventValidationError, ingest_event
from app.services.routes import get_route, get_route_by_key
from app.services.state_machine import derive_display_status

router = APIRouter(prefix="/shipments", tags=["shipments"])


def _next_tracking_code(db: Session) -> str:
    if db.bind and db.bind.dialect.name == "postgresql":
        seq_val = db.scalar(text("SELECT nextval('tracking_code_seq')"))
        return f"DM-2026-{int(seq_val):06d}"
    count = db.scalar(select(func.count(Shipment.id))) or 0
    return f"DM-2026-{int(count) + 1:06d}"


def _serialize_shipment(db: Session, ship: Shipment, include_route: bool = False) -> dict[str, Any]:
    origin = db.get(Location, ship.origin_id)
    dest = db.get(Location, ship.destination_id)
    veh = db.get(Vehicle, ship.vehicle_id) if ship.vehicle_id else None
    route = get_route_by_key(ship.route_key)
    ref_clock = clock_for(ship.data_source, db)
    display_status = derive_display_status(
        ship.current_status,
        ship.signal_lost,
        ship.promised_at,
        ref_clock,
        ship.exception_type,
    )

    health_info = evaluate_shipment_health(
        current_status=ship.current_status,
        planned_km=float(ship.planned_distance_km),
        route_progress_km=float(ship.route_progress_km),
        recent_speeds_kmh=[float(ship.speed_kmh)] if ship.speed_kmh is not None else [],
        promised_at=ship.promised_at,
        last_telemetry_at=ship.last_telemetry_at,
        expected_ping_seconds=ship.expected_ping_seconds,
        clock_now=ref_clock,
        exception_type=ship.exception_type,
        recent_rejections_24h=0,
        corridor_label=route.get("corridor_label") if route else None,
        truck_code=veh.truck_code if veh else None,
        driver_name=veh.driver_name if veh else None,
        destination_name=dest.name if dest else None,
        origin_code=origin.code if origin else None,
    )

    out: dict[str, Any] = {
        "id": str(ship.id),
        "tracking_code": ship.tracking_code,
        "origin_id": str(ship.origin_id),
        "origin_code": origin.code if origin else "",
        "origin_name": origin.name if origin else "",
        "destination_id": str(ship.destination_id),
        "destination_code": dest.code if dest else "",
        "destination_name": dest.name if dest else "",
        "vehicle_id": str(ship.vehicle_id) if ship.vehicle_id else None,
        "truck_code": veh.truck_code if veh else None,
        "driver_name": veh.driver_name if veh else None,
        "priority": ship.priority,
        "product_sku": ship.product_sku,
        "quantity_cases": ship.quantity_cases,
        "weight_kg": float(ship.weight_kg),
        "transport_mode": ship.transport_mode,
        "route_key": ship.route_key,
        "corridor_label": route.get("corridor_label") if route else None,
        "promised_at": ensure_utc(ship.promised_at).isoformat(),
        "planned_distance_km": float(ship.planned_distance_km),
        "expected_ping_seconds": ship.expected_ping_seconds,
        "data_source": ship.data_source,
        "sim_controlled": ship.sim_controlled,
        "current_status": ship.current_status,
        "display_status": display_status,
        "resume_status": ship.resume_status,
        "exception_type": ship.exception_type,
        "current_lat": ship.current_lat,
        "current_lng": ship.current_lng,
        "speed_kmh": float(ship.speed_kmh) if ship.speed_kmh is not None else None,
        "heading_deg": float(ship.heading_deg) if ship.heading_deg is not None else None,
        "route_progress_km": float(ship.route_progress_km),
        "deviation_km": float(ship.deviation_km) if ship.deviation_km is not None else None,
        "distance_travelled_km": float(ship.distance_travelled_km),
        "last_telemetry_at": ensure_utc(ship.last_telemetry_at).isoformat() if ship.last_telemetry_at else None,
        "telemetry_stale": ship.telemetry_stale,
        "signal_lost": ship.signal_lost,
        "last_event_at": ensure_utc(ship.last_event_at).isoformat() if ship.last_event_at else None,
        "last_shipment_seq": ship.last_shipment_seq,
        "last_event_hash": ship.last_event_hash,
        "delivered_at": ensure_utc(ship.delivered_at).isoformat() if ship.delivered_at else None,
        "sla_risk_pct": ship.sla_risk_pct if ship.sla_risk_pct is not None else health_info["sla_risk_pct"],
        "health_score": ship.health_score if ship.health_score is not None else health_info["health_score"],
        "health_band": ship.health_band if ship.health_band is not None else health_info["health_band"],
        "health_reasons": ship.health_reasons or health_info["health_reasons"],
        "why_late_summary": health_info["why_late_summary"],
        "recommended_action": health_info["recommended_action"],
        "carbon_estimate_kg": estimate_carbon_kg(float(ship.weight_kg), float(ship.planned_distance_km), ship.transport_mode),
    }
    if include_route and route:
        out["route_points"] = route.get("points", [])
    return out


def _serialize_event(ev: ShipmentEvent) -> dict[str, Any]:
    return {
        "id": str(ev.id),
        "seq": ev.seq,
        "shipment_id": str(ev.shipment_id),
        "shipment_seq": ev.shipment_seq,
        "event_type": ev.event_type,
        "channel": ev.channel,
        "occurred_at": ensure_utc(ev.occurred_at).isoformat(),
        "recorded_at": ensure_utc(ev.recorded_at).isoformat(),
        "lat": ev.lat,
        "lng": ev.lng,
        "location_name": ev.location_name,
        "status_after": ev.status_after,
        "is_late": ev.is_late,
        "source": ev.source,
        "actor_label": ev.actor_label,
        "idempotency_key": ev.idempotency_key,
        "payload": ev.payload,
        "prev_hash": ev.prev_hash,
        "event_hash": ev.event_hash,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_shipment(
    body: CreateShipmentRequest,
    user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if body.origin_id == body.destination_id:
        raise HTTPException(status_code=422, detail="Origin and destination must differ")

    origin = db.get(Location, body.origin_id)
    dest = db.get(Location, body.destination_id)
    if not origin or not dest:
        raise HTTPException(status_code=422, detail="Origin or destination location not found")

    skus = get_skus_config()
    if skus and body.product_sku not in skus:
        raise HTTPException(status_code=422, detail=f"Unknown product_sku '{body.product_sku}'")

    source = "SIMULATED" if body.sim_controlled else "MANUAL"
    ref_clock = clock_for(source, db)
    promised_at = ensure_utc(body.promised_at) if body.promised_at else ref_clock + timedelta(hours=body.promised_in_hours or 4.0)
    if promised_at <= ref_clock:
        raise HTTPException(status_code=422, detail="promised_at must be in the future of the shipment clock")

    vehicle_id = body.vehicle_id
    if vehicle_id is None:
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
        vehicle_id = idle.id if idle else None

    route = get_route(origin.code, dest.code)
    planned_km = float(route["distance_km"]) if route else 150.0
    tracking_code = _next_tracking_code(db)

    ship = Shipment(
        id=uuid4(),
        tracking_code=tracking_code,
        origin_id=origin.id,
        destination_id=dest.id,
        vehicle_id=vehicle_id,
        priority=body.priority,
        product_sku=body.product_sku,
        quantity_cases=body.quantity_cases,
        weight_kg=body.weight_kg,
        transport_mode="ROAD",
        route_key=route["key"] if route else None,
        promised_at=promised_at,
        planned_distance_km=planned_km,
        data_source=source,
        sim_controlled=body.sim_controlled,
        current_status="ORDER_PLACED",
        current_lat=origin.lat,
        current_lng=origin.lng,
        created_by=user.id,
    )
    db.add(ship)
    db.flush()

    ingest_event(
        db,
        shipment_id=ship.id,
        event_type="ORDER_PLACED",
        channel="OPERATOR",
        occurred_at=ref_clock,
        source=source,
        idempotency_key=f"genesis:{ship.id}",
        lat=origin.lat,
        lng=origin.lng,
        location_name=origin.name,
        location_id=origin.id,
        actor_id=user.id,
        actor_label=user.full_name,
        extra_payload={"sku": body.product_sku, "cases": body.quantity_cases, "priority": body.priority},
        publish=False,
        commit=True,
    )
    db.refresh(ship)
    serialized = _serialize_shipment(db, ship, include_route=True)
    broker.publish("shipment.created", {"shipment_id": serialized["id"], "tracking_code": serialized["tracking_code"]})
    return serialized


@router.get("")
def list_shipments(
    status_filter: str | None = Query(default=None, alias="status"),
    display_status: str | None = Query(default=None),
    health: str | None = Query(default=None),
    priority: str | None = Query(default=None),
    source: str | None = Query(default=None),
    driver: str | None = Query(default=None),
    sku: str | None = Query(default=None),
    origin: str | None = Query(default=None),
    destination: str | None = Query(default=None),
    q: str | None = Query(default=None),
    signal_lost: bool | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    stmt = select(Shipment).where(Shipment.archived_at.is_(None)).order_by(Shipment.created_at.desc())
    if status_filter:
        stmt = stmt.where(Shipment.current_status == status_filter)
    if health:
        stmt = stmt.where(Shipment.health_band == health)
    if priority:
        stmt = stmt.where(Shipment.priority == priority)
    if source:
        stmt = stmt.where(Shipment.data_source == source)
    if sku:
        stmt = stmt.where(Shipment.product_sku == sku)
    if signal_lost is not None:
        stmt = stmt.where(Shipment.signal_lost == signal_lost)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Shipment.tracking_code.ilike(like), Shipment.product_sku.ilike(like)))

    rows = list(db.scalars(stmt))
    items = [_serialize_shipment(db, s, include_route=True) for s in rows]

    if display_status:
        items = [i for i in items if i["display_status"] == display_status]
    if origin:
        items = [i for i in items if i["origin_code"] == origin]
    if destination:
        items = [i for i in items if i["destination_code"] == destination]
    if driver:
        items = [i for i in items if driver.lower() in (i["driver_name"] or "").lower()]

    total = len(items)
    start = (page - 1) * page_size
    return {"items": items[start : start + page_size], "total": total, "page": page, "page_size": page_size}


@router.get("/{shipment_id}")
def get_shipment(
    shipment_id: UUID,
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ship = db.get(Shipment, shipment_id)
    if not ship or ship.archived_at is not None:
        raise HTTPException(status_code=404, detail="Shipment not found")
    return _serialize_shipment(db, ship, include_route=True)


@router.get("/{shipment_id}/events")
def get_shipment_events(
    shipment_id: UUID,
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ship = db.get(Shipment, shipment_id)
    if not ship:
        raise HTTPException(status_code=404, detail="Shipment not found")
    events = list(
        db.scalars(
            select(ShipmentEvent)
            .where(ShipmentEvent.shipment_id == shipment_id)
            .order_by(ShipmentEvent.occurred_at.asc(), ShipmentEvent.shipment_seq.asc())
        )
    )
    return {"items": [_serialize_event(ev) for ev in events]}


@router.post("/{shipment_id}/events")
def post_shipment_event(
    shipment_id: UUID,
    body: PostEventRequest,
    response: Response,
    idempotency_key_hdr: str | None = Header(default=None, alias="Idempotency-Key"),
    principal: AuthPrincipal = Depends(get_ingest_principal),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    idem_key = idempotency_key_hdr or body.idempotency_key
    if not idem_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header or idempotency_key body field is required")

    try:
        ev, duplicate = ingest_event(
            db,
            shipment_id=shipment_id,
            event_type=body.event_type,
            channel=body.channel,
            occurred_at=body.occurred_at,
            source=principal.source,
            idempotency_key=idem_key,
            lat=body.lat,
            lng=body.lng,
            location_name=body.location_name,
            exception_type=body.exception_type,
            note=body.note,
            actor_id=principal.user.id if principal.user else None,
            actor_label=principal.actor_label,
        )
    except EventValidationError as exc:
        raise HTTPException(status_code=exc.http_status, detail=exc.detail) from exc

    response.status_code = status.HTTP_200_OK if duplicate else status.HTTP_201_CREATED
    return {"event": _serialize_event(ev), "duplicate": duplicate}


@router.get("/{shipment_id}/integrity")
def verify_integrity(
    shipment_id: UUID,
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ship = db.get(Shipment, shipment_id)
    if not ship:
        raise HTTPException(status_code=404, detail="Shipment not found")
    result = verify_shipment_chain(db, shipment_id)
    return {
        **result,
        "checked_at": result["checked_at"].isoformat(),
    }
