"use client";

import dynamic from "next/dynamic";
import type { DestinationOption } from "@/components/DestinationPickerMapClient";

export type { DestinationOption };

const Inner = dynamic(
  () => import("./DestinationPickerMapClient").then((m) => m.DestinationPickerMapClient),
  {
    ssr: false,
    loading: () => (
      <div className="h-[165px] animate-pulse rounded-xl border border-[#DCD0BA] bg-[#EFE8D9]" />
    ),
  }
);

interface DestinationPickerMapProps {
  origin: { id: string; code: string; name: string; lat: number; lng: number } | null;
  warehouses: DestinationOption[];
  value: DestinationOption | null;
  onChange: (dest: DestinationOption) => void;
  error?: string | null;
}

export function DestinationPickerMap(props: DestinationPickerMapProps) {
  return <Inner {...props} />;
}
