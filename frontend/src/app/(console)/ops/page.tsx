"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatUtcDateTime } from "@/lib/format";
import {
  CloudSnow,
  FastForward,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Sparkles,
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
        <h1 className="text-base font-semibold text-[#F3EAD7]">Operations & Simulator Controls</h1>
        <p className="text-xs text-[#8A97B0]">
          Control the simulation clock, trigger Path 4 disaster scenarios, and test dead-zone telemetry buffering
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold tracking-wider text-[#F3EAD7] uppercase">Simulation Clock</h2>
            <span className="font-mono-num rounded bg-[#0B1220] px-2.5 py-1 text-[#F5B94A]">
              {formatUtcDateTime(simStatus?.sim_now)} · {simStatus?.speed ?? 1}x (warp {simStatus?.base_warp ?? 60}x)
            </span>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runControl(simStatus?.running ? "pause" : "play")}
              className="inline-flex items-center gap-1.5 rounded bg-[#F3EAD7] px-3.5 py-2 font-semibold text-[#0B1220] hover:bg-[#e7dac1]"
            >
              {simStatus?.running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {simStatus?.running ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={() => runControl("step")}
              className="inline-flex items-center gap-1.5 rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4] hover:border-[#F3EAD7]"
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
                    ? "border-[#2DD4A7] bg-[#2DD4A7]/15 text-[#2DD4A7]"
                    : "border-[#24304A] bg-[#0B1220] text-[#E8ECF4]"
                }`}
              >
                <FastForward className="h-3 w-3" /> {spd}x
              </button>
            ))}
            <button
              type="button"
              onClick={() => runControl("reset")}
              className="inline-flex items-center gap-1.5 rounded border border-[#F0595A]/50 bg-[#F0595A]/15 px-3 py-2 text-[#F0595A] hover:bg-[#F0595A]/25"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
            </button>
          </div>
        </section>

        <section className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
          <h2 className="font-semibold tracking-wider text-[#F3EAD7] uppercase">Disaster & Data-Quality Injector</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => runScenario("judge_showcase")}
              className="inline-flex items-center gap-1.5 rounded border border-[#9B8CFF]/60 bg-[#9B8CFF]/20 px-3 py-2 font-semibold text-[#E8ECF4] hover:bg-[#9B8CFF]/30"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#9B8CFF]" /> Judge Mode (90s Script)
            </button>
            <button
              type="button"
              onClick={() => runScenario("i81_snowstorm")}
              className="inline-flex items-center gap-1.5 rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4] hover:border-[#F5B94A]"
            >
              <CloudSnow className="h-3.5 w-3.5 text-[#38BDF8]" /> I-81 Snowstorm
            </button>
            <button
              type="button"
              onClick={() => runScenario("flat_tire")}
              className="inline-flex items-center gap-1.5 rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4] hover:border-[#F0595A]"
            >
              <Wrench className="h-3.5 w-3.5 text-[#F0595A]" /> Flat Tire
            </button>
            <button
              type="button"
              onClick={() => runScenario("rush_reorder")}
              className="inline-flex items-center gap-1.5 rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4] hover:border-[#F5B94A]"
            >
              <Zap className="h-3.5 w-3.5 text-[#F5B94A]" /> Rush Reorder
            </button>
            <button
              type="button"
              onClick={() => runScenario("duplicate_burst")}
              className="rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#8A97B0] hover:text-[#E8ECF4]"
            >
              Duplicate Burst (200)
            </button>
            <button
              type="button"
              onClick={() => runScenario("invalid_transition")}
              className="rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#8A97B0] hover:text-[#F0595A]"
            >
              Invalid Transition (409)
            </button>
          </div>
        </section>
      </div>

      <section className="overflow-x-auto rounded-lg border border-[#24304A] bg-[#121A2B]">
        <div className="border-b border-[#24304A] px-4 py-3">
          <h2 className="text-xs font-semibold tracking-wider text-[#F3EAD7] uppercase">
            Fleet Vehicles & Dead-Zone Signal Control
          </h2>
        </div>
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#24304A] text-[11px] text-[#8A97B0] uppercase">
              <th className="px-4 py-2.5">Truck</th>
              <th className="px-4 py-2.5">Driver</th>
              <th className="px-4 py-2.5">Active Shipment</th>
              <th className="px-4 py-2.5">Dead-Zone Buffer</th>
              <th className="px-4 py-2.5">Signal Control</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#24304A]/60">
            {vehicles.map((v) => (
              <tr key={v.id} className="hover:bg-[#172136]">
                <td className="px-4 py-2.5 font-mono-num font-semibold text-[#F3EAD7]">{v.truck_code}</td>
                <td className="px-4 py-2.5 text-[#E8ECF4]">{v.driver_name}</td>
                <td className="px-4 py-2.5 font-mono-num text-[#8A97B0]">{v.current_tracking_code ?? "Idle"}</td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <span className="inline-flex items-center gap-1 rounded bg-[#9B8CFF]/20 px-2 py-0.5 font-mono-num text-[11px] font-semibold text-[#9B8CFF]">
                      <Radio className="h-3 w-3 animate-pulse" />
                      LOST ({v.buffered_points ?? 0} pts buffered)
                    </span>
                  ) : (
                    <span className="text-[#2DD4A7]">Reporting normally</span>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {v.dead_zone_active ? (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "restored")}
                      className="rounded border border-[#2DD4A7]/50 bg-[#2DD4A7]/15 px-3 py-1 font-medium text-[#2DD4A7] hover:bg-[#2DD4A7]/25"
                    >
                      Restore & Replay Buffer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleSignal(v.id, "lost")}
                      className="rounded border border-[#9B8CFF]/50 bg-[#9B8CFF]/15 px-3 py-1 font-medium text-[#9B8CFF] hover:bg-[#9B8CFF]/25"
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
