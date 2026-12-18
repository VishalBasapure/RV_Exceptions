"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import { haversineKm } from "@/lib/interpolate";
import { CITY_GEO_PRESETS } from "@/lib/industryTemplates";
import { InfoEye } from "@/components/InfoEye";
import { Loader2, MapPin, Search, WifiOff } from "lucide-react";

export interface DestinationOption {
  id?: string;
  code?: string;
  name: string;
  lat: number;
  lng: number;
  isWarehouse?: boolean;
}

interface DestinationPickerMapClientProps {
  origin: { id: string; code: string; name: string; lat: number; lng: number } | null;
  warehouses: DestinationOption[];
  value: DestinationOption | null;
  onChange: (dest: DestinationOption) => void;
  error?: string | null;
}

interface SearchHit {
  label: string;
  sublabel: string;
  lat: number;
  lng: number;
  id?: string;
  code?: string;
  isWarehouse?: boolean;
}

function MapViewportSync({
  origin,
  dest,
}: {
  origin: { lat: number; lng: number } | null;
  dest: { lat: number; lng: number } | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (origin && dest) {
      const same = Math.abs(origin.lat - dest.lat) < 0.002 && Math.abs(origin.lng - dest.lng) < 0.002;
      if (same) {
        map.setView([dest.lat, dest.lng], 12, { animate: true });
      } else {
        const bounds = L.latLngBounds([origin.lat, origin.lng], [dest.lat, dest.lng]);
        map.fitBounds(bounds, { padding: [32, 32], maxZoom: 12, animate: true });
      }
    } else if (dest) {
      map.setView([dest.lat, dest.lng], 11, { animate: true });
    } else if (origin) {
      map.setView([origin.lat, origin.lng], 10, { animate: true });
    }
  }, [map, origin, dest]);

  return null;
}

function ClickToPinHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    },
  });
  return null;
}

