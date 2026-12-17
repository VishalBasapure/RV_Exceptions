"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { API_URL, api, IS_MOCK_MODE } from "./api";
import { mockEngine } from "./mockEngine";

export type ConnectionState = "LIVE" | "RECONNECTING" | "OFFLINE";

export interface StreamHealth {
  state: ConnectionState;
  latencyMs: number;
  clients: number;
  simTime: string;
}

export function useRealtimeStream(): StreamHealth {
  const queryClient = useQueryClient();
  const [health, setHealth] = useState<StreamHealth>({
    state: "LIVE",
    latencyMs: 14,
    clients: 1,
    simTime: new Date().toISOString(),
  });

  useEffect(() => {
    if (IS_MOCK_MODE) {
      setHealth({
        state: "LIVE",
        latencyMs: 12,
        clients: 1,
        simTime: mockEngine.getSimStatus().sim_now,
      });

      const unsub = mockEngine.subscribe(() => {
        setHealth((prev) => ({
          ...prev,
          state: "LIVE",
          simTime: mockEngine.getSimStatus().sim_now,
        }));
        queryClient.invalidateQueries();
      });

      return () => {
        unsub();
      };
    }

    let es: EventSource | null = null;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled) return;
      try {
        const ticket = await api.getStreamTicket();
        if (cancelled) return;
        es = new EventSource(`${API_URL}/stream?ticket=${encodeURIComponent(ticket)}`);

        es.onopen = async () => {
          const latencyMs = await api.ping().catch(() => 24);
          setHealth((prev) => ({ ...prev, state: "LIVE", latencyMs }));
          queryClient.invalidateQueries();
        };

        const invalidate = () => queryClient.invalidateQueries();
        ["shipment.created", "shipment.updated", "telemetry.updated", "alert.created", "alert.resolved", "sim.status"].forEach(
          (evt) => es?.addEventListener(evt, invalidate)
        );

        es.addEventListener("heartbeat", (e) => {
          try {
            const payload = JSON.parse((e as MessageEvent).data) as {
              sim_time?: string;
              clients?: number;
            };
            setHealth((prev) => ({
              ...prev,
              state: "LIVE",
              clients: payload.clients ?? prev.clients,
              simTime: payload.sim_time ?? prev.simTime,
            }));
          } catch {
            // ignore malformed heartbeat
          }
        });

        es.onerror = () => {
          es?.close();
          if (!cancelled) {
            setHealth((prev) => ({ ...prev, state: "RECONNECTING" }));
            retryTimer = setTimeout(connect, 2500);
          }
        };
      } catch {
        if (!cancelled) {
          setHealth((prev) => ({ ...prev, state: "OFFLINE" }));
          retryTimer = setTimeout(connect, 4000);
        }
      }
    };

    connect();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [queryClient]);

  return health;
}
