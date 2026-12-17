from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker

from app.models import Location, Shipment, User
from app.seed import run_seed
from app.services.hashchain import verify_shipment_chain
from app.services.ingest_events import ingest_event

PG_URL = os.getenv("TEST_POSTGRES_URL")


@pytest.mark.skipif(not PG_URL, reason="Set TEST_POSTGRES_URL to run real PostgreSQL 16 concurrency & trigger tests")
def test_postgres_concurrency_and_immutability_trigger():
    engine = create_engine(PG_URL, pool_size=25, max_overflow=10)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    with Session() as db:
        run_seed(db)
        scr = db.scalar(select(Location).where(Location.code == "BLR"))
        nyc = db.scalar(select(Location).where(Location.code == "MYS"))
        pam = db.scalar(select(User).where(User.email == "pam@dundermifflin.com"))
        assert scr and nyc and pam
        ship = Shipment(
            tracking_code=f"DM-TEST-{int(datetime.now().timestamp())}",
            origin_id=scr.id,
            destination_id=nyc.id,
            priority="STANDARD",
            product_sku="COPY-20LB",
            quantity_cases=50,
            weight_kg=460.0,
            promised_at=datetime.now(timezone.utc) + timedelta(hours=3),
            planned_distance_km=200.0,
            data_source="MANUAL",
            current_status="ORDER_PLACED",
            created_by=pam.id,
        )
        db.add(ship)
        db.commit()
        ship_id = ship.id

    now = datetime.now(timezone.utc)

    # Test 3: 20 concurrent events with distinct idempotency keys -> gapless seq & valid chain
    def post_note(i: int) -> None:
        with Session() as db:
            ingest_event(
                db,
                shipment_id=ship_id,
                event_type="NOTE",
                channel="OPERATOR",
                occurred_at=now + timedelta(seconds=i),
                source="MANUAL",
                idempotency_key=f"conc-{i}",
                note=f"note {i}",
                publish=False,
            )

    with ThreadPoolExecutor(max_workers=20) as ex:
        list(ex.map(post_note, range(20)))

    # Test 4: 20 parallel calls with same idempotency key -> exactly 1 event
    def post_dup(_: int) -> bool:
        with Session() as db:
            _, dup = ingest_event(
                db,
                shipment_id=ship_id,
                event_type="NOTE",
                channel="OPERATOR",
                occurred_at=now + timedelta(seconds=25),
                source="MANUAL",
                idempotency_key="same-key-20x",
                note="dup",
                publish=False,
            )
            return dup

    with ThreadPoolExecutor(max_workers=20) as ex:
        dups = list(ex.map(post_dup, range(20)))
    assert dups.count(False) == 1

    with Session() as db:
        res = verify_shipment_chain(db, ship_id)
        assert res["valid"] is True
        assert res["checked_events"] == 21
        with pytest.raises(Exception):
            db.execute(text("DELETE FROM shipment_events WHERE shipment_id = :sid"), {"sid": ship_id})
            db.commit()
