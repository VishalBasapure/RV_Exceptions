from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Shipment, User, Vehicle
from app.security import get_current_user

router = APIRouter(prefix="/vehicles", tags=["vehicles"])


@router.get("")
def list_vehicles(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    vehicles = list(db.scalars(select(Vehicle).order_by(Vehicle.truck_code.asc())))
    active_ships = list(
        db.scalars(
            select(Shipment).where(
                Shipment.archived_at.is_(None),
                Shipment.current_status.notin_(["DELIVERED", "CANCELLED"]),
            )
        )
    )
    by_vehicle = {s.vehicle_id: s for s in active_ships if s.vehicle_id}
    return [
        {
            "id": str(v.id),
            "truck_code": v.truck_code,
            "driver_name": v.driver_name,
            "current_shipment_id": str(by_vehicle[v.id].id) if v.id in by_vehicle else None,
            "current_tracking_code": by_vehicle[v.id].tracking_code if v.id in by_vehicle else None,
        }
        for v in vehicles
    ]
