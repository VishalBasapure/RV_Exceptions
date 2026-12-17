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
      return "#7C85B8";
    case "DELAYED":
    case "EXCEPTION":
      return "#C75D5D";
    case "DELIVERED":
    case "IN_TRANSIT":
      return "#4D9E7B";
    case "OUT_FOR_DELIVERY":
      return "#5B92B3";
    case "PACKED_AT_WAREHOUSE":
    case "ORDER_PLACED":
      return "#C89B3C";
    case "CANCELLED":
    default:
      return "#94A3B8";
  }
}

export function healthBandStyle(band: HealthBand | null): string {
  switch (band) {
    case "HEALTHY":
      return "bg-[#1E293B] text-[#7BC4A3] border-[#283548]";
    case "WATCH":
      return "bg-[#1E293B] text-[#D8B467] border-[#283548]";
    case "AT_RISK":
      return "bg-[#1E293B] text-[#DF8686] border-[#283548]";
    default:
      return "bg-[#1E293B] text-[#94A3B8] border-[#283548]";
  }
}

export function priorityBadgeStyle(priority: Priority): string {
  switch (priority) {
    case "CRITICAL":
      return "bg-[#1E293B] text-[#DF8686] border-[#47333A]";
    case "RUSH":
      return "bg-[#1E293B] text-[#D8B467] border-[#4A412A]";
    default:
      return "bg-[#1E293B] text-[#CBD5E1] border-[#283548]";
  }
}
