import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    JSON,
    Numeric,
    SmallInteger,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


JSONType = JSON().with_variant(JSONB(), "postgresql")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Location(Base):
    __tablename__ = "locations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    kind: Mapped[str] = mapped_column(Text, nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("kind IN ('WAREHOUSE','HUB','BRANCH','SUPPLIER_SITE')", name="ck_locations_kind"),
        CheckConstraint("lat BETWEEN -90 AND 90", name="ck_locations_lat"),
        CheckConstraint("lng BETWEEN -180 AND 180", name="ck_locations_lng"),
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    firebase_uid: Mapped[str | None] = mapped_column(Text, unique=True, nullable=True)
    email: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    full_name: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(Text, nullable=False)
    branch_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (CheckConstraint("role IN ('ADMIN','OPERATOR','VIEWER')", name="ck_users_role"),)


class Supplier(Base):
    __tablename__ = "suppliers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class Vehicle(Base):
    __tablename__ = "vehicles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    truck_code: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    driver_name: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class SimState(Base):
    __tablename__ = "sim_state"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    sim_now: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    base_warp: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    speed: Mapped[float] = mapped_column(Numeric(4, 2), default=1.0, nullable=False)
    running: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("id = 1", name="ck_sim_state_singleton"),
        CheckConstraint("base_warp > 0", name="ck_sim_state_warp"),
        CheckConstraint("speed > 0", name="ck_sim_state_speed"),
    )


class Shipment(Base):
    __tablename__ = "shipments"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tracking_code: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    origin_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=False)
    destination_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=False)
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("suppliers.id"), nullable=True)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("vehicles.id"), nullable=True)
    priority: Mapped[str] = mapped_column(Text, default="STANDARD", nullable=False)
    product_sku: Mapped[str] = mapped_column(Text, nullable=False)
    quantity_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    weight_kg: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    transport_mode: Mapped[str] = mapped_column(Text, default="ROAD", nullable=False)
    route_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    promised_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    planned_distance_km: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    expected_ping_seconds: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    data_source: Mapped[str] = mapped_column(Text, nullable=False)
    sim_controlled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    current_status: Mapped[str] = mapped_column(Text, default="ORDER_PLACED", nullable=False)
    resume_status: Mapped[str | None] = mapped_column(Text, nullable=True)
    exception_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    current_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    current_lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    speed_kmh: Mapped[float | None] = mapped_column(Numeric(6, 2), nullable=True)
    heading_deg: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    route_progress_km: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    deviation_km: Mapped[float | None] = mapped_column(Numeric(8, 3), nullable=True)
    distance_travelled_km: Mapped[float] = mapped_column(Numeric(10, 2), default=0, nullable=False)
    last_telemetry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    telemetry_stale: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    signal_lost: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_event_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_shipment_seq: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_event_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sla_risk_pct: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    health_score: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    health_band: Mapped[str | None] = mapped_column(Text, nullable=True)
    health_reasons: Mapped[list[dict[str, Any]]] = mapped_column(JSONType, default=list, nullable=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("priority IN ('STANDARD','RUSH','CRITICAL')", name="ck_ship_priority"),
        CheckConstraint("quantity_cases > 0", name="ck_ship_cases"),
        CheckConstraint("weight_kg > 0", name="ck_ship_weight"),
        CheckConstraint("transport_mode IN ('ROAD','RAIL','AIR','SEA')", name="ck_ship_mode"),
        CheckConstraint("expected_ping_seconds > 0", name="ck_ship_ping"),
        CheckConstraint("data_source IN ('SIMULATED','MANUAL','DEVICE','API')", name="ck_ship_source"),
        CheckConstraint(
            "current_status IN ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')",
            name="ck_ship_status",
        ),
        CheckConstraint(
            "resume_status IS NULL OR resume_status IN ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY')",
            name="ck_ship_resume_status",
        ),
        CheckConstraint(
            "exception_type IS NULL OR exception_type IN ('DELAY','BREAKDOWN','WEATHER','WAREHOUSE_ISSUE','OTHER')",
            name="ck_ship_exception_type",
        ),
        CheckConstraint("sla_risk_pct IS NULL OR sla_risk_pct BETWEEN 0 AND 100", name="ck_ship_sla"),
        CheckConstraint("health_score IS NULL OR health_score BETWEEN 0 AND 100", name="ck_ship_health"),
        CheckConstraint("health_band IS NULL OR health_band IN ('HEALTHY','WATCH','AT_RISK')", name="ck_ship_band"),
        CheckConstraint("origin_id <> destination_id", name="ck_ship_origin_dest"),
        Index("ix_ship_status", "current_status", postgresql_where=text("archived_at IS NULL")),
        Index("ix_ship_health", "health_band", postgresql_where=text("archived_at IS NULL")),
        Index("ix_ship_priority", "priority", postgresql_where=text("archived_at IS NULL")),
        Index("ix_ship_vehicle", "vehicle_id", postgresql_where=text("archived_at IS NULL")),
        Index("ix_ship_source", "data_source", "archived_at"),
        Index(
            "ix_ship_active",
            "last_telemetry_at",
            postgresql_where=text("current_status NOT IN ('DELIVERED','CANCELLED') AND archived_at IS NULL"),
        ),
    )


