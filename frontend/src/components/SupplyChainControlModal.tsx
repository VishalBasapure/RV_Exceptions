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
import { Navigation, PackagePlus, Send, Truck, X } from "lucide-react";

export type ControlTab = "delivery" | "stock";

interface SupplyChainControlModalProps {
  open: boolean;
  initialTab?: ControlTab;
  onClose: () => void;
  onSaved?: (msg: string) => void;
}

export function SupplyChainControlModal({
  open,
  initialTab = "delivery",
  onClose,
  onSaved,
}: SupplyChainControlModalProps) {
  const { state, scopedWarehouses, logDelivery, recordStock, ensureTeamLoaded } = useSupplyChain();
  const toast = useToast();
  const [tab, setTab] = useState<ControlTab>(initialTab);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const locationOptions = useMemo(() => {
    if (scopedWarehouses.length > 0) {
      return scopedWarehouses.map((w) => ({
        id: w.legacy_location_id ?? w.id,
        code: w.code,
        name: w.name,
        kind: (w.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : w.warehouse_type) as "WAREHOUSE" | "HUB" | "BRANCH",
        lat: w.lat,
        lng: w.lng,
      }));
    }
    return state.locations;
  }, [scopedWarehouses, state.locations]);

  const allOrgDestinations = useMemo<DestinationOption[]>(() => {
    if (state.warehouses.length > 0) {
      return state.warehouses.map((w) => ({
        id: w.legacy_location_id ?? w.id,
        code: w.code,
        name: w.name,
        lat: w.lat,
        lng: w.lng,
        isWarehouse: true,
      }));
    }
    return state.locations.map((l) => ({
      id: l.id,
      code: l.code,
      name: l.name,
      lat: l.lat,
      lng: l.lng,
      isWarehouse: true,
    }));
  }, [state.warehouses, state.locations]);

  const skuOptions = useMemo(() => {
    if (state.skus.length > 0) {
      return state.skus
        .filter((s) => s.active)
        .map((s) => ({
          code: s.sku_code,
          label: s.name,
          unit: s.unit,
          case_weight_kg: Number(s.case_weight_kg || 10),
        }));
    }
    return SKU_CATALOG.map((s) => ({ ...s, unit: "Case" }));
  }, [state.skus]);

  const drivers = useMemo(
    () => state.members.filter((m) => m.role === "DRIVER" && m.status === "ACTIVE"),
    [state.members]
  );

  const [originId, setOriginId] = useState("");
  const [pickedDest, setPickedDest] = useState<DestinationOption | null>(null);
  const [vehicleId, setVehicleId] = useState("");
  const [driverUserId, setDriverUserId] = useState("");
  const [sku, setSku] = useState("");
  const [cases, setCases] = useState(120);
  const [priority, setPriority] = useState<Priority>("RUSH");
  const [promisedHours, setPromisedHours] = useState(6);
  const [note, setNote] = useState("");

  const [stockLocId, setStockLocId] = useState("");
  const [stockSku, setStockSku] = useState("");
  const [onHandCases, setOnHandCases] = useState(180);
  const [dailyDemand, setDailyDemand] = useState(25);
  const [leadTimeHours, setLeadTimeHours] = useState(18);
  const [targetStock, setTargetStock] = useState(300);

  useEffect(() => {
    if (!open) return;
    void ensureTeamLoaded();
    setTab(initialTab);
    setFieldErrors({});
    if (locationOptions.length > 0) {
      setOriginId((prev) =>
        locationOptions.some((l) => l.id === prev) ? prev : locationOptions[0].id
      );
      setStockLocId((prev) =>
        locationOptions.some((l) => l.id === prev) ? prev : locationOptions[0].id
      );
    }
    if (drivers.length > 0) {
      setDriverUserId((prev) => (drivers.some((d) => d.user_id === prev) ? prev : drivers[0].user_id));
    }
    if (skuOptions.length > 0) {
      setSku((prev) => (skuOptions.some((s) => s.code === prev) ? prev : skuOptions[0].code));
      setStockSku((prev) => (skuOptions.some((s) => s.code === prev) ? prev : skuOptions[0].code));
    }
  }, [open, initialTab, locationOptions, skuOptions, drivers, ensureTeamLoaded]);

  if (!open) return null;

  const originHub = locationOptions.find((l) => l.id === originId) ?? locationOptions[0] ?? null;
  const selectedSku = skuOptions.find((s) => s.code === sku) ?? skuOptions[0];
  const computedWeightKg = Number((Math.max(1, cases) * (selectedSku?.case_weight_kg ?? 10)).toFixed(1));
  const vehicles = state.vehicles;

  const previewCoverDays = dailyDemand > 0 ? Number((onHandCases / dailyDemand).toFixed(1)) : 99;
  const previewRop = Math.ceil((dailyDemand / 24) * leadTimeHours + Math.max(15, dailyDemand * 2));

  const handleSaveDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!originHub) errs.originId = "Select an origin warehouse.";
    if (!pickedDest) {
      errs.dest = "Search or click on the map to choose a delivery destination.";
    } else if (
      originHub &&
      ((pickedDest.id && pickedDest.id === originHub.id) ||
        haversineKm(originHub.lat, originHub.lng, pickedDest.lat, pickedDest.lng) < 0.05)
    ) {
      errs.dest = "Destination must differ from Origin warehouse.";
    }
    if (!sku) errs.sku = "Select a SKU.";
    const casesErr = validateNumberBounds(cases, 1, 10000, "Quantity");
    if (casesErr) errs.cases = casesErr;
    const hrsErr = validateNumberBounds(promisedHours, 0.5, 168, "Promised delivery window");
    if (hrsErr) errs.promisedHours = hrsErr;

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    if (!originHub || !pickedDest) return;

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
        vehicle_id: vehicleId || undefined,
        driver_user_id: driverUserId || undefined,
        product_sku: sku,
        quantity_cases: cases,
        weight_kg: computedWeightKg,
        priority,
        promised_in_hours: promisedHours,
        initial_status: "ORDER_PLACED",
        initial_progress_pct: 0,
        data_source: "MANUAL",
        note: note.trim() || undefined,
      });
      toast.success(`Logged ${created.tracking_code} as Order Placed`, {
        title: "Dispatch Created",
        href: `/shipments/${created.id}`,
        hrefLabel: "Open shipment →",
      });
      onSaved?.(`Logged ${created.tracking_code} (${originHub.code} → ${pickedDest.code ?? pickedDest.name})`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to log delivery");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveStock = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!stockLocId) errs.stockLocId = "Select a warehouse.";
    if (!stockSku) errs.stockSku = "Select a SKU.";
    const ohErr = validateNumberBounds(onHandCases, 0, 50000, "On Shelf");
    if (ohErr) errs.onHandCases = ohErr;
    const ddErr = validateNumberBounds(dailyDemand, 1, 5000, "Daily Sales");
    if (ddErr) errs.dailyDemand = ddErr;
    const ltErr = validateNumberBounds(leadTimeHours, 1, 720, "Lead Time (hrs)");
    if (ltErr) errs.leadTimeHours = ltErr;
    const tcErr = validateNumberBounds(targetStock, 10, 50000, "Target Capacity");
    if (tcErr) errs.targetStock = tcErr;

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setSubmitting(true);
    try {
      const saved = await recordStock({
        location_id: stockLocId,
        product_sku: stockSku,
        on_hand_cases: onHandCases,
        daily_demand_cases: dailyDemand,
        lead_time_hours: leadTimeHours,
        target_stock_cases: targetStock,
      });
      toast.success(`Saved ${saved.location_code} · ${saved.product_sku} (${saved.on_hand_cases} units)`, {
        title: "Stock Updated",
      });
      onSaved?.(`Saved ${saved.location_code} · ${saved.product_sku} (${saved.on_hand_cases} units) to cache & syncing`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save warehouse stock");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-[#15392D]/50 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#DCD0BA] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#15392D]">Supply Chain Management Control</h2>
            <p className="text-[11px] text-[#5C7065]">
              Dispatch orders start at <strong>Order Placed</strong> and advance automatically from Warehouse Staff & Driver GPS.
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

        <div className="flex gap-2 border-b border-[#DCD0BA] bg-[#F3ECE0] px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setTab("delivery");
              setFieldErrors({});
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === "delivery"
                ? "bg-[#1D4A35] text-[#EEE5D4]"
                : "border border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065] hover:text-[#15392D]"
            }`}
          >
            <Truck className="h-3.5 w-3.5" />
            Dispatch Delivery
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("stock");
              setFieldErrors({});
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === "stock"
                ? "bg-[#1D4A35] text-[#EEE5D4]"
                : "border border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065] hover:text-[#15392D]"
            }`}
          >
            <PackagePlus className="h-3.5 w-3.5" />
            Record Warehouse Stock
          </button>
        </div>

        {tab === "delivery" ? (
          <form onSubmit={handleSaveDelivery} noValidate className="space-y-3.5 p-5 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
                <span className="font-medium text-[#5C7065]">From Warehouse *</span>
                <select
                  value={originId}
                  onChange={(e) => setOriginId(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
                >
                  {locationOptions.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.code} — {h.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-[#5C7065]">Assign Vehicle</span>
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
                >
                  <option value="">Auto-assign vehicle</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.truck_code} — {v.driver_name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                  <span>Assign Driver</span>
                  <InfoEye title="Driver Scope" description="Only the assigned driver sees this order in /driver and feeds live GPS route progress." />
                </span>
                <select
                  value={driverUserId}
                  onChange={(e) => setDriverUserId(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
                >
                  <option value="">Unassigned / Pool</option>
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
              warehouses={allOrgDestinations}
              value={pickedDest}
              onChange={(d) => {
                setPickedDest(d);
                setFieldErrors((p) => {
                  const n = { ...p };
                  delete n.dest;
                  return n;
                });
              }}
              error={fieldErrors.dest}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1">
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
                <span className="font-medium text-[#5C7065]">Quantity ({selectedSku?.unit ?? "Units"}) *</span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={cases}
                  onChange={(e) => setCases(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.cases ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                  Priority
                  <InfoEye title="Dispatch Priority" description="CRITICAL flags tighter SLA countdowns & highlights at-risk delays earlier." />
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                  Promised Window (hrs) *
                  <InfoEye title="SLA Window" description="Target hours to arrival. Shipments behind schedule flag AT_RISK." />
                </span>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={168}
                  value={promisedHours}
                  onChange={(e) => setPromisedHours(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.promisedHours ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-[#5C7065]">Dispatch Note (optional)</span>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Checkpoint or manifest note"
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] placeholder:text-[#7E8D83]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C5D4B4] bg-[#DFE8D3]/55 px-3 py-2 text-[11px] text-[#15392D]">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Navigation className="h-3.5 w-3.5 text-[#1D4A35]" />
                Initial Stage: ORDER PLACED (0%) · Route progress updates live from Driver GPS
              </span>
              <span className="font-mono-num text-[#5C7065]">{computedWeightKg} kg est.</span>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#DCD0BA] pt-3.5">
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
                {submitting ? "Creating..." : "Create Dispatch Order"}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSaveStock} noValidate className="space-y-3.5 p-5 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-medium text-[#5C7065]">Warehouse / Branch *</span>
                <select
                  value={stockLocId}
                  onChange={(e) => setStockLocId(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
                >
                  {locationOptions.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.code} — {h.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-medium text-[#5C7065]">SKU *</span>
                <select
                  value={stockSku}
                  onChange={(e) => setStockSku(e.target.value)}
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-2 text-[#15392D]"
                >
                  {skuOptions.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.code} — {item.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="block space-y-1">
                <span className="flex items-center gap-1 font-medium text-[#5C7065]">
                  On Shelf *
                  <InfoEye title="On Shelf" description="Physical cases currently in this warehouse (>= 0)." />
                </span>
                <input
                  type="number"
                  min={0}
                  max={50000}
                  value={onHandCases}
                  onChange={(e) => setOnHandCases(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.onHandCases ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center gap-1 font-medium text-[#5C7065]">
                  Daily Sales *
                  <InfoEye title="Daily Sales" description="Average units sold/used per day (>= 1)." />
                </span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={dailyDemand}
                  onChange={(e) => setDailyDemand(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.dailyDemand ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center gap-1 font-medium text-[#5C7065]">
                  Lead Time *
                  <InfoEye title="Supplier Lead Time" description="Hours needed for a replenishment shipment to reach this warehouse." />
                </span>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={leadTimeHours}
                  onChange={(e) => setLeadTimeHours(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.leadTimeHours ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center gap-1 font-medium text-[#5C7065]">
                  Target *
                  <InfoEye title="Target Capacity" description="Desired shelf fill goal when auto-calculating restock order quantity." />
                </span>
                <input
                  type="number"
                  min={10}
                  max={50000}
                  value={targetStock}
                  onChange={(e) => setTargetStock(Number(e.target.value))}
                  className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-2.5 py-2 text-[#15392D] ${
                    fieldErrors.targetStock ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
              </label>
            </div>

            <div className="rounded-xl border border-[#DCD0BA] bg-[#F3ECE0] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                  <span>Calculated Shortage Forecast</span>
                  <InfoEye
                    title="Automatic Reorder Point (ROP)"
                    description="ROP = (Daily Sales / 24 × Lead Time) + Safety Buffer. When On Shelf falls below ROP, an urgent restock alert triggers."
                  />
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    onHandCases <= 0 || onHandCases <= previewRop
                      ? "border-[#F3C0B8] bg-[#FBEAE6] text-[#C9331E]"
                      : onHandCases <= targetStock * 0.55
                        ? "border-[#DFC99B] bg-[#F5E9CE] text-[#9A6312]"
                        : "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
                  }`}
                >
                  {onHandCases <= 0
                    ? "Out of Stock"
                    : onHandCases <= previewRop
                      ? "Urgent Shortage"
                      : onHandCases <= targetStock * 0.55
                        ? "Running Low"
                        : "Healthy"}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] text-[#5C7065]">
                <div>
                  Cover left: <strong className="font-mono-num text-[#15392D]">{previewCoverDays} days</strong>
                </div>
                <div>
                  Reorder point: <strong className="font-mono-num text-[#15392D]">{previewRop} units</strong>
                </div>
                <div>
                  Shortfall: <strong className="font-mono-num text-[#15392D]">{Math.max(0, targetStock - onHandCases)} units</strong>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#DCD0BA] pt-3.5">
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
                <PackagePlus className="h-3.5 w-3.5" />
                {submitting ? "Saving..." : "Save Stock"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
