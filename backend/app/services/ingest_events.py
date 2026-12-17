from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import RejectedEvent, Shipment, ShipmentEvent
from .broker import broker
from .clock import clock_for, ensure_utc
from .hashchain import compute_event_hash
from .state_machine import TransitionError, resolve_next_status


class EventValidationError(Exception):
    def __init__(self, reason_code: str, detail: str, http_status: int = 422) -> None:
        super().__init__(detail)
        self.reason_code = reason_code
        self.detail = detail
        self.http_status = http_status


def _lock_shipment(db: Session, shipment_id: UUID) -> Shipment | None:
    stmt = select(Shipment).where(Shipment.id == shipment_id)
    if db.bind and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    return db.scalar(stmt)


def _record_rejection(
    db: Session,
    *,
    shipment_id: UUID | None,
    event_type: str | None,
    payload: dict[str, Any],
    reason_code: str,
    detail: str,
    source: str,
) -> None:
    db.add(
        RejectedEvent(
            shipment_id=shipment_id,
            attempted_event_type=event_type,
            attempted_payload=payload,
            reason_code=reason_code,
            reason_detail=detail,
            source=source,
        )
    )
    db.commit()


def ingest_event(
    db: Session,
    *,
    shipment_id: UUID,
    event_type: str,
    channel: str,
    occurred_at: datetime,
    source: str,
    idempotency_key: str,
    lat: float | None = None,
    lng: float | None = None,
    location_name: str | None = None,
    location_id: UUID | None = None,
    exception_type: str | None = None,
    note: str | None = None,
    actor_id: UUID | None = None,
    actor_label: str | None = None,
    extra_payload: dict[str, Any] | None = None,
    publish: bool = True,
    commit: bool = True,
) -> tuple[ShipmentEvent, bool]:
    """Ingest one immutable, hash-chained audit event with row locking and idempotency."""
    ship = _lock_shipment(db, shipment_id)
    if ship is None:
        raise EventValidationError("NOT_FOUND", "Shipment not found", http_status=404)

    existing = db.scalar(
        select(ShipmentEvent).where(
            ShipmentEvent.shipment_id == shipment_id,
            ShipmentEvent.idempotency_key == idempotency_key,
        )
    )
    if existing is not None:
        return existing, True

    occurred_utc = ensure_utc(occurred_at).replace(microsecond=(ensure_utc(occurred_at).microsecond))
    ref_clock = clock_for(source if source == "SIMULATED" else ship.data_source, db)
    attempted = {
        "event_type": event_type,
        "channel": channel,
        "occurred_at": occurred_utc.isoformat(),
        "exception_type": exception_type,
        "note": note,
    }

    if occurred_utc > ref_clock + timedelta(minutes=5):
        detail = f"occurred_at {occurred_utc.isoformat()} is >5 min ahead of {ship.data_source} clock"
        _record_rejection(
            db,
            shipment_id=shipment_id,
            event_type=event_type,
            payload=attempted,
            reason_code="FUTURE_TIMESTAMP",
            detail=detail,
            source=source,
        )
        raise EventValidationError("FUTURE_TIMESTAMP", detail, http_status=422)

    is_late = bool(ship.last_event_at and occurred_utc < ensure_utc(ship.last_event_at))

    try:
        if ship.last_shipment_seq == 0 and event_type == "ORDER_PLACED":
            next_status = "ORDER_PLACED"
        else:
            next_status = resolve_next_status(
                current_status=ship.current_status,
                resume_status=ship.resume_status,
                event_type=event_type,
                is_late=is_late,
            )
    except TransitionError as exc:
        _record_rejection(
            db,
            shipment_id=shipment_id,
            event_type=event_type,
            payload=attempted,
            reason_code=exc.reason_code,
            detail=exc.detail,
            source=source,
        )
        raise EventValidationError(exc.reason_code, exc.detail, http_status=exc.http_status) from exc

    payload: dict[str, Any] = dict(extra_payload or {})
    if exception_type:
        payload["exception_type"] = exception_type
    if note:
        payload["note"] = note

    next_seq = ship.last_shipment_seq + 1
    prev_hash = ship.last_event_hash or "GENESIS"
    rounded_lat = round(float(lat), 6) if lat is not None else None
    rounded_lng = round(float(lng), 6) if lng is not None else None

    event_hash = compute_event_hash(
        prev_hash,
        shipment_id=ship.id,
        shipment_seq=next_seq,
        event_type=event_type,
        channel=channel,
        occurred_at=occurred_utc,
        status_after=next_status,
        is_late=is_late,
        source=source,
        idempotency_key=idempotency_key,
        lat=rounded_lat,
        lng=rounded_lng,
        payload=payload,
    )

    ev_kwargs: dict[str, Any] = {}
    if db.bind and db.bind.dialect.name != "postgresql":
        max_seq = db.scalar(select(func.coalesce(func.max(ShipmentEvent.seq), 0))) or 0
        ev_kwargs["seq"] = int(max_seq) + 1

    ev = ShipmentEvent(
        **ev_kwargs,
        shipment_id=ship.id,
        shipment_seq=next_seq,
        event_type=event_type,
        channel=channel,
        occurred_at=occurred_utc,
        recorded_at=datetime.now(timezone.utc),
        lat=rounded_lat,
        lng=rounded_lng,
        location_name=location_name,
        location_id=location_id,
        status_after=next_status,
        is_late=is_late,
        source=source,
        actor_id=actor_id,
        actor_label=actor_label,
        idempotency_key=idempotency_key,
        payload=payload,
        prev_hash=prev_hash,
        event_hash=event_hash,
    )
    db.add(ev)

    if event_type == "EXCEPTION_RAISED" and not is_late:
        ship.resume_status = ship.current_status
        ship.exception_type = exception_type or "OTHER"
    elif event_type == "EXCEPTION_RESOLVED" and not is_late:
        ship.resume_status = None
        ship.exception_type = None

    ship.current_status = next_status
    ship.last_shipment_seq = next_seq
    ship.last_event_hash = event_hash
    if not is_late:
        ship.last_event_at = occurred_utc
    if next_status == "DELIVERED" and ship.delivered_at is None:
        ship.delivered_at = occurred_utc
    ship.updated_at = datetime.now(timezone.utc)

    if commit:
        db.commit()
        db.refresh(ev)
    else:
        db.flush()

    if publish:
        broker.publish(
            "shipment.updated",
            {
                "shipment_id": str(ship.id),
                "tracking_code": ship.tracking_code,
                "current_status": ship.current_status,
                "event_type": ev.event_type,
                "shipment_seq": ev.shipment_seq,
            },
        )
    return ev, False
