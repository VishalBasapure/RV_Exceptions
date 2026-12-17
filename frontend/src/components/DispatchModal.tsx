"use client";

import { useState } from "react";
import type { Priority } from "@/types/domain";
import { HUB_LOCATIONS, SKU_CATALOG } from "@/lib/mockData";
import { api } from "@/lib/api";
import { useQueryClient } from "@tanstack/react-query";
import { Send, X } from "lucide-react";

interface DispatchModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (shipmentId: string) => void;
}

export function DispatchModal({ open, onClose, onCreated }: DispatchModalProps) {
  const queryClient = useQueryClient();
  const [originId, setOriginId] = useState("hub-scr");
  const [destId, setDestId] = useState("hub-nyc");
  const [sku, setSku] = useState(SKU_CATALOG[0].code);
  const [cases, setCases] = useState(120);
  const [priority, setPriority] = useState<Priority>("RUSH");
  const [promisedHours, setPromisedHours] = useState(2.5);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const selectedSku = SKU_CATALOG.find((s) => s.code === sku) ?? SKU_CATALOG[0];
  const computedWeightKg = Number((cases * selectedSku.case_weight_kg).toFixed(1));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (originId === destId) {
      setError("Origin and destination hubs must be different.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createShipment({
        origin_id: originId,
        destination_id: destId,
        product_sku: sku,
        quantity_cases: cases,
        weight_kg: computedWeightKg,
        priority,
        promised_in_hours: promisedHours,
      });
      await queryClient.invalidateQueries();
      onClose();
      onCreated?.(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to dispatch shipment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-xl border border-[#24304A] bg-[#121A2B] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#24304A] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#F3EAD7]">Dispatch Paper Shipment</h2>
            <p className="text-[11px] text-[#8A97B0]">Creates SIMULATED shipment & auto-assigns an available truck</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#8A97B0] hover:bg-[#172136] hover:text-[#E8ECF4]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
          {error ? (
            <div className="rounded border border-[#F0595A]/50 bg-[#F0595A]/15 px-3 py-2 text-[#F0595A]">{error}</div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Origin Hub</span>
              <select
                value={originId}
                onChange={(e) => setOriginId(e.target.value)}
                className="w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              >
                {HUB_LOCATIONS.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Destination Hub</span>
              <select
                value={destId}
                onChange={(e) => setDestId(e.target.value)}
                className="w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              >
                {HUB_LOCATIONS.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Paper SKU</span>
              <select
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                className="w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              >
                {SKU_CATALOG.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code} ({item.case_weight_kg} kg/case)
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as Priority)}
                className="w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              >
                <option value="STANDARD">STANDARD</option>
                <option value="RUSH">RUSH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Quantity (cases)</span>
              <input
                type="number"
                min={1}
                max={2000}
                value={cases}
                onChange={(e) => setCases(Math.max(1, Number(e.target.value)))}
                className="font-mono-num w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              />
            </label>

            <div className="space-y-1">
              <span className="text-[#8A97B0]">Est. Cargo Weight</span>
              <div className="font-mono-num rounded border border-[#24304A]/60 bg-[#0B1220]/60 px-2.5 py-2 text-[#F3EAD7]">
                {computedWeightKg} kg
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-[#8A97B0]">Promised Window (hrs)</span>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={48}
                value={promisedHours}
                onChange={(e) => setPromisedHours(Math.max(0.5, Number(e.target.value)))}
                className="font-mono-num w-full rounded border border-[#24304A] bg-[#0B1220] px-2.5 py-2 text-[#E8ECF4]"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#24304A] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-[#24304A] px-3.5 py-2 text-xs font-medium text-[#8A97B0] hover:text-[#E8ECF4]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded bg-[#F3EAD7] px-4 py-2 text-xs font-semibold text-[#0B1220] hover:bg-[#e7dac1] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {submitting ? "Dispatching..." : "Dispatch & Spawn Truck"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
