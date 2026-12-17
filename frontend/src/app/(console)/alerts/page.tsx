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
          <h1 className="text-base font-semibold text-[#F3EAD7]">Alerts & Data Quality</h1>
          <p className="text-xs text-[#8A97B0]">
            Rule-based operational alerts and rejected invalid/out-of-order ingestion ledger
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#24304A] bg-[#121A2B] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("alerts")}
            className={`rounded px-3 py-1.5 font-medium ${
              tab === "alerts" ? "bg-[#F3EAD7] text-[#0B1220]" : "text-[#8A97B0] hover:text-[#E8ECF4]"
            }`}
          >
            Operational Alerts ({alerts.filter((a) => a.status !== "RESOLVED").length})
          </button>
          <button
            type="button"
            onClick={() => setTab("quality")}
            className={`rounded px-3 py-1.5 font-medium ${
              tab === "quality" ? "bg-[#F3EAD7] text-[#0B1220]" : "text-[#8A97B0] hover:text-[#E8ECF4]"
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
                className={`rounded border px-3 py-1 ${
                  statusFilter === f
                    ? "border-[#F3EAD7] bg-[#172136] text-[#F3EAD7]"
                    : "border-[#24304A] bg-[#121A2B] text-[#8A97B0]"
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-6 text-xs text-[#8A97B0]">
              No alerts in this filter.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredAlerts.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          a.severity === "CRITICAL"
                            ? "bg-[#F0595A]/20 text-[#F0595A]"
                            : a.severity === "WARNING"
                            ? "bg-[#F5B94A]/20 text-[#F5B94A]"
                            : "bg-[#38BDF8]/20 text-[#38BDF8]"
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        {a.severity}
                      </span>
                      <span className="font-semibold text-[#E8ECF4]">{a.title}</span>
                      <Link href={`/shipments/${a.shipment_id}`} className="font-mono-num text-[#F3EAD7] underline">
                        {a.tracking_code}
                      </Link>
                      <span className="rounded border border-[#24304A] px-1.5 py-0.5 text-[10px] text-[#8A97B0]">
                        {a.status}
                      </span>
                    </div>
                    <p className="text-[#8A97B0]">{a.explanation}</p>
                    <div className="font-mono-num text-[11px] text-[#8A97B0]">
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
                          className="inline-flex items-center gap-1 rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-1.5 text-[#E8ECF4] hover:border-[#F5B94A]"
                        >
                          <Check className="h-3.5 w-3.5" /> Ack
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => handleResolve(a.id)}
                        className="inline-flex items-center gap-1 rounded border border-[#2DD4A7]/50 bg-[#2DD4A7]/15 px-2.5 py-1.5 text-[#2DD4A7] hover:bg-[#2DD4A7]/25"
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
        <div className="overflow-x-auto rounded-lg border border-[#24304A] bg-[#121A2B]">
          {rejections.length === 0 ? (
            <div className="p-6 text-xs text-[#8A97B0]">No rejected events recorded yet.</div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#24304A] text-[11px] text-[#8A97B0] uppercase">
                  <th className="px-4 py-2.5">Received (UTC)</th>
                  <th className="px-4 py-2.5">Shipment</th>
                  <th className="px-4 py-2.5">Attempted Event</th>
                  <th className="px-4 py-2.5">Reason Code</th>
                  <th className="px-4 py-2.5">Detail</th>
                  <th className="px-4 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#24304A]/60">
                {rejections.map((r) => (
                  <tr key={r.id} className="hover:bg-[#172136]">
                    <td className="px-4 py-2.5 font-mono-num text-[#8A97B0]">{formatUtcDateTime(r.received_at)}</td>
                    <td className="px-4 py-2.5 font-mono-num text-[#F3EAD7]">
                      {r.shipment_id ? (
                        <Link href={`/shipments/${r.shipment_id}`} className="hover:underline">
                          {r.tracking_code ?? r.shipment_id}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-num text-[#E8ECF4]">{r.attempted_event_type ?? "—"}</td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1 rounded bg-[#F0595A]/20 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#F0595A]">
                        <ShieldAlert className="h-3 w-3" /> {r.reason_code}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[#E8ECF4]">{r.reason_detail}</td>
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
