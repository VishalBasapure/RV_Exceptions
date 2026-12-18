"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { api } from "@/lib/api";
import { useSupplyChain } from "@/components/Providers";
import { formatRelativeMinutes, formatSignalAge, priorityBadgeStyle, statusColor } from "@/lib/format";
import type { EventType, IntegrityResult, ShipmentEvent } from "@/types/domain";
import { FleetMap } from "@/components/FleetMap";
import { HealthPill } from "@/components/HealthPill";
import { SourceBadge } from "@/components/SourceBadge";
import { Timeline } from "@/components/Timeline";
import { AgentPanel } from "@/components/AgentPanel";
import { ShipmentMlCard } from "@/components/ShipmentMlCard";
import { ShipmentEvidencePanel } from "@/components/ShipmentEvidencePanel";
import { InfoEye } from "@/components/InfoEye";
import { useToast } from "@/components/Toast";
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
  const toast = useToast();
  const { state, hydrated, ensureShipmentEvents } = useSupplyChain();
  const [integrity, setIntegrity] = useState<IntegrityResult | null>(null);
  const [qrUrl, setQrUrl] = useState<string>("");
  const [replayEvent, setReplayEvent] = useState<ShipmentEvent | null>(null);
  const [eventType, setEventType] = useState<EventType>("NOTE");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (id) {
      void ensureShipmentEvents(id);
    }
  }, [id, ensureShipmentEvents]);

  const shipment = state.shipments.find((s) => s.id === id);
  const events = state.eventsByShipment[id] ?? [];
  const simStatus = state.simStatus;
  const isLoading = !hydrated && !shipment;
  const isError = hydrated && !shipment;

  const clockNow = simStatus.sim_now;

  useEffect(() => {
    if (!shipment || typeof window === "undefined") return;
    const driverUrl = `${window.location.origin}/driver?code=${encodeURIComponent(shipment.tracking_code)}`;
    QRCode.toDataURL(driverUrl, { width: 160, margin: 1, color: { dark: "#15392D", light: "#FAF7F0" } })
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
    const chosenType = custom?.type ?? eventType;
    const effectiveNote = (custom?.note ?? note).trim();
    if (!custom && (chosenType === "EXCEPTION_RAISED" || chosenType === "CANCELLED") && effectiveNote.length < 3) {
      toast.error(`Please enter a brief explanation note (>= 3 characters) before recording ${chosenType}.`);
      return;
    }
    const key = custom?.key ?? `ui-${shipment.id}-${Date.now()}`;
    try {
      const res = await api.postEvent(shipment.id, {
        event_type: chosenType,
        channel: chosenType === "EXCEPTION_RAISED" ? "INCIDENT_REPORT" : "OPERATOR",
        occurred_at: new Date().toISOString(),
        exception_type: chosenType === "EXCEPTION_RAISED" ? "DELAY" : undefined,
        note: effectiveNote || undefined,
        idempotency_key: key,
      });
      setNote("");
      if (res.duplicate) {
        toast.info(`200 Duplicate ignored (idempotency key ${key})`);
      } else {
        toast.success(`201 Recorded #${res.event.shipment_seq} ${res.event.event_type}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rejected event");
    }
  };

  if (isLoading) {
    return <div className="h-96 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]" />;
  }

  if (isError || !shipment) {
    return (
      <div className="rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] p-6 text-xs">
        <div className="font-semibold text-[#C9331E]">Shipment not found</div>
        <Link href="/shipments" className="mt-3 inline-block font-semibold text-[#15392D] underline">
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
          <Link href="/shipments" className="inline-flex items-center gap-1 text-xs font-medium text-[#5C7065] hover:text-[#15392D]">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to board
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono-num text-xl font-bold text-[#15392D]">{shipment.tracking_code}</h1>
            <span style={{ color: statusColor(shipment.display_status) }} className="text-xs font-semibold">
              ● {shipment.current_status}
              {shipment.display_status !== shipment.current_status ? ` · ${shipment.display_status}` : ""}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${priorityBadgeStyle(shipment.priority)}`}>
              {shipment.priority}
            </span>
            <HealthPill score={shipment.health_score} band={shipment.health_band} />
            <span className="font-mono-num rounded-full border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-0.5 text-xs font-medium text-[#15392D]">
              SLA risk: {shipment.sla_risk_pct ?? 0}%
            </span>
            <SourceBadge source={shipment.data_source} />
          </div>
          <div className="text-xs text-[#5C7065]">
            {shipment.origin_name} → {shipment.destination_name} · {shipment.product_sku} · {shipment.quantity_cases} cases (
            {shipment.weight_kg} kg) · {shipment.truck_code ?? "Unassigned"} ({shipment.driver_name ?? "—"}) ·{" "}
            <span className="font-mono-num font-semibold text-[#15392D]">{formatRelativeMinutes(shipment.promised_at, clockNow)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerifyIntegrity}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3.5 py-2 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
        >
          <ShieldCheck className="h-4 w-4" />
          Verify Integrity
        </button>
      </div>

      {integrity ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            integrity.valid
              ? "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
              : "border-[#F3C0B8] bg-[#FBEAE6] text-[#C9331E]"
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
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
          <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#15392D] uppercase">
              <Compass className="h-4 w-4 text-[#1D4A35]" />
              Live Telemetry Readout
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] text-[#5C7065]">Coordinates</div>
                <div className="font-mono-num mt-0.5 font-semibold text-[#15392D]">
                  {shipment.current_lat?.toFixed(4) ?? "—"}, {shipment.current_lng?.toFixed(4) ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#5C7065]">Speed / Heading</div>
                <div className="font-mono-num mt-0.5 font-semibold text-[#15392D]">
                  {shipment.speed_kmh ?? 0} km/h · {Math.round(shipment.heading_deg ?? 0)}°
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#5C7065]">Corridor / Progress</div>
                <div className="font-mono-num mt-0.5 font-semibold text-[#15392D]">
                  {shipment.corridor_label ?? "—"} · {shipment.route_progress_km}/{shipment.planned_distance_km} km
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#5C7065]">Last Signal</div>
                <div className="font-mono-num mt-0.5 font-semibold text-[#15392D]">
                  {formatSignalAge(shipment.last_telemetry_at, clockNow)}
                </div>
              </div>
            </div>
          </div>

          <ShipmentMlCard shipment={shipment} />

          <AgentPanel shipmentId={shipment.id} trackingCode={shipment.tracking_code} />

          <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex items-center gap-2 font-semibold tracking-wider text-[#15392D] uppercase">
              <AlertTriangle className="h-4 w-4 text-[#F2462E]" />
              Why At Risk & Suggested Action
            </div>
            {shipment.health_reasons.length === 0 ? (
              <p className="mt-2 font-medium text-[#1D4A35]">No risk deductions active. Shipment is tracking within SLA.</p>
            ) : (
              <div className="mt-2 space-y-2">
                {shipment.why_late_summary ? (
                  <div className="rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] p-2.5 text-[#15392D]">
                    <strong>Summary:</strong> {shipment.why_late_summary}
                  </div>
                ) : null}
                <ul className="space-y-1">
                  {shipment.health_reasons.map((r, i) => (
                    <li key={i} className="flex items-center justify-between text-[#15392D]">
                      <span>{r.detail}</span>
                      <span className="font-mono-num font-bold text-[#F2462E]">{r.points}</span>
                    </li>
                  ))}
                </ul>
                {shipment.recommended_action ? (
                  <div className="rounded-lg border border-[#C5D4B4] bg-[#DFE8D3] p-2.5 text-[#15392D]">
                    <strong>Recommended action:</strong> {shipment.recommended_action}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold tracking-wider text-[#15392D] uppercase">
                <span>Fulfillment Stage & Record Event</span>
                <InfoEye
                  title="Fulfillment Workflow"
                  description="Managers dispatch as Order Placed -> Warehouse Staff marks Packed at Warehouse & Shipped -> Driver streams GPS In Transit -> Out for Delivery -> Delivered."
                />
              </div>
              {shipment.current_status === "ORDER_PLACED" ? (
                <button
                  type="button"
                  onClick={() =>
                    void handlePostEvent({
                      type: "PACKED",
                      note: note.trim() || "Picked, scanned & packed at warehouse",
                    })
                  }
                  className="rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                >
                  Mark Packed at Warehouse
                </button>
              ) : shipment.current_status === "PACKED_AT_WAREHOUSE" ? (
                <button
                  type="button"
                  onClick={() =>
                    void handlePostEvent({
                      type: "DISPATCHED",
                      note: note.trim() || "Handed off to driver & shipped",
                    })
                  }
                  className="rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
                >
                  Shipped / Hand Off to Driver
                </button>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as EventType)}
                className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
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
                className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 text-[#15392D]"
              />
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handlePostEvent()}
                className="rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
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
                className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 font-medium text-[#9A6312] hover:border-[#B87A1E]"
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
                className="rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-2.5 py-1.5 font-medium text-[#C9331E] hover:border-[#F2462E]"
              >
                Test Invalid (409)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                <Leaf className="h-4 w-4 text-[#1D4A35]" />
                Carbon (ESTIMATE)
              </div>
              <div className="font-mono-num mt-2 text-xl font-bold text-[#15392D]">
                {shipment.carbon_estimate_kg} kg CO2e
              </div>
              <p className="mt-1 text-[11px] text-[#5C7065]">
                {shipment.weight_kg} kg × {shipment.planned_distance_km} km × 0.107 kg/t·km (UK DEFRA estimate)
              </p>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                  <QrCode className="h-4 w-4 text-[#1D4A35]" />
                  Driver Phone GPS
                </div>
                <p className="text-[11px] text-[#5C7065]">Scan or open to send device GPS</p>
                <Link
                  href={`/driver?code=${encodeURIComponent(shipment.tracking_code)}`}
                  className="inline-block font-semibold text-[#1D4A35] hover:underline"
                >
                  Open /driver →
                </Link>
              </div>
              {qrUrl ? (
                <img src={qrUrl} alt="Driver QR code" className="h-20 w-20 rounded-lg border border-[#DCD0BA]" />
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
          <ShipmentEvidencePanel
            shipmentId={shipment.id}
            allowedUploadTypes={
              state.saasContext?.membership?.role === "INVENTORY_STAFF"
                ? ["PACKING"]
                : state.saasContext?.membership?.role === "OWNER" ||
                    state.saasContext?.membership?.role === "ADMIN" ||
                    state.saasContext?.membership?.role === "MANAGER"
                  ? ["PACKING", "PICKUP", "DELIVERY"]
                  : []
            }
          />
        </div>
      </div>
    </div>
  );
}
