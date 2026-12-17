from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Generator
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import get_settings
from app.db import get_db
from app.main import app
from app.models import Base, Location, RejectedEvent, ShipmentEvent, Vehicle
from app.seed import run_seed
from app.services.hashchain import rebuild_projection, verify_shipment_chain


@pytest.fixture()
def client() -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    with TestingSession() as db:
        run_seed(db)

    def override_db() -> Generator[Session, None, None]:
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as tc:
        yield tc, TestingSession
    app.dependency_overrides.clear()


def _login(tc: TestClient, email: str = "pam@dundermifflin.com") -> str:
    res = tc.post("/api/auth/login", json={"email": email, "password": "papertrail"})
    assert res.status_code == 200
    return res.json()["access_token"]


def test_create_shipment_events_idempotency_rejections_and_telemetry(client):
    tc, TestingSession = client
    token = _login(tc, "pam@dundermifflin.com")
    headers = {"Authorization": f"Bearer {token}"}

    with TestingSession() as db:
        scr = db.scalar(select(Location).where(Location.code == "BLR"))
        syr = db.scalar(select(Location).where(Location.code == "MYS"))
        assert scr and syr
        scr_id, syr_id = str(scr.id), str(syr.id)

    # Test 1: Create shipment -> genesis ORDER_PLACED event
    res = tc.post(
        "/api/shipments",
        headers=headers,
        json={
            "origin_id": scr_id,
            "destination_id": syr_id,
            "product_sku": "COPY-20LB",
            "quantity_cases": 100,
            "weight_kg": 920.0,
            "priority": "RUSH",
            "promised_in_hours": 5.0,
            "sim_controlled": False,
        },
    )
    assert res.status_code == 201
    ship = res.json()
    ship_id = ship["id"]
    truck_code = ship["truck_code"]
    assert ship["current_status"] == "ORDER_PLACED"
    assert ship["last_shipment_seq"] == 1

    now = datetime.now(timezone.utc)

    # Test 5: Invalid transition -> 409 + row in rejected_events
    bad = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "bad-jump"},
        json={"event_type": "DELIVERED", "channel": "OPERATOR", "occurred_at": now.isoformat()},
    )
    assert bad.status_code == 409
    from uuid import UUID

    with TestingSession() as db:
        rej = db.scalar(select(RejectedEvent).where(RejectedEvent.shipment_id == UUID(ship_id)))
        assert rej is not None and rej.reason_code == "INVALID_TRANSITION"
    rej_list = tc.get("/api/quality/rejections", headers=headers)
    assert rej_list.status_code == 200
    assert len(rej_list.json()) == 1

    # Test 7: Future timestamp (>5 min) -> 422
    fut = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "fut-1"},
        json={"event_type": "PACKED", "channel": "OPERATOR", "occurred_at": (now + timedelta(minutes=15)).isoformat()},
    )
    assert fut.status_code == 422

    # Valid PACKED -> 201, duplicate same key -> 200 duplicate=true
    p1 = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "pack-1"},
        json={"event_type": "PACKED", "channel": "WAREHOUSE_SCAN", "occurred_at": now.isoformat()},
    )
    assert p1.status_code == 201
    assert p1.json()["duplicate"] is False

    p2 = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "pack-1"},
        json={"event_type": "PACKED", "channel": "WAREHOUSE_SCAN", "occurred_at": now.isoformat()},
    )
    assert p2.status_code == 200
    assert p2.json()["duplicate"] is True

    # DISPATCHED -> IN_TRANSIT
    d1 = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "disp-1"},
        json={"event_type": "DISPATCHED", "channel": "WAREHOUSE_SCAN", "occurred_at": (now + timedelta(seconds=5)).isoformat()},
    )
    assert d1.status_code == 201

    # Test 6: Late non-advancing event -> is_late=True, status unchanged
    late = tc.post(
        f"/api/shipments/{ship_id}/events",
        headers={**headers, "Idempotency-Key": "late-note"},
        json={"event_type": "NOTE", "channel": "OPERATOR", "occurred_at": (now - timedelta(minutes=2)).isoformat(), "note": "Delayed scan"},
    )
    assert late.status_code == 201
    assert late.json()["event"]["is_late"] is True
    assert late.json()["event"]["status_after"] == "IN_TRANSIT"

    # Test 9 & 11: Telemetry batch (duplicate seq ignored, milestone written) + out-of-order replay
    pts = ship["route_points"]
    p30 = next(p for p in pts if p["cum_km"] >= ship["planned_distance_km"] * 0.30)
    p10 = next(p for p in pts if p["cum_km"] >= ship["planned_distance_km"] * 0.10)
    batch_res = tc.post(
        "/api/telemetry/ingest",
        headers={"X-API-Key": get_settings().ingest_api_key},
        json={
            "points": [
                {"vehicle_code": truck_code, "device_seq": 1, "recorded_at": (now + timedelta(seconds=10)).isoformat(), "lat": p30["lat"], "lng": p30["lng"], "speed_kmh": 72.0},
                {"vehicle_code": truck_code, "device_seq": 1, "recorded_at": (now + timedelta(seconds=10)).isoformat(), "lat": p30["lat"], "lng": p30["lng"], "speed_kmh": 72.0},
            ]
        },
    )
    assert batch_res.status_code == 202
    body = batch_res.json()
    assert body["accepted"] == 1
    assert body["duplicates"] == 1
    assert body["replayed"] == 0

    ooo_res = tc.post(
        "/api/telemetry/ingest",
        headers={"X-API-Key": get_settings().ingest_api_key},
        json={"vehicle_code": truck_code, "device_seq": 2, "recorded_at": (now + timedelta(seconds=6)).isoformat(), "lat": p10["lat"], "lng": p10["lng"], "speed_kmh": 65.0},
    )
    assert ooo_res.status_code == 202
    assert ooo_res.json()["replayed"] == 1
    # Projection stays at p30 (not moved backwards to p10)
    ship_after = tc.get(f"/api/shipments/{ship_id}", headers=headers).json()
    assert abs(ship_after["current_lat"] - p30["lat"]) < 0.001

    # Verify milestone 25% written & integrity chain valid & rebuild_projection matches
    evs = tc.get(f"/api/shipments/{ship_id}/events", headers=headers).json()["items"]
    assert any(e["event_type"] == "GPS_MILESTONE" for e in evs)

    integ = tc.get(f"/api/shipments/{ship_id}/integrity", headers=headers)
    assert integ.status_code == 200
    assert integ.json()["valid"] is True

    with TestingSession() as db:
        from uuid import UUID
        proj = rebuild_projection(db, UUID(ship_id))
        assert proj["current_status"] == "IN_TRANSIT"
        assert verify_shipment_chain(db, UUID(ship_id))["valid"] is True


