import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { AgentChatTurn, AgentResponse, SaaSContext } from "@/types/domain";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = (await request.json()) as {
      message?: string;
      shipment_id?: string;
      history?: AgentChatTurn[];
    };

    const { data: ctxData, error: ctxErr } = await supabase.rpc("get_my_saas_context");
    if (ctxErr || !ctxData) {
      return NextResponse.json({ error: "Active organization membership required" }, { status: 403 });
    }

    const ctx = ctxData as SaaSContext;
    const orgId = ctx.organization?.id;
    const role = ctx.membership?.role;
    if (!orgId || !role) {
      return NextResponse.json({ error: "Organization context not found" }, { status: 403 });
    }

    // Fetch live tenant-scoped operational context from Supabase (respecting RLS)
    const [whRes, shipRes, invRes, alertRes, supRes, poRes] = await Promise.all([
      supabase.from("warehouses").select("id, code, name, city, status").eq("organization_id", orgId),
      supabase
        .from("shipments")
        .select(
          "id, tracking_code, product_sku, quantity_cases, current_status, display_status, health_band, health_score, data_source, current_lat, current_lng, promised_at, last_event_at, why_late_summary"
        )
        .eq("organization_id", orgId)
        .order("created_at", { ascending: false })
        .limit(15),
      supabase
        .from("inventory_levels")
        .select("location_id, product_sku, on_hand_cases, reserved_cases, daily_demand_cases, safety_stock_cases, target_stock_cases")
        .eq("organization_id", orgId)
        .limit(25),
      supabase
        .from("alerts")
        .select("id, severity, title, message, status, opened_at")
        .eq("organization_id", orgId)
        .eq("status", "OPEN")
        .limit(15),
      supabase.from("suppliers").select("id, code, name, status").eq("organization_id", orgId).limit(20),
      supabase.rpc("get_scoped_purchase_orders", { p_org_id: orgId }),
    ]);

    let focusedShipment: Record<string, unknown> | null = null;
    let focusedEvents: Record<string, unknown>[] = [];
    if (body.shipment_id) {
      const [sRes, evRes] = await Promise.all([
        supabase
          .from("shipments")
          .select("*")
          .eq("id", body.shipment_id)
          .eq("organization_id", orgId)
          .maybeSingle(),
        supabase
          .from("shipment_events")
          .select("event_type, channel, location_name, note, occurred_at")
          .eq("shipment_id", body.shipment_id)
          .order("occurred_at", { ascending: false })
          .limit(12),
      ]);
      focusedShipment = (sRes.data as Record<string, unknown> | null) ?? null;
      focusedEvents = (evRes.data as Record<string, unknown>[] | null) ?? [];
    }

    const toolCalls = [
      {
        tool: "supabase_warehouses_and_inventory",
        args: { org_id: orgId },
        ms: 0,
        ok: !invRes.error,
        summary: `Loaded ${whRes.data?.length ?? 0} warehouses & ${invRes.data?.length ?? 0} inventory nodes`,
      },
      {
        tool: "supabase_shipments_and_alerts",
        args: { org_id: orgId, shipment_id: body.shipment_id ?? null },
        ms: 0,
        ok: !shipRes.error,
        summary: `Loaded ${shipRes.data?.length ?? 0} recent shipments & ${alertRes.data?.length ?? 0} open alerts`,
      },
      {
        tool: "supabase_procurement",
        args: { org_id: orgId },
        ms: 0,
        ok: !poRes.error,
        summary: `Loaded ${supRes.data?.length ?? 0} suppliers & ${Array.isArray(poRes.data) ? poRes.data.length : 0} POs`,
      },
    ];

    const question =
      body.message?.trim() ||
      (focusedShipment
        ? `Why is shipment ${String(focusedShipment.tracking_code ?? body.shipment_id)} delayed or at risk, and what should we do next?`
        : "Summarize current supply chain status, stock risks, and pending actions.");

    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";

    if (!apiKey) {
      const fallback: AgentResponse = {
        mode: "fallback",
        model: null,
        answer: `**Live Workspace Summary (${ctx.organization?.name})**\n- Warehouses: ${whRes.data?.length ?? 0}\n- Shipments: ${shipRes.data?.length ?? 0}\n- Open Alerts: ${alertRes.data?.length ?? 0}\n- Purchase Orders: ${Array.isArray(poRes.data) ? poRes.data.length : 0}`,
        tool_calls: toolCalls,
        proposals: [],
        notice: "GEMINI_API_KEY is not configured on the server.",
      };
      return NextResponse.json(fallback);
    }

    const liveContext = {
      organization: ctx.organization?.name,
      caller_role: role,
      warehouses: whRes.data ?? [],
      focused_shipment: focusedShipment,
      focused_shipment_events: focusedEvents,
      recent_shipments: shipRes.data ?? [],
      inventory_levels: invRes.data ?? [],
      open_alerts: alertRes.data ?? [],
      suppliers: supRes.data ?? [],
      purchase_orders: Array.isArray(poRes.data) ? poRes.data.slice(0, 15) : [],
    };

    const historyText = (body.history ?? [])
      .slice(-6)
      .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text}`)
      .join("\n");

    const prompt = [
      "You are No Cap Delivery AI Copilot, an enterprise supply chain operations assistant.",
      "Answer strictly using the live Supabase data provided below. Never invent tracking codes, quantities, or metrics not present in the context.",
      "Be concise, structured with bullet points (**bold** for key figures/IDs), and give clear operational recommendations.",
      `LIVE SUPABASE CONTEXT:\n${JSON.stringify(liveContext)}`,
      historyText ? `CONVERSATION HISTORY:\n${historyText}` : "",
      `USER QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
        }),
      }
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text();
      return NextResponse.json({
        mode: "fallback",
        model,
        answer: `Unable to reach Gemini (${geminiRes.status}). Based on live Supabase data: ${shipRes.data?.length ?? 0} shipments, ${invRes.data?.length ?? 0} inventory records, ${alertRes.data?.length ?? 0} open alerts.`,
        tool_calls: toolCalls,
        proposals: [],
        notice: errText.slice(0, 180),
      } satisfies AgentResponse);
    }

    const geminiJson = (await geminiRes.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const answer =
      geminiJson.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim() || "No response generated from Gemini.";

    const response: AgentResponse = {
      mode: "gemini",
      model,
      answer,
      tool_calls: toolCalls,
      proposals: [],
      notice: null,
    };
    return NextResponse.json(response);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent request failed" },
      { status: 500 }
    );
  }
}
