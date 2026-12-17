"""Agent loop: Gemini function-calling with a deterministic fallback.

- Gemini decides WHICH tools to call and writes the explanation.
- Tools compute every number. Write tools only create PENDING proposals.
- If the key is missing / quota hit / network down, a rule-based fallback runs the
  same tools and builds the answer from templates, so the demo never breaks.
"""
from __future__ import annotations

import logging
import time
from typing import Any

from sqlalchemy.orm import Session

from app.config import get_settings

from . import proposals
from .tools import TOOLS, ToolError, get_shipment_status, run_tool

log = logging.getLogger("agent")

SYSTEM_PROMPT = """You are MifflinOps Copilot, the AI operations agent inside a supply-chain control tower for Dunder Mifflin paper deliveries around Bangalore.

Rules:
1. Facts come ONLY from tool results. Never invent numbers, times, places, causes or names. If a tool lacks the fact, say you don't know.
2. To explain a shipment: call get_shipment_status, then get_shipment_timeline. If it is late or at risk (sla_risk_pct >= 40 or delay_minutes > 0), also call check_inventory with its destination_code and the shipment's product_sku.
3. If the shipment is late/at risk, call draft_customer_message with a short polite message containing the projected arrival. If inventory at the destination is LOW_STOCK, CRITICAL or OUT_OF_STOCK, also call propose_restock using recommended_restock_cases.
4. You can NEVER execute actions yourself. Proposals wait for a human to click Approve. Say so.
5. Reply in simple English an operations manager understands in 20 seconds. Format:
   **Status:** one line (on time / at risk / late by X min, new ETA)
   **Why:** 2-4 short bullets with the root cause, citing the evidence (speed, exception, GPS signal, timeline event)
   **Impact:** stock / customer impact in 1-2 bullets (skip if none)
   **Next step:** what you proposed and that it awaits approval
Keep it under 140 words. Use IST times exactly as given by tools."""


def _summarize_result(result: dict[str, Any]) -> str:
    if "error" in result:
        return f"error: {result['error']}"
    if "proposal_id" in result:
        return f"proposal created ({result.get('status')})"
    if "delay_minutes" in result:
        return f"{result.get('display_status')} · risk {result.get('sla_risk_pct')}% · delay {result.get('delay_minutes')} min"
    if "events" in result:
        return f"{len(result['events'])} events"
    if "items" in result:
        first = result["items"][0] if result["items"] else {}
        return f"{first.get('sku')} {first.get('status_band')} · {first.get('days_of_supply')} days left"
    if "top_at_risk" in result:
        return f"{len(result['top_at_risk'])} shipments ranked"
    return "ok"


def _new_proposals(before_ids: set[str]) -> list[dict[str, Any]]:
    return [p for p in proposals.list_proposals() if p["id"] not in before_ids and p["status"] == "PENDING"]


# ---------------------------------------------------------------- Gemini path


def _gemini_run(db: Session, user_text: str, history: list[dict[str, str]] | None) -> tuple[str, list[dict[str, Any]], str]:
    from google import genai
    from google.genai import types

    settings = get_settings()
    client = genai.Client(api_key=settings.gemini_api_key)
    declarations = [
        types.FunctionDeclaration(name=name, description=spec["description"], parameters_json_schema=spec["parameters"])
        for name, spec in TOOLS.items()
    ]
    config = types.GenerateContentConfig(
        system_instruction=SYSTEM_PROMPT,
        tools=[types.Tool(function_declarations=declarations)],
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        temperature=0.2,
    )

    contents: list[Any] = []
    for turn in (history or [])[-8:]:
        role = "model" if turn.get("role") in {"assistant", "model"} else "user"
        text = (turn.get("text") or "").strip()
        if text:
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text[:2000])]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=user_text)]))

    trace: list[dict[str, Any]] = []
    candidates: list[str] = []
    for m in (settings.gemini_model, settings.gemini_fallback_model, "gemini-2.5-flash-lite", "gemini-2.0-flash-lite"):
        if m and m not in candidates:
            candidates.append(m)
    model_idx = 0
    model = candidates[model_idx]

    for _step in range(max(1, settings.agent_max_steps)):
        while True:
            try:
                resp = client.models.generate_content(model=model, contents=contents, config=config)
                break
            except Exception as exc:
                msg = str(exc)
                retryable = any(code in msg for code in ("NOT_FOUND", "404", "RESOURCE_EXHAUSTED", "429", "UNAVAILABLE", "503"))
                if retryable and model_idx + 1 < len(candidates):
                    model_idx += 1
                    model = candidates[model_idx]
                    continue
                raise

        calls = resp.function_calls or []
        if not calls:
            return (resp.text or "").strip(), trace, model

        contents.append(resp.candidates[0].content)
        parts = []
        for call in calls:
            args = dict(call.args or {})
            t0 = time.perf_counter()
            result = run_tool(db, call.name, args)
            trace.append(
                {
                    "tool": call.name,
                    "args": args,
                    "summary": _summarize_result(result),
                    "ok": "error" not in result,
                    "ms": round((time.perf_counter() - t0) * 1000),
                }
            )
            parts.append(types.Part.from_function_response(name=call.name, response={"result": result}))
        contents.append(types.Content(role="user", parts=parts))

    # Ran out of steps: ask for a final answer without tools.
    final = client.models.generate_content(
        model=model,
        contents=contents + [types.Content(role="user", parts=[types.Part.from_text(text="Give your final answer now.")])],
        config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT, temperature=0.2),
    )
    return (final.text or "").strip(), trace, model


