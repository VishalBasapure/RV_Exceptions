"use client";

import dynamic from "next/dynamic";
import type { OptimizedRouteOption, RouteOptimizationNode } from "@/types/domain";

const OptimizerRouteMapClient = dynamic(
  () => import("./OptimizerRouteMapClient").then((m) => m.OptimizerRouteMapClient),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[380px] w-full animate-pulse items-center justify-center rounded-xl border border-[#DCD0BA] bg-[#EAE2D2] text-xs text-[#5C7065]">
        Loading NetworkX + XGBoost Route Topology Map...
      </div>
    ),
  }
);

export interface OptimizerRouteMapProps {
  nodes: RouteOptimizationNode[];
  routes: OptimizedRouteOption[];
  selectedIndex: number;
  onSelectRoute?: (index: number) => void;
  onToggleFailNode?: (code: string) => void;
  originCode: string;
  destinationCode: string;
}

export function OptimizerRouteMap(props: OptimizerRouteMapProps) {
  return <OptimizerRouteMapClient {...props} />;
}
