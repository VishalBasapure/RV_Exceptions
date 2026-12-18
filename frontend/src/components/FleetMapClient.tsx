"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import type { HubLocation, Shipment } from "@/types/domain";
import { useSupplyChain } from "@/components/Providers";
import { statusColor } from "@/lib/format";
import { WifiOff } from "lucide-react";

interface FleetMapClientProps {
  shipments: Shipment[];
  selectedId?: string | null;
  onSelectShipment?: (s: Shipment) => void;
  heightClass?: string;
  replayOverride?: { lat: number; lng: number; label: string } | null;
}

const DEFAULT_CENTER: [number, number] = [12.9716, 77.5946];

function makeTruckIcon(color: string, heading: number, isSelected: boolean, isDevice: boolean) {
  const size = isSelected ? 28 : 22;
  const ring = isSelected ? "2.5px solid #EEE5D4" : isDevice ? "2.5px solid #15392D" : "1.5px solid #FAF7F0";
  const html = `
    <div style="
      width:${size}px;
      height:${size}px;
      border-radius:9999px;
      background:${color};
      border:${ring};
      display:flex;
      align-items:center;
      justify-content:center;
      box-shadow:0 2px 6px rgba(21,57,45,0.35);
      transform:rotate(${Math.round(heading)}deg);
    ">
      <svg width="${Math.round(size * 0.54)}" height="${Math.round(size * 0.54)}" viewBox="0 0 24 24" fill="none">
        <path d="M12 3L19 19L12 15.5L5 19L12 3Z" fill="#FFF8ED"/>
      </svg>
    </div>
  `;
  return L.divIcon({
    html,
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function AutoFitBounds({
  points,
  focusCoord,
}: {
  points: [number, number][];
  focusCoord: [number, number] | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (focusCoord) {
      map.setView(focusCoord, Math.max(map.getZoom(), 11), { animate: true });
      return;
    }
    if (points.length === 1) {
      map.setView(points[0], 11, { animate: true });
    } else if (points.length >= 2) {
      const bounds = L.latLngBounds(points);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13, animate: true });
    }
  }, [map, points, focusCoord]);

  return null;
}

