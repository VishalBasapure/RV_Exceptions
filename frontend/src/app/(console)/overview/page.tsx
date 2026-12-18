"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, IS_SUPABASE_MODE } from "@/lib/api";
import { useSupplyChain } from "@/components/Providers";
import { createRestockPurchaseOrderFromInventory } from "@/lib/procurementService";
import { formatRelativeMinutes } from "@/lib/format";
import { FleetMap } from "@/components/FleetMap";
import { InfoEye } from "@/components/InfoEye";
import { useToast } from "@/components/Toast";
import { Ticker } from "@/components/Ticker";
import { SupplyChainControlModal, type ControlTab } from "@/components/SupplyChainControlModal";
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  MapPin,
  Package,
  PackagePlus,
  RefreshCw,
  Truck,
  Warehouse,
} from "lucide-react";

type MapFilterTab = "ALL" | "IN_TRANSIT" | "DELAYED" | "DELIVERED";

export default function OverviewPage() {
  const router = useRouter();
  const toast = useToast();
  const {
    state,
    hydrated,
    scopedWarehouses,
    scopedShipments,
    scopedInventory,
    scopedOverviewStats,
    selectedWarehouseId,
    executeRestock,
    refreshFromDb,
  } = useSupplyChain();

  const role = state.saasContext?.membership?.role;
  useEffect(() => {
    if (role === "INVENTORY_STAFF") {
      router.replace("/inventory");
    }
  }, [role, router]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapTab, setMapTab] = useState<MapFilterTab>("ALL");
  const [whIndex, setWhIndex] = useState(0);
  const [midTab, setMidTab] = useState<"CHART" | "FEED">("CHART");
  const [controlOpen, setControlOpen] = useState(false);
  const [controlTab, setControlTab] = useState<ControlTab>("delivery");
  const [positionBusy, setPositionBusy] = useState(false);

  const schemaStatus = state.schemaStatus;
  const stats = scopedOverviewStats;
  const shipments = scopedShipments;
  const simStatus = state.simStatus;
  const ticker = state.ticker;
  const invForecast = state.forecast;

  const clockNow = simStatus.sim_now;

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

  // Live Inventory Health Distribution for Donut (scoped to active warehouse filter)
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
    const baseList =
      selectedWarehouseId === "ALL"
        ? scopedWarehouses
        : scopedWarehouses.filter((w) => w.id === selectedWarehouseId);

    if (baseList.length === 0) {
      return [
        {
          id: "default-wh",
          code: "WH",
          name: "Primary Organization Warehouse",
          location: state.saasContext?.organization?.city ?? "Configured Workspace",
          capacity: 5000,
        },
      ];
    }

    return baseList.map((w) => ({
      id: w.id,
      code: w.code,
      name: `${w.name} (${w.code})`,
      location: [w.city, w.state].filter(Boolean).join(", ") || w.warehouse_type,
      capacity: Math.max(100, w.capacity_cases),
    }));
  }, [scopedWarehouses, selectedWarehouseId, state.saasContext]);

  const currentWh = activeSlides[whIndex % activeSlides.length];
  const whOnHand = scopedInventory
    .filter((i) => i.location_code === currentWh.code)
    .reduce((sum, i) => sum + i.on_hand_cases, 0);
  const whUtilPct = Math.min(98, Math.max(whOnHand > 0 ? 12 : 0, Math.round((whOnHand / currentWh.capacity) * 100)));

  const topInsight = needsAttention[0] ?? null;
  const topRestock = scopedInventory.find((i) => i.recommended_cases > 0) ?? null;

  const handleQuickRestock = async () => {
    if (!topRestock) return;
    const orgIdCur = state.saasContext?.organization?.id ?? "";
    const wh =
      scopedWarehouses.find((w) => w.code === topRestock.location_code) ??
      state.warehouses.find((w) => w.code === topRestock.location_code);
    const sku = state.skus.find((s) => s.sku_code === topRestock.product_sku);

    try {
      if (orgIdCur && wh && sku) {
        const res = await createRestockPurchaseOrderFromInventory({
          orgId: orgIdCur,
          warehouseId: wh.id,
          skuId: sku.id,
          skuCode: topRestock.product_sku,
          quantity: topRestock.recommended_cases,
          canAutoApprove: role === "OWNER" || role === "ADMIN",
          fallbackUnitPrice: sku.purchase_price ?? 0,
        });
        if (res.created) {
          toast.success(
            `Purchase Order ${res.po.po_number} created in Procurement (${topRestock.recommended_cases} cases of ${topRestock.product_sku}).`,
            { href: "/procurement?tab=incoming", hrefLabel: "Receive & Inspect →" }
          );
          return;
        }
        if (res.reason === "NO_SUPPLIER_FOR_WAREHOUSE") {
          toast.info("Assign or select a supplier for this warehouse in Procurement to complete the PO.");
          router.push(
            `/procurement?tab=orders&warehouse_id=${wh.id}&sku_id=${sku.id}&qty=${topRestock.recommended_cases}`
          );
          return;
        }
      }

      await executeRestock(
        topRestock.location_id,
        topRestock.product_sku,
        topRestock.recommended_cases,
        topRestock.recommended_priority
      );
      toast.success(
        `Restock order received (${topRestock.recommended_cases} cases of ${topRestock.product_sku}). Your warehouse will receive the item soon.`,
        { href: "/inventory", hrefLabel: "Mark received →" }
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to place restock order");
    }
  };

  const handleAdvanceWarehouseStage = async (shipmentId: string, eventType: "PACKED" | "DISPATCHED") => {
    setPositionBusy(true);
    try {
      await api.postEvent(shipmentId, {
        event_type: eventType,
        channel: "WAREHOUSE_SCAN",
        occurred_at: new Date().toISOString(),
        note: eventType === "PACKED" ? "Packed at warehouse" : "Handed off to driver & shipped",
        idempotency_key: `wh-${shipmentId}-${eventType}-${Date.now()}`,
      });
      toast.success(eventType === "PACKED" ? "Marked Packed at Warehouse" : "Shipped & handed to driver");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update stage");
    } finally {
      setPositionBusy(false);
    }
  };

  void hydrated;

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setControlTab("delivery");
              setControlOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] shadow-xs hover:bg-[#15392D]"
          >
            <Truck className="h-3.5 w-3.5" />
            Log Delivery
          </button>

          <button
            type="button"
            onClick={() => {
              setControlTab("stock");
              setControlOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D4A35] bg-[#FAF7F0] px-3 py-1.5 text-xs font-semibold text-[#15392D] hover:bg-[#DFE8D3]"
          >
            <PackagePlus className="h-3.5 w-3.5 text-[#1D4A35]" />
            Record Stock
          </button>
        </div>
      </div>

      {IS_SUPABASE_MODE && schemaStatus && !schemaStatus.ready ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] px-4 py-3 text-xs text-[#15392D]">
          <div className="flex items-start gap-2.5">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-[#C9331E]" />
            <div>
              <div className="font-semibold text-[#C9331E]">
                Supabase schema not initialized yet
              </div>
              <div className="mt-0.5 text-[#5C7065]">
                Connected to Supabase, but multi-tenant tables were not found. Run{" "}
                <code className="rounded bg-[#FAF7F0] px-1.5 py-0.5 font-mono text-[11px] text-[#15392D]">
                  supabase/migrations/002_multi_tenant_saas.sql
                </code>{" "}
                once in your Supabase SQL Editor to enable tenant-isolated storage & RLS policies.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void refreshFromDb();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-1.5 font-semibold text-[#15392D] hover:border-[#1D4A35]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Re-check Connection
          </button>
        </div>
      ) : null}

      {/* Row 2 — Live Shipments (8 cols) + Warehouse Utilization (4 cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Live Shipments</h2>
              <InfoEye
                title="Live Fleet Map"
                description="Shows real-time GPS pins from mobile drivers (source=DEVICE) and manual route progress updates across your warehouses."
              />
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
                {selectedShipment.current_status !== "DELIVERED" &&
                selectedShipment.current_status !== "CANCELLED" ? (
                  <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-[#E3DAC7] pt-2 text-[10px]">
                    <span className="font-mono-num font-medium text-[#5C7065]">
                      GPS: {selectedShipment.route_progress_km}/{selectedShipment.planned_distance_km} km
                    </span>
                    <div className="flex items-center gap-1">
                      {selectedShipment.current_status === "ORDER_PLACED" ? (
                        <button
                          type="button"
                          disabled={positionBusy}
                          onClick={() => handleAdvanceWarehouseStage(selectedShipment.id, "PACKED")}
                          className="rounded bg-[#1D4A35] px-2.5 py-0.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
                        >
                          Mark Packed
                        </button>
                      ) : selectedShipment.current_status === "PACKED_AT_WAREHOUSE" ? (
                        <button
                          type="button"
                          disabled={positionBusy}
                          onClick={() => handleAdvanceWarehouseStage(selectedShipment.id, "DISPATCHED")}
                          className="rounded bg-[#1D4A35] px-2.5 py-0.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
                        >
                          Mark Shipped
                        </button>
                      ) : (
                        <span className="font-medium text-[#1D4A35]">Live Driver GPS</span>
                      )}
                    </div>
                  </div>
                ) : null}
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
              <InfoEye
                title="Warehouse Utilization"
                description="Calculated from total SKU units on shelf divided by the warehouse's configured capacity limit."
              />
            </div>
            {role === "OWNER" || role === "ADMIN" ? (
              <Link
                href="/settings"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4A35] hover:underline"
              >
                {activeSlides.length} active · Manage <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <span className="text-xs font-medium text-[#5C7065]">{activeSlides.length} assigned</span>
            )}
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

      {/* Row 3 — Inventory Health Donut, Demand Forecast / Live Feed, No Cap Delivery Insights */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Inventory / Fleet Health Donut */}
        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-[#1D4A35]" />
              <h2 className="text-sm font-semibold text-[#15392D]">Inventory Health</h2>
              <InfoEye
                title="Stock Health Split"
                description="Classifies every warehouse SKU as Healthy, Running Low, Urgent (below Reorder Point), or Out of Stock."
              />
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
              <InfoEye
                title="7-Day Demand & Forecast"
                description="Compares recorded daily consumption against projected demand so shortages are caught before shelves empty."
              />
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

        {/* No Cap Delivery Operational Insights (Dark Forest Green Panel) */}
        <section className="flex flex-col justify-between rounded-xl bg-[#15392D] p-4 text-[#FFF8ED] shadow-xs lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-semibold text-[#FFF8ED]">No Cap Delivery Insights</h2>
              <InfoEye
                tone="dark"
                title="Operational Insights"
                description="Surfaces the highest-priority restock shortage or at-risk corridor shipment requiring immediate action."
              />
            </div>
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
          ) : shipments.length === 0 && scopedInventory.length === 0 ? (
            <div className="mt-3 rounded-xl bg-[#FAF7F0] p-4 text-[#15392D]">
              <div className="text-[10px] font-bold tracking-wider text-[#1D4A35] uppercase">FRESH OPEN BOARD</div>
              <div className="mt-1 text-sm font-bold">Ready for real-world data</div>
              <p className="mt-1 text-xs text-[#5C7065]">
                No demo clutter loaded. Add your active deliveries or record warehouse shelf stock to begin live tracking.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setControlTab("delivery");
                    setControlOpen(true);
                  }}
                  className="rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                >
                  + Log Delivery
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setControlTab("stock");
                    setControlOpen(true);
                  }}
                  className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-1.5 text-xs font-semibold text-[#15392D] hover:border-[#1D4A35]"
                >
                  + Record Stock
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl bg-[#FAF7F0] p-4 text-[#15392D]">
              <div className="text-[10px] font-bold tracking-wider text-[#1D4A35] uppercase">ALL CLEAR</div>
              <div className="mt-1 text-sm font-bold">All corridors operating within SLA</div>
              <p className="mt-1 text-xs text-[#5C7065]">
                No signal loss or delay exceptions detected across your active warehouses.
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
      <SupplyChainControlModal
        open={controlOpen}
        initialTab={controlTab}
        onClose={() => setControlOpen(false)}
        onSaved={(msg) => toast.info(msg)}
      />
    </div>
  );
}