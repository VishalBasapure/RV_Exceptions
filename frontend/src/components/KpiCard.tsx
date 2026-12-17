"use client";

import type { ReactNode } from "react";

interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  accent?: "default" | "healthy" | "watch" | "risk" | "lost";
  icon?: ReactNode;
  onClick?: () => void;
  active?: boolean;
}

const ACCENT_BORDER: Record<NonNullable<KpiCardProps["accent"]>, string> = {
  default: "border-[#24304A] hover:border-[#3A4B70]",
  healthy: "border-[#2DD4A7]/40 hover:border-[#2DD4A7]",
  watch: "border-[#F5B94A]/40 hover:border-[#F5B94A]",
  risk: "border-[#F0595A]/45 hover:border-[#F0595A]",
  lost: "border-[#9B8CFF]/45 hover:border-[#9B8CFF]",
};

const ACCENT_TEXT: Record<NonNullable<KpiCardProps["accent"]>, string> = {
  default: "text-[#E8ECF4]",
  healthy: "text-[#2DD4A7]",
  watch: "text-[#F5B94A]",
  risk: "text-[#F0595A]",
  lost: "text-[#9B8CFF]",
};

export function KpiCard({ label, value, sublabel, accent = "default", icon, onClick, active }: KpiCardProps) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`flex flex-col justify-between rounded-lg border bg-[#121A2B] p-3.5 text-left transition-colors ${
        ACCENT_BORDER[accent]
      } ${active ? "ring-1 ring-[#F3EAD7]" : ""} ${onClick ? "cursor-pointer" : ""}`}
    >
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#8A97B0]">
        <span className="truncate uppercase tracking-wider">{label}</span>
        {icon}
      </div>
      <div className={`mt-1.5 font-mono-num text-2xl font-semibold tracking-tight ${ACCENT_TEXT[accent]}`}>
        {value}
      </div>
      {sublabel ? <div className="mt-1 truncate text-[11px] text-[#8A97B0]">{sublabel}</div> : null}
    </Tag>
  );
}
