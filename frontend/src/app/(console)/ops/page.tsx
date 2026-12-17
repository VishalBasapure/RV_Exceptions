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
        <h1 className="text-xl font-bold text-[#15392D]">Operations & Simulator Controls</h1>
        <p className="text-xs text-[#5C7065]">
          Control the simulation clock, trigger corridor disruption scenarios, and test dead-zone telemetry buffering
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold tracking-wider text-[#15392D] uppercase">Simulation Clock</h2>
            <span className="font-mono-num rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1 font-medium text-[#15392D]">
              {formatUtcDateTime(simStatus?.sim_now)} · {simStatus?.speed ?? 1}x (warp {simStatus?.base_warp ?? 60}x)
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runControl(simStatus?.running ? "pause" : "play")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3.5 py-2 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
            >
              {simStatus?.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {simStatus?.running ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={() => runControl("step")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 font-medium text-[#15392D] hover:border-[#1D4A35]"
            >
              <SkipForward className="h-3.5 w-3.5" /> Step 1 Tick
            </button>
            {[1, 2, 5].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => runControl("speed", spd)}
                className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 font-mono-num font-medium ${
                  simStatus?.speed === spd
                    ? "border-[#1D4A35] bg-[#DFE8D3] text-[#1D4A35]"
                    : "border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065]"
                }`}
              >
                <FastForward className="h-3 w-3" /> {spd}x
              </button>
            ))}
            <button
              type="button"
              onClick={() => runControl("reset")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-2 font-semibold text-[#F2462E] hover:border-[#F2462E]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
          <h2 className="font-semibold tracking-wider text-[#15392D] uppercase">Disruption & Data-Quality Injector</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runScenario("judge_showcase")}
              className="rounded-lg bg-[#1D4A35] px-3 py-2 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
            >
              Run Demo Sequence
            </button>
            <button
              type="button"
              onClick={() => runScenario("i81_snowstorm")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 font-medium text-[#15392D] hover:border-[#1D4A35]"
            >
              <CloudRain className="h-3.5 w-3.5 text-[#5C7065]" /> Highway Slowdown
            </button>
            <button
              type="button"
              onClick={() => runScenario("flat_tire")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-2 font-medium text-[#C9331E] hover:border-[#F2462E]"
            >
              <Wrench className="h-3.5 w-3.5" /> Flat Tire
            </button>
            <button
              type="button"
              onClick={() => runScenario("rush_reorder")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 font-medium text-[#15392D] hover:border-[#1D4A35]"
            >
              <Zap className="h-3.5 w-3.5 text-[#B87A1E]" /> Rush Reorder
            </button>
            <button
              type="button"
              onClick={() => runScenario("duplicate_burst")}
              className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 text-[#5C7065] hover:text-[#15392D]"
            >
              Duplicate Burst (200)
            </button>
            <button
              type="button"
              onClick={() => runScenario("invalid_transition")}
              className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 text-[#C9331E] hover:border-[#F2462E]"
            >
              Invalid Transition (409)
            </button>
          </div>
        </section>
      </div>

      <section className="overflow-x-auto rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]">
        <div className="border-b border-[#DCD0BA] px-4 py-3">
          <h2 className="text-xs font-semibold tracking-wider text-[#15392D] uppercase">
            Fleet Vehicles & Dead-Zone Signal Control
          </h2>
        </div>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#DCD0BA] bg-[#EFE8D9] text-[11px] font-semibold text-[#5C7065] uppercase">
              <th className="px-4 py-2.5">Truck</th>
              <th className="px-4 py-2.5">Driver</th>
              <th className="px-4 py-2.5">Active Shipment</th>
              <th className="px-4 py-2.5">Dead-Zone Buffer</th>
              <th className="px-4 py-2.5">Signal Control</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCD0BA]/70">
            {vehicles.map((v) => (
              <tr key={v.id} className="hover:bg-[#EFE7D8]">
                <td className="px-4 py-2.5 font-mono-num font-semibold text-[#15392D]">{v.truck_code}</td>
                <td className="px-4 py-2.5 text-[#15392D]">{v.driver_name}</td>
                <td className="px-4 py-2.5 font-mono-num text-[#5C7065]">{v.current_tracking_code ?? "Idle"}</td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#FBEAE6] px-2.5 py-0.5 font-mono-num text-[11px] font-semibold text-[#F2462E]">
                      <Radio className="h-3 w-3" />
                      LOST ({v.buffered_points ?? 0} pts buffered)
                    </span>
                  ) : (
                    <span className="font-medium text-[#1D4A35]">Reporting normally</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "restored")}
                      className="rounded-lg bg-[#1D4A35] px-3 py-1 font-medium text-[#EEE5D4] hover:bg-[#15392D]"
                    >
                      Restore & Replay Buffer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "lost")}
                      className="rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-1 font-medium text-[#C9331E] hover:border-[#F2462E]"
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
