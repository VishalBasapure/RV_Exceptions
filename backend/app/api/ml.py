"""Stateless + DB-aware ML & Supply Chain Optimizer API (Checkpoint 4).

Designed to work seamlessly across BOTH:
- Supabase / Multi-Tenant SaaS frontend mode (stateless JSON payloads)
- FastAPI Postgres/SQLite mode (DB lookup fallback)
"""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.ml import get_model_metrics, predict_eta_and_risk, train_and_save_models
from app.models import Location, Shipment
from app.services.optimizer import build_smart_warehouse_plan, recommend_routes
from app.services.routes import get_route_by_key

router = APIRouter(prefix="/ml", tags=["ml-optimizer"])


class EtaPredictionRequest(BaseModel):
    shipment_id: str | None = None
    planned_distance_km: float | None = Field(default=None, ge=0.1, le=10000.0)
    remaining_km: float | None = Field(default=None, ge=0.0, le=10000.0)
    route_progress_km: float = Field(default=0.0, ge=0.0)
    weight_kg: float = Field(default=950.0, ge=1.0, le=100000.0)
    quantity_cases: int = Field(default=90, ge=1, le=50000)
    priority: str = "STANDARD"
    transport_mode: str = "ROAD"
    corridor_label: str | None = None
    route_type: str | None = None
    current_speed_kmh: float | None = None
    deviation_km: float = 0.0
    signal_lost: bool = False
    exception_type: str | None = None
    hour_of_day: int | None = Field(default=None, ge=0, le=23)
    is_weekend: bool | None = None
    traffic_level: str | None = None
    weather: str = "CLEAR"


class NodeInput(BaseModel):
    id: str | None = None
    code: str
    name: str
    kind: str = "WAREHOUSE"
    lat: float
    lng: float


class RouteOptimizeRequest(BaseModel):
    origin_code: str = "BLR"
    destination_code: str = "MNG"
    origin_coords: dict[str, Any] | None = None
    destination_coords: dict[str, Any] | None = None
    custom_nodes: list[NodeInput] = Field(default_factory=list)
    failed_nodes: list[str] = Field(default_factory=list)
    blocked_corridors: list[str] = Field(default_factory=list)
    weight_kg: float = Field(default=950.0, ge=1.0, le=100000.0)
    quantity_cases: int = Field(default=90, ge=1, le=50000)
    priority: str = "STANDARD"
    transport_mode: str = "ROAD"
    hour_of_day: int | None = Field(default=None, ge=0, le=23)
    traffic_level: str | None = None
    weather: str = "CLEAR"
    k_paths: int = Field(default=3, ge=1, le=5)


class SmartWarehouseRequest(BaseModel):
    inventory_items: list[dict[str, Any]] | None = None
    warehouses: list[NodeInput] = Field(default_factory=list)
    failed_nodes: list[str] = Field(default_factory=list)
    traffic_level: str | None = None
    weather: str = "CLEAR"


@router.get("/metrics")
def ml_metrics() -> dict[str, Any]:
    return get_model_metrics()


@router.post("/retrain")
def ml_retrain() -> dict[str, Any]:
    return train_and_save_models()


@router.post("/eta")
def ml_predict_eta(body: EtaPredictionRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    if body.planned_distance_km is None and body.shipment_id:
        ship: Shipment | None = None
        try:
            ship = db.get(Shipment, UUID(body.shipment_id))
        except ValueError:
            ship = db.scalar(select(Shipment).where(Shipment.tracking_code == body.shipment_id.upper()))
        if not ship:
            raise HTTPException(status_code=404, detail="Shipment not found")
        route = get_route_by_key(ship.route_key)
        return predict_eta_and_risk(
            planned_distance_km=float(ship.planned_distance_km),
            route_progress_km=float(ship.route_progress_km),
            weight_kg=float(ship.weight_kg),
            quantity_cases=int(ship.quantity_cases),
            priority=ship.priority,
            transport_mode=ship.transport_mode,
            corridor_label=route.get("corridor_label") if route else body.corridor_label,
            current_speed_kmh=float(ship.speed_kmh) if ship.speed_kmh is not None else None,
            deviation_km=float(ship.deviation_km) if ship.deviation_km is not None else 0.0,
            signal_lost=bool(ship.signal_lost),
            exception_type=ship.exception_type,
            hour_of_day=body.hour_of_day,
            is_weekend=body.is_weekend,
            traffic_level=body.traffic_level,
            weather=body.weather,
        )

    if body.planned_distance_km is None:
        raise HTTPException(status_code=422, detail="Either planned_distance_km or shipment_id is required")

    return predict_eta_and_risk(
        planned_distance_km=body.planned_distance_km,
        remaining_km=body.remaining_km,
        route_progress_km=body.route_progress_km,
        weight_kg=body.weight_kg,
        quantity_cases=body.quantity_cases,
        priority=body.priority,
        transport_mode=body.transport_mode,
        route_type=body.route_type,
        corridor_label=body.corridor_label,
        current_speed_kmh=body.current_speed_kmh,
        deviation_km=body.deviation_km,
        signal_lost=body.signal_lost,
        exception_type=body.exception_type,
        hour_of_day=body.hour_of_day,
        is_weekend=body.is_weekend,
        traffic_level=body.traffic_level,
        weather=body.weather,
    )


@router.post("/routes")
def ml_recommend_routes(body: RouteOptimizeRequest) -> dict[str, Any]:
    try:
        return recommend_routes(
            origin_code=body.origin_code,
            destination_code=body.destination_code,
            origin_coords=body.origin_coords,
            destination_coords=body.destination_coords,
            custom_nodes=[n.model_dump() for n in body.custom_nodes],
            failed_nodes=body.failed_nodes,
            blocked_corridors=body.blocked_corridors,
            weight_kg=body.weight_kg,
            quantity_cases=body.quantity_cases,
            priority=body.priority,
            transport_mode=body.transport_mode,
            hour_of_day=body.hour_of_day,
            traffic_level=body.traffic_level,
            weather=body.weather,
            k_paths=body.k_paths,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/smart-warehouse")
def ml_smart_warehouse(body: SmartWarehouseRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    # If caller didn't pass inventory_items, try reading from DB cleanly; if DB isn't reachable, return empty plan.
    use_db: Session | None = None
    if body.inventory_items is None:
        try:
            db.scalar(select(Location).limit(1))
            use_db = db
        except Exception:
            use_db = None

    return build_smart_warehouse_plan(
        db=use_db,
        inventory_items=body.inventory_items,
        warehouses=[w.model_dump() for w in body.warehouses],
        failed_nodes=body.failed_nodes,
        traffic_level=body.traffic_level,
        weather=body.weather,
    )
