"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@/components/Toast";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  ActivityLogItem,
  CacheSyncHealth,
  CreateShipmentInput,
  InventoryProjection,
  OrganizationSettings,
  OverviewStats,
  Priority,
  SaaSContext,
  Shipment,
  UpdateDeliveryProgressInput,
  UpsertInventoryInput,
  Warehouse,
} from "@/types/domain";
import { api, IS_SUPABASE_MODE } from "@/lib/api";
import {
  supabaseStore,
  type ExtendedShipment,
  type SupplyChainSnapshot,
} from "@/lib/supabaseStore";

interface SupplyChainContextValue {
  state: SupplyChainSnapshot;
  hydrated: boolean;
  selectedWarehouseId: string;
  setSelectedWarehouseId: (id: string) => void;
  scopedWarehouses: Warehouse[];
  scopedShipments: ExtendedShipment[];
  scopedInventory: InventoryProjection[];
  scopedActivityLogs: ActivityLogItem[];
  scopedOverviewStats: OverviewStats;
  setTenantContext: (ctx: SaaSContext) => void;
  clearTenantSession: () => void;
  logDelivery: (input: CreateShipmentInput & { driver_user_id?: string | null }) => Promise<Shipment>;
  recordStock: (input: UpsertInventoryInput) => Promise<InventoryProjection>;
  updateDeliveryPosition: (input: UpdateDeliveryProgressInput) => Promise<Shipment>;
  executeRestock: (
    locationId: string,
    productSku: string,
    cases: number,
    priority?: Priority
  ) => Promise<{ restock_order_id: string; shipment_id: string | null; tracking_code: string | null; status: string }>;
  receiveRestockOrder: (orderId: string) => Promise<import("@/types/domain").RestockOrderSummary>;
  consumeStock: (locationId: string, productSku: string, cases: number) => Promise<InventoryProjection>;
  submitDriverProof: (
    shipmentId: string,
    note: string,
    proofUrl: string,
    markDelivered: boolean
  ) => Promise<Shipment>;
  updateOrganizationProfile: (patch: Record<string, unknown>) => Promise<unknown>;
  updateOrganizationSettings: (patch: Partial<OrganizationSettings>) => Promise<unknown>;
  upsertWarehouse: (wh: Parameters<typeof supabaseStore.upsertWarehouse>[0]) => Promise<Warehouse>;
  saveManagerAssignments: (
    managerUserId: string,
    warehouseIds: string[],
    permissions?: Partial<Record<string, boolean>>
  ) => Promise<void>;
  upsertSku: (sku: Parameters<typeof supabaseStore.upsertSku>[0]) => Promise<unknown>;
  ensureTeamLoaded: (force?: boolean) => Promise<void>;
  ensureActivityLoaded: (limit?: number, offset?: number, force?: boolean) => Promise<void>;
  ensureExtrasLoaded: (force?: boolean) => Promise<void>;
  ensureShipmentEvents: (shipmentId: string) => Promise<unknown>;
  updateOrgMemberName: (memberId: string, fullName: string) => Promise<void>;
  setOrgMemberStatus: (memberId: string, status: "ACTIVE" | "SUSPENDED") => Promise<void>;
  deleteOrgMember: (memberId: string) => Promise<void>;
  updateInvitationName: (invitationId: string, invitedName: string) => Promise<void>;
  deleteOrgInvitation: (invitationId: string) => Promise<void>;
  flushSyncNow: () => Promise<CacheSyncHealth>;
  refreshFromDb: () => Promise<SupplyChainSnapshot>;
}

