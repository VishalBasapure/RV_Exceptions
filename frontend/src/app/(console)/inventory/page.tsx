"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { HUB_LOCATIONS, SKU_CATALOG } from "@/lib/mockData";
import { useEnabledWarehouses } from "@/lib/warehousePrefs";
import type { InventoryProjection } from "@/types/domain";
import { KpiCard } from "@/components/KpiCard";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  MinusCircle,
  PackageCheck,
  Settings,
  TrendingDown,
  Truck,
} from "lucide-react";

function badgeClass(band: InventoryProjection["status_band"]) {
  switch (band) {
    case "OUT_OF_STOCK":
    case "CRITICAL":
      return "border-[#F3C0B8] bg-[#FBEAE6] text-[#C9331E]";
    case "LOW_STOCK":
      return "border-[#DFC99B] bg-[#F5E9CE] text-[#9A6312]";
    default:
      return "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]";
  }
}

function friendlyStatus(band: InventoryProjection["status_band"]) {
  switch (band) {
    case "OUT_OF_STOCK":
      return "Out of Stock";
    case "CRITICAL":
      return "Urgent Shortage";
    case "LOW_STOCK":
      return "Running Low";
    default:
      return "Healthy";
  }
}

function skuFriendlyName(code: string) {
  return SKU_CATALOG.find((s) => s.code === code)?.label ?? code;
}