# ---------------------------------------------------------------- Fallback path (no LLM)


def _fallback_explain(db: Session, shipment_ref: str) -> tuple[str, list[dict[str, Any]]]:
    trace: list[dict[str, Any]] = []

    def call(name: str, **args: Any) -> dict[str, Any]:
        res = run_tool(db, name, args)
        trace.append({"tool": name, "args": args, "summary": _summarize_result(res), "ok": "error" not in res, "ms": 0})
        return res

    st = call("get_shipment_status", shipment=shipment_ref)
    if "error" in st:
        return f"I couldn't find that shipment: {st['error']}", trace
    tl = call("get_shipment_timeline", shipment=st["tracking_code"], limit=8)

    delay = st["delay_minutes"]
    risky = delay > 0 or (st["sla_risk_pct"] or 0) >= 40
    if st["status"] == "DELIVERED":
        status_line = f"Delivered ({'late by ' + str(delay) + ' min' if delay > 0 else 'on time'})."
    elif delay > 0:
        status_line = f"Late by ~{delay} min. New ETA {st['projected_arrival']} (promised {st['promised_by']})."
    elif risky:
        status_line = f"At risk ({st['sla_risk_pct']}% SLA risk). ETA {st['projected_arrival']}."
    else:
        status_line = f"On time. ETA {st['projected_arrival']} ({-delay} min buffer)."

    why: list[str] = []
    if st["open_exception"]:
        why.append(f"Open exception: {st['open_exception']}.")
    if st["signal_lost"]:
        why.append(f"GPS signal lost ({st['minutes_since_last_gps']} min since last ping).")
    if st["speed_kmh"] is not None and st["speed_kmh"] < 25 and st["status"] in {"IN_TRANSIT", "OUT_FOR_DELIVERY"}:
        why.append(f"Truck moving slowly at {st['speed_kmh']} km/h with {st['remaining_km']} km left.")
    for r in st["risk_reasons"][:2]:
        if r and r not in why:
            why.append(r)
    exc_ev = next((e for e in reversed(tl.get("events", [])) if e["type"] == "EXCEPTION_RAISED"), None)
    if exc_ev:
        why.append(f"Problem started {exc_ev['at']} at {exc_ev['where'] or 'en route'}" + (f": {exc_ev['note']}" if exc_ev.get("note") else "."))
    if not why:
        why.append(st["rule_engine_summary"] or "No delay signals detected.")

    impact: list[str] = []
    next_steps: list[str] = []
    if risky and st["status"] != "DELIVERED":
        inv = call("check_inventory", location_code=st["destination_code"], sku=st["product_sku"])
        item = (inv.get("items") or [None])[0] if "error" not in inv else None
        if item:
            impact.append(
                f"{item['location']}: {item['available_cases']} cases of {item['sku']} left (~{item['days_of_supply']} days), {item['status_band'].replace('_', ' ').lower()}."
            )
            if item["status_band"] in {"LOW_STOCK", "CRITICAL", "OUT_OF_STOCK"} and item["recommended_restock_cases"] > 0:
                call(
                    "propose_restock",
                    location_code=st["destination_code"],
                    sku=item["sku"],
                    cases=item["recommended_restock_cases"],
                    priority=item["recommended_priority"] if item["recommended_priority"] in {"STANDARD", "RUSH", "CRITICAL"} else "RUSH",
                    reason=item["rationale"],
                    shipment=st["tracking_code"],
                )
                next_steps.append(f"Proposed {item['recommended_restock_cases']}-case restock from {item['restock_source']}.")
        msg = (
            f"Hello, your Dunder Mifflin order {st['tracking_code']} ({st['cargo']}) is running behind schedule. "
            f"The new estimated arrival is {st['projected_arrival']}. We are monitoring it closely and will update you if anything changes. "
            "Sorry for the inconvenience."
        )
        call("draft_customer_message", shipment=st["tracking_code"], message=msg)
        next_steps.append("Drafted a customer delay message.")

    text = f"**Status:** {status_line}\n\n**Why:**\n" + "\n".join(f"- {w}" for w in why[:4])
    if impact:
        text += "\n\n**Impact:**\n" + "\n".join(f"- {i}" for i in impact)
    if next_steps:
        text += "\n\n**Next step:** " + " ".join(next_steps) + " Waiting for your approval."
    elif st["rule_engine_recommended_action"]:
        text += f"\n\n**Next step:** {st['rule_engine_recommended_action']}"
    return text, trace


