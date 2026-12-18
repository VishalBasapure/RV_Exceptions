"use client";

import { useEffect, useMemo, useState } from "react";
import type { Priority } from "@/types/domain";
import { SKU_CATALOG } from "@/lib/mockData";
import { haversineKm } from "@/lib/interpolate";
import { useSupplyChain } from "@/components/Providers";
import { InfoEye } from "@/components/InfoEye";
import { useToast } from "@/components/Toast";
import { validateNumberBounds } from "@/lib/validation";
import {
  DestinationPickerMap,
  type DestinationOption,
} from "@/components/DestinationPickerMap";
import { Navigation, Send, X } from "lucide-react";

interface DispatchModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (shipmentId: string) => void;
}

export function DispatchModal({ open, onClose, onCreated }: DispatchModalProps) {
  const { state, scopedWarehouses, logDelivery, ensureTeamLoaded } = useSupplyChain();
  const toast = useToast();

  const origins = useMemo(() => {
    if (scopedWarehouses.length > 0) {
      return scopedWarehouses.map((w) => ({
        id: w.legacy_location_id ?? w.id,
        code: w.code,
        name: w.name,
        lat: w.lat,
        lng: w.lng,
      }));
    }
    return state.locations;
  }, [scopedWarehouses, state.locations]);

  const destinations = useMemo<DestinationOption[]>(() => {
    const base =
      state.warehouses.length > 0
        ? state.warehouses.map((w) => ({
            id: w.legacy_location_id ?? w.id,
            code: w.code,
            name: w.name,
            lat: w.lat,
            lng: w.lng,
            isWarehouse: true,
          }))
        : state.locations.map((l) => ({
            id: l.id,
            code: l.code,
            name: l.name,
            lat: l.lat,
            lng: l.lng,
            isWarehouse: true,
          }));
    return base;
  }, [state.warehouses, state.locations]);

  const skuOptions = useMemo(() => {
    if (state.skus.length > 0) {
      return state.skus
        .filter((s) => s.active)
        .map((s) => ({
          code: s.sku_code,
          label: s.name,
          case_weight_kg: Number(s.case_weight_kg || 10),
        }));
    }
    return SKU_CATALOG;
  }, [state.skus]);

  const drivers = useMemo(
    () => state.members.filter((m) => m.role === "DRIVER" && m.status === "ACTIVE"),
    [state.members]
  );

  const [originId, setOriginId] = useState("");
  const [pickedDest, setPickedDest] = useState<DestinationOption | null>(null);
  const [destError, setDestError] = useState<string | null>(null);
  const [driverUserId, setDriverUserId] = useState("");
  const [sku, setSku] = useState("");
  const [cases, setCases] = useState(120);
  const [priority, setPriority] = useState<Priority>("RUSH");
  const [promisedHours, setPromisedHours] = useState(6);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    void ensureTeamLoaded();
    setDestError(null);
    if (origins.length > 0 && !origins.some((o) => o.id === originId)) {
      setOriginId(origins[0].id);
    }
    if (skuOptions.length > 0 && !skuOptions.some((s) => s.code === sku)) {
      setSku(skuOptions[0].code);
    }
    if (drivers.length > 0 && !drivers.some((d) => d.user_id === driverUserId)) {
      setDriverUserId(drivers[0].user_id);
    }
  }, [open, origins, skuOptions, originId, sku, drivers, driverUserId, ensureTeamLoaded]);

  if (!open) return null;

  const originHub = origins.find((o) => o.id === originId) ?? origins[0] ?? null;
  const selectedSku = skuOptions.find((s) => s.code === sku) ?? skuOptions[0];
  const computedWeightKg = Number((Math.max(1, cases) * (selectedSku?.case_weight_kg ?? 10)).toFixed(1));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originHub) {
      toast.error("Select an origin warehouse.");
      return;
    }
    if (!pickedDest) {
      setDestError("Search or click on the map to choose a delivery destination.");
      toast.error("Select a delivery destination on the map or via search.");
      return;
    }
    if (
      (pickedDest.id && pickedDest.id === originHub.id) ||
      haversineKm(originHub.lat, originHub.lng, pickedDest.lat, pickedDest.lng) < 0.05
    ) {
      setDestError("Destination cannot be at the same spot as the origin warehouse.");
      toast.error("Origin and destination locations must be different.");
      return;
    }
    const qtyErr = validateNumberBounds(cases, 1, 5000, "Quantity (units)");
    if (qtyErr) {
      toast.error(qtyErr);
      return;
    }
    const winErr = validateNumberBounds(promisedHours, 0.5, 48, "Promised Window (hrs)");
    if (winErr) {
      toast.error(winErr);
      return;
    }

    setDestError(null);
    setSubmitting(true);
    try {
      const created = await logDelivery({
        origin_id: originHub.id,
        destination_id: pickedDest.id,
        custom_destination: pickedDest.id
          ? undefined
          : {
              name: pickedDest.name,
              code: pickedDest.code,
              lat: pickedDest.lat,
              lng: pickedDest.lng,
            },
        driver_user_id: driverUserId || undefined,
        product_sku: sku,
        quantity_cases: cases,
        weight_kg: computedWeightKg,
        priority,
        promised_in_hours: promisedHours,
        initial_status: "ORDER_PLACED",
        initial_progress_pct: 0,
        data_source: "MANUAL",
      });
      toast.success(`Dispatched ${created.tracking_code} as Order Placed`);
      onClose();
      onCreated?.(created.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to dispatch shipment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-[#15392D]/50 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#DCD0BA] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#15392D]">Dispatch Shipment</h2>
            <p className="text-[11px] text-[#5C7065]">
              Starts at <strong>Order Placed</strong> — warehouse packs, then Driver GPS tracks route progress automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#5C7065] hover:bg-[#EEE5D4] hover:text-[#15392D]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4 p-5 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium text-[#5C7065]">Origin Warehouse *</span>
              <select
                value={originId}
                onChange={(e) => setOriginId(e.target.value)}
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              >
                {origins.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                <span>Assign Driver (optional)</span>
                <InfoEye title="Driver Tracking" description="Assigned driver receives this order in /driver and streams live GPS progress." />
              </span>
              <select
                value={driverUserId}
                onChange={(e) => setDriverUserId(e.target.value)}
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              >
                <option value="">Unassigned / Dispatch Pool</option>
                {drivers.map((d) => (
                  <option key={d.user_id} value={d.user_id}>
                    {d.display_name || d.profile?.full_name || d.profile?.email || "Driver"}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <DestinationPickerMap
            origin={originHub}
            warehouses={destinations}
            value={pickedDest}
            onChange={(d) => {
              setPickedDest(d);
              setDestError(null);
            }}
            error={destError}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="block space-y-1 sm:col-span-2">
              <span className="font-medium text-[#5C7065]">SKU *</span>
              <select
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              >
                {skuOptions.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} — {item.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-[#5C7065]">Quantity *</span>
              <input
                type="number"
                min={1}
                max={5000}
                value={cases}
                onChange={(e) => setCases(Number(e.target.value))}
                className="font-mono-num w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              />
            </label>

            <label className="block space-y-1">
              <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                Priority
                <InfoEye title="SLA Priority" description="RUSH and CRITICAL tighten delay thresholds in the Control Tower." />
              </span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              >
                <option value="STANDARD">STANDARD</option>
                <option value="RUSH">RUSH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="font-medium text-[#5C7065]">Promised Window (hrs) *</span>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={48}
                value={promisedHours}
                onChange={(e) => setPromisedHours(Number(e.target.value))}
                className="font-mono-num w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
              />
            </label>

            <div className="space-y-1">
              <span className="font-medium text-[#5C7065]">Est. Weight</span>
              <div className="font-mono-num rounded-lg border border-[#DCD0BA] bg-[#EFE8D9] px-2.5 py-2 text-[#15392D]">
                {computedWeightKg} kg
              </div>
            </div>

            <div className="rounded-lg border border-[#C5D4B4] bg-[#DFE8D3]/60 px-3 py-2 text-[11px] text-[#15392D]">
              <div className="flex items-center gap-1 font-semibold">
                <Navigation className="h-3 w-3 text-[#1D4A35]" />
                <span>Order Placed (0%)</span>
              </div>
              <div className="text-[10px] text-[#5C7065]">GPS auto-tracks route once moving</div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#DCD0BA] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3.5 py-2 text-xs font-medium text-[#5C7065] hover:text-[#15392D]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "Creating Order..." : "Create Dispatch Order"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
