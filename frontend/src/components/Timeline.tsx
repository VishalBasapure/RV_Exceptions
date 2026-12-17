"use client";

import { useEffect, useState } from "react";
import type { ShipmentEvent } from "@/types/domain";
import { formatUtcTime } from "@/lib/format";
import { SourceBadge } from "./SourceBadge";
import { CheckCircle2, Clock, Hash, Pause, Play, RotateCcw } from "lucide-react";

interface TimelineProps {
  events: ShipmentEvent[];
  onReplayStep?: (event: ShipmentEvent | null) => void;
}

export function Timeline({ events, onReplayStep }: TimelineProps) {
  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing || events.length === 0) return;
    const timer = setInterval(() => {
      setReplayIdx((prev) => {
        const next = prev === null ? 0 : prev + 1;
        if (next >= events.length) {
          setPlaying(false);
          return events.length - 1;
        }
        return next;
      });
    }, 1100);
    return () => clearInterval(timer);
  }, [playing, events.length]);

  useEffect(() => {
    if (replayIdx === null) {
      onReplayStep?.(null);
    } else if (events[replayIdx]) {
      onReplayStep?.(events[replayIdx]);
    }
  }, [replayIdx, events, onReplayStep]);

  return (
    <div className="flex flex-col rounded-lg border border-[#283548] bg-[#172033]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#283548] px-4 py-3">
        <div>
          <h3 className="text-xs font-semibold tracking-wider text-[#E6DCC6] uppercase">
            Immutable Audit Timeline
          </h3>
          <p className="mt-0.5 text-[11px] text-[#94A3B8]">
            Hash-chained ledger ({events.length} events) · scrub to replay
          </p>
        </div>

        {events.length > 0 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (replayIdx === null || replayIdx >= events.length - 1) setReplayIdx(0);
                setPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1 rounded border border-[#283548] bg-[#1E293B] px-2.5 py-1 text-xs font-medium text-[#F1F5F9] hover:border-[#E6DCC6]"
            >
              {playing ? <Pause className="h-3.5 w-3.5 text-[#D8B467]" /> : <Play className="h-3.5 w-3.5 text-[#7BC4A3]" />}
              {playing ? "Pause" : "Replay"}
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0, events.length - 1)}
              value={replayIdx ?? Math.max(0, events.length - 1)}
              onChange={(e) => {
                setPlaying(false);
                setReplayIdx(Number(e.target.value));
              }}
              className="w-24 accent-[#D8B467]"
              aria-label="Replay audit events"
            />
            {replayIdx !== null ? (
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setReplayIdx(null);
                }}
                className="inline-flex items-center gap-1 rounded border border-[#283548] px-2 py-1 text-[11px] text-[#94A3B8] hover:text-[#F1F5F9]"
                title="Exit replay mode"
              >
                <RotateCcw className="h-3 w-3" />
                Live
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="max-h-[420px] divide-y divide-[#283548]/60 overflow-y-auto">
        {events.length === 0 ? (
          <div className="p-4 text-xs text-[#94A3B8]">No audit events recorded yet.</div>
        ) : (
          events.map((ev, idx) => {
            const isHighlighted = replayIdx !== null && idx === replayIdx;
            const isFutureInReplay = replayIdx !== null && idx > replayIdx;
            return (
              <div
                key={ev.id}
                onClick={() => {
                  setPlaying(false);
                  setReplayIdx(idx);
                }}
                className={`cursor-pointer px-4 py-3 transition-colors ${
                  isHighlighted
                    ? "border-l-2 border-l-[#D8B467] bg-[#1E293B]"
                    : isFutureInReplay
                    ? "opacity-40"
                    : "hover:bg-[#1E293B]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num rounded bg-[#0F172A] px-1.5 py-0.5 text-[11px] font-semibold text-[#E6DCC6]">
                      #{ev.shipment_seq}
                    </span>
                    <span className="text-xs font-semibold text-[#F1F5F9]">{ev.event_type}</span>
                    <span className="rounded border border-[#283548] px-1.5 py-0.5 text-[10px] text-[#94A3B8]">
                      {ev.channel}
                    </span>
                    <SourceBadge source={ev.source} />
                    {ev.is_late ? (
                      <span className="inline-flex items-center gap-1 rounded bg-[#D8B467]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#D8B467]">
                        <Clock className="h-3 w-3" /> LATE
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-[#94A3B8]">
                    <span className="font-mono-num">{formatUtcTime(ev.occurred_at)}</span>
                    <span
                      className="inline-flex items-center gap-0.5 font-mono-num text-[10px] text-[#7BC4A3]"
                      title={`SHA-256 chain hash: ${ev.event_hash}`}
                    >
                      <Hash className="h-3 w-3" />
                      {ev.event_hash.slice(0, 8)}
                      <CheckCircle2 className="h-3 w-3" />
                    </span>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94A3B8]">
                  <span>
                    Status → <strong className="text-[#F1F5F9]">{ev.status_after}</strong>
                    {ev.location_name ? ` · ${ev.location_name}` : ""}
                  </span>
                  {ev.actor_label ? <span>Actor: {ev.actor_label}</span> : null}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
