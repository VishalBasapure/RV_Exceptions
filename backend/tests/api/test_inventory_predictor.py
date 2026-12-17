from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.db import get_db
from app.main import app
from app.models import Base, Location
from app.seed import run_seed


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


def test_inventory_shortage_prediction_consume_and_restock_creates_cp1_shipment(client):
    tc, TestingSession = client
    token = _login(tc, "pam@dundermifflin.com")
    headers = {"Authorization": f"Bearer {token}"}

    inv_res = tc.get("/api/inventory", headers=headers)
    assert inv_res.status_code == 200
    items = inv_res.json()["items"]
    assert len(items) >= 10

    # YHK CARDSTOCK-80LB starts at 0 -> OUT_OF_STOCK
    yhk = next(i for i in items if i["location_code"] == "YHK" and i["product_sku"] == "CARDSTOCK-80LB")
    assert yhk["status_band"] == "OUT_OF_STOCK"
    assert yhk["recommended_cases"] > 0
    assert len(yhk["projection_7d"]) == 8

    # Forecast summary returns counts and 7-day demand series
    fc_res = tc.get("/api/inventory/forecast", headers=headers)
    assert fc_res.status_code == 200
    fc = fc_res.json()
    assert fc["counts"]["out_of_stock"] >= 1
    assert len(fc["demand_series"]) == 7

    # Consume stock at BLR or MYS to raise risk
    mys = next(i for i in items if i["location_code"] == "MYS" and i["product_sku"] == "COPY-20LB")
    cons = tc.post(
        "/api/inventory/consume",
        headers=headers,
        json={"location_id": mys["location_id"], "product_sku": "COPY-20LB", "cases": 25},
    )
    assert cons.status_code == 200
    assert cons.json()["available_cases"] < mys["available_cases"]
    assert cons.json()["stockout_risk_pct"] >= mys["stockout_risk_pct"]

    # Execute restock -> creates a real CP1 shipment!
    restock = tc.post(
        "/api/inventory/restock",
        headers=headers,
        json={
            "location_id": yhk["location_id"],
            "product_sku": "CARDSTOCK-80LB",
            "cases": yhk["recommended_cases"],
            "priority": "CRITICAL",
        },
    )
    assert restock.status_code == 201
    r_body = restock.json()
    assert "shipment_id" in r_body
    assert r_body["status"] == "DISPATCHED"

    # Verify the created CP1 shipment exists and has valid integrity hash chain
    ship_res = tc.get(f"/api/shipments/{r_body['shipment_id']}", headers=headers)
    assert ship_res.status_code == 200
    assert ship_res.json()["destination_code"] == "YHK"
    integ = tc.get(f"/api/shipments/{r_body['shipment_id']}/integrity", headers=headers)
    assert integ.status_code == 200
    assert integ.json()["valid"] is True

    # Verify inbound_cases on YHK now reflects the new shipment
    inv_after = tc.get("/api/inventory?location_code=YHK&sku=CARDSTOCK-80LB", headers=headers).json()["items"][0]
    assert inv_after["inbound_cases"] == yhk["recommended_cases"]
