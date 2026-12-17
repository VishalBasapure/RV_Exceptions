"use client";

import type { StreamHealth } from "@/lib/sse";
import { IS_MOCK_MODE } from "@/lib/api";
import { Wifi, WifiOff, RefreshCw } from "lucide-react";

export function ConnectionPill({ health }: { health: StreamHealth }) {
  const cfg =
    health.state === "LIVE"
      ? {
          cls: "border-[#2DD4A7]/50 bg-[#2DD4A7]/10 text-[#2DD4A7]",
          dot: "bg-[#2DD4A7]",
          Icon: Wifi,
        }
      : health.state === "RECONNECTING"
      ? {
          cls: "border-[#F5B94A]/50 bg-[#F5B94A]/10 text-[#F5B94A]",
          dot: "bg-[#F5B94A]",
          Icon: RefreshCw,
        }
      : {
          cls: "border-[#F0595A]/50 bg-[#F0595A]/10 text-[#F0595A]",
          dot: "bg-[#F0595A]",
          Icon: WifiOff,
        };

  return (
    <div className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${cfg.cls}`}>
      <span className={`h-2 w-2 rounded-full ${cfg.dot} ${health.state === "LIVE" ? "animate-pulse" : ""}`} />
      <cfg.Icon className={`h-3.5 w-3.5 ${health.state === "RECONNECTING" ? "animate-spin" : ""}`} />
      <span className="font-mono-num font-semibold">{health.state}</span>
      <span className="text-[#8A97B0]">·</span>
      <span className="font-mono-num">{health.latencyMs}ms</span>
      <span className="hidden text-[#8A97B0] sm:inline">· {health.clients} client{health.clients === 1 ? "" : "s"}</span>
      {IS_MOCK_MODE ? (
        <span className="ml-1 rounded bg-[#F5B94A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#F5B94A]">
          SIM ENGINE
        </span>
      ) : null}
    </div>
  );
}
