"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { formatRelativeMinutes, formatSignalAge, priorityBadgeStyle, statusColor } from "@/lib/format";
import type { EventType, IntegrityResult, ShipmentEvent } from "@/types/domain";
import { FleetMap } from "@/components/FleetMap";
import { HealthPill } from "@/components/HealthPill";
import { SourceBadge } from "@/components/SourceBadge";
import { Timeline } from "@/components/Timeline";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Compass,
  Leaf,
  QrCode,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

export default function ShipmentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const queryClient = useQueryClient();
  const [integrity, setIntegrity] = useState<IntegrityResult | null>(null);
  const [qrUrl, setQrUrl] = useState<string>("");
  const [replayEvent, setReplayEvent] = useState<ShipmentEvent | null>(null);
  const [eventType, setEventType] = useState<EventType>("NOTE");
  const [note, setNote] = useState("");
  const [actionBanner, setActionBanner] = useState<{ kind: "ok" | "dup" | "err"; text: string } | null>(null);

  const { data: shipment, isLoading, isError } = useQuery({
    queryKey: ["shipment", id],
    queryFn: () => api.getShipment(id),
  });

  const { data: events = [] } = useQuery({
    queryKey: ["shipment-events", id],
    queryFn: () => api.getShipmentEvents(id),
  });

  const { data: simStatus } = useQuery({
    queryKey: ["sim", "status"],
    queryFn: () => api.getSimStatus(),
  });

  const clockNow = simStatus?.sim_now ?? new Date().toISOString();

  useEffect(() => {
    if (!shipment || typeof window === "undefined") return;
    const driverUrl = `${window.location.origin}/driver?code=${encodeURIComponent(shipment.tracking_code)}`;
    QRCode.toDataURL(driverUrl, { width: 160, margin: 1, color: { dark: "#0B1220", light: "#F3EAD7" } })
      .then(setQrUrl)
      .catch(() => setQrUrl(""));
  }, [shipment]);

  const handleReplayStep = useCallback((ev: ShipmentEvent | null) => {
    setReplayEvent(ev);
  }, []);

  const handleVerifyIntegrity = async () => {
    const res = await api.verifyIntegrity(id);
    setIntegrity(res);
  };

  const handlePostEvent = async (custom?: { type: EventType; key?: string; note?: string }) => {
    if (!shipment) return;
    setActionBanner(null);
    const chosenType = custom?.type ?? eventType;
    const key = custom?.key ?? `ui-${shipment.id}-${Date.now()}`;
    try {
      const res = await api.postEvent(shipment.id, {
        event_type: chosenType,
        channel: chosenType === "EXCEPTION_RAISED" ? "INCIDENT_REPORT" : "OPERATOR",
        occurred_at: shipment.sim_controlled ? clockNow : new Date().toISOString(),
        exception_type: chosenType === "EXCEPTION_RAISED" ? "DELAY" : undefined,
        note: custom?.note ?? (note || undefined),
        idempotency_key: key,
      });
      setNote("");
      await queryClient.invalidateQueries();
      if (res.duplicate) {
        setActionBanner({ kind: "dup", text: `200 Duplicate ignored (idempotency key ${key})` });
      } else {
        setActionBanner({ kind: "ok", text: `201 Recorded #${res.event.shipment_seq} ${res.event.event_type}` });
      }
    } catch (err) {
      setActionBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Rejected event",
      });
      await queryClient.invalidateQueries();
    }
  };

  if (isLoading) {
    return <div className="h-96 animate-pulse rounded-lg border border-[#24304A] bg-[#121A2B]" />;
  }

  if (isError || !shipment) {
    return (
      <div className="rounded-lg border border-[#F0595A]/50 bg-[#121A2B] p-6 text-xs">
        <div className="font-semibold text-[#F0595A]">Shipment not found</div>
        <Link href="/shipments" className="mt-3 inline-block text-[#F3EAD7] underline">
          Back to Shipments
        </Link>
      </div>
    );
  }

  const replayOverride =
    replayEvent && replayEvent.lat !== null && replayEvent.lng !== null
      ? {
          lat: replayEvent.lat,
          lng: replayEvent.lng,
          label: `#${replayEvent.shipment_seq} ${replayEvent.event_type}`,
        }
      : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link href="/shipments" className="inline-flex items-center gap-1 text-xs text-[#8A97B0] hover:text-[#F3EAD7]">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to board
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono-num text-lg font-bold text-[#F3EAD7]">{shipment.tracking_code}</h1>
            <span style={{ color: statusColor(shipment.display_status) }} className="text-xs font-semibold">
              ● {shipment.current_status}
              {shipment.display_status !== shipment.current_status ? ` · ${shipment.display_status}` : ""}
            </span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(shipment.priority)}`}>
              {shipment.priority}
            </span>
            <HealthPill score={shipment.health_score} band={shipment.health_band} />
            <span className="font-mono-num rounded border border-[#24304A] bg-[#121A2B] px-2 py-0.5 text-xs">
              SLA risk: {shipment.sla_risk_pct ?? 0}%
            </span>
            <SourceBadge source={shipment.data_source} />
          </div>
          <div className="text-xs text-[#8A97B0]">
            {shipment.origin_name} → {shipment.destination_name} · {shipment.product_sku} · {shipment.quantity_cases} cases (
            {shipment.weight_kg} kg) · {shipment.truck_code ?? "Unassigned"} ({shipment.driver_name ?? "—"}) ·{" "}
            <span className="font-mono-num text-[#E8ECF4]">{formatRelativeMinutes(shipment.promised_at, clockNow)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerifyIntegrity}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#2DD4A7]/50 bg-[#2DD4A7]/15 px-3.5 py-2 text-xs font-semibold text-[#2DD4A7] hover:bg-[#2DD4A7]/25"
        >
          <ShieldCheck className="h-4 w-4" />
          Verify Integrity
        </button>
      </div>

      {integrity ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            integrity.valid
              ? "border-[#2DD4A7]/50 bg-[#2DD4A7]/10 text-[#2DD4A7]"
              : "border-[#F0595A]/50 bg-[#F0595A]/15 text-[#F0595A]"
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4" />
            {integrity.valid
              ? `Audit chain verified (${integrity.checked_events}/${integrity.checked_events} SHA-256 links valid)`
              : `Tamper detected at sequence #${integrity.first_broken_seq}`}
          </div>
          <span className="font-mono-num text-[11px]">Head: {integrity.last_event_hash?.slice(0, 16) ?? "—"}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#F3EAD7] uppercase">
              <Compass className="h-4 w-4 text-[#2DD4A7]" />
              Live Telemetry Readout
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] text-[#8A97B0]">Coordinates</div>
                <div className="font-mono-num mt-0.5 text-[#E8ECF4]">
                  {shipment.current_lat?.toFixed(4) ?? "—"}, {shipment.current_lng?.toFixed(4) ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8A97B0]">Speed / Heading</div>
                <div className="font-mono-num mt-0.5 text-[#E8ECF4]">
                  {shipment.speed_kmh ?? 0} km/h · {Math.round(shipment.heading_deg ?? 0)}°
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8A97B0]">Corridor / Progress</div>
                <div className="font-mono-num mt-0.5 text-[#E8ECF4]">
                  {shipment.corridor_label ?? "—"} · {shipment.route_progress_km}/{shipment.planned_distance_km} km
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#8A97B0]">Last Signal</div>
                <div className="font-mono-num mt-0.5 text-[#E8ECF4]">
                  {formatSignalAge(shipment.last_telemetry_at, clockNow)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#F3EAD7] uppercase">
              <AlertTriangle className="h-4 w-4 text-[#F5B94A]" />
              Why At Risk & Suggested Action
            </div>
            {shipment.health_reasons.length === 0 ? (
              <p className="mt-2 text-[#2DD4A7]">No risk deductions active. Shipment is tracking within SLA.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {shipment.why_late_summary ? (
                  <div className="rounded border border-[#F5B94A]/40 bg-[#F5B94A]/10 p-2.5 text-[#F3EAD7]">
                    <strong>Summary:</strong> {shipment.why_late_summary}
                  </div>
                ) : null}
                <ul className="space-y-1">
                  {shipment.health_reasons.map((r, i) => (
                    <li key={i} className="flex items-center justify-between text-[#E8ECF4]">
                      <span>{r.detail}</span>
                      <span className="font-mono-num font-semibold text-[#F0595A]">{r.points}</span>
                    </li>
                  ))}
                </ul>
                {shipment.recommended_action ? (
                  <div className="flex items-start gap-2 rounded border border-[#2DD4A7]/30 bg-[#2DD4A7]/10 p-2.5 text-[#2DD4A7]">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      <strong>Recommended action:</strong> {shipment.recommended_action}
                    </span>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
            <div className="font-semibold tracking-wider text-[#F3EAD7] uppercase">Record Audit Event</div>
            {actionBanner ? (
              <div
                className={`mt-2 rounded border px-3 py-2 ${
                  actionBanner.kind === "ok"
                    ? "border-[#2DD4A7]/40 bg-[#2DD4A7]/10 text-[#2DD4A7]"
                    : actionBanner.kind === "dup"
                    ? "border-[#F5B94A]/40 bg-[#F5B94A]/10 text-[#F5B94A]"
                    : "border-[#F0595A]/40 bg-[#F0595A]/15 text-[#F0595A]"
                }`}
              >
                {actionBanner.text}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as EventType)}
                className="rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              >
                <option value="NOTE">NOTE</option>
                <option value="PACKED">PACKED</option>
                <option value="DISPATCHED">DISPATCHED</option>
                <option value="ARRIVED_AT_HUB">ARRIVED_AT_HUB</option>
                <option value="OUT_FOR_DELIVERY">OUT_FOR_DELIVERY</option>
                <option value="DELIVERED">DELIVERED</option>
                <option value="EXCEPTION_RAISED">EXCEPTION_RAISED</option>
                <option value="EXCEPTION_RESOLVED">EXCEPTION_RESOLVED</option>
                <option value="CANCELLED">CANCELLED</option>
              </select>
              <input
                type="text"
                placeholder="Optional note..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              />
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handlePostEvent()}
                className="rounded bg-[#F3EAD7] px-3 py-1.5 font-semibold text-[#0B1220] hover:bg-[#e7dac1]"
              >
                Submit Event
              </button>
              <button
                type="button"
                onClick={() =>
                  handlePostEvent({
                    type: "NOTE",
                    key: events[0]?.idempotency_key ?? `seed-${shipment.id}-1`,
                    note: "Duplicate key probe",
                  })
                }
                className="rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-1.5 text-[#F5B94A] hover:border-[#F5B94A]"
              >
                Test Duplicate (200)
              </button>
              <button
                type="button"
                onClick={() =>
                  handlePostEvent({
                    type: shipment.current_status === "DELIVERED" ? "PACKED" : "DELIVERED",
                    note: "Invalid state jump probe",
                  })
                }
                className="rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-1.5 text-[#F0595A] hover:border-[#F0595A]"
              >
                Test Invalid (409)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#F3EAD7]">
                <Leaf className="h-4 w-4 text-[#2DD4A7]" />
                Carbon (ESTIMATE)
              </div>
              <div className="font-mono-num mt-2 text-xl font-bold text-[#E8ECF4]">
                {shipment.carbon_estimate_kg} kg CO2e
              </div>
              <p className="mt-1 text-[11px] text-[#8A97B0]">
                {shipment.weight_kg} kg × {shipment.planned_distance_km} km × 0.107 kg/t·km (UK DEFRA estimate)
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#24304A] bg-[#121A2B] p-4 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-[#F3EAD7]">
                  <QrCode className="h-4 w-4 text-[#2DD4A7]" />
                  Driver Phone GPS
                </div>
                <p className="text-[11px] text-[#8A97B0]">Scan or open to send real GPS</p>
                <Link
                  href={`/driver?code=${encodeURIComponent(shipment.tracking_code)}`}
                  className="inline-block font-medium text-[#2DD4A7] hover:underline"
                >
                  Open /driver →
                </Link>
              </div>
              {qrUrl ? (
                <img src={qrUrl} alt="Driver QR code" className="h-20 w-20 rounded border border-[#24304A]" />
              ) : null}
            </div>
          </div>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <FleetMap
            shipments={[shipment]}
            selectedId={shipment.id}
            heightClass="h-[320px]"
            replayOverride={replayOverride}
          />
          <Timeline events={events} onReplayStep={handleReplayStep} />
        </div>
      </div>
    </div>
  );
}
