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
2. To explain a shipment: call get_shipment_status, get_shipment_timeline, and predict_eta_ml (XGBoost ETA & delay risk). If it is late or at risk (sla_risk_pct >= 40 or delay_minutes > 0), also call check_inventory with its destination_code and product_sku, and call recommend_best_route for origin_code -> destination_code.
3. If the shipment is late/at risk, call draft_customer_message with a short polite message containing the projected arrival. If inventory at the destination is LOW_STOCK, CRITICAL or OUT_OF_STOCK, also call propose_restock using recommended_restock_cases.
4. You can NEVER execute actions yourself. Proposals wait for a human to click Approve. Say so.
5. Reply in simple English an operations manager understands in 20 seconds. Format:
   **Status:** one line (on time / at risk / late by X min, XGBoost ETA & range)
   **Why:** 2-4 short bullets with the root cause, citing the evidence (speed, exception, GPS signal, XGBoost factors, timeline event)
   **Route & Impact:** best route recommendation + stock/customer impact in 1-2 bullets
   **Next step:** what you proposed and that it awaits approval
Keep it under 155 words. Use IST times exactly as given by tools."""


def _summarize_result(result: dict[str, Any]) -> str:
    if "error" in result:
        return f"error: {result['error']}"
    if "proposal_id" in result:
        return f"proposal created ({result.get('status')})"
    if "predicted_eta_minutes" in result:
        return f"XGBoost ETA {result.get('predicted_eta_minutes')}m · ML risk {result.get('ml_delay_risk_pct')}%"
    if "recommended_via" in result:
        return f"best route {result.get('recommended_via')} ({result.get('eta_minutes')}m · {result.get('co2_kg')} kg CO2)"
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


def analyze_stateless_snapshot(
    *,
    shipment: dict[str, Any],
    events: list[dict[str, Any]] | None = None,
    destination_inventory: dict[str, Any] | None = None,
    warehouses: list[dict[str, Any]] | None = None,
    question: str | None = None,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Stateless Gemini Flash-Lite + XGBoost + NetworkX analyzer for Supabase / SaaS mode."""
    import json as _json
    from app.ml import predict_eta_and_risk
    from app.services.optimizer import recommend_routes

    t0 = time.perf_counter()
    ml_res = predict_eta_and_risk(
        planned_distance_km=float(shipment.get("planned_distance_km") or 50.0),
        route_progress_km=float(shipment.get("route_progress_km") or 0.0),
        weight_kg=float(shipment.get("weight_kg") or 950.0),
        quantity_cases=int(shipment.get("quantity_cases") or 80),
        priority=str(shipment.get("priority") or "STANDARD"),
        transport_mode=str(shipment.get("transport_mode") or "ROAD"),
        corridor_label=shipment.get("corridor_label"),
        current_speed_kmh=float(shipment["speed_kmh"]) if shipment.get("speed_kmh") is not None else None,
        deviation_km=float(shipment.get("deviation_km") or 0.0),
        signal_lost=bool(shipment.get("signal_lost")),
        exception_type=shipment.get("exception_type"),
    )
    t_ml = round((time.perf_counter() - t0) * 1000)

    trace: list[dict[str, Any]] = [
        {
            "tool": "predict_eta_ml",
            "args": {"shipment": shipment.get("tracking_code")},
            "summary": _summarize_result(ml_res),
            "ok": True,
            "ms": t_ml,
        }
    ]

    orig_code = str(shipment.get("origin_code") or "BLR")
    dest_code = str(shipment.get("destination_code") or "MYS")
    route_res: dict[str, Any] | None = None
    if orig_code != dest_code:
        t1 = time.perf_counter()
        try:
            plan = recommend_routes(
                origin_code=orig_code,
                destination_code=dest_code,
                custom_nodes=warehouses or [],
                weight_kg=float(shipment.get("weight_kg") or 950.0),
                quantity_cases=int(shipment.get("quantity_cases") or 80),
                priority=str(shipment.get("priority") or "STANDARD"),
                transport_mode=str(shipment.get("transport_mode") or "ROAD"),
                k_paths=3,
            )
            rec = plan.get("recommended") or {}
            route_res = {
                "recommended_via": rec.get("via_summary"),
                "corridors": rec.get("corridors_summary"),
                "eta_minutes": rec.get("predicted_eta_minutes"),
                "co2_kg": rec.get("co2_kg"),
                "delay_risk_pct": rec.get("delay_risk_pct"),
                "savings": plan.get("savings"),
            }
            trace.append(
                {
                    "tool": "recommend_best_route",
                    "args": {"origin_code": orig_code, "destination_code": dest_code},
                    "summary": _summarize_result(route_res),
                    "ok": True,
                    "ms": round((time.perf_counter() - t1) * 1000),
                }
            )
        except ValueError:
            route_res = None

    if destination_inventory:
        trace.append(
            {
                "tool": "check_inventory",
                "args": {"location_code": dest_code, "sku": shipment.get("product_sku")},
                "summary": f"{destination_inventory.get('product_sku')} {destination_inventory.get('status_band')} · {destination_inventory.get('days_of_supply')} days left",
                "ok": True,
                "ms": 1,
            }
        )

    facts_bundle = {
        "shipment": {
            "tracking_code": shipment.get("tracking_code"),
            "route": f"{shipment.get('origin_name')} ({orig_code}) -> {shipment.get('destination_name')} ({dest_code})",
            "status": shipment.get("current_status"),
            "display_status": shipment.get("display_status"),
            "speed_kmh": shipment.get("speed_kmh"),
            "progress_km": f"{shipment.get('route_progress_km')}/{shipment.get('planned_distance_km')} km",
            "sla_risk_pct": shipment.get("sla_risk_pct"),
            "exception_type": shipment.get("exception_type"),
            "signal_lost": shipment.get("signal_lost"),
            "why_late_summary": shipment.get("why_late_summary"),
        },
        "xgboost_eta": ml_res,
        "networkx_best_route": route_res,
        "destination_inventory": destination_inventory,
        "recent_events": (events or [])[-6:],
    }

    if agent_enabled():
        try:
            from google import genai
            from google.genai import types

            settings = get_settings()
            client = genai.Client(api_key=settings.gemini_api_key)
            candidates = []
            for m in (settings.gemini_model, settings.gemini_fallback_model, "gemini-2.5-flash-lite", "gemini-2.0-flash-lite"):
                if m and m not in candidates:
                    candidates.append(m)

            user_q = (question or "").strip() or f"Explain shipment {shipment.get('tracking_code')}: why is it at risk/late, XGBoost ETA, best route, and inventory impact."
            prompt = f"Grounded live operational facts JSON:\n{_json.dumps(facts_bundle, default=str)}\n\nUser request: {user_q}"
            contents: list[Any] = []
            for turn in (history or [])[-6:]:
                role = "model" if turn.get("role") in {"assistant", "model"} else "user"
                if turn.get("text"):
                    contents.append(types.Content(role=role, parts=[types.Part.from_text(text=turn["text"][:1500])]))
            contents.append(types.Content(role="user", parts=[types.Part.from_text(text=prompt)]))

            for model in candidates:
                try:
                    resp = client.models.generate_content(
                        model=model,
                        contents=contents,
                        config=types.GenerateContentConfig(system_instruction=SYSTEM_PROMPT, temperature=0.2),
                    )
                    if resp.text:
                        return {
                            "answer": resp.text.strip(),
                            "mode": "gemini",
                            "model": model,
                            "tool_calls": trace,
                            "proposals": [],
                            "notice": None,
                        }
                except Exception as inner_exc:
                    if not any(c in str(inner_exc) for c in ("NOT_FOUND", "404", "RESOURCE_EXHAUSTED", "429", "503")):
                        raise
        except Exception as exc:
            log.warning("Stateless Gemini failed, using ML fallback: %s", exc)

    # Rule + XGBoost + NetworkX fallback when Gemini key is unset or offline
    eta_m = ml_res["predicted_eta_minutes"]
    opt_m = ml_res["optimistic_eta_minutes"]
    pess_m = ml_res["pessimistic_eta_minutes"]
    factors = [f"{f['factor']} (+{f['impact_minutes']}m)" for f in ml_res.get("factors", [])[:3]]
    why_bullets = factors or [shipment.get("why_late_summary") or "Tracking within normal corridor parameters."]
    route_line = (
        f"Optimal path **{route_res['recommended_via']}** ({route_res['eta_minutes']} min · {route_res['co2_kg']} kg CO2e)."
        if route_res and route_res.get("recommended_via")
        else "Direct corridor active."
    )
    inv_line = ""
    if destination_inventory:
        inv_line = (
            f"\n- Destination stock ({destination_inventory.get('product_sku')}): "
            f"{destination_inventory.get('available_cases')} cases ({destination_inventory.get('status_band')})."
        )
    ans = (
        f"**Status:** {shipment.get('display_status')} · XGBoost ETA **{eta_m} min** (range {opt_m}–{pess_m} min) · ML delay risk {ml_res['ml_delay_risk_pct']}%\n\n"
        f"**Why:**\n" + "\n".join(f"- {b}" for b in why_bullets) + "\n\n"
        f"**Route & Impact:**\n- {route_line}{inv_line}"
    )
    return {
        "answer": ans,
        "mode": "fallback",
        "model": "XGBoost + NetworkX",
        "tool_calls": trace,
        "proposals": [],
        "notice": None if agent_enabled() else "GEMINI_API_KEY not set — showing live XGBoost + NetworkX analysis.",
    }


__all__ = ["explain_shipment", "chat", "analyze_stateless_snapshot", "agent_enabled", "ToolError"]
