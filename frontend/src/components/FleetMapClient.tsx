"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip } from "react-leaflet";
import L from "leaflet";
import type { Shipment } from "@/types/domain";
import { HUB_LOCATIONS } from "@/lib/mockData";
import { splitRouteTrail } from "@/lib/interpolate";
import { statusColor } from "@/lib/format";
import { SourceBadge } from "./SourceBadge";
import { WifiOff } from "lucide-react";

interface FleetMapClientProps {
  shipments: Shipment[];
  selectedId?: string | null;
  onSelectShipment?: (s: Shipment) => void;
  heightClass?: string;
  replayOverride?: { lat: number; lng: number; label: string } | null;
}

function makeTruckIcon(color: string, heading: number, isSelected: boolean, isLost: boolean, isDevice: boolean) {
  const size = isSelected ? 30 : 24;
  const ring = isSelected ? "2px solid #F3EAD7" : isDevice ? "2px solid #2DD4A7" : "1.5px solid #0B1220";
  const lostClass = isLost ? "pulse-lost" : "";
  const html = `
    <div class="${lostClass}" style="
      width:${size}px;
      height:${size}px;
      border-radius:9999px;
      background:${color};
      border:${ring};
      display:flex;
      align-items:center;
      justify-content:center;
      box-shadow:0 2px 8px rgba(0,0,0,0.65);
      transform:rotate(${Math.round(heading)}deg);
    ">
      <svg width="${Math.round(size * 0.56)}" height="${Math.round(size * 0.56)}" viewBox="0 0 24 24" fill="none">
        <path d="M12 3L19 19L12 15.5L5 19L12 3Z" fill="#0B1220"/>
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

export function FleetMapClient({
  shipments,
  selectedId,
  onSelectShipment,
  heightClass = "h-[380px]",
  replayOverride,
}: FleetMapClientProps) {
  const [tileErrorCount, setTileErrorCount] = useState(0);

  const selected = useMemo(
    () => shipments.find((s) => s.id === selectedId) ?? shipments.find((s) => s.current_status === "IN_TRANSIT") ?? null,
    [shipments, selectedId]
  );

  const center: [number, number] = useMemo(() => {
    if (replayOverride) return [replayOverride.lat, replayOverride.lng];
    if (selected?.current_lat && selected?.current_lng) {
      return [selected.current_lat, selected.current_lng];
    }
    return [42.05, -75.3];
  }, [selected, replayOverride]);

  const trails = useMemo(() => {
    return shipments
      .filter((s) => s.route_points && s.route_points.length >= 2 && s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED")
      .map((s) => {
        const isPrimary = selected ? s.id === selected.id : false;
        const { covered, remaining } = splitRouteTrail(s.route_points!, s.route_progress_km);
        return {
          id: s.id,
          color: statusColor(s.display_status),
          isPrimary,
          covered,
          remaining,
        };
      });
  }, [shipments, selected]);

  useEffect(() => {
    // reset tile error counter if mounted fresh
    setTileErrorCount(0);
  }, []);

  if (tileErrorCount > 8) {
    return (
      <div className={`flex ${heightClass} flex-col justify-between rounded-lg border border-[#24304A] bg-[#0B1220] p-4`}>
        <div className="flex items-center gap-2 text-xs text-[#F5B94A]">
          <WifiOff className="h-4 w-4" />
          <span>Map tiles unreachable — showing live telemetry fallback list</span>
        </div>
        <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
          {shipments.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelectShipment?.(s)}
              className="flex w-full items-center justify-between rounded border border-[#24304A] bg-[#121A2B] px-3 py-2 text-left text-xs hover:border-[#F3EAD7]"
            >
              <div>
                <span className="font-mono-num font-semibold text-[#F3EAD7]">{s.tracking_code}</span>
                <span className="ml-2 text-[#8A97B0]">
                  {s.origin_code} → {s.destination_code}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-num text-[#E8ECF4]">
                  {s.current_lat?.toFixed(3) ?? "—"}, {s.current_lng?.toFixed(3) ?? "—"}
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
    <div className={`relative ${heightClass} w-full overflow-hidden rounded-lg border border-[#24304A]`}>
      <MapContainer
        center={center}
        zoom={selectedId ? 8 : 7}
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

        {HUB_LOCATIONS.map((hub) => (
          <CircleMarker
            key={hub.id}
            center={[hub.lat, hub.lng]}
            radius={hub.kind === "WAREHOUSE" ? 6 : 4.5}
            pathOptions={{
              color: "#F3EAD7",
              fillColor: hub.kind === "WAREHOUSE" ? "#F5B94A" : "#121A2B",
              fillOpacity: 0.95,
              weight: 1.5,
            }}
          >
            <Tooltip direction="top" offset={[0, -4]} opacity={0.9}>
              <span className="font-mono-num text-[11px] font-semibold">
                {hub.code} · {hub.name}
              </span>
            </Tooltip>
          </CircleMarker>
        ))}

        {trails.map((t) => (
          <div key={t.id}>
            {t.covered.length >= 2 ? (
              <Polyline
                positions={t.covered}
                pathOptions={{
                  color: t.color,
                  weight: t.isPrimary ? 4 : 2,
                  opacity: t.isPrimary ? 0.95 : 0.45,
                }}
              />
            ) : null}
            {t.remaining.length >= 2 ? (
              <Polyline
                positions={t.remaining}
                pathOptions={{
                  color: t.color,
                  weight: t.isPrimary ? 2.5 : 1.5,
                  opacity: t.isPrimary ? 0.65 : 0.25,
                  dashArray: "6 6",
                }}
              />
            ) : null}
          </div>
        ))}

        {shipments
          .filter((s) => s.current_lat !== null && s.current_lng !== null && s.current_status !== "CANCELLED")
          .map((s) => {
            const color = statusColor(s.display_status);
            const icon = makeTruckIcon(
              color,
              s.heading_deg ?? 0,
              s.id === selected?.id,
              s.signal_lost,
              s.data_source === "DEVICE"
            );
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
                  <div className="min-w-[180px] text-xs text-[#0B1220]">
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>{s.tracking_code}</span>
                      <span>{s.truck_code}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-700">
                      {s.origin_code} → {s.destination_code} ({s.corridor_label})
                    </div>
                    <div className="mt-1 font-medium">
                      Status: {s.display_status} · {s.speed_kmh ?? 0} km/h
                    </div>
                    <div className="mt-1 text-[11px]">
                      Source: <strong>{s.data_source}</strong>
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {replayOverride ? (
          <CircleMarker
            center={[replayOverride.lat, replayOverride.lng]}
            radius={11}
            pathOptions={{
              color: "#F3EAD7",
              fillColor: "#F5B94A",
              fillOpacity: 0.9,
              weight: 3,
            }}
          >
            <Tooltip permanent direction="top" offset={[0, -8]}>
              <span className="font-mono-num text-[11px] font-semibold">{replayOverride.label}</span>
            </Tooltip>
          </CircleMarker>
        ) : null}
      </MapContainer>

      <div className="pointer-events-none absolute top-2.5 right-2.5 z-[400] flex flex-wrap items-center gap-1.5 rounded-md border border-[#24304A] bg-[#0B1220]/90 px-2.5 py-1.5 backdrop-blur">
        <SourceBadge source="SIMULATED" />
        <SourceBadge source="DEVICE" />
      </div>

      <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] flex flex-wrap items-center gap-3 rounded-md border border-[#24304A] bg-[#0B1220]/90 px-3 py-1.5 text-[11px] text-[#E8ECF4] backdrop-blur">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2DD4A7]" /> In Transit
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#38BDF8]" /> Out for Delivery
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#F0595A]" /> Delayed / Exception
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#9B8CFF]" /> Signal Lost
        </span>
      </div>
    </div>
  );
}