const SupplyChainContext = createContext<SupplyChainContextValue | null>(null);

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            gcTime: 300_000,
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
          },
        },
      })
  );

  const [state, setState] = useState<SupplyChainSnapshot>(() =>
    supabaseStore.getInitialEmptySnapshot()
  );
  const [hydrated, setHydrated] = useState(false);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>("ALL");

  useEffect(() => {
    const pathname = typeof window !== "undefined" ? window.location.pathname : "";
    if (
      pathname.startsWith("/login") ||
      pathname.startsWith("/auth") ||
      pathname.startsWith("/onboarding") ||
      pathname.startsWith("/invite")
    ) {
      return;
    }

    const unsub = supabaseStore.subscribe((nextSnap) => {
      setState(nextSnap);
    });
    setState(supabaseStore.loadClientCache());
    setHydrated(true);

    return () => {
      unsub();
    };
  }, []);

  const setTenantContext = useCallback((ctx: SaaSContext) => {
    const next = supabaseStore.setTenantContext(ctx);
    setState(next);
    setSelectedWarehouseId("ALL");
    if (IS_SUPABASE_MODE && ctx.has_organization && ctx.onboarding_completed) {
      void supabaseStore.bootstrap(false).then((snap) => {
        setState(snap);
        setHydrated(true);
      });
    } else {
      setHydrated(true);
    }
  }, []);

  const clearTenantSession = useCallback(() => {
    supabaseStore.clearTenantSession();
    setSelectedWarehouseId("ALL");
  }, []);

  const scopedWarehouses = useMemo(() => {
    const role = state.saasContext?.membership?.role;
    const uid = state.saasContext?.profile?.id;
    const liveIds =
      uid && state.warehouseManagers.length > 0
        ? state.warehouseManagers
            .filter((wm) => wm.manager_user_id === uid)
            .map((wm) => wm.warehouse_id)
        : [];
    const assigned = new Set(
      liveIds.length > 0 ? liveIds : state.saasContext?.assigned_warehouse_ids ?? []
    );
    if (role === "OWNER" || role === "ADMIN" || assigned.size === 0) {
      return state.warehouses;
    }
    return state.warehouses.filter((w) => assigned.has(w.id));
  }, [state.warehouses, state.warehouseManagers, state.saasContext]);

  const activeWarehouseIds = useMemo(() => {
    if (selectedWarehouseId !== "ALL") {
      return new Set([selectedWarehouseId]);
    }
    return new Set(scopedWarehouses.map((w) => w.id));
  }, [selectedWarehouseId, scopedWarehouses]);

  const activeLocationIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of scopedWarehouses) {
      if (selectedWarehouseId === "ALL" || w.id === selectedWarehouseId) {
        ids.add(w.id);
        if (w.legacy_location_id) ids.add(w.legacy_location_id);
      }
    }
    return ids;
  }, [selectedWarehouseId, scopedWarehouses]);

  const scopedShipments = useMemo(() => {
    if (selectedWarehouseId === "ALL") return state.shipments;
    return state.shipments.filter(
      (s) =>
        (s.origin_warehouse_id && activeWarehouseIds.has(s.origin_warehouse_id)) ||
        (s.destination_warehouse_id && activeWarehouseIds.has(s.destination_warehouse_id)) ||
        activeLocationIds.has(s.origin_id) ||
        activeLocationIds.has(s.destination_id)
    );
  }, [state.shipments, selectedWarehouseId, activeWarehouseIds, activeLocationIds]);

  const scopedInventory = useMemo(() => {
    if (selectedWarehouseId === "ALL") return state.inventory;
    return state.inventory.filter((i) => activeLocationIds.has(i.location_id));
  }, [state.inventory, selectedWarehouseId, activeLocationIds]);

  const scopedActivityLogs = useMemo(() => {
    if (selectedWarehouseId === "ALL") return state.activityLogs;
    return state.activityLogs.filter(
      (a) => !a.warehouse_id || activeWarehouseIds.has(a.warehouse_id)
    );
  }, [state.activityLogs, selectedWarehouseId, activeWarehouseIds]);

  const scopedOverviewStats = useMemo<OverviewStats>(() => {
    const list = scopedShipments;
    const total = list.length;
    const inTransit = list.filter(
      (s) =>
        s.current_status === "IN_TRANSIT" ||
        s.current_status === "OUT_FOR_DELIVERY" ||
        s.current_status === "ORDER_PLACED" ||
        s.current_status === "PACKED_AT_WAREHOUSE"
    ).length;
    const delivered = list.filter((s) => s.current_status === "DELIVERED").length;
    const delayed = list.filter((s) => s.display_status === "DELAYED").length;
    const needsAttention = list.filter(
      (s) =>
        s.display_status === "DELAYED" ||
        s.display_status === "SIGNAL_LOST" ||
        s.current_status === "EXCEPTION" ||
        s.health_band === "AT_RISK"
    ).length;
    const onTimeCount = list.filter((s) => s.health_band === "HEALTHY").length;
    return {
      total,
      in_transit: inTransit,
      delivered,
      delayed,
      needs_attention: needsAttention,
      on_time_pct: total === 0 ? 100 : Number(((onTimeCount / total) * 100).toFixed(1)),
      open_alerts: state.alerts.filter((a) => a.status !== "RESOLVED").length,
    };
  }, [scopedShipments, state.alerts]);

  const logDelivery = useCallback(
    async (input: CreateShipmentInput & { driver_user_id?: string | null }) => {
      return api.createShipment(input);
    },
    []
  );

  const recordStock = useCallback(async (input: UpsertInventoryInput) => {
    return api.upsertInventory(input);
  }, []);

  const updateDeliveryPosition = useCallback(async (input: UpdateDeliveryProgressInput) => {
    return api.updateDeliveryProgress(input);
  }, []);

  const executeRestock = useCallback(
    async (locationId: string, productSku: string, cases: number, priority: Priority = "RUSH") => {
      return api.executeRestock(locationId, productSku, cases, priority);
    },
    []
  );

  const receiveRestockOrder = useCallback(async (orderId: string) => {
    return api.receiveRestockOrder(orderId);
  }, []);

  const consumeStock = useCallback(async (locationId: string, productSku: string, cases: number) => {
    return api.consumeStock(locationId, productSku, cases);
  }, []);

  const submitDriverProof = useCallback(
    async (shipmentId: string, note: string, proofUrl: string, markDelivered: boolean) => {
      const p = state.saasContext?.profile;
      return supabaseStore.submitDriverProof(shipmentId, note, proofUrl, markDelivered, {
        id: p?.id ?? "drv",
        email: p?.email ?? "",
        full_name: p?.full_name ?? "Driver",
        role: "DRIVER",
      });
    },
    [state.saasContext]
  );

  const updateOrganizationProfile = useCallback(async (patch: Record<string, unknown>) => {
    return supabaseStore.updateOrganizationProfile(patch);
  }, []);

  const updateOrganizationSettings = useCallback(async (patch: Partial<OrganizationSettings>) => {
    return supabaseStore.updateOrganizationSettings(patch);
  }, []);

  const upsertWarehouse = useCallback(
    async (wh: Parameters<typeof supabaseStore.upsertWarehouse>[0]) => {
      return supabaseStore.upsertWarehouse(wh);
    },
    []
  );

  const saveManagerAssignments = useCallback(
    async (
      managerUserId: string,
      warehouseIds: string[],
      permissions?: Partial<Record<string, boolean>>
    ) => {
      return supabaseStore.saveManagerAssignments(managerUserId, warehouseIds, permissions);
    },
    []
  );

  const upsertSku = useCallback(async (sku: Parameters<typeof supabaseStore.upsertSku>[0]) => {
    return supabaseStore.upsertSku(sku);
  }, []);

  const ensureTeamLoaded = useCallback(async (force = false) => {
    return supabaseStore.ensureTeamLoaded(force);
  }, []);

  const ensureActivityLoaded = useCallback(
    async (limit = 150, offset = 0, force = false) => {
      return supabaseStore.ensureActivityLoaded(limit, offset, force);
    },
    []
  );

  const ensureExtrasLoaded = useCallback(async (force = false) => {
    return supabaseStore.ensureExtrasLoaded(force);
  }, []);

  const ensureShipmentEvents = useCallback(async (shipmentId: string) => {
    return supabaseStore.getShipmentEvents(shipmentId);
  }, []);

  const updateOrgMemberName = useCallback(async (memberId: string, fullName: string) => {
    return supabaseStore.updateOrgMemberName(memberId, fullName);
  }, []);

  const setOrgMemberStatus = useCallback(
    async (memberId: string, status: "ACTIVE" | "SUSPENDED") => {
      return supabaseStore.setOrgMemberStatus(memberId, status);
    },
    []
  );

  const deleteOrgMember = useCallback(async (memberId: string) => {
    return supabaseStore.deleteOrgMember(memberId);
  }, []);

  const updateInvitationName = useCallback(
    async (invitationId: string, invitedName: string) => {
      return supabaseStore.updateInvitationName(invitationId, invitedName);
    },
    []
  );

  const deleteOrgInvitation = useCallback(async (invitationId: string) => {
    return supabaseStore.deleteOrgInvitation(invitationId);
  }, []);

  const flushSyncNow = useCallback(async () => {
    return supabaseStore.flushNow();
  }, []);

  const refreshFromDb = useCallback(async () => {
    return supabaseStore.bootstrap(true);
  }, []);

  return (
    <SupplyChainContext.Provider
      value={{
        state,
        hydrated,
        selectedWarehouseId,
        setSelectedWarehouseId,
        scopedWarehouses,
        scopedShipments,
        scopedInventory,
        scopedActivityLogs,
        scopedOverviewStats,
        setTenantContext,
        clearTenantSession,
        logDelivery,
        recordStock,
        updateDeliveryPosition,
        executeRestock,
        receiveRestockOrder,
        consumeStock,
        submitDriverProof,
        updateOrganizationProfile,
        updateOrganizationSettings,
        upsertWarehouse,
        saveManagerAssignments,
        upsertSku,
        ensureTeamLoaded,
        ensureActivityLoaded,
        ensureExtrasLoaded,
        ensureShipmentEvents,
        updateOrgMemberName,
        setOrgMemberStatus,
        deleteOrgMember,
        updateInvitationName,
        deleteOrgInvitation,
        flushSyncNow,
        refreshFromDb,
      }}
    >
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </SupplyChainContext.Provider>
  );
}

export function useSupplyChain(): SupplyChainContextValue {
  const ctx = useContext(SupplyChainContext);
  if (!ctx) {
    throw new Error("useSupplyChain must be used inside Providers");
  }
  return ctx;
}
