"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useSupplyChain } from "@/components/Providers";
import { InfoEye } from "@/components/InfoEye";
import { formatUtcDateTime } from "@/lib/format";
import {
  Activity,
  Radio,
  RotateCcw,
  ShieldCheck,
  Wrench,
} from "lucide-react";

export default function OpsPage() {
  const { state, scopedWarehouses, scopedActivityLogs, ensureActivityLoaded } = useSupplyChain();
  const vehicles = state.vehicles;
  const role = state.saasContext?.membership?.role;
  const isOwner = role === "OWNER" || role === "ADMIN";
  const canControlSim = role === "OWNER" || role === "ADMIN" || role === "MANAGER";

  useEffect(() => {
    void ensureActivityLoaded();
  }, [ensureActivityLoaded]);

  const [userFilter, setUserFilter] = useState("");
  const [whFilter, setWhFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const uniqueUsers = useMemo(() => {
    const map = new Map<string, string>();
    for (const log of scopedActivityLogs) {
      if (log.user_id) {
        map.set(log.user_id, log.user_name || "User");
      }
    }
    return Array.from(map.entries());
  }, [scopedActivityLogs]);

  const uniqueTypes = useMemo(() => {
    return Array.from(new Set(scopedActivityLogs.map((l) => l.activity_type).filter(Boolean))).sort();
  }, [scopedActivityLogs]);

  const warehouseName = (whId?: string | null) => {
    if (!whId) return "Org-wide";
    const found = state.warehouses.find((w) => w.id === whId);
    return found ? `${found.code} · ${found.name}` : whId.slice(0, 8);
  };

  const filteredLogs = useMemo(() => {
    return scopedActivityLogs.filter((log) => {
      if (userFilter && log.user_id !== userFilter) return false;
      if (whFilter && log.warehouse_id !== whFilter) return false;
      if (typeFilter && log.activity_type !== typeFilter) return false;
      if (dateFrom) {
        const fromMs = new Date(dateFrom).getTime();
        if (new Date(log.created_at).getTime() < fromMs) return false;
      }
      if (dateTo) {
        const toMs = new Date(dateTo).getTime() + 86_400_000;
        if (new Date(log.created_at).getTime() > toMs) return false;
      }
      return true;
    });
  }, [scopedActivityLogs, userFilter, whFilter, typeFilter, dateFrom, dateTo]);

  const runControl = async (action: "play" | "pause" | "step" | "speed" | "reset", speed?: number) => {
    await api.controlSim(action, speed);
  };

  const toggleSignal = async (vehicleId: string, signalState: "lost" | "restored") => {
    await api.toggleVehicleSignal(vehicleId, signalState);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
            <span>AUDIT LEDGER & OPERATIONS</span>
            <span className="h-px w-10 bg-[#C9BCA5]" />
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">
            {isOwner ? "Organization Activity & Operations" : "My Warehouse Activity & Operations"}
          </h1>
          <p className="text-xs text-[#5C7065]">
            Immutable activity trail across stock updates, SKUs, dispatches, and configuration edits.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#C5D4B4] bg-[#DFE8D3] px-3 py-1.5 text-xs font-semibold text-[#1D4A35]">
          <ShieldCheck className="h-3.5 w-3.5" />
          Append-Only Audit Log ({filteredLogs.length})
        </span>
      </div>

      {/* Manager & Owner Activity History Ledger */}
      <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[#15392D]">
            <Activity className="h-4 w-4 text-[#1D4A35]" />
            <span>{isOwner ? "All Manager & Team Activities" : "Authorized Activity History"}</span>
            <InfoEye
              title="Immutable Activity Ledger"
              description="Database triggers forbid edits or deletes on activity_logs. Owners see the full team; Managers see their own actions and assigned warehouses."
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3 sm:grid-cols-2 lg:grid-cols-5">
          {isOwner ? (
            <select
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1.5 text-[#15392D]"
            >
              <option value="">All Users / Managers ({uniqueUsers.length})</option>
              {uniqueUsers.map(([uid, uname]) => (
                <option key={uid} value={uid}>
                  {uname}
                </option>
              ))}
            </select>
          ) : null}

          <select
            value={whFilter}
            onChange={(e) => setWhFilter(e.target.value)}
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1.5 text-[#15392D]"
          >
            <option value="">All Warehouses ({scopedWarehouses.length})</option>
            {scopedWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.code} — {w.name}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1.5 text-[#15392D]"
          >
            <option value="">All Activity Types</option>
            {uniqueTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="From date"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1.5 text-[#15392D]"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            title="To date"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1.5 text-[#15392D]"
          />
        </div>

        <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-[#DCD0BA] bg-[#FAF7F0]">
          {filteredLogs.length === 0 ? (
            <div className="p-6 text-center text-[#5C7065]">
              No activity logs recorded matching these filters yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#EFE8D9] text-[10px] uppercase text-[#5C7065]">
                <tr>
                  <th className="px-3 py-2">Timestamp</th>
                  <th className="px-3 py-2">User & Role</th>
                  <th className="px-3 py-2">Warehouse</th>
                  <th className="px-3 py-2">Activity</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCD0BA]/70">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F7F2E8]">
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-[11px] text-[#5C7065]">
                      {formatUtcDateTime(log.created_at)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-[#15392D]">{log.user_name}</div>
                      <div className="text-[10px] text-[#5C7065]">{log.role}</div>
                    </td>
                    <td className="px-3 py-2 font-medium text-[#15392D]">
                      {warehouseName(log.warehouse_id)}
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-[#DFE8D3] px-2 py-0.5 font-mono-num text-[10px] font-semibold text-[#1D4A35]">
                        {log.activity_type}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2 font-mono-num text-[11px] text-[#5C7065]">
                      {log.new_data ? JSON.stringify(log.new_data) : log.entity_id ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {canControlSim ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <h2 className="font-semibold tracking-wider text-[#15392D] uppercase">Real-Time Operations Control</h2>
                <InfoEye
                  title="Live Role & Driver GPS Mode"
                  description="No simulated movement is active. Shipments progress strictly when Warehouse Staff pack/ship, Drivers stream real mobile GPS, and recipients confirm POD."
                />
              </div>
              <span className="rounded-lg border border-[#C5D4B4] bg-[#DFE8D3] px-2.5 py-1 text-[11px] font-semibold text-[#1D4A35]">
                100% Live Data
              </span>
            </div>

            <p className="mt-3 leading-relaxed text-[#5C7065]">
              Routes and vehicle coordinates mirror exact GPS telemetry submitted from active drivers alongside explicit warehouse milestones.
            </p>

            {isOwner ? (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Clear operational shipments & stock for this organization?")) {
                      void runControl("reset");
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-2 font-medium text-[#C9331E]"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset Organization Board
                </button>
              </div>
            ) : null}
          </section>

          <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#15392D] uppercase">
              <Wrench className="h-4 w-4 text-[#1D4A35]" />
              Fleet Telemetry Signal Controls
            </div>
            <div className="mt-3 max-h-48 divide-y divide-[#DCD0BA]/70 overflow-y-auto rounded-lg border border-[#DCD0BA] bg-[#FAF7F0]">
              {vehicles.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <span className="font-mono-num font-semibold text-[#15392D]">{v.truck_code}</span>
                    <span className="ml-2 text-[#5C7065]">{v.driver_name}</span>
                    {v.current_tracking_code ? (
                      <span className="ml-2 font-mono-num text-[11px] text-[#1D4A35]">({v.current_tracking_code})</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSignal(v.id, v.dead_zone_active ? "restored" : "lost")}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold ${
                      v.dead_zone_active
                        ? "bg-[#DFE8D3] text-[#1D4A35]"
                        : "bg-[#FBEAE6] text-[#F2462E]"
                    }`}
                  >
                    <Radio className="h-3 w-3" />
                    {v.dead_zone_active ? "Restore Signal" : "Simulate Dead-Zone"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
