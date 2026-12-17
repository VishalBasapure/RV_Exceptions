from __future__ import annotations

from datetime import datetime, timezone

def _utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)

TERMINAL_STATUSES = {"DELIVERED", "CANCELLED"}
NON_ADVANCING_EVENTS = {"GPS_MILESTONE", "ARRIVED_AT_HUB", "DEPARTED_HUB", "NOTE"}

TRANSITIONS: dict[str, dict[str, str]] = {
    "ORDER_PLACED": {
        "PACKED": "PACKED_AT_WAREHOUSE",
        "CANCELLED": "CANCELLED",
        "EXCEPTION_RAISED": "EXCEPTION",
        "NOTE": "ORDER_PLACED",
    },
    "PACKED_AT_WAREHOUSE": {
        "DISPATCHED": "IN_TRANSIT",
        "CANCELLED": "CANCELLED",
        "EXCEPTION_RAISED": "EXCEPTION",
        "NOTE": "PACKED_AT_WAREHOUSE",
    },
    "IN_TRANSIT": {
        "OUT_FOR_DELIVERY": "OUT_FOR_DELIVERY",
        "GPS_MILESTONE": "IN_TRANSIT",
        "ARRIVED_AT_HUB": "IN_TRANSIT",
        "DEPARTED_HUB": "IN_TRANSIT",
        "EXCEPTION_RAISED": "EXCEPTION",
        "NOTE": "IN_TRANSIT",
    },
    "OUT_FOR_DELIVERY": {
        "DELIVERED": "DELIVERED",
        "GPS_MILESTONE": "OUT_FOR_DELIVERY",
        "ARRIVED_AT_HUB": "OUT_FOR_DELIVERY",
        "DEPARTED_HUB": "OUT_FOR_DELIVERY",
        "EXCEPTION_RAISED": "EXCEPTION",
        "NOTE": "OUT_FOR_DELIVERY",
    },
    "EXCEPTION": {
        "CANCELLED": "CANCELLED",
        "NOTE": "EXCEPTION",
    },
    "DELIVERED": {},
    "CANCELLED": {},
}


class TransitionError(Exception):
    def __init__(self, reason_code: str, detail: str, http_status: int = 409) -> None:
        super().__init__(detail)
        self.reason_code = reason_code
        self.detail = detail
        self.http_status = http_status


def resolve_next_status(
    current_status: str,
    resume_status: str | None,
    event_type: str,
    is_late: bool = False,
) -> str:
    """Validate and resolve the target status according to PLAN section 9.2.

    Late non-advancing events on non-terminal shipments are preserved without moving status backwards.
    """
    if current_status in TERMINAL_STATUSES:
        raise TransitionError("TERMINAL_STATE", f"Shipment is in terminal state {current_status}", http_status=409)

    if is_late and event_type in NON_ADVANCING_EVENTS:
        return current_status

    if current_status == "EXCEPTION" and event_type == "EXCEPTION_RESOLVED":
        return resume_status or "IN_TRANSIT"

    allowed = TRANSITIONS.get(current_status, {})
    if event_type not in allowed:
        raise TransitionError(
            "INVALID_TRANSITION",
            f"Event {event_type} is not allowed from status {current_status}",
            http_status=409,
        )
    return allowed[event_type]


def derive_display_status(
    current_status: str,
    signal_lost: bool,
    promised_at: datetime,
    clock_now: datetime,
    exception_type: str | None,
) -> str:
    if current_status in TERMINAL_STATUSES:
        return current_status
    if signal_lost:
        return "SIGNAL_LOST"
    if (_utc(clock_now) > _utc(promised_at) or exception_type == "DELAY") and current_status != "EXCEPTION":
        return "DELAYED"
    return current_status
