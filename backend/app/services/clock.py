from __future__ import annotations

from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import SimState


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def get_sim_state(db: Session) -> SimState:
    row = db.scalar(select(SimState).where(SimState.id == 1))
    if row is None:
        row = SimState(
            id=1,
            sim_now=datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc),
            base_warp=60,
            speed=1.0,
            running=False,
        )
        db.add(row)
        db.flush()
    return row


def clock_for(source: str, db: Session) -> datetime:
    """Return simulation clock for SIMULATED data and wall UTC clock for real sources."""
    if source == "SIMULATED":
        return ensure_utc(get_sim_state(db).sim_now)
    return datetime.now(timezone.utc)


def advance_sim_clock(db: Session, ticks: int = 1) -> datetime:
    row = get_sim_state(db)
    delta_sim_seconds = float(row.base_warp) * float(row.speed) * ticks
    row.sim_now = ensure_utc(row.sim_now) + timedelta(seconds=delta_sim_seconds)
    row.updated_at = datetime.now(timezone.utc)
    return row.sim_now
