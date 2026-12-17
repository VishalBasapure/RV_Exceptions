from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from app.db import SessionLocal
from app.models import User
from app.security import get_current_user
from app.services.broker import broker
from app.services.clock import ensure_utc, get_sim_state

router = APIRouter(tags=["stream"])


@router.post("/stream/ticket")
def issue_stream_ticket(user: User = Depends(get_current_user)) -> dict[str, str]:
    ticket = broker.issue_ticket(str(user.id), user.role, ttl_seconds=30)
    return {"ticket": ticket}


@router.get("/stream")
async def sse_stream(request: Request, ticket: str = Query(...)) -> StreamingResponse:
    consumed = broker.consume_ticket(ticket)
    if consumed is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired SSE ticket")

    q = broker.subscribe()

    async def event_generator():
        try:
            while True:
                if await request.is_disconnected():
                    break
                broker.flush_coalesced()
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'])}\n\n"
                except asyncio.TimeoutError:
                    with SessionLocal() as db:
                        sim = get_sim_state(db)
                        hb = {
                            "server_time": datetime.now(timezone.utc).isoformat(),
                            "sim_time": ensure_utc(sim.sim_now).isoformat(),
                            "sim_running": sim.running,
                            "sim_speed": float(sim.speed),
                            "clients": broker.client_count,
                        }
                    yield f"event: heartbeat\ndata: {json.dumps(hb)}\n\n"
        finally:
            broker.unsubscribe(q)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
