"use client";

import type { TickerItem } from "@/types/domain";
import { formatUtcTime } from "@/lib/format";
import { AlertTriangle, CheckCircle2, Radio, Truck } from "lucide-react";
import Link from "next/link";

export function Ticker({ items }: { items: TickerItem[] }) {
  return (
    <div className="flex h-full flex-col rounded-lg border border-[#283548] bg-[#172033]">
      <div className="flex items-center justify-between border-b border-[#283548] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#94A3B8]" />
          <h2 className="text-xs font-semibold tracking-wider text-[#F1F5F9] uppercase">Activity Log</h2>
        </div>
        <span className="font-mono-num text-[11px] text-[#94A3B8]">{items.length} events</span>
      </div>

      <div className="flex-1 divide-y divide-[#283548]/60 overflow-y-auto">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-[#94A3B8]">Waiting for stream events...</div>
        ) : (
          items.map((item) => {
            const Icon =
              item.severity === "risk" || item.severity === "lost"
                ? AlertTriangle
                : item.severity === "healthy"
                ? CheckCircle2
                : Truck;

            const iconColor =
              item.severity === "lost"
                ? "text-[#A7AFDB]"
                : item.severity === "risk"
                ? "text-[#DF8686]"
                : item.severity === "watch"
                ? "text-[#D8B467]"
                : item.severity === "healthy"
                ? "text-[#7BC4A3]"
                : "text-[#94A3B8]";

            const body = (
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[#1E293B]">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[#F1F5F9]">{item.title}</span>
                    <span className="font-mono-num shrink-0 text-[10px] text-[#94A3B8]">
                      {formatUtcTime(item.timestamp)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#94A3B8]">{item.detail}</p>
                </div>
              </div>
            );

            return item.shipment_id ? (
              <Link key={item.id} href={`/shipments/${item.shipment_id}`} className="block">
                {body}
              </Link>
            ) : (
              <div key={item.id}>{body}</div>
            );
          })
        )}
      </div>
    </div>
  );
}
