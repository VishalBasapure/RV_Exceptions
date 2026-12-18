"use client";

import { Fragment, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, Loader2, Mail, PackagePlus, Send, Sparkles, Wrench, X } from "lucide-react";
import { api, IS_MOCK_MODE, IS_SUPABASE_MODE } from "@/lib/api";
import { useSupplyChain } from "@/components/Providers";
import type { AgentChatTurn, AgentProposal, AgentResponse } from "@/types/domain";

/** Tiny safe markdown: **bold**, "- " bullets, blank-line paragraphs. No HTML injection. */
function renderInline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-[#15392D]">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  );
}

function MiniMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length) {
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="ml-4 list-disc space-y-0.5">
          {bullets.map((b, i) => (
            <li key={i}>{renderInline(b)}</li>
          ))}
        </ul>
      );
      bullets = [];
    }
  };
  lines.forEach((raw) => {
    const line = raw.trimEnd();
    const m = line.match(/^\s*[-*•]\s+(.*)$/);
    if (m) {
      bullets.push(m[1]);
      return;
    }
    flush();
    if (line.trim()) blocks.push(<p key={`p-${blocks.length}`}>{renderInline(line)}</p>);
  });
  flush();
  return <div className="space-y-1.5 leading-relaxed text-[#15392D]">{blocks}</div>;
}

function ModeBadge({ res }: { res: AgentResponse | null }) {
  if (!res) return null;
  const label = res.mode === "gemini" ? `Gemini · ${res.model ?? ""}` : res.mode === "mock" ? "Mock mode" : "Rule-based fallback";
  const cls =
    res.mode === "gemini"
      ? "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
      : "border-[#DFC99B] bg-[#F5E9CE] text-[#9A6312]";
  return <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{label}</span>;
}

function ProposalCard({ p, onDone }: { p: AgentProposal; onDone: (msg: string) => void }) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string>(String(p.params.message ?? ""));
  const isNotify = p.kind === "NOTIFY_CUSTOMER";

  const act = async (kind: "approve" | "reject") => {
    setBusy(kind);
    setErr(null);
    try {
      if (kind === "approve") {
        const edited = isNotify && msg.trim() !== String(p.params.message ?? "").trim() ? msg.trim() : undefined;
        const res = await api.approveProposal(p.id, edited);
        const restock = (res.result?.restock ?? null) as { tracking_code?: string } | null;
        onDone(
          isNotify
            ? `✅ Customer notified (audit event #${String(res.result?.audit_seq ?? "—")})`
            : `✅ Restock dispatched as ${restock?.tracking_code ?? "new shipment"}`
        );
      } else {
        await api.rejectProposal(p.id);
        onDone("Proposal rejected.");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-3">
      <div className="flex items-center gap-2 font-semibold text-[#15392D]">
        {isNotify ? <Mail className="h-4 w-4 text-[#1D4A35]" /> : <PackagePlus className="h-4 w-4 text-[#1D4A35]" />}
        <span className="flex-1">{p.title}</span>
        <span className="rounded-full border border-[#DFC99B] bg-[#F5E9CE] px-2 py-0.5 text-[10px] font-semibold text-[#9A6312]">
          Needs approval
        </span>
      </div>
      {isNotify ? (
        <>
          <div className="mt-1 text-[11px] text-[#5C7065]">
            To: {String(p.params.recipient ?? "Customer")} · New ETA: {String(p.params.new_eta ?? "—")}
          </div>
          <textarea
            value={msg}
            onChange={(e) => setMsg(e.target.value)}
            rows={3}
            className="mt-2 w-full rounded-md border border-[#DCD0BA] bg-white px-2 py-1.5 text-[#15392D]"
          />
        </>
      ) : (
        <p className="mt-1 text-[#5C7065]">{p.summary}</p>
      )}
      {err ? <div className="mt-2 text-[#C9331E]">{err}</div> : null}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => act("approve")}
          className="inline-flex items-center gap-1 rounded-md bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-60"
        >
          {busy === "approve" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          Approve
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => act("reject")}
          className="inline-flex items-center gap-1 rounded-md border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-1.5 font-medium text-[#C9331E] disabled:opacity-60"
        >
          <X className="h-3.5 w-3.5" />
          Reject
        </button>
      </div>
    </div>
  );
}

