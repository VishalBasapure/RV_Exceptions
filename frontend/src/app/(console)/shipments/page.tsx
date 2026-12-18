"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSupplyChain } from "@/components/Providers";
import { formatRelativeMinutes, formatSignalAge, priorityBadgeStyle, statusColor } from "@/lib/format";
import { HealthPill } from "@/components/HealthPill";
import { SourceBadge } from "@/components/SourceBadge";
import { InfoEye } from "@/components/InfoEye";
import { DispatchModal } from "@/components/DispatchModal";
import { DriverFleetPanel } from "@/components/DriverFleetPanel";
import { Plus, Search } from "lucide-react";

export default function ShipmentsBoardPage() {
  const router = useRouter();
  const { state, scopedShipments } = useSupplyChain();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [health, setHealth] = useState("");
  const [priority, setPriority] = useState("");
  const [source, setSource] = useState("");
  const [dispatchOpen, setDispatchOpen] = useState(false);

  const isLoading = false;
  const shipments = useMemo(() => {
    let list = scopedShipments;
    if (q) {
      const needle = q.toLowerCase();
      list = list.filter(
        (s) =>
          s.tracking_code.toLowerCase().includes(needle) ||
          s.product_sku.toLowerCase().includes(needle) ||
          s.origin_code.toLowerCase().includes(needle) ||
          s.destination_code.toLowerCase().includes(needle) ||
          (s.truck_code ?? "").toLowerCase().includes(needle)
      );
    }
    if (status) list = list.filter((s) => s.current_status === status);
    if (health) list = list.filter((s) => s.health_band === health);
    if (priority) list = list.filter((s) => s.priority === priority);
    if (source) list = list.filter((s) => s.data_source === source);
    return list;
  }, [scopedShipments, q, status, health, priority, source]);

  const clockNow = state.simStatus.sim_now;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#15392D]">Shipments Board</h1>
          <p className="text-xs text-[#5C7065]">Filterable paper manifest, health scores, SLA risk, and live ETA countdowns</p>
        </div>
        <button
          type="button"
          onClick={() => setDispatchOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3.5 py-2 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
        >
          <Plus className="h-3.5 w-3.5" />
          Dispatch Shipment
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3 text-xs sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <Search className="absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#5C7065]" />
          <input
            type="text"
            placeholder="Search tracking code, SKU, driver, hub..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] py-2 pr-3 pl-8 text-[#15392D] placeholder:text-[#7E8D83]"
          />
        </div>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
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
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        >
          <option value="">All Health Bands</option>
          <option value="HEALTHY">HEALTHY</option>
          <option value="WATCH">WATCH</option>
          <option value="AT_RISK">AT_RISK</option>
        </select>

        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        >
          <option value="">All Priorities</option>
          <option value="STANDARD">STANDARD</option>
          <option value="RUSH">RUSH</option>
          <option value="CRITICAL">CRITICAL</option>
        </select>

        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        >
          <option value="">All Sources</option>
          <option value="DEVICE">DEVICE (REAL GPS)</option>
          <option value="MANUAL">MANUAL</option>
          <option value="API">API</option>
        </select>
      </div>

      {isLoading ? (
        <div className="h-64 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]" />
      ) : shipments.length === 0 ? (
        <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-8 text-center text-xs text-[#5C7065]">
          No shipments match these filters.
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCD0BA] bg-[#EFE8D9] text-[11px] font-semibold text-[#5C7065] uppercase">
                  <th className="px-3.5 py-2.5">Tracking</th>
                  <th className="px-3.5 py-2.5">Route</th>
                  <th className="px-3.5 py-2.5">Cargo & Driver</th>
                  <th className="px-3.5 py-2.5">Priority</th>
                  <th className="px-3.5 py-2.5">Display Status</th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      Health
                      <InfoEye title="Shipment Health" description="0-100 operational score factoring SLA buffer, route delays, and GPS freshness." />
                    </span>
                  </th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      SLA Risk
                      <InfoEye title="SLA Risk" description="Estimated probability of missing the promised delivery window." />
                    </span>
                  </th>
                  <th className="px-3.5 py-2.5">ETA / Signal</th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      Source
                      <InfoEye title="Telemetry Origin" description="DEVICE = live mobile driver GPS; MANUAL = warehouse/operator milestone entry; API = external webhook." />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCD0BA]/70">
                {shipments.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => router.push(`/shipments/${s.id}`)}
                    className="cursor-pointer transition-colors hover:bg-[#EFE7D8]"
                  >
                    <td className="px-3.5 py-3 font-mono-num font-bold text-[#15392D]">
                      <Link href={`/shipments/${s.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                        {s.tracking_code}
                      </Link>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-semibold text-[#15392D]">
                        {s.origin_code} → {s.destination_code}
                      </div>
                      <div className="text-[11px] text-[#5C7065]">
                        {s.corridor_label} · {Math.round(s.route_progress_km)}/{Math.round(s.planned_distance_km)} km
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-mono-num font-medium text-[#15392D]">
                        {s.product_sku} ({s.quantity_cases} cs)
                      </div>
                      <div className="text-[11px] text-[#5C7065]">
                        {s.truck_code ?? "Unassigned"} · {s.driver_name ?? "—"}
                      </div>
                    </td>
                    <td className="px-3.5 py-3">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(s.priority)}`}>
                        {s.priority}
                      </span>
                    </td>
                    <td className="px-3.5 py-3 font-semibold" style={{ color: statusColor(s.display_status) }}>
                      ● {s.display_status}
                    </td>
                    <td className="px-3.5 py-3">
                      <HealthPill score={s.health_score} band={s.health_band} />
                    </td>
                    <td className="px-3.5 py-3 font-mono-num font-semibold text-[#15392D]">
                      {s.sla_risk_pct !== null ? `${s.sla_risk_pct}%` : "—"}
                    </td>
                    <td className="px-3.5 py-3">
                      <div className="font-mono-num font-medium text-[#15392D]">
                        {s.current_status === "DELIVERED" ? "Delivered" : formatRelativeMinutes(s.promised_at, clockNow)}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#5C7065]">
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
                className="block rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num font-bold text-[#15392D]">{s.tracking_code}</span>
                  <SourceBadge source={s.data_source} />
                </div>
                <div className="mt-1 flex items-center justify-between text-[#5C7065]">
                  <span>
                    {s.origin_code} → {s.destination_code} ({s.truck_code})
                  </span>
                  <span style={{ color: statusColor(s.display_status) }} className="font-semibold">
                    {s.display_status}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <HealthPill score={s.health_score} band={s.health_band} />
                  <span className="font-mono-num font-medium text-[#15392D]">{formatRelativeMinutes(s.promised_at, clockNow)}</span>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      <DriverFleetPanel />

      <DispatchModal
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        onCreated={(id) => router.push(`/shipments/${id}`)}
      />
    </div>
  );
}
