from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Alert, RejectedEvent, Shipment, User
from app.security import get_current_user, require_role
from app.services.clock import clock_for, ensure_utc

router = APIRouter(tags=["alerts"])


@router.get("/alerts")
def list_alerts(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = list(
        db.execute(
            select(Alert, Shipment.tracking_code)
            .join(Shipment, Shipment.id == Alert.shipment_id)
            .where(Shipment.archived_at.is_(None))
            .order_by(Alert.opened_at.desc())
        )
    )
    return [
        {
            "id": str(a.id),
            "shipment_id": str(a.shipment_id),
            "tracking_code": tracking_code,
            "alert_type": a.alert_type,
            "severity": a.severity,
            "status": a.status,
            "title": a.title,
            "explanation": a.explanation,
            "evidence": a.evidence,
            "opened_at": ensure_utc(a.opened_at).isoformat(),
            "acknowledged_at": ensure_utc(a.acknowledged_at).isoformat() if a.acknowledged_at else None,
            "resolved_at": ensure_utc(a.resolved_at).isoformat() if a.resolved_at else None,
            "resolution": a.resolution,
        }
        for a, tracking_code in rows
    ]


@router.post("/alerts/{alert_id}/ack")
def ack_alert(
    alert_id: UUID,
    user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    alert = db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    ship = db.get(Shipment, alert.shipment_id)
    if alert.status == "OPEN":
        alert.status = "ACKNOWLEDGED"
        alert.acknowledged_by = user.id
        alert.acknowledged_at = clock_for(ship.data_source if ship else "MANUAL", db)
        db.commit()
    return {"status": alert.status}


@router.post("/alerts/{alert_id}/resolve")
def resolve_alert(
    alert_id: UUID,
    _user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    alert = db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found")
    ship = db.get(Shipment, alert.shipment_id)
    if alert.status != "RESOLVED":
        alert.status = "RESOLVED"
        alert.resolution = "MANUAL"
        alert.resolved_at = clock_for(ship.data_source if ship else "MANUAL", db)
        db.commit()
    return {"status": alert.status}


@router.get("/quality/rejections")
def list_rejections(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = list(db.scalars(select(RejectedEvent).order_by(RejectedEvent.received_at.desc()).limit(100)))
    out: list[dict[str, Any]] = []
    for r in rows:
        ship = db.get(Shipment, r.shipment_id) if r.shipment_id else None
        out.append(
            {
                "id": str(r.id),
                "shipment_id": str(r.shipment_id) if r.shipment_id else None,
                "tracking_code": ship.tracking_code if ship else None,
                "attempted_event_type": r.attempted_event_type,
                "attempted_payload": r.attempted_payload,
                "reason_code": r.reason_code,
                "reason_detail": r.reason_detail,
                "source": r.source,
                "received_at": ensure_utc(r.received_at).isoformat() if r.received_at else datetime.now(timezone.utc).isoformat(),
            }
        )
    return out
