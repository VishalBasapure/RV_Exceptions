"use client";

import { useEffect, useMemo } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import type { OptimizedRouteOption, RouteOptimizationNode } from "@/types/domain";

interface OptimizerRouteMapClientProps {
  nodes: RouteOptimizationNode[];
  routes: OptimizedRouteOption[];
  selectedIndex: number;
  onSelectRoute?: (index: number) => void;
  onToggleFailNode?: (code: string) => void;
  originCode: string;
  destinationCode: string;
}

const ROUTE_COLORS = ["#1D4A35", "#B87A1E", "#2E6B9E", "#7A4E9D"];

function FitRouteBounds({ coords }: { coords: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (coords.length === 1) {
      map.setView(coords[0], 10);
    } else if (coords.length >= 2) {
      map.fitBounds(L.latLngBounds(coords), { padding: [36, 36], maxZoom: 12 });
    }
  }, [map, coords]);
  return null;
}

export function OptimizerRouteMapClient({
  nodes,
  routes,
  selectedIndex,
  onSelectRoute,
  onToggleFailNode,
  originCode,
  destinationCode,
}: OptimizerRouteMapClientProps) {
  const fitCoords = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = [];
    for (const r of routes) {
      for (const w of r.waypoints) {
        pts.push([w.lat, w.lng]);
      }
    }
    if (!pts.length) {
      for (const n of nodes) pts.push([n.lat, n.lng]);
    }
    return pts;
  }, [routes, nodes]);

  return (
    <div className="relative h-[380px] w-full overflow-hidden rounded-xl border border-[#DCD0BA] bg-[#EAE2D2]">
      <MapContainer
        center={[12.9716, 77.5946]}
        zoom={8}
        className="h-full w-full"
        scrollWheelZoom
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitRouteBounds coords={fitCoords} />

        {/* Draw non-selected alternatives first, then selected route on top */}
        {routes.map((route, idx) => {
          if (idx === selectedIndex) return null;
          const positions = route.waypoints.map((p) => [p.lat, p.lng] as [number, number]);
          return (
            <Polyline
              key={`alt-${route.via_summary}-${idx}`}
              positions={positions}
              pathOptions={{
                color: ROUTE_COLORS[idx % ROUTE_COLORS.length],
                weight: 3.5,
                opacity: 0.45,
                dashArray: "7 6",
              }}
              eventHandlers={{ click: () => onSelectRoute?.(idx) }}
            >
              <Tooltip sticky>
                {route.via_summary} · {Math.round(route.predicted_eta_minutes)}m · {route.co2_kg} kg CO2
              </Tooltip>
            </Polyline>
          );
        })}

        {routes[selectedIndex] ? (
          <Polyline
            key={`sel-${routes[selectedIndex].via_summary}`}
            positions={routes[selectedIndex].waypoints.map((p) => [p.lat, p.lng] as [number, number])}
            pathOptions={{
              color: ROUTE_COLORS[selectedIndex % ROUTE_COLORS.length],
              weight: 6,
              opacity: 0.95,
            }}
          >
            <Tooltip sticky>
              Recommended: {routes[selectedIndex].via_summary} · {Math.round(routes[selectedIndex].predicted_eta_minutes)}m
            </Tooltip>
          </Polyline>
        ) : null}

        {nodes.map((node) => {
          const isEndpoints = node.code === originCode || node.code === destinationCode;
          const isFailed = Boolean(node.failed);
          const fillColor = isFailed
            ? "#C9331E"
            : node.code === originCode
              ? "#15392D"
              : node.code === destinationCode
                ? "#2E6B9E"
                : "#3E7A56";
          return (
            <CircleMarker
              key={node.code}
              center={[node.lat, node.lng]}
              radius={isEndpoints ? 9 : isFailed ? 8 : 6.5}
              pathOptions={{
                color: "#FAF7F0",
                weight: 2,
                fillColor,
                fillOpacity: 0.95,
              }}
              eventHandlers={{
                click: () => {
                  if (!isEndpoints && onToggleFailNode) {
                    onToggleFailNode(node.code);
                  }
                },
              }}
            >
              <Tooltip direction="top">
                <div className="text-xs">
                  <strong>
                    {node.code} · {node.name}
                  </strong>
                  <div>
                    {isFailed
                      ? "OFFLINE / FAILED (click to restore)"
                      : isEndpoints
                        ? node.code === originCode
                          ? "Origin Warehouse"
                          : "Destination Branch"
                        : "Active Hub (click to simulate outage)"}
                  </div>
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