export default function InventoryPredictorPage() {
  const queryClient = useQueryClient();
  const { enabledCodes, multiWarehouseEnabled } = useEnabledWarehouses();
  const [locFilter, setLocFilter] = useState("");
  const [skuFilter, setSkuFilter] = useState("");
  const [bandFilter, setBandFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string; shipmentId?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const { data: allItems = [], isLoading } = useQuery({
    queryKey: ["inventory", { skuFilter, bandFilter }],
    queryFn: () =>
      api.getInventory({
        sku: skuFilter || undefined,
        status_band: bandFilter || undefined,
      }),
  });

  const { data: forecast } = useQuery({
    queryKey: ["inventory", "forecast"],
    queryFn: () => api.getInventoryForecast(),
  });

  const items = useMemo(() => {
    return allItems.filter((item) => {
      if (!enabledCodes.includes(item.location_code)) return false;
      if (locFilter && item.location_code !== locFilter) return false;
      return true;
    });
  }, [allItems, enabledCodes, locFilter]);

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;

  const counts = useMemo(() => {
    const outOfStock = items.filter((i) => i.status_band === "OUT_OF_STOCK").length;
    const critical = items.filter((i) => i.status_band === "CRITICAL").length;
    const lowStock = items.filter((i) => i.status_band === "LOW_STOCK").length;
    const totalOnHand = items.reduce((s, i) => s + i.on_hand_cases, 0);
    const totalRecommended = items.reduce((s, i) => s + i.recommended_cases, 0);
    return { outOfStock, critical, lowStock, totalOnHand, totalRecommended };
  }, [items]);

  const handleRestock = async (item: InventoryProjection) => {
    const qty = item.recommended_cases > 0 ? item.recommended_cases : 50;
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.executeRestock(item.location_id, item.product_sku, qty, item.recommended_priority);
      await queryClient.invalidateQueries();
      setBanner({
        kind: "ok",
        text: `Restock ordered: ${qty} cases of ${skuFriendlyName(item.product_sku)} on the way (${res.tracking_code}).`,
        shipmentId: res.shipment_id,
      });
    } catch (err) {
      setBanner({ kind: "err", text: err instanceof Error ? err.message : "Failed to dispatch restock" });
    } finally {
      setBusy(false);
    }
  };

  const handleConsumeSpike = async (item: InventoryProjection, cases = 20) => {
    setBusy(true);
    setBanner(null);
    try {
      await api.consumeStock(item.location_id, item.product_sku, cases);
      await queryClient.invalidateQueries();
    } catch (err) {
      setBanner({ kind: "err", text: err instanceof Error ? err.message : "Failed to update stock" });
    } finally {
      setBusy(false);
    }
  };

  const enabledHubs = HUB_LOCATIONS.filter((h) => enabledCodes.includes(h.code));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
            <span>STOCK & RESTOCKING</span>
            <span className="h-px w-10 bg-[#C9BCA5]" />
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">
            Inventory & Shortage Predictor
          </h1>
          <p className="text-xs text-[#5C7065]">
            See what is on the shelf, when it will run out, and restock in one click before running dry.
          </p>
        </div>

        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 text-xs font-medium text-[#15392D] hover:border-[#1D4A35]"
        >
          <Settings className="h-3.5 w-3.5 text-[#1D4A35]" />
          <span>
            {multiWarehouseEnabled
              ? `${enabledCodes.length} warehouses active`
              : "1 warehouse (Peenya BLR) · Add more"}
          </span>
        </Link>
      </div>

      {/* Simple 3-step explainer for first-time users */}
      <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3 text-xs sm:grid-cols-3">
        <div className="flex items-start gap-2">
          <span className="font-mono-num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1D4A35] text-[10px] font-bold text-[#EEE5D4]">
            1
          </span>
          <div>
            <div className="font-semibold text-[#15392D]">Check Shelf Stock</div>
            <div className="text-[11px] text-[#5C7065]">Green means safe; red means it will run out soon.</div>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <span className="font-mono-num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1D4A35] text-[10px] font-bold text-[#EEE5D4]">
            2
          </span>
          <div>
            <div className="font-semibold text-[#15392D]">Spot Early Shortages</div>
            <div className="text-[11px] text-[#5C7065]">Forecast compares daily sales against delivery time & inbound trucks.</div>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <span className="font-mono-num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1D4A35] text-[10px] font-bold text-[#EEE5D4]">
            3
          </span>
          <div>
            <div className="font-semibold text-[#15392D]">One-Click Restock</div>
            <div className="text-[11px] text-[#5C7065]">Dispatches a tracked shipment so stock recovers automatically.</div>
          </div>
        </div>
      </div>

      {banner ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.kind === "ok"
              ? "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
              : "border-[#F3C0B8] bg-[#FBEAE6] text-[#C9331E]"
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            {banner.text}
          </span>
          {banner.shipmentId ? (
            <Link href={`/shipments/${banner.shipmentId}`} className="font-semibold underline">
              Track live truck →
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Products Tracked"
          value={items.length}
          sublabel={`${counts.totalOnHand} cases on shelf`}
          icon={<Boxes className="h-5 w-5" />}
        />
        <KpiCard
          label="Urgent / Out of Stock"
          value={counts.outOfStock + counts.critical}
          accent={counts.outOfStock + counts.critical > 0 ? "risk" : "default"}
          sublabel={`${counts.outOfStock} empty right now`}
          icon={<AlertTriangle className="h-5 w-5" />}
          onClick={() => setBandFilter(bandFilter === "CRITICAL" ? "" : "CRITICAL")}
        />
        <KpiCard
          label="Running Low"
          value={counts.lowStock}
          sublabel="Below safe minimum"
          icon={<TrendingDown className="h-5 w-5" />}
          onClick={() => setBandFilter(bandFilter === "LOW_STOCK" ? "" : "LOW_STOCK")}
        />
        <KpiCard
          label="Suggested Order"
          value={`${counts.totalRecommended} cs`}
          sublabel="Keeps warehouse covered"
          icon={<PackageCheck className="h-5 w-5" />}
        />
      </div>

      {/* Filters */}
      <div
        className={`grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3 text-xs ${
          multiWarehouseEnabled ? "sm:grid-cols-3" : "sm:grid-cols-2"
        }`}
      >
        {multiWarehouseEnabled ? (
          <select
            value={locFilter}
            onChange={(e) => setLocFilter(e.target.value)}
            className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
          >
            <option value="">All Enabled Warehouses ({enabledHubs.length})</option>
            {enabledHubs.map((h) => (
              <option key={h.id} value={h.code}>
                {h.code} — {h.name}
              </option>
            ))}
          </select>
        ) : null}

        <select
          value={skuFilter}
          onChange={(e) => setSkuFilter(e.target.value)}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        >
          <option value="">All Paper Products</option>
          {SKU_CATALOG.map((s) => (
            <option key={s.code} value={s.code}>
              {s.label} ({s.code})
            </option>
          ))}
        </select>

        <select
          value={bandFilter}
          onChange={(e) => setBandFilter(e.target.value)}
          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
        >
          <option value="">All Stock Statuses</option>
          <option value="OUT_OF_STOCK">Out of Stock</option>
          <option value="CRITICAL">Urgent Shortage</option>
          <option value="LOW_STOCK">Running Low</option>
          <option value="HEALTHY">Healthy</option>
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Clean Stock & Restock Table */}
        <section className="overflow-x-auto rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] lg:col-span-7">
          {isLoading ? (
            <div className="h-72 animate-pulse bg-[#F7F2E8]" />
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCD0BA] bg-[#EFE8D9] text-[11px] font-semibold text-[#5C7065] uppercase">
                  <th className="px-3.5 py-2.5">Product</th>
                  <th className="px-3.5 py-2.5">On Shelf</th>
                  <th className="px-3.5 py-2.5">Runs Out In</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCD0BA]/70">
                {items.map((item) => {
                  const isSel = selected?.id === item.id;
                  const fillPct = Math.min(100, Math.round((item.available_cases / Math.max(1, item.target_stock_cases)) * 100));
                  const barColor =
                    item.status_band === "OUT_OF_STOCK" || item.status_band === "CRITICAL"
                      ? "bg-[#F2462E]"
                      : item.status_band === "LOW_STOCK"
                      ? "bg-[#C58B2B]"
                      : "bg-[#1D4A35]";

                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedId(item.id)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? "bg-[#DFE8D3]/65" : "hover:bg-[#EFE7D8]"
                      }`}
                    >
                      <td className="px-3.5 py-3">
                        <div className="font-semibold text-[#15392D]">{skuFriendlyName(item.product_sku)}</div>
                        <div className="font-mono-num text-[11px] text-[#5C7065]">
                          {multiWarehouseEnabled ? `${item.location_code} · ` : ""}
                          {item.product_sku}
                          {item.inbound_cases > 0 ? ` · ${item.inbound_cases} coming in` : ""}
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-mono-num font-semibold text-[#15392D]">
                          {item.available_cases} <span className="font-normal text-[#5C7065]">/ {item.target_stock_cases} cs</span>
                        </div>
                        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-[#E3DAC7]">
                          <div className={`h-full rounded-full ${barColor}`} style={{ width: `${fillPct}%` }} />
                        </div>
                      </td>
                      <td className="px-3.5 py-3">
                        <div className="font-mono-num font-semibold text-[#15392D]">
                          {item.available_cases === 0 ? "Empty now" : `${item.days_of_supply} days`}
                        </div>
                        <div className="text-[11px] text-[#5C7065]">~{item.daily_demand_cases} used/day</div>
                      </td>
                      <td className="px-3.5 py-3">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeClass(item.status_band)}`}>
                          {friendlyStatus(item.status_band)}
                        </span>
                      </td>
                      <td className="px-3.5 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || item.on_hand_cases === 0}
                            onClick={() => handleConsumeSpike(item, 25)}
                            className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[11px] font-medium text-[#5C7065] hover:border-[#1D4A35] hover:text-[#15392D] disabled:opacity-40"
                            title="Simulate selling/using 25 cases"
                          >
                            -25
                          </button>
                          {item.recommended_cases > 0 ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRestock(item)}
                              className="rounded-lg bg-[#1D4A35] px-2.5 py-1 text-[11px] font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
                            >
                              Restock +{item.recommended_cases}
                            </button>
                          ) : (
                            <span className="px-1 text-[11px] text-[#1D4A35]">Stocked</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        {/* Selected Product Forecast & Clear Insight */}
        <section className="space-y-4 lg:col-span-5">
          {selected ? (
            <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-[#15392D]">{skuFriendlyName(selected.product_sku)}</div>
                  <div className="text-[11px] text-[#5C7065]">
                    {selected.location_name} · Next 7-day shelf projection
                  </div>
                </div>
                <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${badgeClass(selected.status_band)}`}>
                  {friendlyStatus(selected.status_band)}
                </span>
              </div>

              {/* 7-Day Bar Projection */}
              <div className="mt-4 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-3">
                <div className="flex h-32 items-end justify-between gap-2 border-b border-[#DCD0BA] pb-1">
                  {selected.projection_7d.map((pt) => {
                    const maxVal = Math.max(selected.target_stock_cases, ...selected.projection_7d.map((p) => p.high_band), 1);
                    const h = Math.max(4, Math.round((pt.projected_cases / maxVal) * 108));
                    const isDanger = pt.projected_cases <= selected.safety_stock_cases;
                    return (
                      <div key={pt.day} className="flex flex-1 flex-col items-center gap-1">
                        <span className="font-mono-num text-[9px] text-[#5C7065]">{pt.projected_cases}</span>
                        <div
                          className={`w-full max-w-[24px] rounded-t ${
                            isDanger ? "bg-[#F2462E]" : "bg-[#1D4A35]"
                          }`}
                          style={{ height: `${h}px` }}
                          title={`${pt.label}: ${pt.projected_cases} cases expected`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex justify-between text-[10px] font-medium text-[#5C7065]">
                  {selected.projection_7d.map((pt) => (
                    <span key={pt.day} className="flex-1 text-center">
                      {pt.label === "D+0" ? "Today" : pt.label}
                    </span>
                  ))}
                </div>
              </div>

              {/* Plain-English Insight Box */}
              <div className="mt-4 rounded-xl bg-[#15392D] p-4 text-[#FFF8ED]">
                <div className="flex items-center justify-between text-[10px] font-semibold tracking-wider uppercase">
                  <span className={selected.recommended_cases > 0 ? "text-[#F2462E]" : "text-[#DFE8D3]"}>
                    {selected.recommended_cases > 0 ? "WHY THIS NEEDS ATTENTION" : "STOCK INSIGHT"}
                  </span>
                  <span className="font-mono-num text-[#C1CDBC]">{selected.stockout_risk_pct}% shortage risk</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#EEE5D4]">{selected.rationale}</p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRestock(selected)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#EEE5D4] px-3 py-1.5 text-xs font-semibold text-[#15392D] hover:bg-white disabled:opacity-50"
                  >
                    <Truck className="h-3.5 w-3.5" />
                    Order {selected.recommended_cases > 0 ? selected.recommended_cases : 50} Cases
                  </button>
                  <button
                    type="button"
                    disabled={busy || selected.on_hand_cases === 0}
                    onClick={() => handleConsumeSpike(selected, 25)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#EEE5D4]/30 px-3 py-1.5 text-xs font-medium text-[#EEE5D4] hover:bg-[#1D4A35] disabled:opacity-40"
                  >
                    <MinusCircle className="h-3.5 w-3.5" />
                    Test Usage (-25 cs)
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Recent Restock Dispatches */}
          <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <h3 className="font-semibold tracking-wider text-[#15392D] uppercase">
              Recent Restock Orders ({forecast?.recent_restock_orders.length ?? 0})
            </h3>
            {!forecast?.recent_restock_orders.length ? (
              <p className="mt-2 text-[#5C7065]">
                No restock shipments ordered yet. Click <strong>Restock</strong> on any product above to start a delivery.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {forecast.recent_restock_orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2"
                  >
                    <div>
                      <div className="font-mono-num font-semibold text-[#15392D]">
                        {ord.source_code} → {ord.location_code} · {ord.product_sku} ({ord.recommended_cases} cs)
                      </div>
                      <div className="text-[11px] text-[#5C7065]">{ord.rationale}</div>
                    </div>
                    {ord.shipment_id ? (
                      <Link
                        href={`/shipments/${ord.shipment_id}`}
                        className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#1D4A35] hover:underline"
                      >
                        Track <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
