"use client";

import type { TickerItem } from "@/types/domain";
import { formatUtcTime } from "@/lib/format";
import { AlertTriangle, CheckCircle2, Radio, Truck } from "lucide-react";
import Link from "next/link";

export function Ticker({ items }: { items: TickerItem[] }) {
  return (
    <div className="flex h-full flex-col rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]">
      <div className="flex items-center justify-between border-b border-[#DCD0BA] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#1D4A35]" />
          <h2 className="text-xs font-semibold tracking-wider text-[#15392D] uppercase">Activity Feed</h2>
        </div>
        <span className="font-mono-num text-[11px] text-[#5C7065]">{items.length} events</span>
      </div>

      <div className="flex-1 divide-y divide-[#DCD0BA]/70 overflow-y-auto">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-[#5C7065]">Waiting for stream events...</div>
        ) : (
          items.map((item) => {
            const Icon =
              item.severity === "risk" || item.severity === "lost"
                ? AlertTriangle
                : item.severity === "healthy"
                ? CheckCircle2
                : Truck;

            const iconColor =
              item.severity === "lost" || item.severity === "risk"
                ? "text-[#F2462E]"
                : item.severity === "watch"
                ? "text-[#B87A1E]"
                : item.severity === "healthy"
                ? "text-[#1D4A35]"
                : "text-[#5C7065]";

            const body = (
              <div className="flex items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-[#EFE7D8]">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-[#15392D]">{item.title}</span>
                    <span className="font-mono-num shrink-0 text-[10px] text-[#5C7065]">
                      {formatUtcTime(item.timestamp)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#5C7065]">{item.detail}</p>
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
