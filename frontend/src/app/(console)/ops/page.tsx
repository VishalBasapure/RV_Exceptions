"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatUtcDateTime } from "@/lib/format";
import {
  CloudRain,
  FastForward,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Wrench,
  Zap,
} from "lucide-react";

export default function OpsPage() {
  const queryClient = useQueryClient();

  const { data: simStatus } = useQuery({
    queryKey: ["sim", "status"],
    queryFn: () => api.getSimStatus(),
  });

  const { data: vehicles = [] } = useQuery({
    queryKey: ["vehicles"],
    queryFn: () => api.getVehicles(),
  });

  const runControl = async (action: "play" | "pause" | "step" | "speed" | "reset", speed?: number) => {
    await api.controlSim(action, speed);
    queryClient.invalidateQueries();
  };

  const runScenario = async (name: string) => {
    await api.triggerScenario(name);
    queryClient.invalidateQueries();
  };

  const toggleSignal = async (vehicleId: string, state: "lost" | "restored") => {
    await api.toggleVehicleSignal(vehicleId, state);
    queryClient.invalidateQueries();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-base font-semibold text-[#E6DCC6]">Operations & Simulator Controls</h1>
        <p className="text-xs text-[#94A3B8]">
          Control the simulation clock, trigger Path 4 disaster scenarios, and test dead-zone telemetry buffering
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold tracking-wider text-[#E6DCC6] uppercase">Simulation Clock</h2>
            <span className="font-mono-num rounded bg-[#0F172A] px-2.5 py-1 text-[#D8B467]">
              {formatUtcDateTime(simStatus?.sim_now)} · {simStatus?.speed ?? 1}x (warp {simStatus?.base_warp ?? 60}x)
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runControl(simStatus?.running ? "pause" : "play")}
              className="inline-flex items-center gap-1.5 rounded bg-[#E6DCC6] px-3.5 py-2 font-semibold text-[#0F172A] hover:bg-[#e7dac1]"
            >
              {simStatus?.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {simStatus?.running ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={() => runControl("step")}
              className="inline-flex items-center gap-1.5 rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#F1F5F9] hover:border-[#E6DCC6]"
            >
              <SkipForward className="h-3.5 w-3.5" /> Step 1 Tick
            </button>
            {[1, 2, 5].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => runControl("speed", spd)}
                className={`inline-flex items-center gap-1 rounded border px-3 py-2 font-mono-num ${
                  simStatus?.speed === spd
                    ? "border-[#7BC4A3] bg-[#7BC4A3]/15 text-[#7BC4A3]"
                    : "border-[#283548] bg-[#0F172A] text-[#F1F5F9]"
                }`}
              >
                <FastForward className="h-3 w-3" /> {spd}x
              </button>
            ))}
            <button
              type="button"
              onClick={() => runControl("reset")}
              className="inline-flex items-center gap-1.5 rounded border border-[#DF8686]/50 bg-[#DF8686]/15 px-3 py-2 text-[#DF8686] hover:bg-[#DF8686]/25"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
            </button>
          </div>
        </section>

        <section className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
          <h2 className="font-semibold tracking-wider text-[#E6DCC6] uppercase">Disaster & Data-Quality Injector</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runScenario("judge_showcase")}
              className="rounded border border-[#283548] bg-[#1E293B] px-3 py-2 font-medium text-[#F1F5F9] hover:border-[#E6DCC6]"
            >
              Run Demo Sequence
            </button>
            <button
              type="button"
              onClick={() => runScenario("i81_snowstorm")}
              className="inline-flex items-center gap-1.5 rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#CBD5E1] hover:border-[#D8B467]"
            >
              <CloudRain className="h-3.5 w-3.5 text-[#94A3B8]" /> Highway Slowdown
            </button>
            <button
              type="button"
              onClick={() => runScenario("flat_tire")}
              className="inline-flex items-center gap-1.5 rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#F1F5F9] hover:border-[#DF8686]"
            >
              <Wrench className="h-3.5 w-3.5 text-[#DF8686]" /> Flat Tire
            </button>
            <button
              type="button"
              onClick={() => runScenario("rush_reorder")}
              className="inline-flex items-center gap-1.5 rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#F1F5F9] hover:border-[#D8B467]"
            >
              <Zap className="h-3.5 w-3.5 text-[#D8B467]" /> Rush Reorder
            </button>
            <button
              type="button"
              onClick={() => runScenario("duplicate_burst")}
              className="rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#94A3B8] hover:text-[#F1F5F9]"
            >
              Duplicate Burst (200)
            </button>
            <button
              type="button"
              onClick={() => runScenario("invalid_transition")}
              className="rounded border border-[#283548] bg-[#0F172A] px-3 py-2 text-[#94A3B8] hover:text-[#DF8686]"
            >
              Invalid Transition (409)
            </button>
          </div>
        </section>
      </div>

      <section className="overflow-x-auto rounded-lg border border-[#283548] bg-[#172033]">
        <div className="border-b border-[#283548] px-4 py-3">
          <h2 className="text-xs font-semibold tracking-wider text-[#E6DCC6] uppercase">
            Fleet Vehicles & Dead-Zone Signal Control
          </h2>
        </div>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#283548] text-[11px] text-[#94A3B8] uppercase">
              <th className="px-4 py-2.5">Truck</th>
              <th className="px-4 py-2.5">Driver</th>
              <th className="px-4 py-2.5">Active Shipment</th>
              <th className="px-4 py-2.5">Dead-Zone Buffer</th>
              <th className="px-4 py-2.5">Signal Control</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#283548]/60">
            {vehicles.map((v) => (
              <tr key={v.id} className="hover:bg-[#1E293B]">
                <td className="px-4 py-2.5 font-mono-num font-semibold text-[#E6DCC6]">{v.truck_code}</td>
                <td className="px-4 py-2.5 text-[#F1F5F9]">{v.driver_name}</td>
                <td className="px-4 py-2.5 font-mono-num text-[#94A3B8]">{v.current_tracking_code ?? "Idle"}</td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <span className="inline-flex items-center gap-1 rounded border border-[#283548] bg-[#1E293B] px-2 py-0.5 font-mono-num text-[11px] font-medium text-[#A7AFDB]">
                      <Radio className="h-3 w-3" />
                      LOST ({v.buffered_points ?? 0} pts buffered)
                    </span>
                  ) : (
                    <span className="text-[#7BC4A3]">Reporting normally</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "restored")}
                      className="rounded border border-[#283548] bg-[#1E293B] px-3 py-1 font-medium text-[#7BC4A3] hover:border-[#7BC4A3]"
                    >
                      Restore & Replay Buffer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "lost")}
                      className="rounded border border-[#283548] bg-[#1E293B] px-3 py-1 font-medium text-[#CBD5E1] hover:border-[#A7AFDB]"
                    >
                      Kill Signal (Dead Zone)
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