class ShipmentEvent(Base):
    __tablename__ = "shipment_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    seq: Mapped[int] = mapped_column(BigInteger, Identity(always=True), unique=True, nullable=False)
    shipment_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("shipments.id"), nullable=False)
    shipment_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    channel: Mapped[str] = mapped_column(Text, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    location_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    location_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=True)
    status_after: Mapped[str] = mapped_column(Text, nullable=False)
    is_late: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id"), nullable=True)
    actor_label: Mapped[str | None] = mapped_column(Text, nullable=True)
    idempotency_key: Mapped[str] = mapped_column(Text, nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    prev_hash: Mapped[str] = mapped_column(Text, nullable=False)
    event_hash: Mapped[str] = mapped_column(Text, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "event_type IN ('ORDER_PLACED','PACKED','DISPATCHED','GPS_MILESTONE','ARRIVED_AT_HUB','DEPARTED_HUB','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION_RAISED','EXCEPTION_RESOLVED','CANCELLED','NOTE')",
            name="ck_events_type",
        ),
        CheckConstraint(
            "channel IN ('WAREHOUSE_SCAN','GPS_TELEMETRY','OPERATOR','INCIDENT_REPORT','SYSTEM')",
            name="ck_events_channel",
        ),
        CheckConstraint(
            "status_after IN ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')",
            name="ck_events_status_after",
        ),
        CheckConstraint("source IN ('SIMULATED','MANUAL','DEVICE','API')", name="ck_events_source"),
        UniqueConstraint("shipment_id", "shipment_seq", name="uq_events_ship_seq"),
        UniqueConstraint("shipment_id", "idempotency_key", name="uq_events_ship_idem"),
        Index("ix_events_ship_time", "shipment_id", "occurred_at"),
    )


class TelemetryPoint(Base):
    __tablename__ = "telemetry_points"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        Identity(always=True),
        primary_key=True,
        autoincrement=True,
    )
    shipment_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("shipments.id"), nullable=False)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("vehicles.id"), nullable=False)
    device_seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    speed_kmh: Mapped[float | None] = mapped_column(Numeric(6, 2), nullable=True)
    heading_deg: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    route_progress_km: Mapped[float | None] = mapped_column(Numeric(10, 2), nullable=True)
    deviation_km: Mapped[float | None] = mapped_column(Numeric(8, 3), nullable=True)
    humidity_pct: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    temp_c: Mapped[float | None] = mapped_column(Numeric(5, 2), nullable=True)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    is_replayed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (
        CheckConstraint("source IN ('SIMULATED','MANUAL','DEVICE','API')", name="ck_tele_source"),
        UniqueConstraint("shipment_id", "vehicle_id", "device_seq", name="uq_tele_ship_veh_seq"),
        Index("ix_tele_ship_time", "shipment_id", text("recorded_at DESC")),
        Index("ix_tele_received", "received_at"),
    )


