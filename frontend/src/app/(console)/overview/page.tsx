"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatRelativeMinutes } from "@/lib/format";
import { useEnabledWarehouses } from "@/lib/warehousePrefs";
import { KpiCard } from "@/components/KpiCard";
import { FleetMap } from "@/components/FleetMap";
import { Ticker } from "@/components/Ticker";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Gauge,
  MapPin,
  Package,
  Truck,
  Warehouse,
} from "lucide-react";

const WAREHOUSE_SLIDES = [
  { code: "BLR", name: "Peenya Warehouse (WH-BLR)", location: "Bengaluru West", baseUtil: 78 },
  { code: "ECP", name: "Electronic City Hub (WH-ECP)", location: "Bengaluru South", baseUtil: 64 },
  { code: "WFD", name: "Whitefield Branch (WH-WFD)", location: "Bengaluru East", baseUtil: 71 },
  { code: "MYS", name: "Mysuru Branch (WH-MYS)", location: "Mysuru", baseUtil: 58 },
  { code: "TUM", name: "Tumakuru Hub (WH-TUM)", location: "Tumakuru", baseUtil: 61 },
];

type MapFilterTab = "ALL" | "IN_TRANSIT" | "DELAYED" | "DELIVERED";

export default function OverviewPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { enabledCodes, multiWarehouseEnabled } = useEnabledWarehouses();
  const [includeSimulated, setIncludeSimulated] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapTab, setMapTab] = useState<MapFilterTab>("ALL");
  const [whIndex, setWhIndex] = useState(0);
  const [midTab, setMidTab] = useState<"CHART" | "FEED">("CHART");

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

  const { data: invForecast } = useQuery({
    queryKey: ["inventory", "forecast"],
    queryFn: () => api.getInventoryForecast(),
  });

  const { data: allInventory = [] } = useQuery({
    queryKey: ["inventory"],
    queryFn: () => api.getInventory(),
  });

  const clockNow = simStatus?.sim_now ?? new Date().toISOString();

  const mapShipments = useMemo(() => {
    if (mapTab === "ALL") return shipments;
    if (mapTab === "IN_TRANSIT") {
      return shipments.filter((s) => s.current_status === "IN_TRANSIT" || s.current_status === "OUT_FOR_DELIVERY");
    }
    if (mapTab === "DELAYED") {
      return shipments.filter(
        (s) => s.display_status === "DELAYED" || s.display_status === "SIGNAL_LOST" || s.current_status === "EXCEPTION"
      );
    }
    return shipments.filter((s) => s.current_status === "DELIVERED");
  }, [shipments, mapTab]);

  const needsAttention = useMemo(
    () =>
      shipments.filter(
        (s) =>
          s.display_status === "SIGNAL_LOST" ||
          s.display_status === "DELAYED" ||
          s.current_status === "EXCEPTION" ||
          s.health_band === "AT_RISK"
      ),
    [shipments]
  );

  const selectedShipment =
    mapShipments.find((s) => s.id === selectedId) ??
    mapShipments.find((s) => s.current_status === "IN_TRANSIT") ??
    mapShipments[0] ??
    null;

  // Live Inventory Health Distribution for Donut (scoped to enabled warehouses)
  const scopedInventory = useMemo(
    () => allInventory.filter((i) => enabledCodes.includes(i.location_code)),
    [allInventory, enabledCodes]
  );

  const healthCounts = useMemo(() => {
    if (scopedInventory.length > 0) {
      const total = Math.max(1, scopedInventory.length);
      const healthy = scopedInventory.filter((i) => i.status_band === "HEALTHY").length;
      const low = scopedInventory.filter((i) => i.status_band === "LOW_STOCK").length;
      const critical = scopedInventory.filter((i) => i.status_band === "CRITICAL").length;
      const oos = scopedInventory.filter((i) => i.status_band === "OUT_OF_STOCK").length;
      return {
        total: scopedInventory.length,
        label: "Products",
        items: [
          { label: "Healthy", count: healthy, pct: Math.round((healthy / total) * 100), color: "#1D4A35" },
          { label: "Running Low", count: low, pct: Math.round((low / total) * 100), color: "#C58B2B" },
          { label: "Urgent", count: critical, pct: Math.round((critical / total) * 100), color: "#F2462E" },
          { label: "Out of Stock", count: oos, pct: Math.round((oos / total) * 100), color: "#7B8C82" },
        ],
      };
    }
    const healthy = shipments.filter((s) => s.health_band === "HEALTHY").length;
    const watch = shipments.filter((s) => s.health_band === "WATCH").length;
    const atRisk = shipments.filter((s) => s.health_band === "AT_RISK").length;
    const terminal = shipments.filter((s) => s.health_band === null).length;
    const total = Math.max(1, shipments.length);
    return {
      total: shipments.length,
      label: "Shipments",
      items: [
        { label: "Healthy", count: healthy, pct: Math.round((healthy / total) * 100), color: "#1D4A35" },
        { label: "Watch", count: watch, pct: Math.round((watch / total) * 100), color: "#C58B2B" },
        { label: "At Risk", count: atRisk, pct: Math.round((atRisk / total) * 100), color: "#F2462E" },
        { label: "Delivered", count: terminal, pct: Math.round((terminal / total) * 100), color: "#7B8C82" },
      ],
    };
  }, [shipments, scopedInventory]);

  // Live Pipeline Stage Counts
  const stageCounts = useMemo(() => {
    const countOf = (st: string) => shipments.filter((s) => s.current_status === st).length;
    return [
      { key: "ORDER_PLACED", title: "Order Placed", sub: "Manifest & SLA", count: countOf("ORDER_PLACED") },
      { key: "PACKED_AT_WAREHOUSE", title: "Packed", sub: "Warehouse scan", count: countOf("PACKED_AT_WAREHOUSE") },
      { key: "IN_TRANSIT", title: "Inbound", sub: "Track shipments", count: countOf("IN_TRANSIT") },
      { key: "OUT_FOR_DELIVERY", title: "Last Mile", sub: "Branch arrival", count: countOf("OUT_FOR_DELIVERY") },
      { key: "DELIVERED", title: "Fulfill", sub: "Confirmed receipt", count: countOf("DELIVERED") },
    ];
  }, [shipments]);

  const activeSlides = useMemo(() => {
    const filtered = WAREHOUSE_SLIDES.filter((w) => enabledCodes.includes(w.code));
    return filtered.length > 0 ? filtered : [WAREHOUSE_SLIDES[0]];
  }, [enabledCodes]);

  const currentWh = activeSlides[whIndex % activeSlides.length];
  const whActiveCount = shipments.filter(
    (s) => (s.origin_code === currentWh.code || s.destination_code === currentWh.code) && s.current_status !== "DELIVERED"
  ).length;
  const whUtilPct = Math.min(96, currentWh.baseUtil + whActiveCount * 2);

  const topInsight = needsAttention[0] ?? null;
  const topRestock = scopedInventory.find((i) => i.recommended_cases > 0) ?? null;

  const handleQuickRestock = async () => {
    if (!topRestock) return;
    const res = await api.executeRestock(
      topRestock.location_id,
      topRestock.product_sku,
      topRestock.recommended_cases,
      topRestock.recommended_priority
    );
    await queryClient.invalidateQueries();
    router.push(`/shipments/${res.shipment_id}`);
  };

  if (isError) {
    return (
      <div className="rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] p-6 text-xs">
        <div className="font-semibold text-[#C9331E]">Failed to load overview telemetry</div>
        <button
          type="button"
          onClick={() => refetch()}
          className="mt-3 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-1.5 font-medium text-[#15392D] hover:border-[#1D4A35]"
        >
          Retry
        </button>
      </div>
    );
  }

  // Donut SVG math
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let cumulativeDash = 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
            <span>CONTROL TOWER</span>
            <span className="h-px w-10 bg-[#C9BCA5]" />
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">Your Supply Chain, In Control</h1>
          <p className="text-xs text-[#5C7065]">Plan, procure, move and fulfill — with real-time intelligence.</p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 text-xs font-medium text-[#15392D]">
          <input
            type="checkbox"
            checked={includeSimulated}
            onChange={(e) => setIncludeSimulated(e.target.checked)}
            className="accent-[#1D4A35]"
          />
          <span>Include simulated shipments</span>
        </label>
      </div>

      {/* Row 1 — 4 Compact KPI Cards */}
      {statsLoading || !stats ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Total Shipments"
            value={stats.total}
            sublabel={`${stats.in_transit} active on road`}
            icon={<Package className="h-5 w-5" />}
            sparkline={[8, 9, 10, 11, 10, 12, stats.total]}
            onClick={() => router.push("/shipments")}
          />
          <KpiCard
            label="Delivered Orders"
            value={stats.delivered}
            sublabel="Confirmed branch receipts"
            icon={<CheckCircle2 className="h-5 w-5" />}
            sparkline={[1, 1, 2, 2, 3, 3, Math.max(1, stats.delivered)]}
            onClick={() => router.push("/shipments?status=DELIVERED")}
          />
          <KpiCard
            label="At-Risk & Delayed"
            value={stats.needs_attention}
            accent={stats.needs_attention > 0 ? "risk" : "default"}
            sublabel={`${stats.delayed} delayed · ${stats.open_alerts} open alerts`}
            icon={<AlertTriangle className="h-5 w-5" />}
            sparkline={[1, 2, 1, 3, 2, 3, Math.max(1, stats.needs_attention)]}
            onClick={() => router.push("/alerts")}
          />
          <KpiCard
            label="On-Time Fill Rate"
            value={`${stats.on_time_pct}%`}
            sublabel="SLA compliance target"
            icon={<Gauge className="h-5 w-5" />}
            sparkline={[88, 90, 89, 92, 91, 93, stats.on_time_pct]}
            onClick={() => router.push("/sustainability")}
          />
        </div>
      )}

      {/* Row 2 — Live Shipments (8 cols) + Warehouse Utilization (4 cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Live Shipments</h2>
            </div>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#DFE8D3] px-2.5 py-0.5 text-[11px] font-semibold text-[#1D4A35]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#1D4A35]" />
                {stats?.in_transit ?? 0} active
              </span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "ALL", label: "All shipments" },
                { id: "IN_TRANSIT", label: "In transit" },
                { id: "DELAYED", label: "Delayed" },
                { id: "DELIVERED", label: "Delivered" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setMapTab(t.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  mapTab === t.id
                    ? "bg-[#1D4A35] text-[#EEE5D4]"
                    : "border border-[#DCD0BA] bg-[#EEE5D4] text-[#5C7065] hover:text-[#15392D]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative mt-3">
            <FleetMap
              shipments={mapShipments}
              selectedId={selectedShipment?.id}
              onSelectShipment={(s) => setSelectedId(s.id)}
              heightClass="h-[310px]"
            />

            {selectedShipment ? (
              <div className="mt-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5 shadow-md md:absolute md:right-3 md:bottom-3 md:z-[450] md:mt-0 md:w-72">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-sm font-bold text-[#15392D]">{selectedShipment.tracking_code}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      selectedShipment.display_status === "DELAYED" ||
                      selectedShipment.display_status === "SIGNAL_LOST" ||
                      selectedShipment.current_status === "EXCEPTION"
                        ? "bg-[#FBEAE6] text-[#F2462E]"
                        : "bg-[#DFE8D3] text-[#1D4A35]"
                    }`}
                  >
                    ● {selectedShipment.display_status.replace("_", " ")}
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#5C7065]">
                  {selectedShipment.origin_code} → {selectedShipment.destination_code} ({selectedShipment.corridor_label})
                </div>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E3DAC7]">
                  <div
                    className={`h-full rounded-full ${
                      selectedShipment.display_status === "DELAYED" || selectedShipment.display_status === "SIGNAL_LOST"
                        ? "bg-[#F2462E]"
                        : "bg-[#1D4A35]"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (selectedShipment.route_progress_km / Math.max(1, selectedShipment.planned_distance_km)) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px]">
                  <span className="font-mono-num font-semibold text-[#15392D]">
                    ETA: {formatRelativeMinutes(selectedShipment.promised_at, clockNow)}
                  </span>
                  <Link
                    href={`/shipments/${selectedShipment.id}`}
                    className="font-semibold text-[#1D4A35] hover:underline"
                  >
                    View details →
                  </Link>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {/* Warehouse Utilization */}
        <section className="flex flex-col justify-between rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Warehouse className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Warehouse Utilization</h2>
            </div>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4A35] hover:underline"
            >
              {multiWarehouseEnabled ? `${activeSlides.length} active` : "Add warehouses"} <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="relative mt-3 h-[350px] overflow-hidden rounded-xl border border-[#DCD0BA]">
            <img
              src="/images/warehouse-blr.jpg"
              alt={currentWh.name}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#10261D]/90 via-[#10261D]/25 to-transparent" />

            {activeSlides.length > 1 ? (
              <>
                <button
                  type="button"
                  onClick={() => setWhIndex((i) => (i - 1 + activeSlides.length) % activeSlides.length)}
                  className="absolute top-1/2 left-2.5 -translate-y-1/2 rounded-full bg-[#FAF7F0]/90 p-1.5 text-[#15392D] shadow hover:bg-white"
                  aria-label="Previous warehouse"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setWhIndex((i) => (i + 1) % activeSlides.length)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full bg-[#FAF7F0]/90 p-1.5 text-[#15392D] shadow hover:bg-white"
                  aria-label="Next warehouse"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            ) : null}

            <div className="absolute right-0 bottom-0 left-0 p-4 text-[#FFF8ED]">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <MapPin className="h-3.5 w-3.5 text-[#DFE8D3]" />
                  {currentWh.name}
                </span>
                <span className="font-mono-num font-bold">{whUtilPct}% Utilized</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/25">
                <div className="h-full rounded-full bg-[#7BC4A3]" style={{ width: `${whUtilPct}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-[#DFE8D3]">
                <span>{100 - whUtilPct}% capacity free · {currentWh.location}</span>
                {activeSlides.length > 1 ? (
                  <span className="font-mono-num">
                    0{(whIndex % activeSlides.length) + 1} / 0{activeSlides.length}
                  </span>
                ) : (
                  <Link href="/inventory" className="font-semibold text-[#FFF8ED] underline">
                    View stock →
                  </Link>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Row 3 — Fleet Health Donut, Corridor Throughput / Live Feed, SuppyKodi Insights */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Inventory / Fleet Health Donut */}
        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Inventory Health</h2>
            </div>
            <Link href="/inventory" className="text-[11px] font-semibold text-[#1D4A35] hover:underline">
              Predictors →
            </Link>
          </div>

          <div className="mt-4 flex items-center justify-around gap-4">
            <div className="relative h-32 w-32 shrink-0">
              <svg viewBox="0 0 110 110" className="h-full w-full -rotate-90">
                <circle cx="55" cy="55" r={radius} fill="none" stroke="#E5DEC9" strokeWidth="13" />
                {healthCounts.items.map((item) => {
                  const seg = (item.count / Math.max(1, healthCounts.total)) * circumference;
                  const offset = cumulativeDash;
                  cumulativeDash += seg;
                  if (seg <= 0) return null;
                  return (
                    <circle
                      key={item.label}
                      cx="55"
                      cy="55"
                      r={radius}
                      fill="none"
                      stroke={item.color}
                      strokeWidth="13"
                      strokeDasharray={`${seg} ${circumference}`}
                      strokeDashoffset={-offset}
                    />
                  );
                })}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono-num text-xl font-bold text-[#15392D]">{healthCounts.total}</span>
                <span className="text-[9px] font-semibold tracking-wider text-[#5C7065] uppercase">
                  {healthCounts.label}
                </span>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              {healthCounts.items.map((item) => (
                <div key={item.label} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#15392D]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />
                    {item.label}
                  </span>
                  <span className="font-mono-num text-[#5C7065]">
                    {item.pct}% ({item.count})
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Corridor Throughput / Activity Feed */}
        <section className="flex flex-col rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart2 className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Demand Forecast</h2>
            </div>

            <div className="flex rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setMidTab("CHART")}
                className={`rounded-md px-2 py-0.5 ${
                  midTab === "CHART" ? "bg-[#1D4A35] text-[#EEE5D4]" : "text-[#5C7065]"
                }`}
              >
                7-Day Demand
              </button>
              <button
                type="button"
                onClick={() => setMidTab("FEED")}
                className={`rounded-md px-2 py-0.5 ${
                  midTab === "FEED" ? "bg-[#1D4A35] text-[#EEE5D4]" : "text-[#5C7065]"
                }`}
              >
                Live Feed
              </button>
            </div>
          </div>

          {midTab === "CHART" ? (
            <div className="mt-4 flex flex-1 flex-col justify-end">
              <div className="mb-2 flex items-center justify-center gap-4 text-[10px] font-medium text-[#5C7065]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-[#1D4A35]" /> Actual
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-[#9DB1A3]" /> Forecast
                </span>
              </div>
              <div className="flex h-28 items-end justify-between gap-2 border-b border-[#DCD0BA] px-2 pb-1">
                {(invForecast?.demand_series ?? []).map((pt) => {
                  const maxD = Math.max(1, ...(invForecast?.demand_series ?? []).map((d) => Math.max(d.forecast, d.actual ?? 0)));
                  const hFc = Math.max(14, Math.round((pt.forecast / maxD) * 96));
                  const hAct = pt.actual !== null ? Math.max(10, Math.round((pt.actual / maxD) * 96)) : 0;
                  return (
                    <div key={pt.label} className="flex flex-1 flex-col items-center gap-1">
                      <div className="flex w-full items-end justify-center gap-1">
                        {pt.actual !== null ? (
                          <div
                            className="w-2.5 rounded-t bg-[#1D4A35]"
                            style={{ height: `${hAct}px` }}
                            title={`${pt.label} Actual: ${pt.actual} cases`}
                          />
                        ) : null}
                        <div
                          className="w-2.5 rounded-t bg-[#9DB1A3]"
                          style={{ height: `${hFc}px` }}
                          title={`${pt.label} Forecast: ${pt.forecast} cases`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-1.5 flex justify-between px-1 text-[10px] font-medium text-[#5C7065]">
                {(invForecast?.demand_series ?? []).map((pt) => (
                  <span key={pt.label} className="flex-1 text-center">
                    {pt.label}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-3 h-40">
              <Ticker items={ticker} />
            </div>
          )}
        </section>

        {/* SuppyKodi Operational Insights (Dark Forest Green Panel) */}
        <section className="flex flex-col justify-between rounded-xl bg-[#15392D] p-4 text-[#FFF8ED] shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#FFF8ED]">SuppyKodi Insights</h2>
            <Link
              href="/alerts"
              className="rounded-md border border-[#EEE5D4]/25 px-2.5 py-1 text-[11px] font-medium text-[#EEE5D4] hover:bg-[#1D4A35]"
            >
              View all →
            </Link>
          </div>

          {topRestock ? (
            <div className="mt-3 space-y-2.5">
              <div className="rounded-xl bg-[#FAF7F0] p-4 text-[#15392D]">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[#F2462E] uppercase">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  STOCK ALERT · {topRestock.status_band.replace("_", " ")}
                </div>
                <div className="mt-1 font-mono-num text-sm font-bold text-[#15392D]">
                  {topRestock.product_sku} · Order +{topRestock.recommended_cases} cases
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C7065]">{topRestock.rationale}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleQuickRestock}
                    className="rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                  >
                    Restock +{topRestock.recommended_cases} Cases
                  </button>
                  <Link href="/inventory" className="text-xs font-semibold text-[#1D4A35] hover:underline">
                    See all stock →
                  </Link>
                </div>
              </div>

              {topInsight ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[#EEE5D4]/20 bg-[#1D4A35]/70 px-3 py-2 text-[11px] text-[#EEE5D4]">
                  <span className="truncate">
                    <strong>Delivery watch:</strong> {topInsight.tracking_code} ({topInsight.display_status.replace("_", " ")})
                  </span>
                  <Link href={`/shipments/${topInsight.id}`} className="shrink-0 font-semibold underline">
                    Inspect
                  </Link>
                </div>
              ) : null}
            </div>
          ) : topInsight ? (
            <div className="mt-3 rounded-xl bg-[#FAF7F0] p-4 text-[#15392D]">
              <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-[#F2462E] uppercase">
                <AlertTriangle className="h-3.5 w-3.5" />
                ATTENTION REQUIRED · {topInsight.display_status.replace("_", " ")}
              </div>
              <div className="mt-1 font-mono-num text-sm font-bold text-[#15392D]">
                {topInsight.tracking_code} · {topInsight.product_sku}
              </div>
              <p className="mt-1 text-xs text-[#5C7065]">
                {topInsight.why_late_summary ?? "SLA risk elevated on corridor."}
                {topInsight.recommended_action ? ` ${topInsight.recommended_action}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Link
                  href={`/shipments/${topInsight.id}`}
                  className="rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                >
                  Inspect Shipment
                </Link>
                <Link href="/alerts" className="text-xs font-semibold text-[#1D4A35] hover:underline">
                  View Alerts →
                </Link>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl bg-[#FAF7F0] p-4 text-[#15392D]">
              <div className="text-[10px] font-bold tracking-wider text-[#1D4A35] uppercase">ALL CLEAR</div>
              <div className="mt-1 text-sm font-bold">All corridors operating within SLA</div>
              <p className="mt-1 text-xs text-[#5C7065]">
                No signal loss or delay exceptions detected across Bengaluru & Karnataka hubs.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Row 4 — Supply Chain Flow */}
      <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-2 flex items-center gap-1.5 text-xs font-semibold text-[#15392D]">
            <Truck className="h-4 w-4 text-[#1D4A35]" />
            <span>Supply Chain Flow</span>
          </div>

          <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {stageCounts.map((st, idx) => {
              const isActive = st.count > 0;
              return (
                <Link
                  key={st.key}
                  href={`/shipments?status=${st.key}`}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                    idx === 2 && isActive
                      ? "border-[#B9CEAF] bg-[#DFE8D3] text-[#15392D]"
                      : "border-[#DCD0BA] bg-[#FAF7F0] text-[#15392D] hover:border-[#1D4A35]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{st.title}</div>
                    <div className="truncate text-[10px] text-[#5C7065]">{st.sub}</div>
                  </div>
                  <span
                    className={`font-mono-num shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      isActive ? "bg-[#1D4A35] text-[#EEE5D4]" : "bg-[#EEE5D4] text-[#5C7065]"
                    }`}
                  >
                    {st.count}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
