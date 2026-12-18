"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BrainCircuit, Clock, Leaf, Route as RouteIcon, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { useSupplyChain } from "@/components/Providers";
import type { Shipment } from "@/types/domain";

function fmtMins(m: number): string {
  if (m <= 0) return "Arrived";
  const h = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

export function ShipmentMlCard({ shipment }: { shipment: Shipment }) {
  const { scopedWarehouses } = useSupplyChain();

  const { data: eta } = useQuery({
    queryKey: [
      "ml-eta",
      shipment.id,
      shipment.route_progress_km,
      shipment.speed_kmh,
      shipment.exception_type,
      shipment.signal_lost,
    ],
    queryFn: () =>
      api.predictShipmentEta({
        shipment_id: shipment.id,
        planned_distance_km: shipment.planned_distance_km,
        route_progress_km: shipment.route_progress_km,
        weight_kg: shipment.weight_kg,
        quantity_cases: shipment.quantity_cases,
        priority: shipment.priority,
        transport_mode: shipment.transport_mode,
        corridor_label: shipment.corridor_label,
        current_speed_kmh: shipment.speed_kmh,
        deviation_km: shipment.deviation_km ?? 0,
        signal_lost: shipment.signal_lost,
        exception_type: shipment.exception_type,
      }),
  });

  const whNodes = scopedWarehouses.map((w) => ({
    id: w.legacy_location_id ?? w.id,
    code: w.code,
    name: w.name,
    kind: w.warehouse_type,
    lat: w.lat,
    lng: w.lng,
  }));

  const { data: routePlan } = useQuery({
    queryKey: ["ml-routes", shipment.origin_code, shipment.destination_code, shipment.weight_kg],
    enabled: Boolean(shipment.origin_code && shipment.destination_code && shipment.origin_code !== shipment.destination_code),
    queryFn: () =>
      api.recommendRoutes({
        origin_code: shipment.origin_code || "BLR",
        destination_code: shipment.destination_code || "MYS",
        custom_nodes: whNodes,
        weight_kg: shipment.weight_kg,
        quantity_cases: shipment.quantity_cases,
        priority: shipment.priority,
        transport_mode: shipment.transport_mode,
      }),
  });

  if (shipment.current_status === "DELIVERED" || shipment.current_status === "CANCELLED") {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold tracking-wider text-[#15392D] uppercase">
          <BrainCircuit className="h-4 w-4 text-[#1D4A35]" />
          XGBoost ETA & NetworkX Route Intelligence
        </div>
        <span className="rounded-full border border-[#C5D4B4] bg-[#DFE8D3] px-2 py-0.5 text-[10px] font-semibold text-[#1D4A35]">
          Dual XGBoost
        </span>
      </div>

      {eta ? (
        <div className="mt-3 space-y-2.5">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-[#5C7065]">
                <Clock className="h-3 w-3" /> Predicted ETA
              </div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-[#15392D]">
                {fmtMins(eta.predicted_eta_minutes)}
              </div>
              <div className="font-mono-num text-[10px] text-[#5C7065]">
                {fmtMins(eta.optimistic_eta_minutes)} – {fmtMins(eta.pessimistic_eta_minutes)}
              </div>
            </div>

            <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-[#5C7065]">
                <ShieldAlert className="h-3 w-3" /> ML Delay Risk
              </div>
              <div
                className={`font-mono-num mt-0.5 text-sm font-bold ${
                  eta.ml_delay_risk_pct >= 60
                    ? "text-[#C9331E]"
                    : eta.ml_delay_risk_pct >= 35
                      ? "text-[#9A6312]"
                      : "text-[#1D4A35]"
                }`}
              >
                {eta.ml_delay_risk_pct}%
              </div>
              <div className="text-[10px] text-[#5C7065]">{eta.route_type} corridor</div>
            </div>

            <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-2.5">
              <div className="text-[10px] text-[#5C7065]">Eff. Speed</div>
              <div className="font-mono-num mt-0.5 text-sm font-bold text-[#15392D]">
                {eta.predicted_effective_speed_kmh} km/h
              </div>
              <div className="font-mono-num text-[10px] text-[#5C7065]">
                Naive: {fmtMins(eta.baseline_naive_minutes)}
              </div>
            </div>
          </div>

          {eta.factors.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {eta.factors.map((f, idx) => (
                <span
                  key={idx}
                  className="rounded-md border border-[#DFC99B] bg-[#F5E9CE] px-2 py-0.5 text-[11px] font-medium text-[#9A6312]"
                >
                  {f.factor}: {f.impact_minutes >= 0 ? `+${f.impact_minutes}m` : `${f.impact_minutes}m`}
                </span>
              ))}
            </div>
          ) : null}

          {routePlan?.recommended ? (
            <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-semibold text-[#15392D]">
                  <RouteIcon className="h-3.5 w-3.5 text-[#1D4A35]" />
                  Optimal Path: {routePlan.recommended.via_summary}
                </span>
                <Link
                  href={`/optimizer?origin=${encodeURIComponent(shipment.origin_code)}&dest=${encodeURIComponent(shipment.destination_code)}`}
                  className="text-[11px] font-semibold text-[#1D4A35] hover:underline"
                >
                  Compare {routePlan.alternatives.length} routes →
                </Link>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[#5C7065]">
                <span>{routePlan.recommended.total_distance_km} km</span>
                <span>·</span>
                <span>{fmtMins(routePlan.recommended.predicted_eta_minutes)} full transit</span>
                <span>·</span>
                <span className="inline-flex items-center gap-0.5 text-[#1D4A35]">
                  <Leaf className="h-3 w-3" /> {routePlan.recommended.co2_kg} kg CO2e
                </span>
                {routePlan.savings.time_saved_minutes > 0 ? (
                  <span className="font-semibold text-[#1D4A35]">
                    (Saves {Math.round(routePlan.savings.time_saved_minutes)}m)
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-2 text-[#5C7065]">Computing XGBoost ETA & NetworkX routes…</div>
      )}
    </div>
  );
}
