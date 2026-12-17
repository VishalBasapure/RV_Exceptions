"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { KpiCard } from "@/components/KpiCard";
import { Info, Leaf, ShieldCheck, Truck } from "lucide-react";

export default function SustainabilityPage() {
  const [includeSimulated, setIncludeSimulated] = useState(true);

  const { data: stats, isLoading } = useQuery({
    queryKey: ["stats", "sustainability", includeSimulated],
    queryFn: () => api.getSustainabilityStats(includeSimulated),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold text-[#F3EAD7]">Sustainability & SDG Impact</h1>
          <p className="text-xs text-[#8A97B0]">
            SDG 9, 12, and 13 operational telemetry — measurement only, all carbon figures labelled ESTIMATE
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-[#24304A] bg-[#121A2B] px-3 py-1.5 text-xs text-[#E8ECF4]">
          <input
            type="checkbox"
            checked={includeSimulated}
            onChange={(e) => setIncludeSimulated(e.target.checked)}
            className="accent-[#F5B94A]"
          />
          <span>Include SIMULATED shipments</span>
        </label>
      </div>

      {isLoading || !stats ? (
        <div className="h-64 animate-pulse rounded-lg border border-[#24304A] bg-[#121A2B]" />
      ) : (
        <>
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#F3EAD7] uppercase">
              <ShieldCheck className="h-4 w-4 text-[#2DD4A7]" />
              SDG 9 · Industry, Innovation & Resilient Infrastructure
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <KpiCard
                label="Ingest Acceptance Rate"
                value={`${stats.ingest_acceptance_rate_pct}%`}
                accent="healthy"
                sublabel={`${stats.accepted_events} accepted / ${stats.rejected_events} rejected`}
              />
              <KpiCard
                label="Telemetry Replay Recovery"
                value={`${stats.telemetry_replay_recovery_pct}%`}
                accent="healthy"
                sublabel={`${stats.replayed_points} buffered points recovered`}
              />
              <KpiCard
                label="Audit Chain Verification"
                value={`${stats.audit_chain_verification_pct}%`}
                accent="healthy"
                sublabel={`${stats.verified_chains}/${stats.total_chains} chains verified`}
              />
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#F3EAD7] uppercase">
              <Truck className="h-4 w-4 text-[#F5B94A]" />
              SDG 12 · Responsible Consumption & Waste Prevention
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <KpiCard
                label="Paper Cases At Risk (Live)"
                value={stats.cases_at_risk}
                accent={stats.cases_at_risk > 0 ? "watch" : "healthy"}
                sublabel="Sum of cases in AT_RISK, SIGNAL_LOST, or DELAYED shipments"
              />
              <KpiCard
                label="Early-Warning Lead Time"
                value={stats.avg_early_warning_lead_min !== null ? `${stats.avg_early_warning_lead_min} min` : "—"}
                accent="default"
                sublabel="Avg (promised_at − alert.opened_at) before SLA breach"
              />
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#F3EAD7] uppercase">
                <Leaf className="h-4 w-4 text-[#2DD4A7]" />
                SDG 13 · Climate Action (Carbon Footprint)
              </div>
              <span className="rounded border border-[#F5B94A]/50 bg-[#F5B94A]/15 px-2 py-0.5 text-[10px] font-semibold text-[#F5B94A]">
                ESTIMATE
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard
                label="Est. Total CO2e"
                value={`${stats.est_total_co2e_kg} kg`}
                sublabel="Formula: weight_t × planned_km × EF"
              />
              <KpiCard
                label="Est. CO2e / Shipment"
                value={`${stats.est_co2e_per_shipment_kg} kg`}
                sublabel="Mean planned corridor footprint"
              />
              <KpiCard
                label="Est. CO2e / Case"
                value={`${stats.est_co2e_per_case_kg} kg`}
                sublabel="Per paper case shipped"
              />
              <KpiCard
                label="Excess-km Emissions (Est.)"
                value={`${stats.est_excess_km_co2e_kg} kg`}
                accent={stats.est_excess_km_co2e_kg > 0 ? "risk" : "healthy"}
                sublabel="max(0, travelled_km − planned_km) × weight_t × EF"
              />
            </div>
          </section>

          <div className="flex items-start gap-2.5 rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs text-[#8A97B0]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#F3EAD7]" />
            <div>
              <div className="font-semibold text-[#F3EAD7]">Methodology & Honesty Disclosure</div>
              <p className="mt-1">
                Road emission factor: <span className="font-mono-num text-[#E8ECF4]">{stats.emission_factor_citation}</span>.
                Carbon values are <strong>ESTIMATES</strong> over planned/travelled distances; Checkpoint 1 measures baseline
                footprint without claiming reductions. Consolidation analytics are reserved as a Checkpoint 2+ extension.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
