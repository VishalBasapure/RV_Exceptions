"use client";

import type { GoodsReceipt, Supplier, SupplierPerformanceMetric } from "@/types/domain";
import { Award, BarChart3, Clock, Lightbulb, PieChart, TrendingDown, TrendingUp } from "lucide-react";

interface RegressionResult {
  points: { x: number; y: number; label: string; result: string }[];
  slope: number;
  intercept: number;
  rSquared: number;
  predictedNext: number;
  trend: "IMPROVING" | "STABLE" | "DECLINING";
}

function fitLinearRegression(receipts: GoodsReceipt[]): RegressionResult | null {
  const chronological = [...receipts]
    .sort((a, b) => new Date(a.actual_arrival_at).getTime() - new Date(b.actual_arrival_at).getTime())
    .map((r, idx) => {
      let acc = 0;
      let tot = 0;
      for (const it of r.items ?? []) {
        acc += it.quantity_received;
        tot += it.quantity_received + it.quantity_damaged + it.quantity_rejected;
      }
      const pct = tot > 0 ? (acc / tot) * 100 : r.inspection_result === "PASSED" ? 100 : r.inspection_result === "PARTIAL_ISSUE" ? 70 : 0;
      return { x: idx + 1, y: Math.round(pct * 10) / 10, label: r.receipt_number, result: r.inspection_result };
    });

  if (chronological.length < 2) return null;

  const n = chronological.length;
  const sumX = chronological.reduce((s, p) => s + p.x, 0);
  const sumY = chronological.reduce((s, p) => s + p.y, 0);
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let den = 0;
  for (const p of chronological) {
    num += (p.x - meanX) * (p.y - meanY);
    den += (p.x - meanX) * (p.x - meanX);
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanX;

  let ssTot = 0;
  let ssRes = 0;
  for (const p of chronological) {
    const yHat = intercept + slope * p.x;
    ssTot += (p.y - meanY) * (p.y - meanY);
    ssRes += (p.y - yHat) * (p.y - yHat);
  }
  const rSquared = ssTot === 0 ? 1 : Math.max(0, Math.min(1, 1 - ssRes / ssTot));
  const rawNext = intercept + slope * (n + 1);
  const predictedNext = Math.max(0, Math.min(100, Math.round(rawNext * 10) / 10));
  const trend: RegressionResult["trend"] =
    slope >= 1 ? "IMPROVING" : slope <= -1 ? "DECLINING" : "STABLE";

  return { points: chronological, slope, intercept, rSquared, predictedNext, trend };
}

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
  const regression = fitLinearRegression(receipts);

  // Build data-driven suggestions from regression & supplier metrics
  const suggestions: { severity: "alert" | "warn" | "good"; title: string; detail: string }[] = [];
  if (regression) {
    if (regression.trend === "DECLINING") {
      suggestions.push({
        severity: "alert",
        title: `Declining Quality Trend (${regression.slope.toFixed(1)}% per receipt)`,
        detail: `Linear regression predicts next receipt acceptance at ${regression.predictedNext}% (R²=${regression.rSquared.toFixed(2)}). Audit supplier packaging and require pre-dispatch inspection photos.`,
      });
    } else if (regression.trend === "IMPROVING") {
      suggestions.push({
        severity: "good",
        title: `Improving Quality Trend (+${regression.slope.toFixed(1)}% per receipt)`,
        detail: `Acceptance is trending upward with next receipt predicted at ${regression.predictedNext}% (R²=${regression.rSquared.toFixed(2)}).`,
      });
    } else {
      suggestions.push({
        severity: "good",
        title: `Stable Quality Trend (Predicted next: ${regression.predictedNext}%)`,
        detail: `Inspection acceptance is steady across ${regression.points.length} receipts (slope ${regression.slope.toFixed(2)}%/receipt, R²=${regression.rSquared.toFixed(2)}).`,
      });
    }
  }

  for (const m of metrics) {
    if (m.damaged_rejected_pct !== null && m.damaged_rejected_pct > 5) {
      suggestions.push({
        severity: "alert",
        title: `High Defect Rate on ${m.supplier_code} (${m.damaged_rejected_pct.toFixed(1)}% damaged/rejected)`,
        detail: `Shift repeat POs to higher-acceptance suppliers or tighten receiving inspection for ${m.supplier_name}.`,
      });
    }
    if (m.avg_delay_hours > 12) {
      suggestions.push({
        severity: "warn",
        title: `Delivery Delay Risk on ${m.supplier_code} (+${m.avg_delay_hours}h avg delay)`,
        detail: `Increase lead-time buffer in SKU reorder points or split restock orders to prevent stockouts.`,
      });
    }
  }
  if (suggestions.length === 0) {
    suggestions.push({
      severity: "warn",
      title: "Collect More Inspection History",
      detail: "Record at least 2–3 goods receipts in Receive & Inspect to unlock linear regression trend predictions and supplier optimization suggestions.",
    });
  }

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

      {/* Row 3: Linear Regression Quality Forecast & Actionable Suggestions */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-7">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              {regression?.trend === "DECLINING" ? (
                <TrendingDown className="h-4 w-4 text-[#F2462E]" />
              ) : (
                <TrendingUp className="h-4 w-4 text-[#1D4A35]" />
              )}
              <span>Linear Regression: Quality Acceptance Trend &amp; Forecast</span>
            </div>
            {regression ? (
              <span className="font-mono-num rounded-full bg-[#EEE5D4] px-2.5 py-0.5 text-[10px] font-semibold text-[#15392D]">
                y = {regression.intercept.toFixed(1)} + ({regression.slope.toFixed(2)})x · R²={regression.rSquared.toFixed(2)}
              </span>
            ) : null}
          </div>

          {!regression ? (
            <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-[#DCD0BA] bg-[#F7F2E8] p-4 text-center text-[#5C7065]">
              Need at least 2 inspected goods receipts to fit the linear regression trend line.
            </div>
          ) : (
            (() => {
              const W = 520;
              const H = 180;
              const padL = 36;
              const padR = 32;
              const padT = 16;
              const padB = 26;
              const plotW = W - padL - padR;
              const plotH = H - padT - padB;
              const maxX = regression.points.length + 1;
              const toX = (x: number) => padL + ((x - 1) / Math.max(1, maxX - 1)) * plotW;
              const toY = (y: number) => padT + (1 - Math.max(0, Math.min(100, y)) / 100) * plotH;

              const yStart = Math.max(0, Math.min(100, regression.intercept + regression.slope * 1));
              const yEnd = Math.max(0, Math.min(100, regression.intercept + regression.slope * maxX));
              const lineColor = regression.trend === "DECLINING" ? "#F2462E" : "#1D4A35";

              return (
                <div className="space-y-2">
                  <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible">
                    {[0, 25, 50, 75, 100].map((tick) => (
                      <g key={tick}>
                        <line
                          x1={padL}
                          x2={W - padR}
                          y1={toY(tick)}
                          y2={toY(tick)}
                          stroke="#E6DEC8"
                          strokeDasharray="3 3"
                        />
                        <text x={padL - 6} y={toY(tick) + 3} textAnchor="end" fontSize="9" fill="#5C7065">
                          {tick}%
                        </text>
                      </g>
                    ))}
                    <line
                      x1={toX(1)}
                      y1={toY(yStart)}
                      x2={toX(maxX)}
                      y2={toY(yEnd)}
                      stroke={lineColor}
                      strokeWidth="2"
                      strokeDasharray="5 3"
                    />
                    {regression.points.map((pt) => (
                      <g key={pt.x}>
                        <circle
                          cx={toX(pt.x)}
                          cy={toY(pt.y)}
                          r="4.5"
                          fill={pt.y < 85 ? "#F2462E" : "#1D4A35"}
                          stroke="#FAF7F0"
                          strokeWidth="1.5"
                        />
                        <text x={toX(pt.x)} y={H - 8} textAnchor="middle" fontSize="9" fill="#5C7065">
                          #{pt.x}
                        </text>
                      </g>
                    ))}
                    {/* Predicted next receipt */}
                    <circle
                      cx={toX(maxX)}
                      cy={toY(regression.predictedNext)}
                      r="5.5"
                      fill="#FAF7F0"
                      stroke={lineColor}
                      strokeWidth="2"
                    />
                    <text x={toX(maxX)} y={H - 8} textAnchor="middle" fontSize="9" fontWeight="700" fill={lineColor}>
                      Next
                    </text>
                  </svg>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5C7065]">
                    <span>
                      Slope: <strong className="font-mono-num text-[#15392D]">{regression.slope >= 0 ? "+" : ""}{regression.slope.toFixed(2)}% / receipt</strong>
                    </span>
                    <span>
                      Predicted Next Receipt Acceptance:{" "}
                      <strong className={`font-mono-num ${regression.trend === "DECLINING" ? "text-[#F2462E]" : "text-[#1D4A35]"}`}>
                        {regression.predictedNext}%
                      </strong>
                    </span>
                  </div>
                </div>
              );
            })()
          )}
        </div>

        <div className="space-y-2.5 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs lg:col-span-5">
          <div className="flex items-center gap-2 font-bold text-[#15392D]">
            <Lightbulb className="h-4 w-4 text-[#F2462E]" />
            <span>Model Suggestions &amp; Next Actions</span>
          </div>
          <div className="space-y-2">
            {suggestions.slice(0, 4).map((s, idx) => (
              <div
                key={idx}
                className={`rounded-lg border p-2.5 ${
                  s.severity === "alert"
                    ? "border-[#F3C0B8] bg-[#FBEAE6]"
                    : s.severity === "warn"
                      ? "border-[#DFC99B] bg-[#F5E9CE]"
                      : "border-[#C5D4B4] bg-[#E2EFE6]"
                }`}
              >
                <div className="font-semibold text-[#15392D]">{s.title}</div>
                <div className="mt-0.5 text-[11px] text-[#5C7065]">{s.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
