from __future__ import annotations

from datetime import datetime, timezone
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
from app.models import Base, Location
from app.seed import run_seed
from app.services.agent import proposals, runner


@pytest.fixture()
def client(monkeypatch) -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    # Never hit the real Gemini API from tests.
    monkeypatch.setattr(get_settings(), "gemini_api_key", "")
    proposals.clear_all()
    engine = create_engine("sqlite+pysqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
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
    proposals.clear_all()


def _headers(tc: TestClient) -> dict[str, str]:
    res = tc.post("/api/auth/login", json={"email": "pam@dundermifflin.com", "password": "papertrail"})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _late_shipment_to_yhk(tc: TestClient, TestingSession, headers) -> dict:
    with TestingSession() as db:
        blr = db.scalar(select(Location).where(Location.code == "BLR"))
        yhk = db.scalar(select(Location).where(Location.code == "YHK"))
        ids = str(blr.id), str(yhk.id)
    res = tc.post(
        "/api/shipments",
        headers=headers,
        json={
            "origin_id": ids[0],
            "destination_id": ids[1],
            "product_sku": "CARDSTOCK-80LB",  # YHK starts OUT_OF_STOCK for this SKU
            "quantity_cases": 40,
            "weight_kg": 400.0,
            "priority": "RUSH",
            "promised_in_hours": 0.2,  # can't make it -> late
            "sim_controlled": False,
        },
    )
    assert res.status_code == 201
    ship = res.json()
    now = datetime.now(timezone.utc).isoformat()
    ev = tc.post(
        f"/api/shipments/{ship['id']}/events",
        headers={**headers, "Idempotency-Key": "exc-1"},
        json={"event_type": "EXCEPTION_RAISED", "channel": "INCIDENT_REPORT", "occurred_at": now, "exception_type": "BREAKDOWN", "note": "Tyre burst near Hebbal"},
    )
    assert ev.status_code == 201, ev.text
    return ship


def test_agent_status_reports_fallback_without_key(client):
    tc, _ = client
    res = tc.get("/api/agent/status", headers=_headers(tc))
    assert res.status_code == 200
    assert res.json()["enabled"] is False
    assert res.json()["mode"] == "fallback"


def test_explain_late_shipment_creates_proposals_and_approval_writes_audit_chain(client):
    tc, TestingSession = client
    headers = _headers(tc)
    ship = _late_shipment_to_yhk(tc, TestingSession, headers)

    res = tc.post(f"/api/agent/explain/{ship['tracking_code']}", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["mode"] == "fallback"
    assert "**Status:**" in body["answer"] and "Late by" in body["answer"]
    assert "BREAKDOWN" in body["answer"]
    tools_called = [t["tool"] for t in body["tool_calls"]]
    assert tools_called[:3] == ["get_shipment_status", "get_shipment_timeline", "check_inventory"]
    kinds = {p["kind"] for p in body["proposals"]}
    assert kinds == {"RESTOCK", "NOTIFY_CUSTOMER"}

    # Nothing executed yet: still pending.
    pending = tc.get(f"/api/agent/proposals?shipment_id={ship['id']}", headers=headers).json()["items"]
    assert len(pending) == 2

    notify = next(p for p in body["proposals"] if p["kind"] == "NOTIFY_CUSTOMER")
    ok = tc.post(f"/api/agent/proposals/{notify['id']}/approve", headers=headers, json={"message": "Edited by Pam: running late, new ETA soon."})
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "APPROVED"
    assert ok.json()["result"]["audit_seq"] is not None

    events = tc.get(f"/api/shipments/{ship['id']}/events", headers=headers).json()["items"]
    note = events[-1]
    assert note["event_type"] == "NOTE"
    assert note["payload"]["agent_action"] == "CUSTOMER_NOTIFIED"
    assert note["payload"]["edited_by_human"] is True
    assert tc.get(f"/api/shipments/{ship['id']}/integrity", headers=headers).json()["valid"] is True

    # Double approve is blocked.
    assert tc.post(f"/api/agent/proposals/{notify['id']}/approve", headers=headers).status_code == 409

    restock = next(p for p in body["proposals"] if p["kind"] == "RESTOCK")
    r = tc.post(f"/api/agent/proposals/{restock['id']}/approve", headers=headers)
    assert r.status_code == 200, r.text
    new_ship = r.json()["result"]["restock"]
    assert new_ship["status"] == "DISPATCHED"
    assert tc.get(f"/api/shipments/{new_ship['shipment_id']}", headers=headers).json()["destination_code"] == "YHK"


def test_reject_and_gemini_failure_falls_back(client):
    tc, TestingSession = client
    headers = _headers(tc)
    ship = _late_shipment_to_yhk(tc, TestingSession, headers)

    with patch.object(runner, "agent_enabled", return_value=True), patch.object(runner, "_gemini_run", side_effect=RuntimeError("quota")):
        res = tc.post(f"/api/agent/explain/{ship['id']}", headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "fallback" and "Gemini unavailable" in body["notice"]

    pid = body["proposals"][0]["id"]
    rej = tc.post(f"/api/agent/proposals/{pid}/reject", headers=headers)
    assert rej.status_code == 200 and rej.json()["status"] == "REJECTED"


def test_explain_unknown_shipment_404_and_chat_fleet(client):
    tc, _ = client
    headers = _headers(tc)
    assert tc.post("/api/agent/explain/DM-2026-999999", headers=headers).status_code == 404
    chat = tc.post("/api/agent/chat", headers=headers, json={"message": "What is at risk?"})
    assert chat.status_code == 200
    assert chat.json()["tool_calls"][0]["tool"] == "list_at_risk_shipments"
