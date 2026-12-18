from __future__ import annotations

from typing import Generator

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


@pytest.fixture()
def client(monkeypatch) -> Generator[tuple[TestClient, sessionmaker[Session]], None, None]:
    monkeypatch.setattr(get_settings(), "gemini_api_key", "")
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


def test_xgboost_metrics_and_eta_prediction(client):
    tc, _ = client
    m_res = tc.get("/api/ml/metrics")
    assert m_res.status_code == 200
    m = m_res.json()
    assert m["dataset_rows"] >= 1000
    assert m["eta_model"]["r2_score"] > 0.90
    assert m["eta_model"]["mae_minutes"] < m["eta_model"]["baseline_naive_mae_minutes"]
    assert m["route_risk_model"]["roc_auc"] > 0.90

    # Normal clear highway ETA vs breakdown + storm ETA
    clear = tc.post(
        "/api/ml/eta",
        json={
            "planned_distance_km": 128.0,
            "remaining_km": 100.0,
            "weight_kg": 800.0,
            "quantity_cases": 80,
            "corridor_label": "NH-275",
            "traffic_level": "LOW",
            "weather": "CLEAR",
        },
    )
    assert clear.status_code == 200
    c_body = clear.json()
    assert c_body["optimistic_eta_minutes"] <= c_body["predicted_eta_minutes"] <= c_body["pessimistic_eta_minutes"]

    storm = tc.post(
        "/api/ml/eta",
        json={
            "planned_distance_km": 128.0,
            "remaining_km": 100.0,
            "weight_kg": 3500.0,
            "quantity_cases": 280,
            "corridor_label": "NH-75 Shiradi",
            "current_speed_kmh": 18.0,
            "exception_type": "BREAKDOWN",
            "traffic_level": "HIGH",
            "weather": "STORM",
        },
    )
    assert storm.status_code == 200
    s_body = storm.json()
    assert s_body["predicted_eta_minutes"] > c_body["predicted_eta_minutes"]
    assert s_body["ml_delay_risk_pct"] > c_body["ml_delay_risk_pct"]
    assert len(s_body["factors"]) >= 2


def test_networkx_route_optimizer_and_hub_failure_reroute(client):
    tc, _ = client
    # Nominal BLR -> MNG
    r1 = tc.post("/api/ml/routes", json={"origin_code": "BLR", "destination_code": "MNG", "weight_kg": 1200.0})
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["reachable"] is True
    assert len(b1["alternatives"]) >= 2
    assert b1["recommended"]["hops"][0] == "BLR" and b1["recommended"]["hops"][-1] == "MNG"

    # Fail HSN hub -> NetworkX must reroute around HSN (via MYS)!
    r2 = tc.post(
        "/api/ml/routes",
        json={"origin_code": "BLR", "destination_code": "MNG", "failed_nodes": ["HSN"], "weight_kg": 1200.0},
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["reachable"] is True
    assert "HSN" not in b2["recommended"]["hops"]
    assert "MYS" in b2["recommended"]["hops"]


def test_smart_warehouse_auto_monitor_and_stateless_snapshot(client):
    tc, TestingSession = client
    # 1. DB-backed Smart Warehouse monitor (YHK CARDSTOCK-80LB and BLR RECYCLED-100 are seeded out-of-stock)
    sw = tc.post("/api/ml/smart-warehouse", json={"failed_nodes": []})
    assert sw.status_code == 200
    plan = sw.json()
    assert plan["monitored_nodes"] >= 10
    assert plan["at_risk_count"] >= 2
    first = plan["dispatches"][0]
    assert first["recommended_cases"] > 0
    assert first["optimal_route"]["predicted_eta_minutes"] > 0

    # 2. Stateless Supabase snapshot bridge
    snap = tc.post(
        "/api/agent/analyze-snapshot",
        json={
            "shipment": {
                "tracking_code": "DM-2026-000777",
                "origin_code": "BLR",
                "origin_name": "Peenya Warehouse",
                "destination_code": "MYS",
                "destination_name": "Mysuru Branch",
                "current_status": "EXCEPTION",
                "display_status": "EXCEPTION",
                "planned_distance_km": 128.0,
                "route_progress_km": 40.0,
                "weight_kg": 1400.0,
                "quantity_cases": 120,
                "speed_kmh": 19.0,
                "sla_risk_pct": 86,
                "exception_type": "BREAKDOWN",
                "product_sku": "COPY-20LB",
            },
            "destination_inventory": {
                "product_sku": "COPY-20LB",
                "available_cases": 18,
                "days_of_supply": 0.7,
                "status_band": "CRITICAL",
            },
        },
    )
    assert snap.status_code == 200
    sb = snap.json()
    assert "XGBoost ETA" in sb["answer"]
    assert any(t["tool"] == "predict_eta_ml" for t in sb["tool_calls"])