class RejectedEvent(Base):
    __tablename__ = "rejected_events"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("shipments.id"), nullable=True)
    attempted_event_type: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempted_payload: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    reason_code: Mapped[str] = mapped_column(Text, nullable=False)
    reason_detail: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("source IN ('SIMULATED','MANUAL','DEVICE','API')", name="ck_rejected_source"),
        Index("ix_rejected_ship_time", "shipment_id", text("received_at DESC")),
    )


class Alert(Base):
    __tablename__ = "alerts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    shipment_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("shipments.id"), nullable=False)
    alert_type: Mapped[str] = mapped_column(Text, nullable=False)
    severity: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, default="OPEN", nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    explanation: Mapped[str] = mapped_column(Text, nullable=False)
    evidence: Mapped[dict[str, Any]] = mapped_column(JSONType, default=dict, nullable=False)
    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id"), nullable=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolution: Mapped[str | None] = mapped_column(Text, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "alert_type IN ('DELAY_RISK','DELAYED','SIGNAL_LOST','EXCEPTION_OPEN','IDLE','ROUTE_DEVIATION','HUMIDITY','DATA_QUALITY')",
            name="ck_alerts_type",
        ),
        CheckConstraint("severity IN ('INFO','WARNING','CRITICAL')", name="ck_alerts_severity"),
        CheckConstraint("status IN ('OPEN','ACKNOWLEDGED','RESOLVED')", name="ck_alerts_status"),
        CheckConstraint("resolution IS NULL OR resolution IN ('AUTO','MANUAL')", name="ck_alerts_resolution"),
        Index("ux_alert_open", "shipment_id", "alert_type", unique=True, postgresql_where=text("status <> 'RESOLVED'")),
        Index("ix_alerts_status_sev", "status", "severity", text("opened_at DESC")),
    )


class InventoryLevel(Base):
    __tablename__ = "inventory_levels"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=False)
    product_sku: Mapped[str] = mapped_column(Text, nullable=False)
    on_hand_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    reserved_cases: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    daily_demand_cases: Mapped[float] = mapped_column(Numeric(8, 2), nullable=False)
    demand_std_cases: Mapped[float] = mapped_column(Numeric(8, 2), default=2.0, nullable=False)
    reorder_point_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    safety_stock_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    target_stock_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    lead_time_hours: Mapped[float] = mapped_column(Numeric(6, 2), default=24.0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("on_hand_cases >= 0", name="ck_inv_on_hand"),
        CheckConstraint("reserved_cases >= 0", name="ck_inv_reserved"),
        CheckConstraint("daily_demand_cases > 0", name="ck_inv_demand"),
        CheckConstraint("demand_std_cases >= 0", name="ck_inv_demand_std"),
        CheckConstraint("target_stock_cases > 0", name="ck_inv_target"),
        CheckConstraint("lead_time_hours > 0", name="ck_inv_lead"),
        UniqueConstraint("location_id", "product_sku", name="uq_inv_loc_sku"),
        Index("ix_inv_loc", "location_id"),
    )


class RestockOrder(Base):
    __tablename__ = "restock_orders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    location_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=False)
    source_location_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("locations.id"), nullable=False)
    product_sku: Mapped[str] = mapped_column(Text, nullable=False)
    recommended_cases: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(Text, default="PENDING", nullable=False)
    shipment_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("shipments.id"), nullable=True)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("recommended_cases > 0", name="ck_restock_cases"),
        CheckConstraint("status IN ('PENDING','APPROVED','DISPATCHED','DISMISSED')", name="ck_restock_status"),
        Index("ix_restock_status", "status", text("created_at DESC")),
    )
