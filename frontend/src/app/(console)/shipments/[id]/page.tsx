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
    QRCode.toDataURL(driverUrl, { width: 160, margin: 1, color: { dark: "#0F172A", light: "#E6DCC6" } })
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
    return <div className="h-96 animate-pulse rounded-lg border border-[#283548] bg-[#172033]" />;
  }

  if (isError || !shipment) {
    return (
      <div className="rounded-lg border border-[#DF8686]/50 bg-[#172033] p-6 text-xs">
        <div className="font-semibold text-[#DF8686]">Shipment not found</div>
        <Link href="/shipments" className="mt-3 inline-block text-[#E6DCC6] underline">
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
          <Link href="/shipments" className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#E6DCC6]">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to board
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono-num text-lg font-bold text-[#E6DCC6]">{shipment.tracking_code}</h1>
            <span style={{ color: statusColor(shipment.display_status) }} className="text-xs font-semibold">
              ● {shipment.current_status}
              {shipment.display_status !== shipment.current_status ? ` · ${shipment.display_status}` : ""}
            </span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(shipment.priority)}`}>
              {shipment.priority}
            </span>
            <HealthPill score={shipment.health_score} band={shipment.health_band} />
            <span className="font-mono-num rounded border border-[#283548] bg-[#172033] px-2 py-0.5 text-xs">
              SLA risk: {shipment.sla_risk_pct ?? 0}%
            </span>
            <SourceBadge source={shipment.data_source} />
          </div>
          <div className="text-xs text-[#94A3B8]">
            {shipment.origin_name} → {shipment.destination_name} · {shipment.product_sku} · {shipment.quantity_cases} cases (
            {shipment.weight_kg} kg) · {shipment.truck_code ?? "Unassigned"} ({shipment.driver_name ?? "—"}) ·{" "}
            <span className="font-mono-num text-[#F1F5F9]">{formatRelativeMinutes(shipment.promised_at, clockNow)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerifyIntegrity}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#283548] bg-[#1E293B] px-3.5 py-2 text-xs font-semibold text-[#F1F5F9] hover:border-[#E6DCC6]"
        >
          <ShieldCheck className="h-4 w-4 text-[#7BC4A3]" />
          Verify Integrity
        </button>
      </div>

      {integrity ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs ${
            integrity.valid
              ? "border-[#7BC4A3]/50 bg-[#7BC4A3]/10 text-[#7BC4A3]"
              : "border-[#DF8686]/50 bg-[#DF8686]/15 text-[#DF8686]"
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
          <div className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#E6DCC6] uppercase">
              <Compass className="h-4 w-4 text-[#7BC4A3]" />
              Live Telemetry Readout
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] text-[#94A3B8]">Coordinates</div>
                <div className="font-mono-num mt-0.5 text-[#F1F5F9]">
                  {shipment.current_lat?.toFixed(4) ?? "—"}, {shipment.current_lng?.toFixed(4) ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#94A3B8]">Speed / Heading</div>
                <div className="font-mono-num mt-0.5 text-[#F1F5F9]">
                  {shipment.speed_kmh ?? 0} km/h · {Math.round(shipment.heading_deg ?? 0)}°
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#94A3B8]">Corridor / Progress</div>
                <div className="font-mono-num mt-0.5 text-[#F1F5F9]">
                  {shipment.corridor_label ?? "—"} · {shipment.route_progress_km}/{shipment.planned_distance_km} km
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#94A3B8]">Last Signal</div>
                <div className="font-mono-num mt-0.5 text-[#F1F5F9]">
                  {formatSignalAge(shipment.last_telemetry_at, clockNow)}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#E6DCC6] uppercase">
              <AlertTriangle className="h-4 w-4 text-[#D8B467]" />
              Why At Risk & Suggested Action
            </div>
            {shipment.health_reasons.length === 0 ? (
              <p className="mt-2 text-[#7BC4A3]">No risk deductions active. Shipment is tracking within SLA.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {shipment.why_late_summary ? (
                  <div className="rounded border border-[#283548] bg-[#0F172A] p-2.5 text-[#F1F5F9]">
                    <strong>Summary:</strong> {shipment.why_late_summary}
                  </div>
                ) : null}
                <ul className="space-y-1">
                  {shipment.health_reasons.map((r, i) => (
                    <li key={i} className="flex items-center justify-between text-[#CBD5E1]">
                      <span>{r.detail}</span>
                      <span className="font-mono-num font-semibold text-[#DF8686]">{r.points}</span>
                    </li>
                  ))}
                </ul>
                {shipment.recommended_action ? (
                  <div className="rounded border border-[#283548] bg-[#0F172A] p-2.5 text-[#7BC4A3]">
                    <strong>Recommended action:</strong> {shipment.recommended_action}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
            <div className="font-semibold tracking-wider text-[#E6DCC6] uppercase">Record Audit Event</div>
            {actionBanner ? (
              <div
                className={`mt-2 rounded border px-3 py-2 ${
                  actionBanner.kind === "ok"
                    ? "border-[#7BC4A3]/40 bg-[#7BC4A3]/10 text-[#7BC4A3]"
                    : actionBanner.kind === "dup"
                    ? "border-[#D8B467]/40 bg-[#D8B467]/10 text-[#D8B467]"
                    : "border-[#DF8686]/40 bg-[#DF8686]/15 text-[#DF8686]"
                }`}
              >
                {actionBanner.text}
              </div>
            ) : null}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as EventType)}
                className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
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
                className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-2 text-[#F1F5F9]"
              />
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handlePostEvent()}
                className="rounded bg-[#E6DCC6] px-3 py-1.5 font-semibold text-[#0F172A] hover:bg-[#e7dac1]"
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
                className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-1.5 text-[#D8B467] hover:border-[#D8B467]"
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
                className="rounded border border-[#283548] bg-[#0F172A] px-2.5 py-1.5 text-[#DF8686] hover:border-[#DF8686]"
              >
                Test Invalid (409)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#E6DCC6]">
                <Leaf className="h-4 w-4 text-[#7BC4A3]" />
                Carbon (ESTIMATE)
              </div>
              <div className="font-mono-num mt-2 text-xl font-bold text-[#F1F5F9]">
                {shipment.carbon_estimate_kg} kg CO2e
              </div>
              <p className="mt-1 text-[11px] text-[#94A3B8]">
                {shipment.weight_kg} kg × {shipment.planned_distance_km} km × 0.107 kg/t·km (UK DEFRA estimate)
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-[#283548] bg-[#172033] p-4 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-[#E6DCC6]">
                  <QrCode className="h-4 w-4 text-[#7BC4A3]" />
                  Driver Phone GPS
                </div>
                <p className="text-[11px] text-[#94A3B8]">Scan or open to send real GPS</p>
                <Link
                  href={`/driver?code=${encodeURIComponent(shipment.tracking_code)}`}
                  className="inline-block font-medium text-[#7BC4A3] hover:underline"
                >
                  Open /driver →
                </Link>
              </div>
              {qrUrl ? (
                <img src={qrUrl} alt="Driver QR code" className="h-20 w-20 rounded border border-[#283548]" />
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
