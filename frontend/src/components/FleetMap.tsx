"use client";

import dynamic from "next/dynamic";
import type { Shipment } from "@/types/domain";

const FleetMapClient = dynamic(() => import("./FleetMapClient").then((m) => m.FleetMapClient), {
  ssr: false,
  loading: () => (
    <div className="flex h-[380px] w-full animate-pulse items-center justify-center rounded-lg border border-[#24304A] bg-[#121A2B] text-xs text-[#8A97B0]">
      Loading Northeast Corridor Map...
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