export function DestinationPickerMapClient({
  origin,
  warehouses,
  value,
  onChange,
  error,
}: DestinationPickerMapClientProps) {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [remoteHits, setRemoteHits] = useState<SearchHit[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [tileErrors, setTileErrors] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const localHits = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    const whHits: SearchHit[] = warehouses
      .filter((w) => !origin || w.id !== origin.id)
      .filter((w) => !q || w.name.toLowerCase().includes(q) || (w.code ?? "").toLowerCase().includes(q))
      .map((w) => ({
        id: w.id,
        code: w.code,
        label: w.code ? `${w.code} — ${w.name}` : w.name,
        sublabel: "Organization Hub / Saved Location",
        lat: w.lat,
        lng: w.lng,
        isWarehouse: true,
      }));

    const cityHits: SearchHit[] = q
      ? CITY_GEO_PRESETS.filter(
          (c) => c.city.toLowerCase().includes(q) || c.state.toLowerCase().includes(q)
        ).map((c) => ({
          code: c.suggestedCode,
          label: `${c.city}, ${c.state}`,
          sublabel: `${c.country} city center`,
          lat: c.lat,
          lng: c.lng,
        }))
      : [];

    return [...whHits, ...cityHits];
  }, [query, warehouses, origin]);

  const runGeocodeSearch = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setRemoteHits([]);
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setSearching(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&q=${encodeURIComponent(
        trimmed
      )}`;
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("Lookup unavailable");
      const data = (await res.json()) as Array<{
        display_name: string;
        lat: string;
        lon: string;
        type?: string;
      }>;
      const mapped: SearchHit[] = data.map((d) => {
        const parts = d.display_name.split(",").map((p) => p.trim());
        const shortName = parts.slice(0, 2).join(", ");
        const sub = parts.slice(2, 4).join(", ") || "Map Search Result";
        return {
          label: shortName || d.display_name,
          sublabel: sub,
          lat: Number(Number(d.lat).toFixed(5)),
          lng: Number(Number(d.lon).toFixed(5)),
        };
      });
      setRemoteHits(mapped);
    } catch {
      // keep local hits if offline or aborted
    } finally {
      setSearching(false);
    }
  };

  const handleMapClick = async (lat: number, lng: number) => {
    const fallbackLabel = `Pinned Drop (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
    onChange({ name: fallbackLabel, lat, lng });
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { display_name?: string };
      if (data.display_name) {
        const short = data.display_name
          .split(",")
          .map((p) => p.trim())
          .slice(0, 3)
          .join(", ");
        onChange({ name: short || fallbackLabel, lat, lng });
      }
    } catch {
      // keep coordinate label when offline
    }
  };

  const allHits = [...localHits, ...remoteHits];
  const distKm =
    origin && value ? Math.max(0.5, Number(haversineKm(origin.lat, origin.lng, value.lat, value.lng).toFixed(1))) : null;
  const center: [number, number] = value
    ? [value.lat, value.lng]
    : origin
      ? [origin.lat, origin.lng]
      : [12.9716, 77.5946];

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
          <span>Delivery Destination (Search or Click Map) *</span>
          <InfoEye
            title="Live Destination Picker"
            description="Search any street, landmark, or city—or tap directly on the map below to set the exact delivery drop pin. Driver GPS computes route progress automatically to this point."
          />
        </span>
        {distKm !== null ? (
          <span className="font-mono-num rounded bg-[#DFE8D3] px-2 py-0.5 text-[10px] font-bold text-[#1D4A35]">
            {distKm} km planned
          </span>
        ) : null}
      </div>

      {/* Location Search Box */}
      <div className="relative">
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#5C7065]" />
            <input
              type="text"
              value={query}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setDropdownOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropdownOpen(true);
                  void runGeocodeSearch(query);
                }
              }}
              placeholder="Search address, area, city, or select a hub below..."
              className={`w-full rounded-lg border bg-[#EEE5D4] py-2 pr-8 pl-8 text-xs text-[#15392D] placeholder:text-[#7E8D83] focus:border-[#1D4A35] focus:outline-none ${
                error ? "border-[#F2462E]" : "border-[#DCD0BA]"
              }`}
            />
            {searching ? (
              <Loader2 className="absolute top-2.5 right-2.5 h-3.5 w-3.5 animate-spin text-[#1D4A35]" />
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => {
              setDropdownOpen(true);
              void runGeocodeSearch(query);
            }}
            className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-1.5 text-[11px] font-semibold text-[#15392D] hover:border-[#1D4A35]"
          >
            Find
          </button>
        </div>

        {/* Search Results Popover */}
        {dropdownOpen && allHits.length > 0 ? (
          <div className="absolute z-[1200] mt-1 max-h-44 w-full overflow-y-auto rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E6DEC8] px-3 py-1.5 text-[10px] font-semibold text-[#5C7065]">
              <span>Select Location</span>
              <button
                type="button"
                onClick={() => setDropdownOpen(false)}
                className="underline hover:text-[#15392D]"
              >
                Close
              </button>
            </div>
            {allHits.map((hit, idx) => (
              <button
                key={`${hit.label}-${idx}`}
                type="button"
                onClick={() => {
                  onChange({
                    id: hit.id,
                    code: hit.code,
                    name: hit.label,
                    lat: hit.lat,
                    lng: hit.lng,
                    isWarehouse: hit.isWarehouse,
                  });
                  setQuery(hit.label);
                  setDropdownOpen(false);
                }}
                className="flex w-full items-start gap-2 border-b border-[#E6DEC8]/60 px-3 py-2 text-left text-xs last:border-none hover:bg-[#EEE5D4]"
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F2462E]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-[#15392D]">{hit.label}</div>
                  <div className="truncate text-[10px] text-[#5C7065]">{hit.sublabel}</div>
                </div>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Quick Warehouse Destination Chips */}
      {warehouses.filter((w) => !origin || w.id !== origin.id).length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {warehouses
            .filter((w) => !origin || w.id !== origin.id)
            .slice(0, 5)
            .map((w) => {
              const selected = value?.id && value.id === w.id;
              return (
                <button
                  key={w.id ?? w.name}
                  type="button"
                  onClick={() => {
                    onChange(w);
                    setQuery(w.code ? `${w.code} — ${w.name}` : w.name);
                    setDropdownOpen(false);
                  }}
                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    selected
                      ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                      : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065] hover:border-[#1D4A35] hover:text-[#15392D]"
                  }`}
                >
                  {w.code ? `${w.code} · ` : ""}{w.name}
                </button>
              );
            })}
        </div>
      ) : null}

      {/* Interactive Mini Map */}
      {tileErrors > 6 ? (
        <div className="flex h-[155px] items-center justify-center rounded-xl border border-[#DCD0BA] bg-[#EFE8D9] p-3 text-center text-[11px] text-[#5C7065]">
          <div className="space-y-1">
            <WifiOff className="mx-auto h-4 w-4 text-[#B87A1E]" />
            <div>Map preview offline — using coordinates {value ? `${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}` : "from search"}</div>
          </div>
        </div>
      ) : (
        <div className="relative h-[165px] w-full overflow-hidden rounded-xl border border-[#DCD0BA]">
          <MapContainer center={center} zoom={10} scrollWheelZoom={true} className="h-full w-full">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              eventHandlers={{ tileerror: () => setTileErrors((c) => c + 1) }}
            />
            <MapViewportSync origin={origin} dest={value} />
            <ClickToPinHandler onPick={handleMapClick} />

            {origin ? (
              <CircleMarker
                center={[origin.lat, origin.lng]}
                radius={7}
                pathOptions={{
                  color: "#FAF7F0",
                  fillColor: "#1D4A35",
                  fillOpacity: 1,
                  weight: 2,
                }}
              >
                <Tooltip direction="top" offset={[0, -5]}>
                  <span className="text-[10px] font-semibold">Origin: {origin.code}</span>
                </Tooltip>
              </CircleMarker>
            ) : null}

            {value ? (
              <CircleMarker
                center={[value.lat, value.lng]}
                radius={8}
                pathOptions={{
                  color: "#FAF7F0",
                  fillColor: "#F2462E",
                  fillOpacity: 1,
                  weight: 2.5,
                }}
              >
                <Tooltip permanent direction="top" offset={[0, -6]}>
                  <span className="text-[10px] font-semibold">Drop: {value.code ?? value.name.slice(0, 22)}</span>
                </Tooltip>
              </CircleMarker>
            ) : null}

            {origin && value ? (
              <Polyline
                positions={[
                  [origin.lat, origin.lng],
                  [value.lat, value.lng],
                ]}
                pathOptions={{
                  color: "#1D4A35",
                  weight: 2.5,
                  opacity: 0.75,
                  dashArray: "5 5",
                }}
              />
            ) : null}
          </MapContainer>

          <div className="pointer-events-none absolute right-2 bottom-2 left-2 z-[450] flex items-center justify-between rounded-lg border border-[#DCD0BA] bg-[#FAF7F0]/95 px-2.5 py-1 text-[10px] text-[#15392D] shadow-xs">
            <span className="truncate font-medium">
              {value ? `Drop: ${value.name}` : "Click anywhere on the map to set drop pin"}
            </span>
            {value ? (
              <span className="font-mono-num ml-2 shrink-0 text-[#5C7065]">
                {value.lat.toFixed(4)}, {value.lng.toFixed(4)}
              </span>
            ) : null}
          </div>
        </div>
      )}

      {error ? <p className="text-[11px] font-medium text-[#C9331E]">{error}</p> : null}
    </div>
  );
}
