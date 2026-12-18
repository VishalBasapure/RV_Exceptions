import { NextResponse, type NextRequest } from "next/server";

export interface WebhookEventRecord {
  seq: number;
  received_at: string;
  type: "INSERT" | "UPDATE" | "DELETE" | "SYNC";
  table: string;
  schema: string;
  record_id: string | null;
  record: Record<string, unknown> | null;
  old_record: Record<string, unknown> | null;
  summary: string;
}

const MAX_EVENTS = 100;
let seqCounter = 0;
let lastWebhookAt: string | null = null;
const recentEvents: WebhookEventRecord[] = [];
const streamListeners = new Set<(ev: WebhookEventRecord) => void>();

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.SUPABASE_WEBHOOK_SECRET;
  if (expectedSecret) {
    const provided =
      request.headers.get("x-nocap-webhook-secret") ??
      request.headers.get("x-suppykodi-webhook-secret") ??
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (provided !== expectedSecret) {
      return NextResponse.json({ error: "Invalid webhook secret" }, { status: 401 });
    }
  }

  let body: {
    type?: string;
    table?: string;
    schema?: string;
    record?: Record<string, unknown> | null;
    old_record?: Record<string, unknown> | null;
  } = {};

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload" }, { status: 400 });
  }

  seqCounter += 1;
  const nowIso = new Date().toISOString();
  lastWebhookAt = nowIso;

  const eventType =
    body.type === "INSERT" || body.type === "UPDATE" || body.type === "DELETE"
      ? body.type
      : "SYNC";
  const table = String(body.table ?? "unknown");
  const record = body.record ?? null;
  const oldRecord = body.old_record ?? null;
  const ref = record ?? oldRecord;
  const recordId =
    ref && typeof ref.id === "string"
      ? ref.id
      : ref && typeof ref.tracking_code === "string"
        ? ref.tracking_code
        : null;

  const entry: WebhookEventRecord = {
    seq: seqCounter,
    received_at: nowIso,
    type: eventType,
    table,
    schema: String(body.schema ?? "public"),
    record_id: recordId,
    record,
    old_record: oldRecord,
    summary: `${eventType} on ${table}${recordId ? ` (${recordId})` : ""}`,
  };

  recentEvents.unshift(entry);
  if (recentEvents.length > MAX_EVENTS) {
    recentEvents.length = MAX_EVENTS;
  }

  for (const send of streamListeners) {
    try {
      send(entry);
    } catch {
      // ignore closed stream
    }
  }

  return NextResponse.json({
    ok: true,
    seq: seqCounter,
    received_at: nowIso,
    entry,
  });
}

export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("stream") === "1") {
    const orgIdFilter = request.nextUrl.searchParams.get("orgId");
    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const send = (ev: WebhookEventRecord) => {
          if (orgIdFilter) {
            const rec = ev.record ?? ev.old_record;
            const recOrg = rec && typeof rec.organization_id === "string" ? rec.organization_id : null;
            if (recOrg && recOrg !== orgIdFilter) return;
          }
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        };
        streamListeners.add(send);
        controller.enqueue(encoder.encode(`: connected seq=${seqCounter}\n\n`));

        const keepAlive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: ping\n\n`));
          } catch {
            clearInterval(keepAlive);
          }
        }, 25_000);

        cleanup = () => {
          clearInterval(keepAlive);
          streamListeners.delete(send);
        };
      },
      cancel() {
        cleanup?.();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  const sinceRaw = request.nextUrl.searchParams.get("since");
  const since = sinceRaw ? Number(sinceRaw) : 0;
  const items =
    Number.isFinite(since) && since > 0
      ? recentEvents.filter((ev) => ev.seq > since)
      : recentEvents.slice(0, 25);

  return NextResponse.json({
    ok: true,
    seq: seqCounter,
    last_webhook_at: lastWebhookAt,
    events: items,
  });
}