export function FleetMapClient({
  shipments,
  selectedId,
  onSelectShipment,
  heightClass = "h-[360px]",
  replayOverride,
}: FleetMapClientProps) {
  const { state, scopedWarehouses } = useSupplyChain();
  const [tileErrorCount, setTileErrorCount] = useState(0);

  const selected = useMemo(
    () => shipments.find((s) => s.id === selectedId) ?? null,
    [shipments, selectedId]
  );

  // Build real lookup of organization warehouses + real shipment delivery destinations (NO mock demo hubs)
  const locationMap = useMemo(() => {
    const map = new Map<string, HubLocation>();
    for (const l of state.locations) {
      map.set(l.id, l);
    }
    for (const w of state.warehouses) {
      const key = w.legacy_location_id ?? w.id;
      const item: HubLocation = {
        id: key,
        code: w.code,
        name: w.name,
        kind: w.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : w.warehouse_type,
        lat: w.lat,
        lng: w.lng,
      };
      map.set(w.id, item);
      if (w.legacy_location_id) map.set(w.legacy_location_id, item);
    }
    return map;
  }, [state.locations, state.warehouses]);

  const visibleHubs = useMemo<HubLocation[]>(() => {
    const byId = new Map<string, HubLocation>();
    for (const w of scopedWarehouses) {
      const key = w.legacy_location_id ?? w.id;
      byId.set(key, {
        id: key,
        code: w.code,
        name: w.name,
        kind: w.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : w.warehouse_type,
        lat: w.lat,
        lng: w.lng,
      });
    }
    for (const s of shipments) {
      const orig = locationMap.get(s.origin_id);
      if (orig) byId.set(orig.id, orig);
      const dest = locationMap.get(s.destination_id);
      if (dest) byId.set(dest.id, dest);
    }
    return Array.from(byId.values());
  }, [scopedWarehouses, shipments, locationMap]);

  // Real corridor lines between exact Origin -> Driver Live Position -> Exact Destination
  const realLines = useMemo(() => {
    return shipments
      .filter((s) => s.current_status !== "CANCELLED")
      .map((s) => {
        const orig = locationMap.get(s.origin_id);
        const dest = locationMap.get(s.destination_id);
        if (!orig || !dest) return null;

        const isPrimary = selected ? s.id === selected.id : false;
        const driverLat = s.current_lat ?? orig.lat;
        const driverLng = s.current_lng ?? orig.lng;
        const hasRealMovement =
          Boolean(s.last_telemetry_at) ||
          Math.abs(driverLat - orig.lat) > 0.0002 ||
          Math.abs(driverLng - orig.lng) > 0.0002;

        return {
          id: s.id,
          color: statusColor(s.display_status),
          isPrimary,
          covered: hasRealMovement
            ? ([
                [orig.lat, orig.lng],
                [driverLat, driverLng],
              ] as [number, number][])
            : ([] as [number, number][]),
          remaining: ([
            [hasRealMovement ? driverLat : orig.lat, hasRealMovement ? driverLng : orig.lng],
            [dest.lat, dest.lng],
          ] as [number, number][]),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [shipments, locationMap, selected]);

  const boundPoints = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    if (selected) {
      const orig = locationMap.get(selected.origin_id);
      const dest = locationMap.get(selected.destination_id);
      if (orig) pts.push([orig.lat, orig.lng]);
      if (dest) pts.push([dest.lat, dest.lng]);
      if (selected.current_lat !== null && selected.current_lng !== null) {
        pts.push([selected.current_lat, selected.current_lng]);
      }
      if (pts.length > 0) return pts;
    }
    for (const s of shipments) {
      if (s.current_lat !== null && s.current_lng !== null) {
        pts.push([s.current_lat, s.current_lng]);
      }
    }
    for (const h of visibleHubs) {
      pts.push([h.lat, h.lng]);
    }
    return pts;
  }, [selected, shipments, visibleHubs, locationMap]);

  const initialCenter: [number, number] = useMemo(() => {
    if (replayOverride) return [replayOverride.lat, replayOverride.lng];
    if (selected?.current_lat && selected?.current_lng) {
      return [selected.current_lat, selected.current_lng];
    }
    if (boundPoints.length > 0) return boundPoints[0];
    return DEFAULT_CENTER;
  }, [selected, replayOverride, boundPoints]);

  useEffect(() => {
    setTileErrorCount(0);
  }, []);

  if (tileErrorCount > 8) {
    return (
      <div className={`flex ${heightClass} flex-col justify-between rounded-xl border border-[#DCD0BA] bg-[#EFE8D9] p-4`}>
        <div className="flex items-center gap-2 text-xs font-medium text-[#B87A1E]">
          <WifiOff className="h-4 w-4" />
          <span>Map tiles unreachable — showing live GPS telemetry list</span>
        </div>
        <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
          {shipments.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectShipment?.(s)}
              className="flex w-full items-center justify-between rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2 text-left text-xs hover:border-[#1D4A35]"
            >
              <div>
                <span className="font-mono-num font-semibold text-[#15392D]">{s.tracking_code}</span>
                <span className="ml-2 text-[#5C7065]">
                  {s.origin_code} → {s.destination_code}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-num text-[#15392D]">
                  {s.current_lat?.toFixed(4) ?? "—"}, {s.current_lng?.toFixed(4) ?? "—"}
                </span>
                <span style={{ color: statusColor(s.display_status) }} className="font-semibold">
                  {s.display_status}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${heightClass} w-full overflow-hidden rounded-xl border border-[#C9D3BE]`}>
      <MapContainer
        center={initialCenter}
        zoom={10}
        scrollWheelZoom={true}
        className="h-full w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          eventHandlers={{
            tileerror: () => setTileErrorCount((c) => c + 1),
          }}
        />

        <AutoFitBounds
          points={boundPoints}
          focusCoord={replayOverride ? [replayOverride.lat, replayOverride.lng] : null}
        />

        {/* Real Organization Warehouses & Active Delivery Destinations */}
        {visibleHubs.map((hub) => {
          const isDestPin = shipments.some((s) => s.destination_id === hub.id && hub.kind === "BRANCH" && !scopedWarehouses.some((w) => (w.legacy_location_id ?? w.id) === hub.id));
          return (
            <CircleMarker
              key={hub.id}
              center={[hub.lat, hub.lng]}
              radius={hub.kind === "WAREHOUSE" ? 7 : 6}
              pathOptions={{
                color: "#FFF8ED",
                fillColor: isDestPin ? "#F2462E" : hub.kind === "WAREHOUSE" ? "#1D4A35" : "#4E6659",
                fillOpacity: 0.95,
                weight: 2,
              }}
            >
              <Tooltip direction="top" offset={[0, -4]} opacity={0.95}>
                <span className="font-mono-num text-[11px] font-semibold">
                  {hub.code} · {hub.name}
                </span>
              </Tooltip>
            </CircleMarker>
          );
        })}

        {/* Real Route Vectors (Origin -> Driver GPS -> Destination) */}
        {realLines.map((t) => (
          <div key={t.id}>
            {t.covered.length >= 2 ? (
              <Polyline
                positions={t.covered}
                pathOptions={{
                  color: t.color,
                  weight: t.isPrimary ? 4 : 2.5,
                  opacity: t.isPrimary ? 0.95 : 0.75,
                }}
              />
            ) : null}
            {t.remaining.length >= 2 ? (
              <Polyline
                positions={t.remaining}
                pathOptions={{
                  color: t.color,
                  weight: t.isPrimary ? 2.5 : 1.5,
                  opacity: t.isPrimary ? 0.65 : 0.4,
                  dashArray: "6 6",
                }}
              />
            ) : null}
          </div>
        ))}

        {/* Exact Driver Live GPS Position Markers */}
        {shipments
          .filter((s) => s.current_lat !== null && s.current_lng !== null && s.current_status !== "CANCELLED")
          .map((s) => {
            const color = statusColor(s.display_status);
            const icon = makeTruckIcon(color, s.heading_deg ?? 0, s.id === selected?.id, s.data_source === "DEVICE");
            return (
              <Marker
                key={s.id}
                position={[s.current_lat!, s.current_lng!]}
                icon={icon}
                eventHandlers={{
                  click: () => onSelectShipment?.(s),
                }}
              >
                <Popup>
                  <div className="min-w-[190px] text-xs text-[#15392D]">
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>{s.tracking_code}</span>
                      <span>{s.truck_code ?? "Assigned"}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-[#5C7065]">
                      {s.origin_code} → {s.destination_name}
                    </div>
                    <div className="mt-1 font-medium">
                      {(s.display_status ?? s.current_status ?? "").replace(/_/g, " ")} · {s.speed_kmh ?? 0} km/h
                    </div>
                    <div className="mt-1 font-mono-num text-[10px] text-[#5C7065]">
                      GPS: {s.current_lat!.toFixed(5)}, {s.current_lng!.toFixed(5)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#5C7065]">
                      {s.last_telemetry_at ? `Driver fix received` : `Waiting at origin warehouse`} · {s.data_source}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {replayOverride ? (
          <CircleMarker
            center={[replayOverride.lat, replayOverride.lng]}
            radius={10}
            pathOptions={{
              color: "#FFF8ED",
              fillColor: "#F2462E",
              fillOpacity: 0.9,
              weight: 2.5,
            }}
          >
            <Tooltip permanent direction="top" offset={[0, -8]}>
              <span className="font-mono-num text-[11px] font-semibold">{replayOverride.label}</span>
            </Tooltip>
          </CircleMarker>
        ) : null}
      </MapContainer>

      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] flex flex-wrap items-center gap-3 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0]/95 px-3 py-1.5 text-[11px] font-medium text-[#15392D] shadow-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#1D4A35]" /> Warehouse / Active Route
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#B87A1E]" /> Order Placed / Packed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#F2462E]" /> Drop Destination / At Risk
        </span>
      </div>
    </div>
  );
}
