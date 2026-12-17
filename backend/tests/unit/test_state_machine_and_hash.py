from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from app.services.geo import snap_to_route
from app.services.hashchain import compute_event_hash
from app.services.health import evaluate_shipment_health
from app.services.routes import get_route
from app.services.sla_risk import compute_sla_risk
from app.services.state_machine import TransitionError, derive_display_status, resolve_next_status


def test_state_machine_happy_and_exception_resume():
    assert resolve_next_status("ORDER_PLACED", None, "PACKED") == "PACKED_AT_WAREHOUSE"
    assert resolve_next_status("PACKED_AT_WAREHOUSE", None, "DISPATCHED") == "IN_TRANSIT"
    assert resolve_next_status("IN_TRANSIT", None, "EXCEPTION_RAISED") == "EXCEPTION"
    assert resolve_next_status("EXCEPTION", "IN_TRANSIT", "EXCEPTION_RESOLVED") == "IN_TRANSIT"
    assert resolve_next_status("IN_TRANSIT", None, "OUT_FOR_DELIVERY") == "OUT_FOR_DELIVERY"
    assert resolve_next_status("OUT_FOR_DELIVERY", None, "DELIVERED") == "DELIVERED"


def test_state_machine_terminal_and_invalid_rejections():
    with pytest.raises(TransitionError) as exc1:
        resolve_next_status("DELIVERED", None, "NOTE")
    assert exc1.value.reason_code == "TERMINAL_STATE"

    with pytest.raises(TransitionError) as exc2:
        resolve_next_status("IN_TRANSIT", None, "DELIVERED")
    assert exc2.value.reason_code == "INVALID_TRANSITION"


def test_late_non_advancing_event_preserves_status():
    assert resolve_next_status("OUT_FOR_DELIVERY", None, "ARRIVED_AT_HUB", is_late=True) == "OUT_FOR_DELIVERY"


def test_derived_display_status_priority():
    now = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
    past = now - timedelta(minutes=15)
    future = now + timedelta(minutes=45)
    assert derive_display_status("IN_TRANSIT", True, past, now, None) == "SIGNAL_LOST"
    assert derive_display_status("IN_TRANSIT", False, past, now, None) == "DELAYED"
    assert derive_display_status("IN_TRANSIT", False, future, now, None) == "IN_TRANSIT"
    assert derive_display_status("DELIVERED", True, past, now, None) == "DELIVERED"


def test_canonical_hash_deterministic_and_tamper_sensitive():
    sid = uuid4()
    dt = datetime(2026, 12, 17, 10, 15, 30, 123456, tzinfo=timezone.utc)
    h1 = compute_event_hash(
        "GENESIS",
        shipment_id=sid,
        shipment_seq=1,
        event_type="ORDER_PLACED",
        channel="OPERATOR",
        occurred_at=dt,
        status_after="ORDER_PLACED",
        is_late=False,
        source="MANUAL",
        idempotency_key="k1",
        lat=41.409,
        lng=-75.6624,
        payload={"b": 2.0, "a": 1},
    )
    h2 = compute_event_hash(
        "GENESIS",
        shipment_id=str(sid).upper(),
        shipment_seq=1,
        event_type="ORDER_PLACED",
        channel="OPERATOR",
        occurred_at=dt,
        status_after="ORDER_PLACED",
        is_late=False,
        source="MANUAL",
        idempotency_key="k1",
        lat=41.40900001,
        lng=-75.6624,
        payload={"a": 1, "b": 2.0},
    )
    assert h1 == h2

    tampered = compute_event_hash(
        "GENESIS",
        shipment_id=sid,
        shipment_seq=1,
        event_type="ORDER_PLACED",
        channel="OPERATOR",
        occurred_at=dt,
        status_after="DELIVERED",
        is_late=False,
        source="MANUAL",
        idempotency_key="k1",
        lat=41.409,
        lng=-75.6624,
        payload={"a": 1, "b": 2.0},
    )
    assert tampered != h1


def test_snap_to_route_progress_and_deviation():
    route = get_route("BLR", "MYS")
    assert route is not None
    pts = route["points"]
    mid = pts[len(pts) // 2]
    progress, deviation = snap_to_route(mid["lat"], mid["lng"], pts)
    assert abs(progress - mid["cum_km"]) < 0.05
    assert deviation < 0.05


def test_sla_risk_and_health_bands():
    now = datetime(2026, 12, 17, 10, 0, tzinfo=timezone.utc)
    risk, slack, _ = compute_sla_risk(
        planned_km=100.0,
        route_progress_km=50.0,
        recent_speeds_kmh=[50.0],
        promised_at=now + timedelta(hours=1),
        clock_now=now,
        has_open_exception=False,
    )
    assert risk == 50
    assert abs(slack) < 0.5

    health = evaluate_shipment_health(
        current_status="IN_TRANSIT",
        planned_km=100.0,
        route_progress_km=50.0,
        recent_speeds_kmh=[50.0],
        promised_at=now - timedelta(minutes=10),
        last_telemetry_at=now - timedelta(minutes=10),
        expected_ping_seconds=60,
        clock_now=now,
        exception_type=None,
        recent_rejections_24h=0,
    )
    assert health["health_band"] == "AT_RISK"
    assert health["signal_lost"] is True
    assert health["why_late_summary"] is not None
    assert health["recommended_action"] is not None