def test_rbac_viewer_blocked_and_firebase_mocked_and_sse_ticket(client):
    tc, _ = client
    viewer_token = _login(tc, "angela@dundermifflin.com")
    v_headers = {"Authorization": f"Bearer {viewer_token}"}

    # Viewer cannot create shipment
    res = tc.post(
        "/api/shipments",
        headers=v_headers,
        json={
            "origin_id": "00000000-0000-0000-0000-000000000001",
            "destination_id": "00000000-0000-0000-0000-000000000002",
            "product_sku": "COPY-20LB",
            "quantity_cases": 10,
            "weight_kg": 92.0,
        },
    )
    assert res.status_code == 403

    # SSE ticket issuance works & invalid ticket fails
    t_res = tc.post("/api/stream/ticket", headers=v_headers)
    assert t_res.status_code == 200
    assert "ticket" in t_res.json()
    bad_sse = tc.get("/api/stream?ticket=bogus")
    assert bad_sse.status_code == 401

    # Mocked Firebase Auth verification
    settings = get_settings()
    orig_mode = settings.auth_mode
    settings.auth_mode = "firebase"
    try:
        with patch("app.security.verify_firebase_token") as mock_verify:
            mock_verify.return_value = {
                "uid": "fb-uid-123",
                "email": "michael@dundermifflin.com",
                "email_verified": True,
                "name": "Michael Scott",
                "role": "OPERATOR",
            }
            me_res = tc.get("/api/me", headers={"Authorization": "Bearer fake-fb-id-token"})
            assert me_res.status_code == 200
            assert me_res.json()["role"] == "OPERATOR"
            assert me_res.json()["email"] == "michael@dundermifflin.com"
    finally:
        settings.auth_mode = orig_mode
