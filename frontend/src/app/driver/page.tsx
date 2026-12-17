"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { SourceBadge } from "@/components/SourceBadge";
import { ArrowLeft, CheckCircle2, MapPin, Navigation, Radio, Truck } from "lucide-react";

function DriverConsoleInner() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const initialCode = searchParams.get("code") ?? "DM-2026-000101";

  const [code, setCode] = useState(initialCode);
  const [sharing, setSharing] = useState(false);
  const [lastFix, setLastFix] = useState<{ lat: number; lng: number; speed: number; at: string } | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const seqRef = useRef(1);
  const watchRef = useRef<number | null>(null);
  const lastPostMsRef = useRef(0);

  const { data: shipments = [] } = useQuery({
    queryKey: ["shipments"],
    queryFn: () => api.getShipments(),
  });

  const shipment = shipments.find((s) => s.tracking_code === code || s.id === code) ?? shipments[0] ?? null;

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
    queryClient.invalidateQueries();
  };

  const toggleGps = () => {
    setErrorMsg(null);
    if (sharing) {
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
      }
      watchRef.current = null;
      setSharing(false);
      setStatusMsg("Stopped GPS sharing.");
      return;
    }

    if (typeof window !== "undefined" && !window.isSecureContext && window.location.hostname !== "localhost") {
      setErrorMsg("Browser Geolocation requires HTTPS (secure context). Use localhost or an HTTPS tunnel.");
      return;
    }
    if (!navigator.geolocation) {
      setErrorMsg("Geolocation is not supported in this browser.");
      return;
    }

    setSharing(true);
    setStatusMsg("Listening for device GPS fixes (5 s cadence)...");
    watchRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastPostMsRef.current < 4500) return;
        lastPostMsRef.current = now;
        try {
          await sendGpsFix(pos.coords.latitude, pos.coords.longitude, pos.coords.speed, pos.coords.heading);
          setStatusMsg("REAL GPS telemetry streaming as source=DEVICE");
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to send GPS");
        }
      },
      (err) => {
        setErrorMsg(`GPS error (${err.code}): ${err.message}`);
        setSharing(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
  };

  const handleStageTap = async (eventType: "DISPATCHED" | "ARRIVED_AT_HUB" | "DELIVERED") => {
    if (!shipment) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await api.postEvent(shipment.id, {
        event_type: eventType,
        channel: "OPERATOR",
        occurred_at: new Date().toISOString(),
        lat: lastFix?.lat ?? shipment.current_lat ?? undefined,
        lng: lastFix?.lng ?? shipment.current_lng ?? undefined,
        location_name: eventType === "DELIVERED" ? shipment.destination_name : shipment.corridor_label ?? "Mobile tap",
        idempotency_key: `drv-${shipment.id}-${eventType}-${Date.now()}`,
      });
      setStatusMsg(`Stage recorded: ${eventType}`);
      queryClient.invalidateQueries();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Stage update rejected");
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-between bg-[#0B1220] p-4 text-xs text-[#E8ECF4]">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Link href="/overview" className="inline-flex items-center gap-1 text-[#8A97B0] hover:text-[#F3EAD7]">
            <ArrowLeft className="h-4 w-4" /> Control Tower
          </Link>
          <SourceBadge source="DEVICE" />
        </div>

        <div className="rounded-xl border border-[#24304A] bg-[#121A2B] p-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F3EAD7]">
            <Truck className="h-4 w-4 text-[#2DD4A7]" />
            Driver Companion
          </div>
          <label className="mt-3 block space-y-1">
            <span className="text-[11px] text-[#8A97B0]">Shipment Tracking Code</span>
            <select
              value={shipment?.tracking_code ?? code}
              onChange={(e) => setCode(e.target.value)}
              className="font-mono-num w-full rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#F3EAD7]"
            >
              {shipments.map((s) => (
                <option key={s.id} value={s.tracking_code}>
                  {s.tracking_code} ({s.origin_code} → {s.destination_code})
                </option>
              ))}
            </select>
          </label>

          {shipment ? (
            <div className="mt-3 space-y-1 rounded border border-[#24304A]/70 bg-[#0B1220] p-3 text-[11px]">
              <div className="flex justify-between">
                <span className="text-[#8A97B0]">Status:</span>
                <strong className="text-[#F3EAD7]">{shipment.current_status}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8A97B0]">Cargo:</span>
                <span>
                  {shipment.product_sku} · {shipment.quantity_cases} cases
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8A97B0]">Vehicle:</span>
                <span>{shipment.truck_code}</span>
              </div>
            </div>
          ) : null}
        </div>

        {errorMsg ? (
          <div className="rounded-lg border border-[#F0595A]/50 bg-[#F0595A]/15 p-3 text-[#F0595A]">{errorMsg}</div>
        ) : null}
        {statusMsg ? (
          <div className="rounded-lg border border-[#2DD4A7]/50 bg-[#2DD4A7]/10 p-3 text-[#2DD4A7]">{statusMsg}</div>
        ) : null}

        <button
          type="button"
          onClick={toggleGps}
          className={`flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-semibold transition-colors ${
            sharing
              ? "border border-[#F0595A] bg-[#F0595A]/20 text-[#F0595A]"
              : "bg-[#2DD4A7] text-[#0B1220] hover:bg-[#25be95]"
          }`}
        >
          <Radio className={`h-4 w-4 ${sharing ? "animate-pulse" : ""}`} />
          {sharing ? "Stop Sharing REAL GPS" : "Start Sharing REAL GPS (5s)"}
        </button>

        {lastFix ? (
          <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-3 font-mono-num text-[11px]">
            <div>
              Last Fix: {lastFix.lat.toFixed(5)}, {lastFix.lng.toFixed(5)}
            </div>
            <div className="text-[#8A97B0]">
              Speed: {lastFix.speed} km/h · {lastFix.at.slice(11, 19)}Z
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => handleStageTap("DISPATCHED")}
            className="flex flex-col items-center gap-1 rounded-lg border border-[#24304A] bg-[#121A2B] py-3 hover:border-[#F3EAD7]"
          >
            <Navigation className="h-4 w-4 text-[#F5B94A]" />
            <span>Loaded</span>
          </button>
          <button
            type="button"
            onClick={() => handleStageTap("ARRIVED_AT_HUB")}
            className="flex flex-col items-center gap-1 rounded-lg border border-[#24304A] bg-[#121A2B] py-3 hover:border-[#F3EAD7]"
          >
            <MapPin className="h-4 w-4 text-[#38BDF8]" />
            <span>Checkpoint</span>
          </button>
          <button
            type="button"
            onClick={() => handleStageTap("DELIVERED")}
            className="flex flex-col items-center gap-1 rounded-lg border border-[#24304A] bg-[#121A2B] py-3 hover:border-[#2DD4A7]"
          >
            <CheckCircle2 className="h-4 w-4 text-[#2DD4A7]" />
            <span>Delivered</span>
          </button>
        </div>
      </div>

      <p className="mt-6 text-center text-[11px] text-[#8A97B0]">
        Device telemetry posts as <span className="text-[#2DD4A7]">source=DEVICE</span> (REAL GPS). Phone GPS requires HTTPS
        or localhost.
      </p>
    </div>
  );
}

export default function DriverPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#0B1220] text-xs text-[#8A97B0]">
          Loading Driver Console...
        </div>
      }
    >
      <DriverConsoleInner />
    </Suspense>
  );
}
