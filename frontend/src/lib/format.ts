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
      return "#9B8CFF";
    case "DELAYED":
    case "EXCEPTION":
      return "#F0595A";
    case "DELIVERED":
      return "#2DD4A7";
    case "OUT_FOR_DELIVERY":
      return "#38BDF8";
    case "IN_TRANSIT":
      return "#2DD4A7";
    case "PACKED_AT_WAREHOUSE":
    case "ORDER_PLACED":
      return "#F5B94A";
    case "CANCELLED":
      return "#8A97B0";
    default:
      return "#8A97B0";
  }
}

export function healthBandStyle(band: HealthBand | null): string {
  switch (band) {
    case "HEALTHY":
      return "bg-[#2DD4A7]/15 text-[#2DD4A7] border-[#2DD4A7]/40";
    case "WATCH":
      return "bg-[#F5B94A]/15 text-[#F5B94A] border-[#F5B94A]/40";
    case "AT_RISK":
      return "bg-[#F0595A]/15 text-[#F0595A] border-[#F0595A]/40";
    default:
      return "bg-[#8A97B0]/15 text-[#8A97B0] border-[#8A97B0]/30";
  }
}

export function priorityBadgeStyle(priority: Priority): string {
  switch (priority) {
    case "CRITICAL":
      return "bg-[#F0595A]/20 text-[#F0595A] border-[#F0595A]/50";
    case "RUSH":
      return "bg-[#F5B94A]/20 text-[#F5B94A] border-[#F5B94A]/50";
    default:
      return "bg-[#24304A]/60 text-[#E8ECF4] border-[#24304A]";
  }
}
