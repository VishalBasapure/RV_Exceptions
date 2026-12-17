"use client";

import type { TickerItem } from "@/types/domain";
import { formatUtcTime } from "@/lib/format";
import { AlertTriangle, CheckCircle2, Radio, Truck } from "lucide-react";
import Link from "next/link";

export function Ticker({ items }: { items: TickerItem[] }) {
  return (
    <div className="flex h-full flex-col rounded-lg border border-[#24304A] bg-[#121A2B]">
      <div className="flex items-center justify-between border-b border-[#24304A] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-[#2DD4A7]" />
          <h2 className="text-xs font-semibold tracking-wider text-[#F3EAD7] uppercase">Live Event Ticker</h2>
        </div>
        <span className="font-mono-num text-[11px] text-[#8A97B0]">{items.length} events</span>
      </div>

      <div className="flex-1 divide-y divide-[#24304A]/60 overflow-y-auto">
        {items.length === 0 ? (
          <div className="p-4 text-xs text-[#8A97B0]">Waiting for stream events...</div>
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
                ? "text-[#9B8CFF]"
                : item.severity === "risk"
                ? "text-[#F0595A]"
                : item.severity === "watch"
                ? "text-[#F5B94A]"
                : item.severity === "healthy"
                ? "text-[#2DD4A7]"
                : "text-[#8A97B0]";

            const body = (
              <div className="flex items-start gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[#172136]">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconColor}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[#E8ECF4]">{item.title}</span>
                    <span className="font-mono-num shrink-0 text-[10px] text-[#8A97B0]">
                      {formatUtcTime(item.timestamp)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#8A97B0]">{item.detail}</p>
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
