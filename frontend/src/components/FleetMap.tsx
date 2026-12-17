"use client";

import dynamic from "next/dynamic";
import type { Shipment } from "@/types/domain";

const FleetMapClient = dynamic(() => import("./FleetMapClient").then((m) => m.FleetMapClient), {
  ssr: false,
  loading: () => (
    <div className="flex h-[360px] w-full animate-pulse items-center justify-center rounded-xl border border-[#DCD0BA] bg-[#EAE2D2] text-xs text-[#5C7065]">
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
