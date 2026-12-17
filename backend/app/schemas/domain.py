from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    email: str
    password: str


class UserOut(BaseModel):
    id: UUID
    email: str
    full_name: str
    role: str
    branch_id: UUID | None = None


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class CreateShipmentRequest(BaseModel):
    origin_id: UUID
    destination_id: UUID
    product_sku: str
    quantity_cases: int = Field(gt=0, le=50000)
    weight_kg: float = Field(gt=0)
    priority: Literal["STANDARD", "RUSH", "CRITICAL"] = "STANDARD"
    promised_at: datetime | None = None
    promised_in_hours: float | None = Field(default=4.0, gt=0)
    sim_controlled: bool = True
    vehicle_id: UUID | None = None


class PostEventRequest(BaseModel):
    event_type: Literal[
        "ORDER_PLACED",
        "PACKED",
        "DISPATCHED",
        "GPS_MILESTONE",
        "ARRIVED_AT_HUB",
        "DEPARTED_HUB",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "EXCEPTION_RAISED",
        "EXCEPTION_RESOLVED",
        "CANCELLED",
        "NOTE",
    ]
    channel: Literal["WAREHOUSE_SCAN", "GPS_TELEMETRY", "OPERATOR", "INCIDENT_REPORT", "SYSTEM"] = "OPERATOR"
    occurred_at: datetime
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    location_name: str | None = None
    exception_type: Literal["DELAY", "BREAKDOWN", "WEATHER", "WAREHOUSE_ISSUE", "OTHER"] | None = None
    note: str | None = None
    idempotency_key: str | None = None


class TelemetryPointIn(BaseModel):
    vehicle_code: str
    device_seq: int = Field(ge=0)
    recorded_at: datetime
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speed_kmh: float | None = Field(default=None, ge=0, le=300)
    heading_deg: float | None = Field(default=None, ge=0, le=360)
    humidity_pct: float | None = None
    temp_c: float | None = None
    buffered: bool = False


class TelemetryBatchIn(BaseModel):
    points: list[TelemetryPointIn] = Field(min_length=1, max_length=500)


class ExecuteRestockRequest(BaseModel):
    location_id: UUID
    product_sku: str
    cases: int = Field(gt=0, le=10000)
    priority: Literal["STANDARD", "RUSH", "CRITICAL"] = "RUSH"
    source_location_id: UUID | None = None


class ConsumeStockRequest(BaseModel):
    location_id: UUID
    product_sku: str
    cases: int = Field(gt=0, le=5000)
