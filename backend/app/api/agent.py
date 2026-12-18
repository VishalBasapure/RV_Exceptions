from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import Shipment, User
from app.security import get_current_user, require_role
from app.services.agent import agent_enabled, analyze_stateless_snapshot, chat, explain_shipment, proposals
from app.services.agent.tools import ToolError
from app.services.broker import broker
from app.services.clock import clock_for
from app.services.ingest_events import EventValidationError, ingest_event
from app.services.inventory import execute_restock_order

router = APIRouter(prefix="/agent", tags=["agent"])


class ChatTurn(BaseModel):
    role: str = Field(pattern="^(user|assistant|model)$")
    text: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    shipment_id: str | None = None
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


class ApproveRequest(BaseModel):
    message: str | None = Field(default=None, max_length=1200)  # operator may edit the AI draft


class StatelessSnapshotRequest(BaseModel):
    shipment: dict[str, Any]
    events: list[dict[str, Any]] = Field(default_factory=list)
    destination_inventory: dict[str, Any] | None = None
    warehouses: list[dict[str, Any]] = Field(default_factory=list)
    question: str | None = Field(default=None, max_length=2000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)


@router.post("/analyze-snapshot")
def agent_analyze_snapshot(body: StatelessSnapshotRequest) -> dict[str, Any]:
    return analyze_stateless_snapshot(
        shipment=body.shipment,
        events=body.events,
        destination_inventory=body.destination_inventory,
        warehouses=body.warehouses,
        question=body.question,
        history=[t.model_dump() for t in body.history],
    )


@router.get("/status")
def agent_status(_user: User = Depends(get_current_user)) -> dict[str, Any]:
    s = get_settings()
    return {
        "enabled": agent_enabled(),
        "model": s.gemini_model if agent_enabled() else None,
        "mode": "gemini" if agent_enabled() else "fallback",
        "pending_proposals": len(proposals.list_proposals(status="PENDING")),
    }


@router.post("/explain/{shipment_ref}")
def explain(shipment_ref: str, _user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    try:
        return explain_shipment(db, shipment_ref)
    except ToolError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/chat")
def agent_chat(body: ChatRequest, _user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    return chat(db, body.message, body.shipment_id, [t.model_dump() for t in body.history])


@router.get("/proposals")
def get_proposals(
    status: str | None = Query(default="PENDING"),
    shipment_id: str | None = Query(default=None),
    _user: User = Depends(get_current_user),
) -> dict[str, Any]:
    items = proposals.list_proposals(status=status or None, shipment_id=shipment_id)
    return {"items": items, "total": len(items)}


def _audit_note(db: Session, ship: Shipment, *, note: str, payload: dict[str, Any], user: User, key: str) -> int | None:
    """Write the human-approved agent action into the shipment's SHA-256 audit chain."""
    try:
        ev, _dup = ingest_event(
            db,
            shipment_id=ship.id,
            event_type="NOTE",
            channel="OPERATOR",
            occurred_at=clock_for(ship.data_source, db),
            source=ship.data_source,
            idempotency_key=key,
            note=note,
            actor_id=user.id,
            actor_label=user.full_name,
            extra_payload=payload,
        )
        return ev.shipment_seq
    except EventValidationError:
        db.rollback()
        return None  # e.g. shipment already DELIVERED (terminal) — action still recorded on the proposal


@router.post("/proposals/{proposal_id}/approve")
def approve_proposal(
    proposal_id: str,
    body: ApproveRequest | None = None,
    user: User = Depends(require_role("ADMIN", "OPERATOR")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    p = proposals.get_proposal(proposal_id)
    if not p:
        raise HTTPException(status_code=404, detail="Proposal not found")
    if p["status"] != "PENDING":
        raise HTTPException(status_code=409, detail=f"Proposal already {p['status']}")

    ship = db.get(Shipment, UUID(p["shipment_id"])) if p.get("shipment_id") else None
    result: dict[str, Any]

    if p["kind"] == "RESTOCK":
        prm = p["params"]
        try:
            res = execute_restock_order(
                db,
                location_id=UUID(prm["location_id"]),
                product_sku=prm["product_sku"],
                cases=int(prm["cases"]),
                priority=prm["priority"],
                user=user,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        result = {"restock": res}
        if ship:
            result["audit_seq"] = _audit_note(
                db,
                ship,
                note=f"AI restock approved by {user.full_name}: {prm['cases']} cases {prm['product_sku']} -> {prm['location_code']} ({res['tracking_code']})",
                payload={"agent_action": "RESTOCK_APPROVED", "proposal_id": p["id"], "restock_tracking_code": res["tracking_code"]},
                user=user,
                key=f"agent-approve:{p['id']}",
            )

    elif p["kind"] == "NOTIFY_CUSTOMER":
        if not ship:
            raise HTTPException(status_code=422, detail="Proposal has no shipment")
        message = (body.message.strip() if body and body.message else "") or p["params"]["message"]
        result = {
            "sent_to": p["params"]["recipient"],
            "message": message,
            "channel": "SIMULATED_SMS_EMAIL",
            "audit_seq": _audit_note(
                db,
                ship,
                note=f"Customer notified (AI draft approved by {user.full_name}). New ETA {p['params']['new_eta']}",
                payload={
                    "agent_action": "CUSTOMER_NOTIFIED",
                    "proposal_id": p["id"],
                    "recipient": p["params"]["recipient"],
                    "message": message,
                    "new_eta": p["params"]["new_eta"],
                    "edited_by_human": bool(body and body.message),
                },
                user=user,
                key=f"agent-approve:{p['id']}",
            ),
        }
    else:
        raise HTTPException(status_code=422, detail="Unsupported proposal type")

    decided = proposals.decide_proposal(proposal_id, status="APPROVED", decided_by=user.full_name, result=result)
    broker.publish("agent.action", {"proposal_id": proposal_id, "kind": p["kind"], "status": "APPROVED", "shipment_id": p.get("shipment_id")})
    return decided or {}


@router.post("/proposals/{proposal_id}/reject")
def reject_proposal(
    proposal_id: str,
    user: User = Depends(require_role("ADMIN", "OPERATOR")),
) -> dict[str, Any]:
    p = proposals.get_proposal(proposal_id)
    if not p:
        raise HTTPException(status_code=404, detail="Proposal not found")
    if p["status"] != "PENDING":
        raise HTTPException(status_code=409, detail=f"Proposal already {p['status']}")
    decided = proposals.decide_proposal(proposal_id, status="REJECTED", decided_by=user.full_name)
    broker.publish("agent.action", {"proposal_id": proposal_id, "kind": p["kind"], "status": "REJECTED", "shipment_id": p.get("shipment_id")})
    return decided or {}
