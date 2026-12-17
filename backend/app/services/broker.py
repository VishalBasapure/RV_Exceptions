from __future__ import annotations

import asyncio
import secrets
import time
from typing import Any


class InProcessBroker:
    """In-process pub/sub with <=1/s telemetry coalescing and 30s single-use SSE tickets."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()
        self._last_telemetry_emit: dict[str, float] = {}
        self._pending_telemetry: dict[str, dict[str, Any]] = {}
        self._tickets: dict[str, tuple[str, str, float]] = {}

    @property
    def client_count(self) -> int:
        return len(self._subscribers)

    def issue_ticket(self, user_id: str, role: str, ttl_seconds: int = 30) -> str:
        now = time.monotonic()
        expired = [k for k, (_, _, exp) in self._tickets.items() if exp < now]
        for k in expired:
            self._tickets.pop(k, None)
        ticket = secrets.token_urlsafe(32)
        self._tickets[ticket] = (user_id, role, now + ttl_seconds)
        return ticket

    def consume_ticket(self, ticket: str) -> tuple[str, str] | None:
        entry = self._tickets.pop(ticket, None)
        if not entry:
            return None
        user_id, role, exp = entry
        if time.monotonic() > exp:
            return None
        return user_id, role

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._subscribers.discard(q)

    def publish(self, event_name: str, data: dict[str, Any]) -> None:
        if event_name == "telemetry.updated":
            sid = str(data.get("shipment_id", ""))
            now = time.monotonic()
            last = self._last_telemetry_emit.get(sid, 0.0)
            if now - last < 1.0:
                self._pending_telemetry[sid] = data
                return
            self._last_telemetry_emit[sid] = now
            self._pending_telemetry.pop(sid, None)

        msg = {"event": event_name, "data": data}
        for q in list(self._subscribers):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(msg)
            except asyncio.QueueFull:
                pass

    def flush_coalesced(self) -> None:
        now = time.monotonic()
        for sid, data in list(self._pending_telemetry.items()):
            if now - self._last_telemetry_emit.get(sid, 0.0) >= 1.0:
                self._last_telemetry_emit[sid] = now
                self._pending_telemetry.pop(sid, None)
                self.publish("telemetry.updated", data)


broker = InProcessBroker()
