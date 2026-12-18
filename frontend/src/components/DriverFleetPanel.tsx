"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useSupplyChain } from "@/components/Providers";
import { formatSignalAge } from "@/lib/format";
import { MapPin, Truck, Users } from "lucide-react";

export function DriverFleetPanel({ compact = false }: { compact?: boolean }) {
  const { state, scopedShipments, ensureTeamLoaded } = useSupplyChain();
  const clockNow = state.simStatus.sim_now;

  useEffect(() => {
    void ensureTeamLoaded();
  }, [ensureTeamLoaded]);

  const driversData = useMemo(() => {
    const drivers = state.members.filter((m) => m.role === "DRIVER" && m.status !== "SUSPENDED");
    return drivers.map((drv) => {
      const driverName = drv.profile?.full_name || drv.profile?.email || "Driver";
      const matchingShipments = scopedShipments.filter(
        (s) =>
          s.driver_user_id === drv.user_id ||
          (s.driver_name && s.driver_name.toLowerCase() === driverName.toLowerCase())
      );
      const activeShipment = matchingShipments.find(
        (s) => s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED"
      );
      const completedCount = matchingShipments.filter((s) => s.current_status === "DELIVERED").length;
      const latestShipment = activeShipment ?? matchingShipments[0] ?? null;
      const vehicle = state.vehicles.find(
        (v) =>
          (latestShipment?.id && v.current_shipment_id === latestShipment.id) ||
          (v.driver_name ?? "").toLowerCase() === driverName.toLowerCase()
      );
      const hasDeviceGps =
        latestShipment != null &&
        typeof latestShipment.current_lat === "number" &&
        typeof latestShipment.current_lng === "number" &&
        latestShipment.data_source === "DEVICE";
      const signalAgeMs = latestShipment?.last_event_at
        ? Date.now() - new Date(latestShipment.last_event_at).getTime()
        : null;
      const isStale = signalAgeMs !== null && signalAgeMs > 5 * 60 * 1000;

      return {
        user_id: drv.user_id,
        name: driverName,
        email: drv.profile?.email ?? "",
        truck_code: latestShipment?.truck_code ?? vehicle?.truck_code ?? null,
        activeShipment,
        latestShipment,
        completedCount,
        totalAssigned: matchingShipments.length,
        hasDeviceGps,
        isStale,
      };
    });
  }, [state.members, state.vehicles, scopedShipments]);

  const activeNow = driversData.filter((d) => Boolean(d.activeShipment)).length;
  const idleCount = driversData.length - activeNow;
  const liveGpsCount = driversData.filter((d) => d.hasDeviceGps && !d.isStale).length;

  return (
    <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-[#1D4A35]" />
          <h2 className="text-sm font-semibold text-[#15392D]">
            Driver Fleet &amp; Last Known Locations
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-full border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-0.5 font-semibold text-[#15392D]">
            <Users className="h-3 w-3 text-[#1D4A35]" /> {driversData.length} total
          </span>
          <span className="rounded-full bg-[#E2EFE6] px-2.5 py-0.5 font-semibold text-[#1D4A35]">
            {activeNow} active now
          </span>
          <span className="rounded-full bg-[#EEE5D4] px-2.5 py-0.5 font-medium text-[#5C7065]">
            {idleCount} idle
          </span>
          <span className="rounded-full bg-[#FBEAE6] px-2.5 py-0.5 font-semibold text-[#F2462E]">
            {liveGpsCount} live GPS
          </span>
        </div>
      </div>

      {driversData.length === 0 ? (
        <div className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-3 text-xs text-[#5C7065]">
          No drivers registered in this workspace yet. Invite drivers from{" "}
          <Link href="/settings" className="font-semibold text-[#1D4A35] underline">
            Settings → Employee Invitations
          </Link>
          .
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${compact ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          {driversData.map((d) => (
            <div
              key={d.user_id}
              className="flex flex-col justify-between gap-2 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-bold text-[#15392D]">{d.name}</div>
                  <div className="truncate text-[10px] text-[#5C7065]">
                    {d.truck_code ? `Vehicle ${d.truck_code}` : "No vehicle"} · {d.completedCount} delivered ·{" "}
                    {d.totalAssigned} total trips
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    d.activeShipment ? "bg-[#E2EFE6] text-[#1D4A35]" : "bg-[#EEE5D4] text-[#5C7065]"
                  }`}
                >
                  {d.activeShipment ? d.activeShipment.current_status.replace(/_/g, " ") : "Idle"}
                </span>
              </div>

              {d.activeShipment ? (
                <div className="rounded border border-[#E6DEC8] bg-[#FAF7F0] px-2 py-1 text-[10px] text-[#15392D]">
                  Active: <strong className="font-mono-num">{d.activeShipment.tracking_code}</strong> ·{" "}
                  {d.activeShipment.origin_code} → {d.activeShipment.destination_code} ({d.activeShipment.product_sku})
                </div>
              ) : null}

              <div className="rounded-lg border border-[#E6DEC8] bg-[#F7F2E8] px-2.5 py-2 text-[11px]">
                {d.latestShipment && d.hasDeviceGps ? (
                  <div className="space-y-0.5">
                    <div className="flex items-center justify-between gap-1 font-mono-num font-semibold text-[#15392D]">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-[#F2462E]" />
                        {Number(d.latestShipment.current_lat).toFixed(4)},{" "}
                        {Number(d.latestShipment.current_lng).toFixed(4)}
                      </span>
                      {d.isStale ? (
                        <span className="rounded bg-[#FBEAE6] px-1.5 py-0.5 text-[10px] text-[#F2462E]">
                          Stale GPS
                        </span>
                      ) : (
                        <span className="rounded bg-[#E2EFE6] px-1.5 py-0.5 text-[10px] text-[#1D4A35]">
                          Live
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#5C7065]">
                      Last signal: {formatSignalAge(d.latestShipment.last_event_at, clockNow)} ·{" "}
                      {d.latestShipment.tracking_code}
                    </div>
                  </div>
                ) : d.latestShipment ? (
                  <div className="text-[#5C7065]">
                    Last trip: <strong>{d.latestShipment.tracking_code}</strong> ({d.latestShipment.origin_code} →{" "}
                    {d.latestShipment.destination_code}) · No device GPS shared yet.
                  </div>
                ) : (
                  <div className="text-[#5C7065]">No deliveries or GPS updates recorded yet.</div>
                )}
              </div>

              {d.latestShipment ? (
                <Link
                  href={`/shipments/${d.latestShipment.id}`}
                  className="inline-flex items-center justify-end text-[11px] font-semibold text-[#1D4A35] hover:underline"
                >
                  View route &amp; map →
                </Link>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
