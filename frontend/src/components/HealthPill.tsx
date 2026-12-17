import type { HealthBand } from "@/types/domain";
import { healthBandStyle } from "@/lib/format";

export function HealthPill({ score, band }: { score: number | null; band: HealthBand | null }) {
  if (score === null || band === null) {
    return (
      <span className="inline-flex items-center rounded border border-[#283548] bg-[#1E293B] px-2 py-0.5 text-xs text-[#94A3B8]">
        Terminal
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${healthBandStyle(band)}`}>
      <span className="font-mono-num font-semibold">{score}</span>
      <span className="text-[10px] uppercase">{band.replace("_", " ")}</span>
    </span>
  );
}
