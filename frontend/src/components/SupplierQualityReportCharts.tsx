"use client";

import type { GoodsReceipt, Supplier, SupplierPerformanceMetric } from "@/types/domain";
import { Award, BarChart3, Clock, PieChart } from "lucide-react";

interface Props {
  suppliers: Supplier[];
  metrics: SupplierPerformanceMetric[];
  receipts: GoodsReceipt[];
  selectedSupplierId: string | null;
  onSelectSupplier: (supplierId: string) => void;
}

export function SupplierQualityReportCharts({
  suppliers,
  metrics,
  receipts,
  selectedSupplierId,
  onSelectSupplier,
}: Props) {
  let totalAccepted = 0;
  let totalDamaged = 0;
  let totalRejected = 0;
  for (const r of receipts) {
    for (const it of r.items ?? []) {
      totalAccepted += it.quantity_received;
      totalDamaged += it.quantity_damaged;
      totalRejected += it.quantity_rejected;
    }
  }
  const totalInspected = totalAccepted + totalDamaged + totalRejected;
  const accShare = totalInspected > 0 ? (totalAccepted / totalInspected) * 100 : 0;
  const dmgShare = totalInspected > 0 ? (totalDamaged / totalInspected) * 100 : 0;
  const rejShare = totalInspected > 0 ? (totalRejected / totalInspected) * 100 : 0;

  // SVG Donut ring geometry (r=44, circumference = 2 * pi * 44 ≈ 276.46)
  const C = 276.46;
  const accLen = (accShare / 100) * C;
  const dmgLen = (dmgShare / 100) * C;
  const rejLen = (rejShare / 100) * C;

  const maxPos = Math.max(1, ...metrics.map((m) => m.total_completed_orders || 0));

  if (metrics.length === 0) {
    return (
      <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-5 text-xs text-[#5C7065]">
        No suppliers registered yet. Add suppliers in <strong>Settings → 3. Suppliers &amp; Warehouses</strong> or{" "}
        <strong>Bulk Import</strong>.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Row 1: Donut Inspection Breakdown + Vertical PO & On-Time Column Chart */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Donut Chart */}
        <div className="flex flex-col justify-between rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              <PieChart className="h-4 w-4 text-[#1D4A35]" />
              <span>Goods Inspection Breakdown</span>
            </div>
            <span className="text-[10px] text-[#5C7065]">{receipts.length} receipts</span>
          </div>

          <div className="my-3 flex flex-wrap items-center justify-center gap-6">
            <div className="relative h-36 w-36 shrink-0">
              <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
                <circle cx="60" cy="60" r="44" fill="none" stroke="#E6DEC8" strokeWidth="14" />
                {totalInspected > 0 ? (
                  <>
                    <circle
                      cx="60"
                      cy="60"
                      r="44"
                      fill="none"
                      stroke="#1D4A35"
                      strokeWidth="14"
                      strokeDasharray={`${accLen} ${C}`}
                      strokeDashoffset={0}
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="44"
                      fill="none"
                      stroke="#D9822B"
                      strokeWidth="14"
                      strokeDasharray={`${dmgLen} ${C}`}
                      strokeDashoffset={-accLen}
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="44"
                      fill="none"
                      stroke="#F2462E"
                      strokeWidth="14"
                      strokeDasharray={`${rejLen} ${C}`}
                      strokeDashoffset={-(accLen + dmgLen)}
                    />
                  </>
                ) : null}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono-num text-xl font-bold text-[#15392D]">
                  {totalInspected > 0 ? `${accShare.toFixed(0)}%` : "—"}
                </span>
                <span className="text-[10px] text-[#5C7065]">Accepted</span>
              </div>
            </div>

            <div className="space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-[#15392D]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#1D4A35]" /> Accepted
                </span>
                <span className="font-mono-num font-bold text-[#15392D]">
                  {totalAccepted} ({accShare.toFixed(1)}%)
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-[#15392D]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#D9822B]" /> Damaged
                </span>
                <span className="font-mono-num font-bold text-[#8F611E]">
                  {totalDamaged} ({dmgShare.toFixed(1)}%)
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-[#15392D]">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F2462E]" /> Rejected
                </span>
                <span className="font-mono-num font-bold text-[#C9331E]">
                  {totalRejected} ({rejShare.toFixed(1)}%)
                </span>
              </div>
              <div className="border-t border-[#E6DEC8] pt-1.5 text-[10px] text-[#5C7065]">
                Total Inspected: <strong className="font-mono-num text-[#15392D]">{totalInspected} units</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Column Bar Chart: Completed POs & On-Time % per Supplier */}
        <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              <BarChart3 className="h-4 w-4 text-[#1D4A35]" />
              <span>Completed POs &amp; On-Time Delivery by Supplier</span>
            </div>
            <div className="flex items-center gap-3 text-[10px] text-[#5C7065]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded bg-[#1D4A35]" /> On-Time %
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded bg-[#8FA899]" /> PO Volume
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-3 md:grid-cols-6">
            {metrics.slice(0, 6).map((m) => {
              const onTimePct = m.insufficient_data ? 0 : Math.max(0, Math.min(100, m.on_time_delivery_pct ?? 0));
              const poPct = Math.round(((m.total_completed_orders || 0) / maxPos) * 100);
              const isSelected = selectedSupplierId === m.supplier_id;
              return (
                <button
                  key={m.supplier_id}
                  type="button"
                  onClick={() => onSelectSupplier(m.supplier_id)}
                  className={`flex flex-col items-center rounded-xl border p-2.5 text-center transition-colors ${
                    isSelected
                      ? "border-[#1D4A35] bg-[#EEE5D4]"
                      : "border-[#DCD0BA] bg-[#F7F2E8] hover:border-[#1D4A35]/50"
                  }`}
                >
                  <div className="flex h-28 w-full items-end justify-center gap-2 border-b border-[#DCD0BA] pb-1.5">
                    <div className="flex h-full w-4 flex-col justify-end" title={`On-Time: ${onTimePct}%`}>
                      <div
                        className="w-full rounded-t bg-[#1D4A35] transition-all"
                        style={{ height: `${Math.max(4, onTimePct)}%` }}
                      />
                    </div>
                    <div className="flex h-full w-4 flex-col justify-end" title={`POs: ${m.total_completed_orders}`}>
                      <div
                        className="w-full rounded-t bg-[#8FA899] transition-all"
                        style={{ height: `${Math.max(4, poPct)}%` }}
                      />
                    </div>
                  </div>
                  <div className="font-mono-num mt-1.5 w-full truncate text-[11px] font-bold text-[#15392D]">
                    {m.supplier_code}
                  </div>
                  <div className="font-mono-num text-[10px] text-[#5C7065]">
                    {m.total_completed_orders} PO · {m.insufficient_data ? "<3 POs" : `${onTimePct}%`}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Row 2: Horizontal Stacked Quality & Fulfilment Bars */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              <Award className="h-4 w-4 text-[#1D4A35]" />
              <span>Quality Acceptance vs Damage Rate</span>
            </div>
            <span className="text-[10px] text-[#5C7065]">Click supplier to inspect history</span>
          </div>
          <div className="space-y-3">
            {metrics.map((m) => {
              const dmgPct = m.damaged_rejected_pct ?? 0;
              const accPct = m.damaged_rejected_pct !== null ? Math.max(0, 100 - dmgPct) : 0;
              const sup = suppliers.find((s) => s.id === m.supplier_id);
              return (
                <div
                  key={m.supplier_id}
                  onClick={() => onSelectSupplier(m.supplier_id)}
                  className="cursor-pointer space-y-1 rounded-lg p-1.5 hover:bg-[#F7F2E8]"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#15392D]">
                      {m.supplier_code} — {m.supplier_name}
                      {sup?.status === "INACTIVE" ? " (INACTIVE)" : ""}
                    </span>
                    <span className="font-mono-num text-[#5C7065]">
                      {m.damaged_rejected_pct !== null
                        ? `${accPct.toFixed(1)}% good · ${dmgPct.toFixed(1)}% dmg`
                        : "No inspections yet"}
                    </span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#E6DEC8]">
                    {m.damaged_rejected_pct !== null ? (
                      <>
                        <div className="h-full bg-[#1D4A35]" style={{ width: `${accPct}%` }} />
                        <div className="h-full bg-[#F2462E]" style={{ width: `${dmgPct}%` }} />
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              <Clock className="h-4 w-4 text-[#1D4A35]" />
              <span>Fulfilment &amp; Delivery Timeliness</span>
            </div>
            <span className="text-[10px] text-[#5C7065]">Requires ≥3 POs for reliability score</span>
          </div>
          <div className="space-y-3">
            {metrics.map((m) => {
              const onTime = m.insufficient_data ? 0 : m.on_time_delivery_pct ?? 0;
              const fulfil = m.fulfilment_pct ?? 0;
              return (
                <div key={m.supplier_id} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[#15392D]">
                      {m.supplier_code} ({m.total_completed_orders} POs)
                    </span>
                    <span className="font-mono-num text-[#5C7065]">
                      {m.insufficient_data
                        ? "Insufficient data to calculate supplier reliability."
                        : `${onTime}% on-time · ${fulfil}% fulfilled · ${m.avg_delay_hours}h avg delay`}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="h-2.5 overflow-hidden rounded-full bg-[#E6DEC8]" title="On-Time %">
                      <div className="h-full bg-[#1D4A35]" style={{ width: `${onTime}%` }} />
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-[#E6DEC8]" title="Fulfilment %">
                      <div className="h-full bg-[#4F7D63]" style={{ width: `${fulfil}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
