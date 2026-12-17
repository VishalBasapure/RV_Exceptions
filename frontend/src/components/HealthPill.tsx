import type { HealthBand } from "@/types/domain";
import { healthBandStyle } from "@/lib/format";

export function HealthPill({ score, band }: { score: number | null; band: HealthBand | null }) {
  if (score === null || band === null) {
    return (
      <span className="inline-flex items-center rounded-full border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-0.5 text-xs font-medium text-[#5C7065]">
        Terminal
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${healthBandStyle(band)}`}>
      <span className="font-mono-num font-semibold">{score}</span>
      <span className="text-[10px] font-semibold uppercase">{band.replace("_", " ")}</span>
    </span>
  );
}
