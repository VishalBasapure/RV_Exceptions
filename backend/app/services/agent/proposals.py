"""Pending agent actions that need a human Approve click before anything happens.

Kept in memory on purpose (hackathon scope): proposals are cheap to regenerate,
and every *approved* action is written permanently into the hash-chained audit log.
"""
from __future__ import annotations

import threading
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

_LOCK = threading.Lock()
_PROPOSALS: dict[str, dict[str, Any]] = {}
_MAX_KEEP = 200

PROPOSAL_TYPES = {"RESTOCK", "NOTIFY_CUSTOMER"}


def create_proposal(
    *,
    kind: str,
    title: str,
    summary: str,
    params: dict[str, Any],
    shipment_id: str | None = None,
    tracking_code: str | None = None,
    created_by: str = "agent",
) -> dict[str, Any]:
    if kind not in PROPOSAL_TYPES:
        raise ValueError(f"Unknown proposal type {kind}")
    proposal = {
        "id": str(uuid4()),
        "kind": kind,
        "status": "PENDING",
        "title": title,
        "summary": summary,
        "params": params,
        "shipment_id": shipment_id,
        "tracking_code": tracking_code,
        "created_by": created_by,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "decided_by": None,
        "decided_at": None,
        "result": None,
    }
    with _LOCK:
        # De-duplicate: one pending proposal per (kind, shipment) — replace the older draft.
        for pid, p in list(_PROPOSALS.items()):
            if p["status"] == "PENDING" and p["kind"] == kind and p["shipment_id"] == shipment_id and shipment_id:
                if kind == "NOTIFY_CUSTOMER" or p["params"].get("location_code") == params.get("location_code"):
                    p["status"] = "SUPERSEDED"
        _PROPOSALS[proposal["id"]] = proposal
        if len(_PROPOSALS) > _MAX_KEEP:
            oldest = sorted(_PROPOSALS.values(), key=lambda p: p["created_at"])[: len(_PROPOSALS) - _MAX_KEEP]
            for p in oldest:
                _PROPOSALS.pop(p["id"], None)
    return dict(proposal)


def get_proposal(proposal_id: str) -> dict[str, Any] | None:
    with _LOCK:
        p = _PROPOSALS.get(proposal_id)
        return dict(p) if p else None


def list_proposals(status: str | None = None, shipment_id: str | None = None) -> list[dict[str, Any]]:
    with _LOCK:
        items = [dict(p) for p in _PROPOSALS.values()]
    if status:
        items = [p for p in items if p["status"] == status]
    if shipment_id:
        items = [p for p in items if p["shipment_id"] == shipment_id]
    items.sort(key=lambda p: p["created_at"], reverse=True)
    return items


def decide_proposal(proposal_id: str, *, status: str, decided_by: str, result: Any = None) -> dict[str, Any] | None:
    with _LOCK:
        p = _PROPOSALS.get(proposal_id)
        if not p:
            return None
        p["status"] = status
        p["decided_by"] = decided_by
        p["decided_at"] = datetime.now(timezone.utc).isoformat()
        p["result"] = result
        return dict(p)


def clear_all() -> None:
    """Test helper."""
    with _LOCK:
        _PROPOSALS.clear()
