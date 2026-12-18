"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SKU_CATALOG } from "@/lib/mockData";
import { useRouter } from "next/navigation";
import { useSupplyChain } from "@/components/Providers";
import { createRestockPurchaseOrderFromInventory } from "@/lib/procurementService";
import type { InventoryProjection, InventoryTransaction, InventoryTransactionType } from "@/types/domain";
import { KpiCard } from "@/components/KpiCard";
import { InfoEye } from "@/components/InfoEye";
import { useToast } from "@/components/Toast";
import { SupplyChainControlModal } from "@/components/SupplyChainControlModal";
import {
  fetchInventoryTransactions,
  recordInventoryTransaction,
  transferWarehouseStock,
} from "@/lib/procurementService";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  CheckCircle2,
  History,
  MinusCircle,
  PackageCheck,
  PackagePlus,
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
  const router = useRouter();
  const { state, scopedWarehouses, scopedInventory, executeRestock, receiveRestockOrder, consumeStock, refreshFromDb } = useSupplyChain();
  const toast = useToast();
  const orgId = state.saasContext?.organization?.id ?? "";
  const [locFilter, setLocFilter] = useState("");
  const [skuFilter, setSkuFilter] = useState("");
  const [bandFilter, setBandFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stockModalOpen, setStockModalOpen] = useState(false);

  const [txLogs, setTxLogs] = useState<InventoryTransaction[]>([]);
  const [ledgerPending, setLedgerPending] = useState(false);
  const [txWhId, setTxWhId] = useState("");
  const [txDestWhId, setTxDestWhId] = useState("");
  const [txSkuId, setTxSkuId] = useState("");
  const [txType, setTxType] = useState<InventoryTransactionType | "TRANSFER">("STOCK_ADJUSTED");
  const [txQty, setTxQty] = useState(10);
  const [txReason, setTxReason] = useState("");

  const loadLedger = useCallback(async () => {
    if (!orgId) return;
    try {
      const res = await fetchInventoryTransactions(orgId);
      setTxLogs(res.items);
      setLedgerPending(res.migrationPending);
    } catch {
      // ignore if pending
    }
  }, [orgId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  useEffect(() => {
    if (scopedWarehouses.length > 0 && !txWhId) {
      setTxWhId(scopedWarehouses[0].id);
      if (scopedWarehouses.length > 1) setTxDestWhId(scopedWarehouses[1].id);
    }
    if (state.skus.length > 0 && !txSkuId) {
      setTxSkuId(state.skus[0].id);
    }
  }, [scopedWarehouses, state.skus, txWhId, txSkuId]);

  const handleRecordLedgerTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !txWhId || !txSkuId || !txReason.trim()) {
      toast.error("Select warehouse, SKU, and enter a reason.");
      return;
    }
    setBusy(true);
    try {
      if (txType === "TRANSFER") {
        if (!txDestWhId || txDestWhId === txWhId) {
          toast.error("Select a different destination warehouse for transfer.");
          return;
        }
        await transferWarehouseStock(orgId, {
          source_warehouse_id: txWhId,
          dest_warehouse_id: txDestWhId,
          sku_id: txSkuId,
          quantity: Math.abs(txQty),
          reason: txReason,
        });
        toast.success("Inter-warehouse stock transfer recorded at both facilities.");
      } else {
        const delta =
          txType === "STOCK_ISSUED" || txType === "STOCK_DAMAGED" || txType === "STOCK_RESERVED"
            ? -Math.abs(txQty)
            : txType === "STOCK_RETURNED" || txType === "STOCK_RELEASED" || txType === "OPENING_STOCK"
              ? Math.abs(txQty)
              : txQty;
        await recordInventoryTransaction(orgId, {
          warehouse_id: txWhId,
          sku_id: txSkuId,
          transaction_type: txType,
          quantity_delta: delta,
          reason: txReason,
        });
        toast.success(`Recorded ${txType} in inventory ledger.`);
      }
      setTxReason("");
      await Promise.all([loadLedger(), refreshFromDb()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transaction rejected");
    } finally {
      setBusy(false);
    }
  };

  const role = state.saasContext?.membership?.role;
  const canDispatchRestock = role === "OWNER" || role === "ADMIN" || role === "MANAGER";

  const skuOptions = useMemo(() => {
    if (state.skus.length > 0) {
      return state.skus.filter((s) => s.active).map((s) => ({ code: s.sku_code, label: s.name }));
    }
    return SKU_CATALOG.map((s) => ({ code: s.code, label: s.label }));
  }, [state.skus]);

  const skuLabel = (code: string) => skuOptions.find((s) => s.code === code)?.label ?? skuFriendlyName(code);

  const isLoading = false;
  const items = useMemo(() => {
    const existingKeys = new Set(
      scopedInventory.map((i) => `${i.location_code}::${i.product_sku}`)
    );
    const targetWh =
      (locFilter ? scopedWarehouses.find((w) => w.code === locFilter) : undefined) ??
      scopedWarehouses[0];
    const targetLoc = targetWh
      ? state.locations.find((l) => l.code === targetWh.code)
      : state.locations[0];

    const syntheticFromSkus: InventoryProjection[] = [];
    if (targetLoc) {
      for (const s of state.skus) {
        if (!s.active) continue;
        const key = `${targetLoc.code}::${s.sku_code}`;
        if (existingKeys.has(key)) continue;
        const reorder = s.reorder_level ?? 30;
        syntheticFromSkus.push({
          id: `sku-unstocked-${targetLoc.id}-${s.sku_code}`,
          location_id: targetLoc.id,
          location_code: targetLoc.code,
          location_name: targetWh?.name ?? targetLoc.name,
          product_sku: s.sku_code,
          on_hand_cases: 0,
          reserved_cases: 0,
          available_cases: 0,
          inbound_cases: 0,
          daily_demand_cases: 10,
          demand_std_cases: 2,
          safety_stock_cases: reorder,
          lead_time_hours: (s.lead_time_days ?? 2) * 24,
          target_stock_cases: Math.max(reorder * 2, 60),
          reorder_point_cases: reorder,
          days_of_supply: 0,
          hours_to_stockout: 0,
          predicted_stockout_day: 0,
          stockout_risk_pct: 100,
          inbound_delayed_cases: 0,
          effective_eta_hours: null,
          missed_window: false,
          status_band: "OUT_OF_STOCK",
          recommended_cases: Math.max(reorder * 2, 50),
          recommended_priority: "RUSH",
          source_location_id: targetLoc.id,
          source_location_code: "SUPPLIER",
          est_restock_co2e_kg: 0,
          rationale: "No stock recorded yet for this SKU. Click Restock to order from supplier.",
          projection_7d: [],
        });
      }
    }

    return [...scopedInventory, ...syntheticFromSkus].filter((item) => {
      if (skuFilter && item.product_sku !== skuFilter) return false;
      if (bandFilter && item.status_band !== bandFilter) return false;
      if (locFilter && item.location_code !== locFilter) return false;
      return true;
    });
  }, [scopedInventory, scopedWarehouses, state.locations, state.skus, skuFilter, bandFilter, locFilter]);
  const forecast = state.forecast;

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
    const orgIdCur = state.saasContext?.organization?.id ?? "";
    const wh =
      scopedWarehouses.find((w) => w.code === item.location_code) ??
      state.warehouses.find((w) => w.code === item.location_code);
    const sku = state.skus.find((s) => s.sku_code === item.product_sku);

    setBusy(true);
    try {
      if (orgIdCur && wh) {
        const res = await createRestockPurchaseOrderFromInventory({
          orgId: orgIdCur,
          warehouseId: wh.id,
          skuId: sku?.id,
          skuCode: item.product_sku,
          quantity: qty,
          canAutoApprove: role === "OWNER" || role === "ADMIN",
          fallbackUnitPrice: sku?.purchase_price ?? 0,
        });
        if (res.created) {
          toast.success(
            `Restock PO ${res.po.po_number} added to Procurement & Incoming Deliveries (${qty} cases of ${skuLabel(item.product_sku)}).`,
            { href: "/procurement?tab=incoming", hrefLabel: "View in Procurement →" }
          );
          return;
        }
        if (res.reason === "NO_SUPPLIERS") {
          toast.info("No active suppliers registered yet. Add a supplier in Procurement → Suppliers.");
          router.push("/procurement?tab=suppliers");
          return;
        }
      }

      await executeRestock(item.location_id, item.product_sku, qty, item.recommended_priority);
      toast.success(
        `Restock request received: ${qty} cases of ${skuLabel(item.product_sku)}. Your warehouse will receive the item soon.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to place restock order");
    } finally {
      setBusy(false);
    }
  };

  const handleMarkRestockReceived = async (orderId: string, sku: string, cases: number) => {
    setBusy(true);
    try {
      await receiveRestockOrder(orderId);
      toast.success(`Marked received & restocked (+${cases} cases of ${skuLabel(sku)}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to mark restock received");
    } finally {
      setBusy(false);
    }
  };

  const handleConsumeSpike = async (item: InventoryProjection, cases = 20) => {
    setBusy(true);
    try {
      await consumeStock(item.location_id, item.product_sku, cases);
      toast.info(`Recorded ${cases} cases usage for ${item.product_sku}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update stock");
    } finally {
      setBusy(false);
    }
  };

  const multiWarehouseEnabled = scopedWarehouses.length > 1;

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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStockModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Record Stock
          </button>

          {role === "OWNER" || role === "ADMIN" ? (
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 text-xs font-medium text-[#15392D] hover:border-[#1D4A35]"
            >
              <Settings className="h-3.5 w-3.5 text-[#1D4A35]" />
              <span>{scopedWarehouses.length} warehouses in org · Manage</span>
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 text-xs font-medium text-[#5C7065]">
              {scopedWarehouses.length} assigned warehouse{scopedWarehouses.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Products Tracked"
          value={items.length}
          sublabel={`${counts.totalOnHand} cases on shelf`}
          helpText="Distinct SKU-warehouse allocations visible under your role."
          icon={<Boxes className="h-5 w-5" />}
        />
        <KpiCard
          label="Urgent / Out of Stock"
          value={counts.outOfStock + counts.critical}
          accent={counts.outOfStock + counts.critical > 0 ? "risk" : "default"}
          sublabel={`${counts.outOfStock} empty right now`}
          helpText="SKUs where available stock has dropped below Reorder Point (ROP) or hit zero."
          icon={<AlertTriangle className="h-5 w-5" />}
          onClick={() => setBandFilter(bandFilter === "CRITICAL" ? "" : "CRITICAL")}
        />
        <KpiCard
          label="Running Low"
          value={counts.lowStock}
          sublabel="Below safe minimum"
          helpText="SKUs approaching Reorder Point that should be replenished within 2-3 days."
          icon={<TrendingDown className="h-5 w-5" />}
          onClick={() => setBandFilter(bandFilter === "LOW_STOCK" ? "" : "LOW_STOCK")}
        />
        <KpiCard
          label="Suggested Order"
          value={`${counts.totalRecommended} cs`}
          sublabel="Keeps warehouse covered"
          helpText="Recommended replenishment total needed to bring short SKUs back to Target Capacity."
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
            <option value="">All Assigned Warehouses ({scopedWarehouses.length})</option>
            {scopedWarehouses.map((h) => (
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
          <option value="">All SKUs ({skuOptions.length})</option>
          {skuOptions.map((s) => (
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
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center text-xs">
              <Boxes className="h-8 w-8 text-[#5C7065]" />
              <div className="mt-2.5 text-sm font-semibold text-[#15392D]">
                No warehouse stock entered yet
              </div>
              <p className="mt-1 max-w-sm text-[#5C7065]">
                Start with real-world shelf inventory for your warehouse. Add your current cases and daily burn rate to unlock 7-day shortage alerts.
              </p>
              <button
                type="button"
                onClick={() => setStockModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
              >
                <PackagePlus className="h-3.5 w-3.5" />
                Record First SKU Stock
              </button>
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCD0BA] bg-[#EFE8D9] text-[11px] font-semibold text-[#5C7065] uppercase">
                  <th className="px-3.5 py-2.5">Product</th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      On Shelf
                      <InfoEye title="Available vs Target" description="Physical units on shelf (minus reserved) compared against your target fill level." />
                    </span>
                  </th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      Runs Out In
                      <InfoEye title="Days of Supply" description="Available shelf stock divided by daily burn rate before reaching zero." />
                    </span>
                  </th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-1">
                      Quick Actions
                      <InfoEye title="Restock" description="Restock automatically creates an inbound Purchase Order in Procurement." />
                    </span>
                  </th>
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
                          {item.recommended_cases > 0 && canDispatchRestock ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRestock(item)}
                              className="rounded-lg bg-[#1D4A35] px-2.5 py-1 text-[11px] font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
                            >
                              Restock +{item.recommended_cases}
                            </button>
                          ) : item.recommended_cases > 0 ? (
                            <span className="px-1 text-[11px] font-medium text-[#C9331E]">
                              Reorder +{item.recommended_cases}
                            </span>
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

          {/* Recent Restock Orders & Warehouse Receiving */}
          <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold tracking-wider text-[#15392D] uppercase">
                Restock Orders &amp; Receiving ({forecast?.recent_restock_orders.length ?? 0})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {(forecast?.recent_restock_orders.filter((o) => o.status !== "APPROVED" && o.status !== "DISMISSED").length ?? 0) > 0 ? (
                  <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-semibold text-[#92400E]">
                    {forecast?.recent_restock_orders.filter((o) => o.status !== "APPROVED" && o.status !== "DISMISSED").length} awaiting receipt
                  </span>
                ) : null}
                <Link
                  href="/procurement?tab=orders"
                  className="rounded-md border border-[#1D4A35] bg-[#FAF7F0] px-2 py-0.5 text-[10px] font-semibold text-[#1D4A35] hover:bg-[#E2EFE6]"
                >
                  Create Restock PO →
                </Link>
                <Link
                  href="/procurement?tab=incoming"
                  className="rounded-md border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-0.5 text-[10px] font-semibold text-[#15392D] hover:bg-[#EEE5D4]"
                >
                  Incoming Deliveries →
                </Link>
              </div>
            </div>
            {!forecast?.recent_restock_orders.length ? (
              <p className="mt-2 text-[#5C7065]">
                No restock orders placed yet. Click <strong>Restock</strong> on any product above to place an inbound restock order.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2">
                {forecast.recent_restock_orders.map((ord) => {
                  const isReceived = ord.status === "APPROVED";
                  return (
                    <div
                      key={ord.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2"
                    >
                      <div>
                        <div className="flex items-center gap-2 font-mono-num font-semibold text-[#15392D]">
                          <span>
                            {ord.source_code} → {ord.location_code} · {ord.product_sku} ({ord.recommended_cases} cs)
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              isReceived
                                ? "bg-[#E2EFE6] text-[#1D4A35]"
                                : "bg-[#FEF3C7] text-[#92400E]"
                            }`}
                          >
                            {isReceived ? "Received & Restocked" : "Awaiting Receipt"}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#5C7065]">{ord.rationale}</div>
                      </div>
                      {!isReceived && ord.status !== "DISMISSED" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleMarkRestockReceived(ord.id, ord.product_sku, ord.recommended_cases)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#1D4A35] px-2.5 py-1 text-[11px] font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Mark Received
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <SupplyChainControlModal
        open={stockModalOpen}
        initialTab="stock"
        onClose={() => setStockModalOpen(false)}
      />

      {/* Stock Transfers, Adjustments & Immutable Transaction Ledger */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <form
          onSubmit={handleRecordLedgerTx}
          className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-5"
        >
          <div className="flex items-center gap-2 font-bold text-[#15392D]">
            <ArrowLeftRight className="h-4 w-4 text-[#1D4A35]" />
            <span>Atomic Stock Transfer &amp; Ledger Movement</span>
          </div>
          {ledgerPending ? (
            <div className="rounded-lg border border-[#DFC99B] bg-[#F5E9CE] p-2.5 text-[11px] text-[#6B4A10]">
              Apply migration 003 to enable atomic warehouse transfers and immutable ledger history.
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={txType}
              onChange={(e) => setTxType(e.target.value as InventoryTransactionType | "TRANSFER")}
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
            >
              <option value="STOCK_ADJUSTED">STOCK_ADJUSTED (+/-)</option>
              <option value="STOCK_ISSUED">STOCK_ISSUED (-)</option>
              <option value="STOCK_DAMAGED">STOCK_DAMAGED (-)</option>
              <option value="STOCK_RETURNED">STOCK_RETURNED (+)</option>
              <option value="OPENING_STOCK">OPENING_STOCK (+)</option>
              <option value="TRANSFER">INTER-WAREHOUSE TRANSFER</option>
            </select>
            <select
              value={txSkuId}
              onChange={(e) => setTxSkuId(e.target.value)}
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
            >
              {state.skus.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.sku_code} — {s.name}
                </option>
              ))}
            </select>
            <select
              value={txWhId}
              onChange={(e) => setTxWhId(e.target.value)}
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
            >
              {scopedWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {txType === "TRANSFER" ? `From: ${w.code}` : `${w.code} — ${w.name}`}
                </option>
              ))}
            </select>
            {txType === "TRANSFER" ? (
              <select
                value={txDestWhId}
                onChange={(e) => setTxDestWhId(e.target.value)}
                className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
              >
                {state.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    To: {w.code} — {w.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                value={txQty}
                onChange={(e) => setTxQty(Number(e.target.value))}
                placeholder="Quantity"
                className="font-mono-num rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
              />
            )}
          </div>
          {txType === "TRANSFER" ? (
            <input
              type="number"
              min={1}
              value={Math.abs(txQty)}
              onChange={(e) => setTxQty(Math.abs(Number(e.target.value)))}
              placeholder="Transfer Quantity"
              className="font-mono-num w-full rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
            />
          ) : null}
          <input
            type="text"
            value={txReason}
            onChange={(e) => setTxReason(e.target.value)}
            placeholder="Audit reason (required) *"
            className="w-full rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-2"
          />
          <button
            type="submit"
            disabled={busy || ledgerPending}
            className="rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0] disabled:opacity-50"
          >
            Record Stock Movement
          </button>
        </form>

        <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-7">
          <div className="mb-2.5 flex items-center gap-2 font-bold text-[#15392D]">
            <History className="h-4 w-4 text-[#1D4A35]" />
            <span>Immutable Inventory Transaction Ledger ({txLogs.length})</span>
          </div>
          {txLogs.length === 0 ? (
            <p className="text-[#5C7065]">No ledger transactions recorded yet.</p>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-[#E6DEC8]">
              {txLogs.slice(0, 30).map((tx) => {
                const wh = state.warehouses.find((w) => w.id === tx.warehouse_id);
                const sku = state.skus.find((s) => s.id === tx.sku_id);
                return (
                  <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-semibold text-[#15392D]">
                        {tx.transaction_type} · {wh?.code ?? "WH"} · {sku?.sku_code ?? "SKU"}
                      </div>
                      <div className="text-[11px] text-[#5C7065]">{tx.reason}</div>
                    </div>
                    <div className="font-mono-num text-right text-[11px]">
                      <div className="font-semibold text-[#15392D]">
                        {tx.previous_quantity} → {tx.new_quantity} {tx.unit}
                      </div>
                      <div className="text-[#5C7065]">{new Date(tx.occurred_at).toLocaleString()}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}