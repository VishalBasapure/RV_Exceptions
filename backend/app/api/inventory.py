from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.schemas.domain import ConsumeStockRequest, ExecuteRestockRequest
from app.security import get_current_user, require_role
from app.services.inventory import (
    consume_inventory_stock,
    execute_restock_order,
    get_inventory_forecast_summary,
    list_inventory_projections,
)

router = APIRouter(prefix="/inventory", tags=["inventory"])


@router.get("")
def get_inventory(
    location_code: str | None = Query(default=None),
    sku: str | None = Query(default=None),
    status_band: str | None = Query(default=None),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = list_inventory_projections(
        db,
        location_code=location_code,
        sku=sku,
        status_band=status_band,
    )
    return {"items": items, "total": len(items)}


@router.get("/forecast")
def get_forecast(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return get_inventory_forecast_summary(db)


@router.post("/restock", status_code=status.HTTP_201_CREATED)
def post_restock(
    body: ExecuteRestockRequest,
    user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        return execute_restock_order(
            db,
            location_id=body.location_id,
            product_sku=body.product_sku,
            cases=body.cases,
            priority=body.priority,
            user=user,
            source_location_id=body.source_location_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/consume")
def post_consume(
    body: ConsumeStockRequest,
    _user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    try:
        return consume_inventory_stock(
            db,
            location_id=body.location_id,
            product_sku=body.product_sku,
            cases=body.cases,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
