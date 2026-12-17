"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatRelativeMinutes, formatSignalAge, priorityBadgeStyle, statusColor } from "@/lib/format";
import { KpiCard } from "@/components/KpiCard";
import { FleetMap } from "@/components/FleetMap";
import { Ticker } from "@/components/Ticker";
import { HealthPill } from "@/components/HealthPill";
import { SourceBadge } from "@/components/SourceBadge";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Package, Radio, Truck } from "lucide-react";

export default function OverviewPage() {
  const router = useRouter();
  const [includeSimulated, setIncludeSimulated] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: stats, isLoading: statsLoading, isError, refetch } = useQuery({
    queryKey: ["stats", "overview", includeSimulated],
    queryFn: () => api.getOverviewStats(includeSimulated),
  });

  const { data: shipments = [] } = useQuery({
    queryKey: ["shipments", { includeSimulated }],
    queryFn: async () => {
      const list = await api.getShipments();
      return includeSimulated ? list : list.filter((s) => s.data_source !== "SIMULATED");
    },
  });

  const { data: simStatus } = useQuery({
    queryKey: ["sim", "status"],
    queryFn: () => api.getSimStatus(),
  });

  const { data: ticker = [] } = useQuery({
    queryKey: ["ticker"],
    queryFn: () => api.getTicker(),
  });

  const clockNow = simStatus?.sim_now ?? new Date().toISOString();

  const needsAttention = shipments.filter(
    (s) =>
      s.display_status === "SIGNAL_LOST" ||
      s.display_status === "DELAYED" ||
      s.current_status === "EXCEPTION" ||
      s.health_band === "AT_RISK"
  );

  const selectedShipment = shipments.find((s) => s.id === selectedId) ?? needsAttention[0] ?? shipments[0] ?? null;

  if (isError) {
    return (
      <div className="rounded-lg border border-[#DF8686]/50 bg-[#172033] p-6 text-xs">
        <div className="font-semibold text-[#DF8686]">Failed to load overview telemetry</div>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-3 rounded border border-[#283548] bg-[#0F172A] px-3 py-1.5 text-[#F1F5F9] hover:border-[#E6DCC6]"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-base font-semibold text-[#E6DCC6]">Fleet Overview</h1>
          <p className="text-xs text-[#94A3B8]">Shipment visibility & audit status across 9 Bengaluru & Karnataka hubs</p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#283548] bg-[#172033] px-3 py-1.5 text-xs text-[#F1F5F9]">
          <input
            type="checkbox"
            checked={includeSimulated}
            onChange={(e) => setIncludeSimulated(e.target.checked)}
            className="accent-[#D8B467]"
          />
          <span>Include SIMULATED shipments</span>
        </label>
      </div>

      {statsLoading || !stats ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg border border-[#283548] bg-[#172033]" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <KpiCard
            label="Total"
            value={stats.total}
            sublabel="Active + completed"
            icon={<Package className="h-4 w-4 text-[#94A3B8]" />}
            onClick={() => router.push("/shipments")}
          />
          <KpiCard
            label="In Transit"
            value={stats.in_transit}
            accent="healthy"
            sublabel="On corridor now"
            icon={<Truck className="h-4 w-4 text-[#7BC4A3]" />}
            onClick={() => router.push("/shipments?status=IN_TRANSIT")}
          />
          <KpiCard
            label="Delivered"
            value={stats.delivered}
            accent="healthy"
            sublabel="Confirmed receipt"
            icon={<CheckCircle2 className="h-4 w-4 text-[#7BC4A3]" />}
            onClick={() => router.push("/shipments?status=DELIVERED")}
          />
          <KpiCard
            label="Delayed"
            value={stats.delayed}
            accent={stats.delayed > 0 ? "risk" : "default"}
            sublabel="Derived past ETA"
            icon={<Clock className="h-4 w-4 text-[#DF8686]" />}
            onClick={() => router.push("/shipments?display_status=DELAYED")}
          />
          <KpiCard
            label="Needs Attention"
            value={stats.needs_attention}
            accent={stats.needs_attention > 0 ? "lost" : "default"}
            sublabel="Lost / At Risk / Exc"
            icon={<AlertTriangle className="h-4 w-4 text-[#A7AFDB]" />}
            onClick={() => router.push("/alerts")}
          />
          <KpiCard
            label="On-Time %"
            value={`${stats.on_time_pct}%`}
            accent={stats.on_time_pct >= 85 ? "healthy" : "watch"}
            sublabel={`${stats.open_alerts} open alerts`}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <FleetMap
            shipments={shipments}
            selectedId={selectedShipment?.id}
            onSelectShipment={(s) => setSelectedId(s.id)}
            heightClass="h-[400px]"
          />

          {selectedShipment ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#283548] bg-[#172033] px-4 py-3 text-xs">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num font-bold text-[#E6DCC6]">{selectedShipment.tracking_code}</span>
                  <span style={{ color: statusColor(selectedShipment.display_status) }} className="font-semibold">
                    ● {selectedShipment.display_status}
                  </span>
                  <HealthPill score={selectedShipment.health_score} band={selectedShipment.health_band} />
                  <SourceBadge source={selectedShipment.data_source} />
                </div>
                <div className="text-[#94A3B8]">
                  {selectedShipment.origin_code} → {selectedShipment.destination_code} ({selectedShipment.corridor_label}) ·{" "}
                  {selectedShipment.truck_code} ({selectedShipment.driver_name}) ·{" "}
                  <span className="font-mono-num text-[#F1F5F9]">{selectedShipment.speed_kmh ?? 0} km/h</span> ·{" "}
                  <span className="font-mono-num">{formatRelativeMinutes(selectedShipment.promised_at, clockNow)}</span>
                </div>
                {selectedShipment.why_late_summary ? (
                  <div className="text-[11px] text-[#D8B467]">
                    Why at risk: {selectedShipment.why_late_summary}
                  </div>
                ) : null}
              </div>

              <Link
                href={`/shipments/${selectedShipment.id}`}
                className="inline-flex items-center gap-1 rounded border border-[#283548] bg-[#1E293B] px-3 py-1.5 font-medium text-[#E6DCC6] hover:border-[#E6DCC6]"
              >
                Open Detail <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : null}
        </div>

        <div className="h-[480px] lg:col-span-4">
          <Ticker items={ticker} />
        </div>
      </div>

      <section className="rounded-lg border border-[#283548] bg-[#172033]">
        <div className="flex items-center justify-between border-b border-[#283548] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-[#94A3B8]" />
            <h2 className="text-xs font-semibold tracking-wider text-[#F1F5F9] uppercase">
              Needs Attention ({needsAttention.length})
            </h2>
          </div>
          <Link href="/alerts" className="text-xs text-[#94A3B8] hover:text-[#E6DCC6]">
            View all alerts →
          </Link>
        </div>

        {needsAttention.length === 0 ? (
          <div className="p-4 text-xs text-[#7BC4A3]">All active shipments are currently healthy and reporting on schedule.</div>
        ) : (
          <div className="divide-y divide-[#283548]/60">
            {needsAttention.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-[#1E293B]"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/shipments/${s.id}`} className="font-mono-num font-bold text-[#E6DCC6] hover:underline">
                      {s.tracking_code}
                    </Link>
                    <span
                      style={{ color: statusColor(s.display_status) }}
                      className="font-mono-num font-semibold"
                    >
                      {s.display_status}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(s.priority)}`}>
                      {s.priority}
                    </span>
                    <HealthPill score={s.health_score} band={s.health_band} />
                    <span className="font-mono-num text-[#94A3B8]">
                      Last signal: {formatSignalAge(s.last_telemetry_at, clockNow)}
                    </span>
                  </div>
                  {s.why_late_summary ? (
                    <div className="text-[11px] text-[#CBD5E1]">
                      <span className="text-[#D8B467]">Cause:</span> {s.why_late_summary}
                      {s.recommended_action ? (
                        <span className="ml-2 text-[#7BC4A3]">· Action: {s.recommended_action}</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedId(s.id)}
                    className="rounded border border-[#283548] px-2.5 py-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9]"
                  >
                    Focus map
                  </button>
                  <Link
                    href={`/shipments/${s.id}`}
                    className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-1 text-[11px] font-medium text-[#E6DCC6] hover:border-[#E6DCC6]"
                  >
                    Inspect
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
