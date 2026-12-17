"use client";

import dynamic from "next/dynamic";
import type { Shipment } from "@/types/domain";

const FleetMapClient = dynamic(() => import("./FleetMapClient").then((m) => m.FleetMapClient), {
  ssr: false,
  loading: () => (
    <div className="flex h-[380px] w-full animate-pulse items-center justify-center rounded-lg border border-[#283548] bg-[#172033] text-xs text-[#94A3B8]">
      Loading Bengaluru & Karnataka Corridor Map...
    </div>
  ),
});

interface FleetMapProps {
  shipments: Shipment[];
  selectedId?: string | null;
  onSelectShipment?: (s: Shipment) => void;
  heightClass?: string;
  replayOverride?: { lat: number; lng: number; label: string } | null;
}

export function FleetMap(props: FleetMapProps) {
  return <FleetMapClient {...props} />;
}