def _fallback_chat(db: Session, message: str, shipment_ref: str | None) -> tuple[str, list[dict[str, Any]]]:
    if shipment_ref:
        return _fallback_explain(db, shipment_ref)
    res = run_tool(db, "list_at_risk_shipments", {"limit": 5})
    trace = [{"tool": "list_at_risk_shipments", "args": {"limit": 5}, "summary": _summarize_result(res), "ok": True, "ms": 0}]
    rows = res.get("top_at_risk", [])
    if not rows:
        return "No active shipments right now.", trace
    lines = [f"- **{r['tracking_code']}** ({r['route']}): {r['display_status']}, {r['sla_risk_pct']}% risk" for r in rows]
    return f"AI is in offline mode, here are the top at-risk shipments of {res['active_shipments']} active:\n" + "\n".join(lines), trace


# ---------------------------------------------------------------- public API


def agent_enabled() -> bool:
    return bool(get_settings().gemini_api_key.strip())


def _finish(answer: str, trace: list[dict[str, Any]], before: set[str], mode: str, model: str | None, error: str | None = None) -> dict[str, Any]:
    return {
        "answer": answer,
        "mode": mode,
        "model": model,
        "tool_calls": trace,
        "proposals": _new_proposals(before),
        "notice": error,
    }


def explain_shipment(db: Session, shipment_ref: str) -> dict[str, Any]:
    # Validate early so 404s are clean.
    get_shipment_status(db, shipment_ref)
    before = {p["id"] for p in proposals.list_proposals()}
    prompt = f"Explain the current situation of shipment {shipment_ref}: is it late, why, what is the impact, and prepare the next actions."
    if agent_enabled():
        try:
            answer, trace, model = _gemini_run(db, prompt, None)
            if answer:
                return _finish(answer, trace, before, "gemini", model)
        except Exception as exc:  # quota / network / safety -> graceful fallback
            log.warning("Gemini failed, using fallback: %s", exc)
            db.rollback()
            answer, trace = _fallback_explain(db, shipment_ref)
            return _finish(answer, trace, before, "fallback", None, f"Gemini unavailable ({type(exc).__name__}); showing rule-based analysis.")
    answer, trace = _fallback_explain(db, shipment_ref)
    return _finish(answer, trace, before, "fallback", None, "GEMINI_API_KEY not set; showing rule-based analysis.")


def chat(db: Session, message: str, shipment_ref: str | None = None, history: list[dict[str, str]] | None = None) -> dict[str, Any]:
    before = {p["id"] for p in proposals.list_proposals()}
    text = message.strip()
    if shipment_ref:
        text = f"[Context: the user is looking at shipment {shipment_ref}]\n{text}"
    if agent_enabled():
        try:
            answer, trace, model = _gemini_run(db, text, history)
            if answer:
                return _finish(answer, trace, before, "gemini", model)
        except Exception as exc:
            log.warning("Gemini chat failed, using fallback: %s", exc)
            db.rollback()
            answer, trace = _fallback_chat(db, message, shipment_ref)
            return _finish(answer, trace, before, "fallback", None, f"Gemini unavailable ({type(exc).__name__}).")
    answer, trace = _fallback_chat(db, message, shipment_ref)
    return _finish(answer, trace, before, "fallback", None, "GEMINI_API_KEY not set.")


__all__ = ["explain_shipment", "chat", "agent_enabled", "ToolError"]
