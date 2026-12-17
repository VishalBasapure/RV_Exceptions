"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatRelativeMinutes, formatSignalAge, priorityBadgeStyle, statusColor } from "@/lib/format";
import { HealthPill } from "@/components/HealthPill";
import { SourceBadge } from "@/components/SourceBadge";
import { DispatchModal } from "@/components/DispatchModal";
import { Plus, Search } from "lucide-react";

export default function ShipmentsBoardPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [health, setHealth] = useState("");
  const [priority, setPriority] = useState("");
  const [source, setSource] = useState("");
  const [dispatchOpen, setDispatchOpen] = useState(false);

  const { data: shipments = [], isLoading } = useQuery({
    queryKey: ["shipments", { q, status, health, priority, source }],
    queryFn: () =>
      api.getShipments({
        q: q || undefined,
        status: status || undefined,
        health: health || undefined,
        priority: priority || undefined,
        source: source || undefined,
      }),
  });

  const { data: simStatus } = useQuery({
    queryKey: ["sim", "status"],
    queryFn: () => api.getSimStatus(),
  });

  const clockNow = simStatus?.sim_now ?? new Date().toISOString();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[#E6DCC6]">Shipments Board</h1>
          <p className="text-xs text-[#94A3B8]">Filterable paper manifest, health scores, SLA risk, and live ETA countdowns</p>
        </div>
        <button
          type="button"
          onClick={() => setDispatchOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#E6DCC6] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#e7dac1]"
        >
          <Plus className="h-3.5 w-3.5" />
          Dispatch Shipment
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#283548] bg-[#172033] p-3 text-xs sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
          <input
            type="text"
            placeholder="Search tracking code, SKU, driver, hub..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full rounded border border-[#283548] bg-[#0F172A] py-2 pr-3 pl-8 text-[#F1F5F9] placeholder:text-[#94A3B8]"
          />
        </div>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
        >
          <option value="">All Statuses</option>
          <option value="ORDER_PLACED">ORDER_PLACED</option>
          <option value="PACKED_AT_WAREHOUSE">PACKED_AT_WAREHOUSE</option>
          <option value="IN_TRANSIT">IN_TRANSIT</option>
          <option value="OUT_FOR_DELIVERY">OUT_FOR_DELIVERY</option>
          <option value="EXCEPTION">EXCEPTION</option>
          <option value="DELIVERED">DELIVERED</option>
        </select>

        <select
          value={health}
          onChange={(e) => setHealth(e.target.value)}
          className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
        >
          <option value="">All Health Bands</option>
          <option value="HEALTHY">HEALTHY</option>
          <option value="WATCH">WATCH</option>
          <option value="AT_RISK">AT_RISK</option>
        </select>

        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
        >
          <option value="">All Priorities</option>
          <option value="STANDARD">STANDARD</option>
          <option value="RUSH">RUSH</option>
          <option value="CRITICAL">CRITICAL</option>
        </select>

        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
        >
          <option value="">All Sources</option>
          <option value="SIMULATED">SIMULATED</option>
          <option value="DEVICE">DEVICE (REAL GPS)</option>
          <option value="MANUAL">MANUAL</option>
          <option value="API">API</option>
        </select>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-lg border border-[#283548] bg-[#172033]" />
      ) : shipments.length === 0 ? (
        <div className="rounded-lg border border-[#283548] bg-[#172033] p-8 text-center text-xs text-[#94A3B8]">
          No shipments match these filters.
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-[#283548] bg-[#172033] md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#283548] text-[11px] text-[#94A3B8] uppercase">
                  <th className="px-3.5 py-2.5">Tracking</th>
                  <th className="px-3.5 py-2.5">Route</th>
                  <th className="px-3.5 py-2.5">Cargo & Driver</th>
                  <th className="px-3.5 py-2.5">Priority</th>
                  <th className="px-3.5 py-2.5">Display Status</th>
                  <th className="px-3.5 py-2.5">Health</th>
                  <th className="px-3.5 py-2.5">SLA Risk</th>
                  <th className="px-3.5 py-2.5">ETA / Signal</th>
                  <th className="px-3.5 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#283548]/60">
                {shipments.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => router.push(`/shipments/${s.id}`)}
                    className="cursor-pointer transition-colors hover:bg-[#1E293B]"
                  >
                    <td className="px-3.5 py-3 font-mono-num font-semibold text-[#E6DCC6]">
                      <Link href={`/shipments/${s.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                        {s.tracking_code}
                      </Link>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-medium text-[#F1F5F9]">
                        {s.origin_code} → {s.destination_code}
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        {s.corridor_label} · {Math.round(s.route_progress_km)}/{Math.round(s.planned_distance_km)} km
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-mono-num text-[#F1F5F9]">
                        {s.product_sku} ({s.quantity_cases} cs)
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        {s.truck_code ?? "Unassigned"} · {s.driver_name ?? "—"}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(s.priority)}`}>
                        {s.priority}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 font-semibold" style={{ color: statusColor(s.display_status) }}>
                      ● {s.display_status}
                    </td>
                    <td className="px-3.5 py-3">
                      <HealthPill score={s.health_score} band={s.health_band} />
                    </td>
                    <td className="px-3.5 py-3 font-mono-num font-semibold">
                      {s.sla_risk_pct !== null ? `${s.sla_risk_pct}%` : "—"}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-mono-num text-[#F1F5F9]">
                        {s.current_status === "DELIVERED" ? "Delivered" : formatRelativeMinutes(s.promised_at, clockNow)}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#94A3B8]">
                        {formatSignalAge(s.last_telemetry_at, clockNow)}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <SourceBadge source={s.data_source} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 md:hidden">
            {shipments.map((s) => (
              <Link
                key={s.id}
                href={`/shipments/${s.id}`}
                className="block rounded-lg border border-[#283548] bg-[#172033] p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-bold text-[#E6DCC6]">{s.tracking_code}</span>
                  <SourceBadge source={s.data_source} />
                </div>
                <div className="mt-1 flex items-center justify-between text-[#94A3B8]">
                  <span>
                    {s.origin_code} → {s.destination_code} ({s.truck_code})
                  </span>
                  <span style={{ color: statusColor(s.display_status) }} className="font-semibold">
                    {s.display_status}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <HealthPill score={s.health_score} band={s.health_band} />
                  <span className="font-mono-num text-[#F1F5F9]">{formatRelativeMinutes(s.promised_at, clockNow)}</span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      <DispatchModal
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        onCreated={(id) => router.push(`/shipments/${id}`)}
      />
    </div>
  );
}
