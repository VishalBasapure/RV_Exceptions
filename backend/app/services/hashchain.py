from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Shipment, ShipmentEvent


def format_utc_canonical(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def normalize_coord(val: float | None) -> str | None:
    if val is None:
        return None
    return f"{round(float(val), 6):.6f}"


def normalize_json_value(val: Any) -> Any:
    if isinstance(val, dict):
        return {str(k): normalize_json_value(v) for k, v in val.items()}
    if isinstance(val, list):
        return [normalize_json_value(v) for v in val]
    if isinstance(val, float):
        return round(val, 6)
    return val


def compute_event_hash(
    prev_hash: str,
    *,
    shipment_id: UUID | str,
    shipment_seq: int,
    event_type: str,
    channel: str,
    occurred_at: datetime,
    status_after: str,
    is_late: bool,
    source: str,
    idempotency_key: str,
    lat: float | None,
    lng: float | None,
    payload: dict[str, Any],
) -> str:
    canonical_obj = {
        "shipment_id": str(shipment_id).lower(),
        "shipment_seq": int(shipment_seq),
        "event_type": event_type,
        "channel": channel,
        "occurred_at": format_utc_canonical(occurred_at),
        "status_after": status_after,
        "is_late": bool(is_late),
        "source": source,
        "idempotency_key": idempotency_key,
        "lat": normalize_coord(lat),
        "lng": normalize_coord(lng),
        "payload": normalize_json_value(payload or {}),
    }
    canonical_json = json.dumps(canonical_obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    digest_input = f"{prev_hash}|{canonical_json}".encode("utf-8")
    return hashlib.sha256(digest_input).hexdigest()


def verify_shipment_chain(db: Session, shipment_id: UUID) -> dict[str, Any]:
    events = list(
        db.scalars(
            select(ShipmentEvent)
            .where(ShipmentEvent.shipment_id == shipment_id)
            .order_by(ShipmentEvent.shipment_seq.asc())
        )
    )
    prev = "GENESIS"
    first_broken_seq: int | None = None
    for ev in events:
        expected = compute_event_hash(
            prev,
            shipment_id=ev.shipment_id,
            shipment_seq=ev.shipment_seq,
            event_type=ev.event_type,
            channel=ev.channel,
            occurred_at=ev.occurred_at,
            status_after=ev.status_after,
            is_late=ev.is_late,
            source=ev.source,
            idempotency_key=ev.idempotency_key,
            lat=ev.lat,
            lng=ev.lng,
            payload=ev.payload,
        )
        if ev.prev_hash != prev or ev.event_hash != expected:
            first_broken_seq = ev.shipment_seq
            break
        prev = ev.event_hash

    return {
        "shipment_id": str(shipment_id),
        "valid": first_broken_seq is None,
        "checked_events": len(events),
        "first_broken_seq": first_broken_seq,
        "last_event_hash": events[-1].event_hash if events else None,
        "checked_at": datetime.now(timezone.utc),
    }


def rebuild_projection(db: Session, shipment_id: UUID) -> dict[str, Any]:
    """Recompute events-derived projection fields purely from immutable shipment_events."""
    events = list(
        db.scalars(
            select(ShipmentEvent)
            .where(ShipmentEvent.shipment_id == shipment_id)
            .order_by(ShipmentEvent.shipment_seq.asc())
        )
    )
    if not events:
        ship = db.get(Shipment, shipment_id)
        return {
            "current_status": ship.current_status if ship else "ORDER_PLACED",
            "last_shipment_seq": 0,
            "last_event_hash": None,
            "last_event_at": None,
            "delivered_at": None,
        }

    delivered_at = None
    for ev in events:
        if ev.status_after == "DELIVERED" and delivered_at is None:
            delivered_at = ev.occurred_at

    last = events[-1]
    return {
        "current_status": last.status_after,
        "last_shipment_seq": last.shipment_seq,
        "last_event_hash": last.event_hash,
        "last_event_at": last.occurred_at,
        "delivered_at": delivered_at,
    }
