"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatUtcDateTime } from "@/lib/format";
import { SourceBadge } from "@/components/SourceBadge";
import { AlertTriangle, Check, CheckCircle2, ShieldAlert } from "lucide-react";

export default function AlertsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"alerts" | "quality">("alerts");
  const [statusFilter, setStatusFilter] = useState<string>("ACTIVE");

  const { data: alerts = [] } = useQuery({
    queryKey: ["alerts"],
    queryFn: () => api.getAlerts(),
  });

  const { data: rejections = [] } = useQuery({
    queryKey: ["quality", "rejections"],
    queryFn: () => api.getRejections(),
  });

  const filteredAlerts = alerts.filter((a) => {
    if (statusFilter === "ACTIVE") return a.status !== "RESOLVED";
    if (statusFilter === "RESOLVED") return a.status === "RESOLVED";
    return true;
  });

  const handleAck = async (id: string) => {
    await api.ackAlert(id);
    queryClient.invalidateQueries();
  };

  const handleResolve = async (id: string) => {
    await api.resolveAlert(id);
    queryClient.invalidateQueries();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#15392D]">Alerts & Data Quality</h1>
          <p className="text-xs text-[#5C7065]">
            Rule-based operational alerts and rejected invalid/out-of-order ingestion ledger
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("alerts")}
            className={`rounded-lg px-3 py-1.5 font-medium ${
              tab === "alerts" ? "bg-[#1D4A35] text-[#EEE5D4]" : "text-[#5C7065] hover:text-[#15392D]"
            }`}
          >
            Operational Alerts ({alerts.filter((a) => a.status !== "RESOLVED").length})
          </button>
          <button
            type="button"
            onClick={() => setTab("quality")}
            className={`rounded-lg px-3 py-1.5 font-medium ${
              tab === "quality" ? "bg-[#1D4A35] text-[#EEE5D4]" : "text-[#5C7065] hover:text-[#15392D]"
            }`}
          >
            Data Quality / Rejected ({rejections.length})
          </button>
        </div>
      </div>

      {tab === "alerts" ? (
        <div className="space-y-3">
          <div className="flex gap-2 text-xs">
            {(["ACTIVE", "RESOLVED", "ALL"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`rounded-lg border px-3 py-1 font-medium ${
                  statusFilter === f
                    ? "border-[#1D4A35] bg-[#1D4A35] text-[#EEE5D4]"
                    : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-6 text-xs text-[#5C7065]">
              No alerts in this filter.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredAlerts.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          a.severity === "CRITICAL"
                            ? "bg-[#FBEAE6] text-[#F2462E]"
                            : a.severity === "WARNING"
                            ? "bg-[#F5E9CE] text-[#9A6312]"
                            : "bg-[#DFE8D3] text-[#1D4A35]"
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        {a.severity}
                      </span>
                      <span className="font-semibold text-[#15392D]">{a.title}</span>
                      <Link href={`/shipments/${a.shipment_id}`} className="font-mono-num font-semibold text-[#1D4A35] underline">
                        {a.tracking_code}
                      </Link>
                      <span className="rounded-full border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-0.5 text-[10px] text-[#5C7065]">
                        {a.status}
                      </span>
                    </div>
                    <p className="text-[#5C7065]">{a.explanation}</p>
                    <div className="font-mono-num text-[11px] text-[#5C7065]">
                      Opened: {formatUtcDateTime(a.opened_at)}
                      {a.resolved_at ? ` · Resolved (${a.resolution}): ${formatUtcDateTime(a.resolved_at)}` : ""}
                    </div>
                  </div>

                  {a.status !== "RESOLVED" ? (
                    <div className="flex items-center gap-2">
                      {a.status === "OPEN" ? (
                        <button
                          type="button"
                          onClick={() => handleAck(a.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 font-medium text-[#15392D] hover:border-[#1D4A35]"
                        >
                          <Check className="h-3.5 w-3.5" /> Ack
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleResolve(a.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1D4A35] px-2.5 py-1.5 font-medium text-[#EEE5D4] hover:bg-[#15392D]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]">
          {rejections.length === 0 ? (
            <div className="p-6 text-xs text-[#5C7065]">No rejected events recorded yet.</div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCD0BA] bg-[#EFE8D9] text-[11px] font-semibold text-[#5C7065] uppercase">
                  <th className="px-4 py-2.5">Received (UTC)</th>
                  <th className="px-4 py-2.5">Shipment</th>
                  <th className="px-4 py-2.5">Attempted Event</th>
                  <th className="px-4 py-2.5">Reason Code</th>
                  <th className="px-4 py-2.5">Detail</th>
                  <th className="px-4 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCD0BA]/70">
                {rejections.map((r) => (
                  <tr key={r.id} className="hover:bg-[#EFE7D8]">
                    <td className="px-4 py-2.5 font-mono-num text-[#5C7065]">{formatUtcDateTime(r.received_at)}</td>
                    <td className="px-4 py-2.5 font-mono-num font-semibold text-[#15392D]">
                      {r.shipment_id ? (
                        <Link href={`/shipments/${r.shipment_id}`} className="hover:underline">
                          {r.tracking_code ?? r.shipment_id}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-[#15392D]">{r.attempted_event_type ?? "—"}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FBEAE6] px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#F2462E]">
                        <ShieldAlert className="h-3 w-3" /> {r.reason_code}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[#15392D]">{r.reason_detail}</td>
                    <td className="px-4 py-2.5">
                      <SourceBadge source={r.source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
