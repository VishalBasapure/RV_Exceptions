from __future__ import annotations

from typing import Union

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.schemas.domain import TelemetryBatchIn, TelemetryPointIn
from app.security import AuthPrincipal, get_ingest_principal
from app.services.ingest_events import EventValidationError
from app.services.ingest_telemetry import ingest_telemetry_batch

router = APIRouter(prefix="/telemetry", tags=["telemetry"])


@router.post("/ingest", status_code=status.HTTP_202_ACCEPTED)
def ingest_telemetry(
    body: Union[TelemetryPointIn, TelemetryBatchIn],
    principal: AuthPrincipal = Depends(get_ingest_principal),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    pts = body.points if isinstance(body, TelemetryBatchIn) else [body]
    raw_points = [p.model_dump() for p in pts]
    try:
        return ingest_telemetry_batch(db, points=raw_points, source=principal.source)
    except EventValidationError as exc:
        raise HTTPException(status_code=exc.http_status, detail=exc.detail) from exc
