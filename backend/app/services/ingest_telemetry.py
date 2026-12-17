from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Shipment, TelemetryPoint, Vehicle
from .broker import broker
from .clock import clock_for, ensure_utc
from .geo import bearing_deg, haversine_km, snap_to_route
from .ingest_events import EventValidationError, ingest_event
from .routes import get_route_by_key


def ingest_telemetry_batch(
    db: Session,
    *,
    points: list[dict[str, Any]],
    source: str,
) -> dict[str, int]:
    """Ingest up to 500 telemetry points with row locking, dedupe, replay handling, and milestone events."""
    if len(points) > 500:
        raise EventValidationError("VALIDATION", "Batch cannot exceed 500 telemetry points", http_status=422)

    accepted = 0
    duplicates = 0
    replayed = 0
    rejected = 0

    # Group by vehicle_code and process chronologically so dead-zone batches advance cleanly
    by_vehicle: dict[str, list[dict[str, Any]]] = {}
    for pt in points:
        by_vehicle.setdefault(str(pt["vehicle_code"]), []).append(pt)

    for vehicle_code, veh_points in by_vehicle.items():
        veh = db.scalar(select(Vehicle).where(Vehicle.truck_code == vehicle_code))
        if veh is None:
            rejected += len(veh_points)
            continue

        stmt = (
            select(Shipment)
            .where(
                Shipment.vehicle_id == veh.id,
                Shipment.archived_at.is_(None),
                Shipment.current_status.notin_(["DELIVERED", "CANCELLED"]),
            )
            .order_by(Shipment.created_at.desc())
        )
        if db.bind and db.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update()

        ship = db.scalar(stmt)
        if ship is None:
            rejected += len(veh_points)
            continue

        veh_points_sorted = sorted(veh_points, key=lambda p: ensure_utc(p["recorded_at"]))
        route = get_route_by_key(ship.route_key)
        route_pts = route.get("points", []) if route else []
        ref_clock = clock_for(source if source == "SIMULATED" else ship.data_source, db)

        for pt in veh_points_sorted:
            device_seq = int(pt["device_seq"])
            dup = db.scalar(
                select(TelemetryPoint.id).where(
                    TelemetryPoint.shipment_id == ship.id,
                    TelemetryPoint.vehicle_id == veh.id,
                    TelemetryPoint.device_seq == device_seq,
                )
            )
            if dup is not None:
                duplicates += 1
                continue

            recorded_utc = ensure_utc(pt["recorded_at"])
            if recorded_utc > ref_clock + timedelta(minutes=5):
                rejected += 1
                continue

            lat = round(float(pt["lat"]), 6)
            lng = round(float(pt["lng"]), 6)
            speed_kmh = float(pt["speed_kmh"]) if pt.get("speed_kmh") is not None else None
            heading_deg = float(pt["heading_deg"]) if pt.get("heading_deg") is not None else None
            is_buffered = bool(pt.get("buffered", False))

            is_stale_ooo = bool(ship.last_telemetry_at and recorded_utc <= ensure_utc(ship.last_telemetry_at))
            is_replayed = is_stale_ooo or is_buffered

            progress_km, deviation_km = snap_to_route(lat, lng, route_pts) if route_pts else (float(ship.route_progress_km), 0.0)
            if heading_deg is None and ship.current_lat is not None and ship.current_lng is not None:
                if abs(lat - ship.current_lat) > 1e-6 or abs(lng - ship.current_lng) > 1e-6:
                    heading_deg = round(bearing_deg(ship.current_lat, ship.current_lng, lat, lng), 2)

            tp = TelemetryPoint(
                shipment_id=ship.id,
                vehicle_id=veh.id,
                device_seq=device_seq,
                recorded_at=recorded_utc,
                received_at=datetime.now(timezone.utc),
                lat=lat,
                lng=lng,
                speed_kmh=speed_kmh,
                heading_deg=heading_deg,
                route_progress_km=progress_km,
                deviation_km=deviation_km,
                humidity_pct=pt.get("humidity_pct"),
                temp_c=pt.get("temp_c"),
                source=source,
                is_replayed=is_replayed,
            )
            db.add(tp)
            accepted += 1
            if is_replayed:
                replayed += 1

            # Out-of-order stale telemetry is recorded without moving projection backwards
            if not is_stale_ooo:
                if ship.current_lat is not None and ship.current_lng is not None:
                    delta_km = haversine_km(ship.current_lat, ship.current_lng, lat, lng)
                    ship.distance_travelled_km = round(float(ship.distance_travelled_km) + delta_km, 2)

                prev_progress = float(ship.route_progress_km)
                ship.current_lat = lat
                ship.current_lng = lng
                ship.speed_kmh = speed_kmh
                ship.heading_deg = heading_deg
                ship.route_progress_km = progress_km
                ship.deviation_km = deviation_km
                ship.last_telemetry_at = recorded_utc
                ship.telemetry_stale = False
                ship.signal_lost = False
                if source == "DEVICE":
                    ship.data_source = "DEVICE"
                    ship.sim_controlled = False
                ship.updated_at = datetime.now(timezone.utc)

                planned = float(ship.planned_distance_km)
                if planned > 0:
                    prev_pct = (prev_progress / planned) * 100.0
                    next_pct = (progress_km / planned) * 100.0
                    db.flush()
                    for m in (25, 50, 75):
                        if prev_pct < m <= next_pct:
                            ingest_event(
                                db,
                                shipment_id=ship.id,
                                event_type="GPS_MILESTONE",
                                channel="GPS_TELEMETRY",
                                occurred_at=recorded_utc,
                                source=source,
                                idempotency_key=f"milestone:{ship.id}:{m}",
                                lat=lat,
                                lng=lng,
                                location_name=f"{route.get('corridor_label', 'Route') if route else 'Route'} · {m}%",
                                actor_label=veh.truck_code,
                                extra_payload={"milestone_pct": m},
                                publish=True,
                                commit=False,
                            )

        db.commit()
        broker.publish(
            "telemetry.updated",
            {
                "shipment_id": str(ship.id),
                "tracking_code": ship.tracking_code,
                "lat": ship.current_lat,
                "lng": ship.current_lng,
                "speed_kmh": float(ship.speed_kmh) if ship.speed_kmh is not None else None,
                "heading_deg": float(ship.heading_deg) if ship.heading_deg is not None else None,
                "route_progress_km": float(ship.route_progress_km),
                "source": ship.data_source,
            },
        )

    return {
        "accepted": accepted,
        "duplicates": duplicates,
        "replayed": replayed,
        "rejected": rejected,
    }
