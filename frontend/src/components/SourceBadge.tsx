import type { DataSource } from "@/types/domain";

const LABELS: Record<DataSource, string> = {
  SIMULATED: "Simulated",
  DEVICE: "Device GPS",
  API: "API",
  MANUAL: "Manual",
};

export function SourceBadge({ source }: { source: DataSource }) {
  return (
    <span className="inline-flex items-center rounded border border-[#283548] bg-[#1E293B] px-2 py-0.5 text-[10px] font-medium text-[#CBD5E1]">
      {LABELS[source]}
    </span>
  );
}
