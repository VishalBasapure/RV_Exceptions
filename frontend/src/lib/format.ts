import type { DisplayStatus, HealthBand, Priority } from "@/types/domain";

export function formatUtcTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(11, 19) + "Z";
}

export function formatUtcDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

export function formatRelativeMinutes(targetIso: string, nowIso: string): string {
  const diffMin = Math.round((new Date(targetIso).getTime() - new Date(nowIso).getTime()) / 60000);
  if (diffMin < 0) {
    const abs = Math.abs(diffMin);
    if (abs >= 60) return `late ${Math.floor(abs / 60)}h ${abs % 60}m`;
    return `late ${abs}m`;
  }
  if (diffMin >= 60) return `in ${Math.floor(diffMin / 60)}h ${diffMin % 60}m`;
  return `in ${diffMin}m`;
}

export function formatSignalAge(lastIso: string | null, clockIso: string): string {
  if (!lastIso) return "no signal";
  const sec = Math.max(0, Math.round((new Date(clockIso).getTime() - new Date(lastIso).getTime()) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ${min % 60}m ago`;
}

export function statusColor(status: DisplayStatus): string {
  switch (status) {
    case "SIGNAL_LOST":
    case "DELAYED":
    case "EXCEPTION":
      return "#F2462E";
    case "DELIVERED":
    case "IN_TRANSIT":
    case "OUT_FOR_DELIVERY":
      return "#1D4A35";
    case "PACKED_AT_WAREHOUSE":
    case "ORDER_PLACED":
      return "#B87A1E";
    case "CANCELLED":
    default:
      return "#6E7E74";
  }
}

export function healthBandStyle(band: HealthBand | null): string {
  switch (band) {
    case "HEALTHY":
      return "bg-[#DFE8D3] text-[#1D4A35] border-[#C5D4B4]";
    case "WATCH":
      return "bg-[#F5E9CE] text-[#9A6312] border-[#DFC99B]";
    case "AT_RISK":
      return "bg-[#FBEAE6] text-[#C9331E] border-[#F3C0B8]";
    default:
      return "bg-[#EAE2D2] text-[#5C7065] border-[#DCD0BA]";
  }
}

export function priorityBadgeStyle(priority: Priority): string {
  switch (priority) {
    case "CRITICAL":
      return "bg-[#FBEAE6] text-[#C9331E] border-[#F3C0B8]";
    case "RUSH":
      return "bg-[#F5E9CE] text-[#9A6312] border-[#DFC99B]";
    default:
      return "bg-[#EEE5D4] text-[#1D4A35] border-[#DCD0BA]";
  }
}
