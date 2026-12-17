from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db import get_db

router = APIRouter(tags=["health"])

_monitor_state: dict[str, datetime | None] = {"last_run_at": None}


def set_monitor_last_run(dt: datetime) -> None:
    _monitor_state["last_run_at"] = dt


@router.get("/healthz")
def healthz(db: Session = Depends(get_db)) -> dict:
    db.execute(text("SELECT 1"))
    last_run = _monitor_state["last_run_at"]
    return {
        "status": "ok",
        "db": "ok",
        "monitor_last_run_at": last_run.isoformat() if last_run else None,
        "server_time": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/ping")
def ping() -> dict:
    return {"pong": True, "server_time": datetime.now(timezone.utc).isoformat()}
