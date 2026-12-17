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

const ACCENT_TEXT: Record<NonNullable<KpiCardProps["accent"]>, string> = {
  default: "text-[#F1F5F9]",
  healthy: "text-[#7BC4A3]",
  watch: "text-[#D8B467]",
  risk: "text-[#DF8686]",
  lost: "text-[#A7AFDB]",
};

export function KpiCard({ label, value, sublabel, accent = "default", icon, onClick, active }: KpiCardProps) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={`flex flex-col justify-between rounded-lg border border-[#283548] bg-[#172033] p-3.5 text-left transition-colors hover:border-[#3E4F69] ${
        active ? "ring-1 ring-[#E6DCC6]" : ""
      } ${onClick ? "cursor-pointer" : ""}`}
    >
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#94A3B8]">
        <span className="truncate uppercase tracking-wider">{label}</span>
        {icon}
      </div>
      <div className={`mt-1.5 font-mono-num text-2xl font-semibold tracking-tight ${ACCENT_TEXT[accent]}`}>
        {value}
      </div>
      {sublabel ? <div className="mt-1 truncate text-[11px] text-[#94A3B8]">{sublabel}</div> : null}
    </Tag>
  );
}
