import type { HealthBand } from "@/types/domain";
import { healthBandStyle } from "@/lib/format";
import { Activity, AlertOctagon, ShieldCheck } from "lucide-react";

export function HealthPill({ score, band }: { score: number | null; band: HealthBand | null }) {
  if (score === null || band === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-[#24304A] bg-[#172136] px-2 py-0.5 text-xs text-[#8A97B0]">
        Terminal
      </span>
    );
  }

  const Icon = band === "HEALTHY" ? ShieldCheck : band === "WATCH" ? Activity : AlertOctagon;

  return (
    <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${healthBandStyle(band)}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="font-mono-num font-semibold">{score}</span>
      <span className="text-[10px] tracking-wide uppercase">{band.replace("_", " ")}</span>
    </span>
  );
}
