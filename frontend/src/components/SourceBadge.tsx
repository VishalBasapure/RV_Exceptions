import type { DataSource } from "@/types/domain";
import { AlertTriangle, Cpu, Radio, UserCheck } from "lucide-react";

export function SourceBadge({ source }: { source: DataSource }) {
  if (source === "SIMULATED") {
    return (
      <span
        className="badge-simulated inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
        title="Simulated shipment telemetry and events"
      >
        <AlertTriangle className="h-3 w-3 shrink-0" />
        SIMULATED
      </span>
    );
  }
  if (source === "DEVICE") {
    return (
      <span
        className="badge-device inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
        title="Real mobile phone GPS telemetry"
      >
        <Radio className="h-3 w-3 shrink-0" />
        REAL GPS
      </span>
    );
  }
  if (source === "API") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[#38BDF8] uppercase">
        <Cpu className="h-3 w-3 shrink-0" />
        API
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#24304A] bg-[#172136] px-2 py-0.5 text-[10px] font-semibold tracking-wider text-[#F3EAD7] uppercase">
      <UserCheck className="h-3 w-3 shrink-0" />
      MANUAL
    </span>
  );
}