export function AgentPanel({ shipmentId, trackingCode }: { shipmentId: string; trackingCode: string }) {
  const queryClient = useQueryClient();
  const { state, scopedInventory, scopedWarehouses, executeRestock } = useSupplyChain();
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<AgentResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<AgentChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [banner, setBanner] = useState<string | null>(null);
  const [approvingRestock, setApprovingRestock] = useState(false);

  const shipment = state.shipments.find((s) => s.id === shipmentId);
  const destInv = shipment
    ? scopedInventory.find(
        (inv) =>
          (inv.location_id === shipment.destination_id || inv.location_code === shipment.destination_code) &&
          inv.product_sku === shipment.product_sku
      ) ?? null
    : null;

  const { data: pending = [], refetch } = useQuery({
    queryKey: ["agent-proposals", shipmentId],
    queryFn: () => api.getAgentProposals({ shipment_id: shipmentId }),
  });

  const run = async (question?: string) => {
    setLoading(true);
    setError(null);
    setBanner(null);
    try {
      let out: AgentResponse;
      if ((IS_SUPABASE_MODE || IS_MOCK_MODE) && shipment) {
        const whNodes = scopedWarehouses.map((w) => ({
          id: w.legacy_location_id ?? w.id,
          code: w.code,
          name: w.name,
          kind: w.warehouse_type,
          lat: w.lat,
          lng: w.lng,
        }));
        out = await api.analyzeShipmentSnapshot({
          shipment,
          events: state.eventsByShipment[shipmentId] ?? [],
          destination_inventory: destInv,
          warehouses: whNodes,
          question,
          history,
        });
      } else {
        out = question
          ? await api.agentChat(question, shipmentId, history)
          : await api.explainShipment(shipmentId);
      }
      setRes(out);
      setHistory((h) => [
        ...h,
        { role: "user" as const, text: question ?? `Why is ${trackingCode} late?` },
        { role: "assistant" as const, text: out.answer },
      ].slice(-10));
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Agent failed");
    } finally {
      setLoading(false);
    }
  };

  const onProposalDone = async (msg: string) => {
    setBanner(msg);
    await refetch();
    await queryClient.invalidateQueries({ queryKey: ["shipment-events", shipmentId] });
    await queryClient.invalidateQueries({ queryKey: ["shipment", shipmentId] });
    await queryClient.invalidateQueries({ queryKey: ["inventory"] });
  };

  return (
    <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-[#1D4A35]" />
        <span className="font-semibold tracking-wider text-[#15392D] uppercase">No Cap Delivery AI Copilot</span>
        <span className="flex-1" />
        <ModeBadge res={res} />
      </div>

      <button
        type="button"
        disabled={loading}
        onClick={() => run()}
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4A35] px-3 py-2 font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
        {loading ? "Agent is investigating…" : "Why is this late? Ask the AI agent"}
      </button>

      {error ? (
        <div className="mt-2 rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-2 text-[#C9331E]">{error}</div>
      ) : null}

      {res ? (
        <div className="mt-3 space-y-3">
          {res.tool_calls.length ? (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">Agent steps</div>
              {res.tool_calls.map((t, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[11px] text-[#5C7065]">
                  <Wrench className={`h-3 w-3 ${t.ok ? "text-[#1D4A35]" : "text-[#C9331E]"}`} />
                  <span className="font-mono-num font-semibold text-[#15392D]">{t.tool}</span>
                  <span>→ {t.summary}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="rounded-lg border border-[#DCD0BA] bg-white/70 p-3">
            <MiniMarkdown text={res.answer} />
          </div>
          {res.notice ? <div className="text-[11px] text-[#9A6312]">{res.notice}</div> : null}
        </div>
      ) : null}

      {banner ? (
        <div className="mt-3 rounded-lg border border-[#C5D4B4] bg-[#DFE8D3] px-3 py-2 font-medium text-[#1D4A35]">{banner}</div>
      ) : null}

      {pending.length ? (
        <div className="mt-3 space-y-2">
          <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
            Proposed actions · nothing runs until you approve
          </div>
          {pending.map((p) => (
            <ProposalCard key={p.id} p={p} onDone={onProposalDone} />
          ))}
        </div>
      ) : res && (IS_SUPABASE_MODE || IS_MOCK_MODE) && destInv && destInv.status_band !== "HEALTHY" ? (
        <div className="mt-3 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-3">
          <div className="flex items-center gap-2 font-semibold text-[#15392D]">
            <PackagePlus className="h-4 w-4 text-[#1D4A35]" />
            <span className="flex-1">
              Restock {Math.max(20, destInv.recommended_cases || 40)} cases of {destInv.product_sku} to{" "}
              {destInv.location_name}
            </span>
            <span className="rounded-full border border-[#DFC99B] bg-[#F5E9CE] px-2 py-0.5 text-[10px] font-semibold text-[#9A6312]">
              Needs approval
            </span>
          </div>
          <p className="mt-1 text-[#5C7065]">{destInv.rationale}</p>
          <div className="mt-2">
            <button
              type="button"
              disabled={approvingRestock}
              onClick={async () => {
                setApprovingRestock(true);
                try {
                  const cases = Math.max(20, destInv.recommended_cases || 40);
                  const r = await executeRestock(destInv.location_id, destInv.product_sku, cases, "CRITICAL");
                  setBanner(`✅ Restock approved & dispatched (${r.tracking_code ?? r.status})`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Restock failed");
                } finally {
                  setApprovingRestock(false);
                }
              }}
              className="inline-flex items-center gap-1 rounded-md bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-60"
            >
              {approvingRestock ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Approve Restock
            </button>
          </div>
        </div>
      ) : null}

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const q = input.trim();
          if (!q || loading) return;
          setInput("");
          run(q);
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a follow-up… e.g. will the branch run out of stock?"
          className="flex-1 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 text-[#1D4A35] disabled:opacity-50"
          aria-label="Send"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
