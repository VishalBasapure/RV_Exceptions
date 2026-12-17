import type { DataSource } from "@/types/domain";

const LABELS: Record<DataSource, string> = {
  SIMULATED: "Simulated",
  DEVICE: "Device GPS",
  API: "API",
  MANUAL: "Manual",
};

export function SourceBadge({ source }: { source: DataSource }) {
  const cls =
    source === "DEVICE"
      ? "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
      : "border-[#DCD0BA] bg-[#EEE5D4] text-[#5C7065]";
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${cls}`}>
      {LABELS[source]}
    </span>
  );
}
