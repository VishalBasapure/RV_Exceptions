"use client";

import type { ReactNode } from "react";
import { InfoEye } from "@/components/InfoEye";

interface KpiCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  helpText?: string;
  accent?: "default" | "healthy" | "watch" | "risk" | "lost";
  icon?: ReactNode;
  sparkline?: number[];
  onClick?: () => void;
  active?: boolean;
}

export function KpiCard({
  label,
  value,
  sublabel,
  helpText,
  accent = "default",
  icon,
  sparkline,
  onClick,
  active,
}: KpiCardProps) {
  const isRisk = accent === "risk" || accent === "lost";
  const cardBg = isRisk
    ? "border-[#F1CFC9] bg-[#FAF0EC] hover:border-[#F2462E]/50"
    : "border-[#DCD0BA] bg-[#F7F2E8] hover:border-[#B9AC93]";
  const iconBg = isRisk ? "bg-[#F4DFDA] text-[#F2462E]" : "bg-[#E7E9DF] text-[#1D4A35]";
  const valueColor = "text-[#15392D]";
  const subColor = isRisk ? "text-[#C9331E]" : "text-[#2A6046]";
  const strokeColor = isRisk ? "#F2462E" : "#1D4A35";
  const fillColor = isRisk ? "rgba(242, 70, 46, 0.14)" : "rgba(29, 74, 53, 0.14)";

  const pts = sparkline && sparkline.length >= 2 ? sparkline : [40, 48, 45, 58, 54, 68, 72];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = Math.max(1, max - min);
  const poly = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * 64;
      const y = 24 - ((v - min) / span) * 18;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const area = `0,26 ${poly} 64,26`;

  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={`flex items-center justify-between gap-3 rounded-xl border p-4 text-left shadow-xs transition-colors ${cardBg} ${
        active ? "ring-2 ring-[#1D4A35]" : ""
      } ${onClick ? "cursor-pointer" : ""}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon ? <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconBg}`}>{icon}</div> : null}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#5C7065]">
            <span className="truncate">{label}</span>
            {helpText ? <InfoEye title={label} description={helpText} /> : null}
          </div>
          <div className={`mt-0.5 font-mono-num text-2xl font-bold tracking-tight ${valueColor}`}>{value}</div>
          {sublabel ? <div className={`mt-0.5 truncate text-[11px] font-medium ${subColor}`}>{sublabel}</div> : null}
        </div>
      </div>

      <svg width="64" height="28" viewBox="0 0 64 28" className="hidden shrink-0 sm:block" aria-hidden="true">
        <polygon points={area} fill={fillColor} />
        <polyline points={poly} fill="none" stroke={strokeColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
