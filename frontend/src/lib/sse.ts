"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { API_URL, api, IS_MOCK_MODE, IS_SUPABASE_MODE } from "./api";
import { mockEngine } from "./mockEngine";
import { supabaseStore } from "./supabaseStore";
import { createClient } from "./supabase/client";

export type ConnectionState = "LIVE" | "RECONNECTING" | "OFFLINE";

export interface StreamHealth {
  state: ConnectionState;
  latencyMs: number;
  clients: number;
  simTime: string;
}

export function useRealtimeStream(): StreamHealth {
  const queryClient = useQueryClient();
  const [orgId, setOrgId] = useState<string | null>(
    () => supabaseStore.getSnapshot().saasContext?.organization?.id ?? null
  );
  const [health, setHealth] = useState<StreamHealth>({
    state: "LIVE",
    latencyMs: 14,
    clients: 1,
    simTime: "2026-01-01T00:00:00.000Z",
  });

  useEffect(() => {
    if (!IS_SUPABASE_MODE) return;

    setHealth((prev) => ({
      ...prev,
      state: typeof navigator !== "undefined" && !navigator.onLine ? "OFFLINE" : "LIVE",
      latencyMs: supabaseStore.getSnapshot().syncHealth.lastDbLatencyMs ?? prev.latencyMs,
      simTime: supabaseStore.getSimStatus().sim_now,
    }));

    const unsubLocal = supabaseStore.subscribe((snap) => {
      const nextOrg = snap.saasContext?.organization?.id ?? null;
      setOrgId((prev) => (prev === nextOrg ? prev : nextOrg));
      setHealth((prev) => ({
        ...prev,
        state:
          snap.syncHealth.status === "OFFLINE"
            ? "OFFLINE"
            : snap.syncHealth.status === "ERROR"
              ? "RECONNECTING"
              : "LIVE",
        latencyMs: snap.syncHealth.lastDbLatencyMs ?? prev.latencyMs,
        simTime: snap.simStatus.sim_now,
      }));
    });

    return () => unsubLocal();
  }, []);

  useEffect(() => {
    if (!IS_SUPABASE_MODE || !orgId) return;

    let channel: ReturnType<ReturnType<typeof createClient>["channel"]> | null = null;
    let tabChannel: BroadcastChannel | null = null;
    let fallbackEventSource: EventSource | null = null;
    let realtimeSubscribed = false;
    let hadChannelDrop = false;
    let authUnsub: (() => void) | null = null;

    const channelTopic = `nocap-org-${orgId}`;

    if (orgId && typeof BroadcastChannel !== "undefined") {
      tabChannel = new BroadcastChannel(`nocap_rt_${orgId}`);
      tabChannel.onmessage = (evt) => {
        supabaseStore.applyRealtimeDelta(evt.data);
      };
    }

    const connectWebhookStream = () => {
      if (fallbackEventSource || typeof EventSource === "undefined") return;
      const streamUrl = orgId
        ? `/api/webhooks/supabase?stream=1&orgId=${encodeURIComponent(orgId)}`
        : "/api/webhooks/supabase?stream=1";
      fallbackEventSource = new EventSource(streamUrl);
      fallbackEventSource.onmessage = (evt) => {
        try {
          const entry = JSON.parse(evt.data) as {
            table?: string;
            type?: string;
            record?: Record<string, unknown> | null;
            old_record?: Record<string, unknown> | null;
          };
          if (entry.table) {
            supabaseStore.applyPostgresChangeRow(
              entry.table,
              entry.type ?? "UPDATE",
              entry.record,
              entry.old_record
            );
          }
        } catch {
          // ignore malformed SSE event
        }
      };
    };

    try {
      const sb = createClient();

      void sb.auth.getSession().then(({ data }) => {
        if (data.session?.access_token) {
          void sb.realtime.setAuth(data.session.access_token);
        }
      });

      const {
        data: { subscription },
      } = sb.auth.onAuthStateChange((_event, session) => {
        if (session?.access_token) {
          void sb.realtime.setAuth(session.access_token);
        }
      });
      authUnsub = () => subscription.unsubscribe();

      const ORG_SCOPED_TABLES = [
        "shipments",
        "shipment_events",
        "locations",
        "alerts",
        "inventory_levels",
        "restock_orders",
        "vehicles",
        "rejected_events",
        "activity_logs",
        "organization_members",
        "invitations",
        "warehouses",
        "warehouse_managers",
        "skus",
        "warehouse_inventory",
        "organization_settings",
        "suppliers",
        "supplier_warehouses",
        "supplier_products",
        "purchase_orders",
        "purchase_order_items",
        "goods_receipts",
        "goods_receipt_items",
        "inventory_transactions",
        "shipment_evidence",
      ] as const;

      channel = sb
        .channel(channelTopic, {
          config: { broadcast: { self: false, ack: false } },
        })
        .on("broadcast", { event: "delta" }, ({ payload }) => {
          supabaseStore.applyRealtimeDelta(payload);
        });

      for (const tableName of ORG_SCOPED_TABLES) {
        channel = channel.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: tableName,
            ...(orgId ? { filter: `organization_id=eq.${orgId}` } : {}),
          },
          (p) => {
            supabaseStore.applyPostgresChangeRow(
              tableName,
              p.eventType,
              p.new as Record<string, unknown> | null,
              p.old as Record<string, unknown> | null
            );
            if (
              typeof window !== "undefined" &&
              [
                "suppliers",
                "supplier_warehouses",
                "supplier_products",
                "purchase_orders",
                "purchase_order_items",
                "goods_receipts",
                "goods_receipt_items",
              ].includes(tableName)
            ) {
              window.dispatchEvent(
                new CustomEvent("nocap:procurement-sync", { detail: { table: tableName } })
              );
            }
          }
        );
      }

      channel = channel
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_profiles" },
          (p) => {
            supabaseStore.applyPostgresChangeRow(
              "user_profiles",
              p.eventType,
              p.new as Record<string, unknown> | null,
              p.old as Record<string, unknown> | null
            );
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            realtimeSubscribed = true;
            setHealth((prev) => ({ ...prev, state: "LIVE" }));
            if (hadChannelDrop) {
              hadChannelDrop = false;
              void supabaseStore.bootstrap(true);
            }
            if (fallbackEventSource) {
              fallbackEventSource.close();
              fallbackEventSource = null;
            }
            supabaseStore.setRealtimeBroadcaster((packet) => {
              if (!channel || !realtimeSubscribed) return;
              void channel.send({
                type: "broadcast",
                event: "delta",
                payload: packet,
              });
            });
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            realtimeSubscribed = false;
            hadChannelDrop = true;
            supabaseStore.setRealtimeBroadcaster(null);
            setHealth((prev) => ({ ...prev, state: "RECONNECTING" }));
            connectWebhookStream();
          }
        });
    } catch {
      realtimeSubscribed = false;
      connectWebhookStream();
    }

    return () => {
      authUnsub?.();
      supabaseStore.setRealtimeBroadcaster(null);
      tabChannel?.close();
      fallbackEventSource?.close();
      if (channel) {
        try {
          const sb = createClient();
          void sb.removeChannel(channel);
        } catch {
          // ignore cleanup failure
        }
      }
    };
  }, [orgId]);

  useEffect(() => {
    if (IS_SUPABASE_MODE) return;

    if (IS_MOCK_MODE) {
      setHealth({
        state: "LIVE",
        latencyMs: 12,
        clients: 1,
        simTime: mockEngine.getSimStatus().sim_now,
      });
      const unsub = mockEngine.subscribe(() => {
        void queryClient.invalidateQueries({ queryKey: ["shipments"] });
        void queryClient.invalidateQueries({ queryKey: ["stats"] });
        void queryClient.invalidateQueries({ queryKey: ["alerts"] });
      });
      return () => unsub();
    }

    const es = new EventSource(`${API_URL}/stream`);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pendingShipments = new Set<string>();
    let refreshAll = false;

    const flush = () => {
      timer = null;
      if (refreshAll) {
        refreshAll = false;
        pendingShipments.clear();
        void queryClient.invalidateQueries({ queryKey: ["shipments"] });
        void queryClient.invalidateQueries({ queryKey: ["stats"] });
        void queryClient.invalidateQueries({ queryKey: ["alerts"] });
        void queryClient.invalidateQueries({ queryKey: ["inventory"] });
        return;
      }
      if (pendingShipments.size > 0) {
        void queryClient.invalidateQueries({ queryKey: ["shipments"] });
        for (const id of pendingShipments) {
          void queryClient.invalidateQueries({ queryKey: ["shipment", id] });
        }
        void queryClient.invalidateQueries({ queryKey: ["stats"] });
        pendingShipments.clear();
      }
    };

    const scheduleFlush = () => {
      if (!timer) timer = setTimeout(flush, 120);
    };

    es.onopen = () => {
      setHealth((prev) => ({ ...prev, state: "LIVE" }));
    };

    es.onerror = () => {
      setHealth((prev) => ({
        ...prev,
        state: typeof navigator !== "undefined" && !navigator.onLine ? "OFFLINE" : "RECONNECTING",
      }));
    };

    const handleEvent = (type: string, e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (type === "sim.status") {
          setHealth((prev) => ({ ...prev, simTime: data.sim_now, latencyMs: data.latency_ms ?? prev.latencyMs }));
          queryClient.setQueryData(["sim", "status"], data);
          return;
        }
        if (type === "shipment.created" || type === "alert.created" || type === "alert.resolved") {
          refreshAll = true;
          scheduleFlush();
          return;
        }
        if (data.shipment_id) {
          pendingShipments.add(data.shipment_id);
          scheduleFlush();
        }
      } catch {
        // ignore malformed SSE payload
      }
    };

    for (const type of [
      "telemetry.updated",
      "shipment.updated",
      "shipment.created",
      "alert.created",
      "alert.resolved",
      "sim.status",
    ]) {
      es.addEventListener(type, (ev) => handleEvent(type, ev as MessageEvent));
    }

    return () => {
      if (timer) clearTimeout(timer);
      es.close();
    };
  }, [queryClient]);

  return health;
}
