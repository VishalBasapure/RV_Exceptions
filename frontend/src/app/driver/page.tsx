"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api, clearSession } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import { useSupplyChain } from "@/components/Providers";
import { useRealtimeStream } from "@/lib/sse";
import { SourceBadge } from "@/components/SourceBadge";
import { ShipmentEvidencePanel } from "@/components/ShipmentEvidencePanel";
import { DriverFleetPanel } from "@/components/DriverFleetPanel";
import { InfoEye } from "@/components/InfoEye";
import { useToast } from "@/components/Toast";
import { validateHttpUrl } from "@/lib/validation";
import type { SaaSContext } from "@/types/domain";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileCheck2,
  LogOut,
  MapPin,
  Navigation,
  Radio,
  Truck,
} from "lucide-react";

function DriverConsoleInner() {
  useRealtimeStream();
  const searchParams = useSearchParams();
  const initialCode = searchParams.get("code") ?? "";
  const { state, setTenantContext, clearTenantSession, submitDriverProof, refreshFromDb } = useSupplyChain();
  const toast = useToast();

  const [code, setCode] = useState(initialCode);
  const [viewMode, setViewMode] = useState<"active" | "history">("active");
  const [sharing, setSharing] = useState(false);
  const [lastFix, setLastFix] = useState<{ lat: number; lng: number; speed: number; at: string } | null>(null);
  const [podNote, setPodNote] = useState("");
  const [podUrl, setPodUrl] = useState("");
  const [submittingPod, setSubmittingPod] = useState(false);

  const seqRef = useRef(1);
  const watchRef = useRef<number | null>(null);
  const lastPostMsRef = useRef(0);

  useEffect(() => {
    const sb = createClient();
    void sb.rpc("get_my_saas_context").then(({ data }) => {
      if (data) {
        setTenantContext(data as SaaSContext);
        void refreshFromDb();
      }
    });
  }, [setTenantContext, refreshFromDb]);

  const role = state.saasContext?.membership?.role;
  const userId = state.saasContext?.profile?.id;
  const orgName = state.saasContext?.organization?.name ?? "No Cap Delivery";

  const driverShipments = useMemo(() => {
    const base =
      role === "DRIVER" && userId
        ? state.shipments.filter((s) => s.driver_user_id === userId || s.driver_user_id === null)
        : state.shipments;
    return base.filter((s) =>
      viewMode === "history"
        ? s.current_status === "DELIVERED" || s.current_status === "CANCELLED"
        : s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED"
    );
  }, [state.shipments, role, userId, viewMode]);

  const shipment =
    driverShipments.find((s) => s.tracking_code === code || s.id === code) ??
    driverShipments[0] ??
    null;

  useEffect(() => {
    return () => {
      if (watchRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
    };
  }, []);

  const sendGpsFix = async (lat: number, lng: number, speedMs: number | null, heading: number | null) => {
    if (!shipment) return;
    const speedKmh = speedMs !== null && !Number.isNaN(speedMs) ? Math.round(speedMs * 3.6) : 55;
    const hdg = heading !== null && !Number.isNaN(heading) ? heading : 45;
    seqRef.current += 1;
    await api.ingestDevicePoint(
      shipment.id,
      shipment.truck_code ?? "TRK-DEVICE",
      seqRef.current,
      lat,
      lng,
      speedKmh,
      hdg
    );
    setLastFix({ lat, lng, speed: speedKmh, at: new Date().toISOString() });
  };

  const toggleGps = () => {
    if (sharing) {
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
      watchRef.current = null;
      setSharing(false);
      toast.info("Stopped GPS sharing.");
      return;
    }

    if (typeof window !== "undefined" && !window.isSecureContext && window.location.hostname !== "localhost") {
      toast.error("Browser Geolocation requires HTTPS (secure context). Use localhost or an HTTPS tunnel.");
      return;
    }
    if (!navigator.geolocation) {
      toast.error("Geolocation is not supported in this browser.");
      return;
    }

    setSharing(true);
    toast.info("Listening for device GPS fixes (5s cadence)...");
    watchRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastPostMsRef.current < 4500) return;
        lastPostMsRef.current = now;
        try {
          await sendGpsFix(pos.coords.latitude, pos.coords.longitude, pos.coords.speed, pos.coords.heading);
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Failed to send GPS");
        }
      },
      (err) => {
        toast.error(`GPS error (${err.code}): ${err.message}`);
        setSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  };

  const handleStageTap = async (
    eventType: "DISPATCHED" | "OUT_FOR_DELIVERY" | "ARRIVED_AT_HUB" | "EXCEPTION_RAISED"
  ) => {
    if (!shipment) return;
    try {
      await api.postEvent(shipment.id, {
        event_type: eventType,
        channel: eventType === "EXCEPTION_RAISED" ? "INCIDENT_REPORT" : "OPERATOR",
        occurred_at: new Date().toISOString(),
        exception_type: eventType === "EXCEPTION_RAISED" ? "DELAY" : undefined,
        note: eventType === "EXCEPTION_RAISED" ? "Driver reported route delay" : undefined,
        lat: lastFix?.lat ?? shipment.current_lat ?? undefined,
        lng: lastFix?.lng ?? shipment.current_lng ?? undefined,
        location_name: shipment.corridor_label ?? "Driver mobile update",
        idempotency_key: `drv-${shipment.id}-${eventType}-${Date.now()}`,
      });
      toast.success(
        eventType === "EXCEPTION_RAISED"
          ? "Delay reported to warehouse team."
          : `Stage recorded: ${eventType}`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Stage update rejected");
    }
  };

  const handlePodSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shipment) return;
    const cleanedNote = podNote.trim();
    if (cleanedNote.length < 3) {
      toast.error("Enter a confirmation note or recipient name (at least 3 characters).");
      return;
    }
    const urlErr = validateHttpUrl(podUrl, { required: false, label: "Proof photo URL" });
    if (urlErr) {
      toast.error(urlErr);
      return;
    }
    setSubmittingPod(true);
    try {
      await submitDriverProof(shipment.id, cleanedNote, podUrl.trim(), true);
      setPodNote("");
      setPodUrl("");
      toast.success(`Proof of delivery recorded & ${shipment.tracking_code} marked DELIVERED.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to submit proof of delivery");
    } finally {
      setSubmittingPod(false);
    }
  };

  const handleLogout = async () => {
    const sb = createClient();
    await sb.auth.signOut();
    clearSession();
    clearTenantSession();
    window.location.replace("/login");
  };

  const isSupervisor = Boolean(role && role !== "DRIVER");

  return (
    <div
      className={`mx-auto flex min-h-screen flex-col justify-between bg-[#EEE5D4] p-4 text-xs text-[#15392D] ${
        isSupervisor ? "max-w-5xl" : "max-w-md"
      }`}
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          {isSupervisor ? (
            <Link href="/overview" className="inline-flex items-center gap-1 font-medium text-[#5C7065] hover:text-[#15392D]">
              <ArrowLeft className="h-4 w-4" /> Control Tower
            </Link>
          ) : (
            <span className="font-bold text-[#15392D]">{orgName} · Driver App</span>
          )}
          <div className="flex items-center gap-2">
            <SourceBadge source="DEVICE" />
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-1.5 text-[#C9331E]"
              title="Logout"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {isSupervisor ? <DriverFleetPanel /> : null}

        <div className="flex gap-1 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-1">
          <button
            type="button"
            onClick={() => setViewMode("active")}
            className={`flex-1 rounded-lg py-1.5 font-semibold ${
              viewMode === "active" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
            }`}
          >
            My Active Deliveries
          </button>
          <button
            type="button"
            onClick={() => setViewMode("history")}
            className={`flex-1 rounded-lg py-1.5 font-semibold ${
              viewMode === "history" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
            }`}
          >
            Delivery History
          </button>
        </div>

        <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-bold text-[#15392D]">
            <Truck className="h-4 w-4 text-[#1D4A35]" />
            No Cap Delivery · Driver Companion
          </div>

          {driverShipments.length === 0 ? (
            <div className="mt-3 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-center text-[#5C7065]">
              {viewMode === "active"
                ? "No active deliveries assigned to you right now."
                : "No completed delivery history yet."}
            </div>
          ) : (
            <>
              <label className="mt-3 block space-y-1">
                <span className="text-[11px] font-medium text-[#5C7065]">Select Assigned Delivery</span>
                <select
                  value={shipment?.tracking_code ?? code}
                  onChange={(e) => setCode(e.target.value)}
                  className="font-mono-num w-full rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 text-[#15392D]"
                >
                  {driverShipments.map((s) => (
                    <option key={s.id} value={s.tracking_code}>
                      {s.tracking_code} ({s.origin_code} → {s.destination_code})
                    </option>
                  ))}
                </select>
              </label>

              {shipment ? (
                <div className="mt-3 space-y-1.5 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] p-3 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-[#5C7065]">Route:</span>
                    <strong className="text-[#15392D]">
                      {shipment.origin_name} → {shipment.destination_name}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C7065]">Status:</span>
                    <strong className="text-[#15392D]">{shipment.current_status}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C7065]">Cargo:</span>
                    <span>
                      {shipment.product_sku} · {shipment.quantity_cases} units
                    </span>
                  </div>
                  {shipment.proof_of_delivery_note ? (
                    <div className="border-t border-[#E6DEC8] pt-1 text-[#1D4A35]">
                      POD: {shipment.proof_of_delivery_note}
                    </div>
                  ) : null}
                  <div className="border-t border-[#E6DEC8] pt-1.5">
                    <div className="flex justify-between text-[10px] text-[#5C7065]">
                      <span>GPS Route Progress</span>
                      <span className="font-mono-num font-semibold text-[#15392D]">
                        {shipment.route_progress_km} / {shipment.planned_distance_km} km (
                        {Math.min(
                          100,
                          Math.round(
                            (shipment.route_progress_km / Math.max(1, shipment.planned_distance_km)) * 100
                          )
                        )}
                        %)
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#E3DAC7]">
                      <div
                        className="h-full rounded-full bg-[#1D4A35] transition-all"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (shipment.route_progress_km / Math.max(1, shipment.planned_distance_km)) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>

        {shipment && viewMode === "active" ? (
          <>
            <button
              type="button"
              onClick={toggleGps}
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold transition-colors ${
                sharing
                  ? "border border-[#F3C0B8] bg-[#FBEAE6] text-[#F2462E]"
                  : "bg-[#1D4A35] text-[#EEE5D4] hover:bg-[#15392D]"
              }`}
            >
              <Radio className="h-4 w-4" />
              {sharing ? "Stop Sharing Device GPS" : "Start Sharing Device GPS (5s)"}
            </button>

            {lastFix ? (
              <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-3 font-mono-num text-[11px]">
                <div>
                  Last Fix: {lastFix.lat.toFixed(5)}, {lastFix.lng.toFixed(5)}
                </div>
                <div className="text-[#5C7065]">
                  Speed: {lastFix.speed} km/h · {lastFix.at.slice(11, 19)}Z
                </div>
              </div>
            ) : null}

            <ShipmentEvidencePanel
              shipmentId={shipment.id}
              allowedUploadTypes={["PICKUP", "DELIVERY"]}
            />

            {shipment.current_status === "ORDER_PLACED" || shipment.current_status === "PACKED_AT_WAREHOUSE" ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleStageTap("DISPATCHED")}
                  className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl bg-[#1D4A35] py-3 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                >
                  <Navigation className="h-4 w-4" />
                  <span>Confirm Driver Pickup (Start In Transit)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStageTap("EXCEPTION_RAISED")}
                  className="col-span-2 flex items-center justify-center gap-1.5 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] py-2.5 font-medium text-[#C9331E]"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span>Report Delay</span>
                </button>
              </div>
            ) : (
              <div className={`grid gap-2 ${shipment.current_status === "IN_TRANSIT" ? "grid-cols-3" : "grid-cols-2"}`}>
                {shipment.current_status === "IN_TRANSIT" ? (
                  <button
                    type="button"
                    onClick={() => handleStageTap("OUT_FOR_DELIVERY")}
                    className="flex flex-col items-center gap-1 rounded-xl border border-[#1D4A35] bg-[#DFE8D3] py-3 font-semibold text-[#15392D] hover:bg-[#D2DFC2]"
                  >
                    <Truck className="h-4 w-4 text-[#1D4A35]" />
                    <span>Out for Delivery</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleStageTap("ARRIVED_AT_HUB")}
                  className="flex flex-col items-center gap-1 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] py-3 font-medium hover:border-[#1D4A35]"
                >
                  <MapPin className="h-4 w-4 text-[#1D4A35]" />
                  <span>Checkpoint</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStageTap("EXCEPTION_RAISED")}
                  className="flex flex-col items-center gap-1 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] py-3 font-medium text-[#C9331E]"
                >
                  <AlertTriangle className="h-4 w-4" />
                  <span>Report Delay</span>
                </button>
              </div>
            )}

            <form
              onSubmit={handlePodSubmit}
              noValidate
              className="space-y-2.5 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5"
            >
              <div className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                <FileCheck2 className="h-4 w-4 text-[#1D4A35]" />
                <span>Proof of Delivery & Complete</span>
                <InfoEye
                  title="Proof of Delivery"
                  description="Locks final delivery confirmation and records timestamped sign-off for warehouse managers."
                />
              </div>
              <input
                type="text"
                required
                value={podNote}
                onChange={(e) => setPodNote(e.target.value)}
                placeholder="Recipient name / delivery confirmation note *"
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 text-[#15392D]"
              />
              <input
                type="url"
                value={podUrl}
                onChange={(e) => setPodUrl(e.target.value)}
                placeholder="Proof photo URL (optional)"
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 text-[#15392D]"
              />
              <button
                type="submit"
                disabled={submittingPod}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#1D4A35] py-2.5 font-semibold text-[#FAF7F0] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                {submittingPod ? "Recording POD..." : "Submit POD & Mark Delivered"}
              </button>
            </form>
          </>
        ) : null}
      </div>

      <p className="mt-6 text-center text-[11px] text-[#5C7065]">
        No Cap Delivery · Device GPS telemetry posts as{" "}
        <span className="font-semibold text-[#1D4A35]">source=DEVICE</span>.
      </p>
    </div>
  );
}

export default function DriverPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] text-xs text-[#5C7065]">
          Loading Driver Console...
        </div>
      }
    >
      <DriverConsoleInner />
    </Suspense>
  );
}
