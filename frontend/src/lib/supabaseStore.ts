import type {
  ActivityLogItem,
  AlertItem,
  AlertStatus,
  CacheSyncHealth,
  CreateShipmentInput,
  DataSource,
  DisplayStatus,
  EventType,
  HealthBand,
  HealthReason,
  HubLocation,
  IntegrityResult,
  InventoryForecastSummary,
  InventoryProjection,
  InventoryProjectionDay,
  InventoryStatusBand,
  InvitationItem,
  OrganizationMember,
  OrganizationSettings,
  OverviewStats,
  PostEventInput,
  Priority,
  RejectedEvent,
  RestockOrderSummary,
  RoutePoint,
  SaaSContext,
  Shipment,
  ShipmentEvent,
  ShipmentStatus,
  SimStatus,
  SkuItem,
  SupabaseSchemaStatus,
  SustainabilityStats,
  TickerItem,
  UpdateDeliveryProgressInput,
  UpsertInventoryInput,
  User,
  Vehicle,
  Warehouse,
  WarehouseManagerAssignment,
} from "@/types/domain";
import { buildRouteForHubs, HUB_LOCATIONS, SEED_VEHICLES, SKU_CATALOG } from "./mockData";
import { bearingDeg, haversineKm, positionAlongRoute, projectOntoRoute } from "./interpolate";
import { createClient } from "./supabase/client";

const LEGACY_CACHE_KEY = "suppykodi_local_cache_v1";
const CACHE_KEY_PREFIX = "nocap_cache_v2";
const HYDRATE_COOLDOWN_MS = 600_000;
const POSITION_DB_SYNC_INTERVAL_MS = 25_000;

const ALLOWED_TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  ORDER_PLACED: ["PACKED_AT_WAREHOUSE", "IN_TRANSIT", "EXCEPTION", "CANCELLED"],
  PACKED_AT_WAREHOUSE: ["IN_TRANSIT", "EXCEPTION", "CANCELLED"],
  IN_TRANSIT: ["IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "EXCEPTION", "CANCELLED"],
  OUT_FOR_DELIVERY: ["OUT_FOR_DELIVERY", "DELIVERED", "EXCEPTION", "CANCELLED"],
  DELIVERED: [],
  EXCEPTION: ["PACKED_AT_WAREHOUSE", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
  CANCELLED: [],
};

const PRIORITY_SLA_HOURS: Record<Priority, number> = {
  STANDARD: 24,
  RUSH: 8,
  CRITICAL: 4,
};

const PRIORITY_SPEED_KMH: Record<Priority, number> = {
  STANDARD: 48,
  RUSH: 58,
  CRITICAL: 66,
};

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; details?: string; hint?: string };
  const msg = `${e.message ?? ""} ${e.details ?? ""} ${e.hint ?? ""}`.toLowerCase();
  return (
    e.code === "PGRST205" ||
    e.code === "42P01" ||
    e.code === "42883" ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

function isPermanentPostgresError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; status?: number; message?: string };
  const code = e.code ?? "";
  if (
    code.startsWith("22") ||
    code.startsWith("23") ||
    code.startsWith("42") ||
    code.startsWith("P0") ||
    code.startsWith("PGRST")
  ) {
    return true;
  }
  if (typeof e.status === "number" && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) {
    return true;
  }
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("violates foreign key") ||
    msg.includes("violates check constraint") ||
    msg.includes("violates row-level security") ||
    msg.includes("null value in column")
  );
}

function deterministicHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + 7), 0x01000193) >>> 0;
    h3 = Math.imul(h3 ^ (c + 13), 0x01000193) >>> 0;
    h4 = Math.imul(h4 ^ (c + 31), 0x01000193) >>> 0;
  }
  return [h1, h2, h3, h4, h1 ^ h3, h2 ^ h4, h1 ^ h2, h3 ^ h4]
    .map((n) => (n >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

function computeEventHashSync(
  prevHash: string,
  shipmentId: string,
  shipmentSeq: number,
  eventType: EventType,
  occurredAt: string,
  lat: number | null,
  lng: number | null,
  payload: Record<string, unknown>
): string {
  const canonical = JSON.stringify({
    prev_hash: prevHash,
    shipment_id: shipmentId,
    shipment_seq: shipmentSeq,
    event_type: eventType,
    occurred_at: new Date(occurredAt).toISOString(),
    lat: lat === null ? null : Number(lat.toFixed(6)),
    lng: lng === null ? null : Number(lng.toFixed(6)),
    payload,
  });
  return deterministicHashHex(canonical);
}

function computeHealth(params: {
  status: ShipmentStatus;
  priority: Priority;
  promisedAt: string;
  plannedDistanceKm: number;
  progressKm: number;
  signalLost: boolean;
  exceptionType: Shipment["exception_type"];
}): {
  display_status: DisplayStatus;
  sla_risk_pct: number;
  health_score: number;
  health_band: HealthBand;
  health_reasons: HealthReason[];
  why_late_summary: string | null;
  recommended_action: string | null;
} {
  const nowMs = Date.now();
  const promisedMs = new Date(params.promisedAt).getTime();
  const remainingKm = Math.max(0, params.plannedDistanceKm - params.progressKm);
  const speed = PRIORITY_SPEED_KMH[params.priority] || 48;
  const estRemainingMs = (remainingKm / speed) * 3600_000;
  const projectedArrivalMs = nowMs + estRemainingMs;
  const deltaHours = (projectedArrivalMs - promisedMs) / 3600_000;

  let score = 96;
  const reasons: HealthReason[] = [];

  if (params.signalLost) {
    score -= 32;
    reasons.push({
      rule: "SIGNAL_LOST",
      points: 32,
      detail: "Vehicle GPS signal timed out along active corridor",
    });
  }

  if (params.status === "EXCEPTION") {
    score -= 38;
    reasons.push({
      rule: "OPEN_EXCEPTION",
      points: 38,
      detail: `Active ${params.exceptionType ?? "DELIVERY"} exception reported`,
    });
  }

  if (params.status !== "DELIVERED" && params.status !== "CANCELLED") {
    if (nowMs > promisedMs) {
      score -= 28;
      reasons.push({
        rule: "PAST_PROMISED_ETA",
        points: 28,
        detail: "Shipment has passed its promised delivery window",
      });
    } else if (deltaHours > 0) {
      const pts = Math.min(24, Math.round(deltaHours * 8));
      score -= pts;
      reasons.push({
        rule: "PROJECTED_DELAY",
        points: pts,
        detail: `Current pace projects arrival ~${deltaHours.toFixed(1)}h after SLA`,
      });
    }
  }

  score = Math.max(5, Math.min(100, score));
  const health_band: HealthBand = score >= 80 ? "HEALTHY" : score >= 55 ? "WATCH" : "AT_RISK";
  const sla_risk_pct =
    params.status === "DELIVERED" ? 0 : Math.min(99, Math.max(4, Math.round(100 - score)));

  let display_status: DisplayStatus = params.status;
  if (params.signalLost && (params.status === "IN_TRANSIT" || params.status === "OUT_FOR_DELIVERY")) {
    display_status = "SIGNAL_LOST";
  } else if (
    params.status !== "DELIVERED" &&
    params.status !== "CANCELLED" &&
    params.status !== "EXCEPTION" &&
    nowMs > promisedMs
  ) {
    display_status = "DELAYED";
  }

  const why_late_summary = reasons.length > 0 ? reasons.map((r) => r.detail).join("; ") : null;
  let recommended_action: string | null = null;
  if (params.signalLost) {
    recommended_action = "Contact driver via phone check-in or manually update highway milestone.";
  } else if (params.status === "EXCEPTION") {
    recommended_action = "Resolve active exception or dispatch backup vehicle.";
  } else if (display_status === "DELAYED") {
    recommended_action = "Notify destination warehouse of revised ETA and prioritize unloading.";
  }

  return {
    display_status,
    sla_risk_pct,
    health_score: score,
    health_band,
    health_reasons: reasons,
    why_late_summary,
    recommended_action,
  };
}

interface RawVehicleRow {
  id: string;
  organization_id?: string | null;
  driver_user_id?: string | null;
  truck_code: string;
  driver_name: string;
  active?: boolean;
  dead_zone_active?: boolean;
}

interface RawShipmentRow {
  id: string;
  organization_id?: string | null;
  origin_warehouse_id?: string | null;
  destination_warehouse_id?: string | null;
  sku_id?: string | null;
  driver_user_id?: string | null;
  proof_of_delivery_url?: string | null;
  proof_of_delivery_note?: string | null;
  created_by_user_id?: string | null;
  tracking_code: string;
  origin_id: string;
  destination_id: string;
  vehicle_id: string | null;
  priority: Priority;
  product_sku: string;
  quantity_cases: number;
  weight_kg: number;
  transport_mode: Shipment["transport_mode"];
  route_key: string | null;
  corridor_label: string | null;
  promised_at: string;
  planned_distance_km: number;
  expected_ping_seconds: number;
  data_source: DataSource;
  sim_controlled: boolean;
  current_status: ShipmentStatus;
  display_status: DisplayStatus;
  resume_status: ShipmentStatus | null;
  exception_type: Shipment["exception_type"];
  current_lat: number | null;
  current_lng: number | null;
  speed_kmh: number | null;
  heading_deg: number | null;
  route_progress_km: number;
  deviation_km: number | null;
  distance_travelled_km: number;
  last_telemetry_at: string | null;
  telemetry_stale: boolean;
  signal_lost: boolean;
  last_event_at: string | null;
  last_shipment_seq: number;
  last_event_hash: string | null;
  delivered_at: string | null;
  sla_risk_pct: number | null;
  health_score: number | null;
  health_band: HealthBand | null;
  health_reasons: HealthReason[] | null;
  why_late_summary: string | null;
  recommended_action: string | null;
  carbon_estimate_kg: number;
  route_points: RoutePoint[] | null;
  created_at?: string;
}

interface RawInventoryRow {
  id: string;
  organization_id?: string | null;
  warehouse_id?: string | null;
  sku_id?: string | null;
  location_id: string;
  product_sku: string;
  on_hand_cases: number;
  reserved_cases: number;
  daily_demand_cases: number;
  demand_std_cases: number;
  safety_stock_cases: number;
  lead_time_hours: number;
  target_stock_cases: number;
  source_location_id: string | null;
  updated_at: string;
}

export type ExtendedShipment = Shipment & {
  organization_id?: string | null;
  origin_warehouse_id?: string | null;
  destination_warehouse_id?: string | null;
  driver_user_id?: string | null;
  proof_of_delivery_url?: string | null;
  proof_of_delivery_note?: string | null;
};

type SyncOp =
  | { id: string; kind: "UPSERT_LOCATION"; entityKey: string; payload: Record<string, unknown> }
  | { id: string; kind: "UPSERT_SHIPMENT"; entityKey: string; payload: Record<string, unknown> }
  | { id: string; kind: "UPDATE_SHIPMENT_PATCH"; entityKey: string; shipmentId: string; patch: Record<string, unknown> }
  | { id: string; kind: "INSERT_EVENTS_BATCH"; entityKey: string; rows: Record<string, unknown>[] }
  | { id: string; kind: "UPSERT_INVENTORY"; entityKey: string; payload: Record<string, unknown>; whPayload?: Record<string, unknown> }
  | { id: string; kind: "INSERT_RESTOCK_ORDER"; entityKey: string; payload: Record<string, unknown> }
  | { id: string; kind: "UPSERT_ALERT"; entityKey: string; alertId: string; payload: Record<string, unknown> }
  | { id: string; kind: "INSERT_REJECTED"; entityKey: string; payload: Record<string, unknown> }
  | { id: string; kind: "INSERT_ACTIVITY_LOG"; entityKey: string; payload: Record<string, unknown> }
  | { id: string; kind: "VEHICLE_SIGNAL"; entityKey: string; vehicleId: string; deadZone: boolean }
  | { id: string; kind: "RESET_ALL"; entityKey: string };

interface LocalCacheSnapshot {
  version: 2;
  organizationId: string | null;
  userId: string | null;
  locations: HubLocation[];
  warehouses: Warehouse[];
  skus: SkuItem[];
  members: OrganizationMember[];
  warehouseManagers: WarehouseManagerAssignment[];
  invitations: InvitationItem[];
  activityLogs: ActivityLogItem[];
  vehicles: RawVehicleRow[];
  shipments: ExtendedShipment[];
  eventsByShipment: Record<string, ShipmentEvent[]>;
  inventoryRows: RawInventoryRow[];
  restockOrders: RestockOrderSummary[];
  alerts: AlertItem[];
  rejections: RejectedEvent[];
  ticker: TickerItem[];
  pendingOps: SyncOp[];
  lastHydratedAt: string | null;
  lastSyncedAt: string | null;
}

export interface SupplyChainSnapshot {
  saasContext: SaaSContext | null;
  locations: HubLocation[];
  warehouses: Warehouse[];
  skus: SkuItem[];
  members: OrganizationMember[];
  warehouseManagers: WarehouseManagerAssignment[];
  invitations: InvitationItem[];
  activityLogs: ActivityLogItem[];
  vehicles: Vehicle[];
  shipments: ExtendedShipment[];
  eventsByShipment: Record<string, ShipmentEvent[]>;
  inventory: InventoryProjection[];
  forecast: InventoryForecastSummary;
  alerts: AlertItem[];
  rejections: RejectedEvent[];
  overviewStats: OverviewStats;
  sustainabilityStats: SustainabilityStats;
  ticker: TickerItem[];
  simStatus: SimStatus;
  syncHealth: CacheSyncHealth;
  schemaStatus: SupabaseSchemaStatus;
}

function emptyCache(orgId: string | null = null, userId: string | null = null): LocalCacheSnapshot {
  return {
    version: 2,
    organizationId: orgId,
    userId,
    locations: [],
    warehouses: [],
    skus: [],
    members: [],
    warehouseManagers: [],
    invitations: [],
    activityLogs: [],
    vehicles: [],
    shipments: [],
    eventsByShipment: {},
    inventoryRows: [],
    restockOrders: [],
    alerts: [],
    rejections: [],
    ticker: [],
    pendingOps: [],
    lastHydratedAt: null,
    lastSyncedAt: null,
  };
}

class CacheFirstSupabaseStore {
  private saasContext: SaaSContext | null = null;
  private activeStorageKey: string | null = null;
  private cache: LocalCacheSnapshot = emptyCache();
  private cacheLoaded = false;
  private listeners = new Set<(snap: SupplyChainSnapshot) => void>();
  private movementTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private isFlushing = false;
  private hydratePromise: Promise<void> | null = null;
  private onlineHooked = false;
  private consecutiveFailures = 0;
  private nextRetryAtMs = 0;
  private lastDbLatencyMs: number | null = null;
  private lastError: string | null = null;
  private lastPositionSyncMs = new Map<string, number>();
  private selfMutationUntil = new Map<string, number>();
  private clientInstanceId = generateUuid();
  private realtimeBroadcaster: ((delta: Record<string, unknown>) => void) | null = null;
  private localBroadcastChannel: BroadcastChannel | null = null;
  private lastBroadcastOrgId: string | null = null;
  private simRunning = false;
  private simSpeed = 1;
  private tickCount = 0;
  private teamLoaded = false;
  private teamPromise: Promise<void> | null = null;
  private activityLoaded = false;
  private activityPromise: Promise<void> | null = null;
  private extrasLoaded = false;
  private extrasPromise: Promise<void> | null = null;
  private sessionHydrated = false;
  private profilesById = new Map<
    string,
    { id: string; full_name: string; email: string; avatar_url?: string | null; custom_name_locked?: boolean }
  >();
  private cachedSnapshot: SupplyChainSnapshot | null = null;
  private schemaStatus: SupabaseSchemaStatus = {
    ready: true,
    checkedAt: "2026-01-01T00:00:00.000Z",
  };

  private getOrgId(): string | null {
    return this.saasContext?.organization?.id ?? null;
  }

  private getUserId(): string | null {
    return this.saasContext?.profile?.id ?? null;
  }

  private getRole(): string {
    return this.saasContext?.membership?.role ?? "MANAGER";
  }

  private getUserName(): string {
    return this.saasContext?.profile?.full_name || this.saasContext?.profile?.email || "User";
  }

  private storageKeyFor(orgId: string | null, userId: string | null): string | null {
    if (!orgId || !userId) return null;
    return `${CACHE_KEY_PREFIX}_${orgId}_${userId}`;
  }

  setTenantContext(ctx: SaaSContext): SupplyChainSnapshot {
    this.saasContext = ctx;
    const orgId = ctx.organization?.id ?? null;
    const userId = ctx.profile?.id ?? null;
    const nextKey = this.storageKeyFor(orgId, userId);

    if (nextKey !== this.activeStorageKey) {
      this.activeStorageKey = nextKey;
      this.cacheLoaded = false;
      this.sessionHydrated = false;
      this.teamLoaded = false;
      this.teamPromise = null;
      this.activityLoaded = false;
      this.activityPromise = null;
      this.extrasLoaded = false;
      this.extrasPromise = null;
      this.profilesById.clear();
      this.cachedSnapshot = null;
      this.cache = emptyCache(orgId, userId);
      if (ctx.warehouses) {
        this.cache.warehouses = ctx.warehouses;
      }
      this.ensureCacheLoaded();
      this.migrateLegacyCacheIfNeeded(orgId, userId);
    } else if (ctx.warehouses && this.cache.warehouses.length === 0) {
      this.cache.warehouses = ctx.warehouses;
    }

    return this.computeSnapshot();
  }

  clearTenantSession(): void {
    this.saasContext = null;
    this.activeStorageKey = null;
    this.cache = emptyCache();
    this.cacheLoaded = false;
    this.sessionHydrated = false;
    this.teamLoaded = false;
    this.teamPromise = null;
    this.activityLoaded = false;
    this.activityPromise = null;
    this.extrasLoaded = false;
    this.extrasPromise = null;
    this.profilesById.clear();
    this.cachedSnapshot = null;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.emit(false);
  }

  private migrateLegacyCacheIfNeeded(orgId: string | null, userId: string | null) {
    if (typeof window === "undefined" || !orgId || !userId) return;
    try {
      const legacyRaw = localStorage.getItem(LEGACY_CACHE_KEY);
      if (!legacyRaw) return;
      const legacy = JSON.parse(legacyRaw) as {
        pendingOps?: SyncOp[];
        ticker?: TickerItem[];
      };

      const pending = Array.isArray(legacy.pendingOps) ? legacy.pendingOps : [];
      if (pending.length > 0) {
        const existingIds = new Set(this.cache.pendingOps.map((o) => o.id));
        for (const op of pending) {
          if (existingIds.has(op.id)) continue;
          if ("payload" in op && op.payload && typeof op.payload === "object") {
            op.payload = { ...op.payload, organization_id: orgId };
          }
          if (op.kind === "INSERT_EVENTS_BATCH") {
            op.rows = op.rows.map((r) => ({ ...r, organization_id: orgId }));
          }
          this.cache.pendingOps.push(op);
        }
      }
      if (Array.isArray(legacy.ticker) && this.cache.ticker.length === 0) {
        this.cache.ticker = legacy.ticker.slice(0, 50);
      }
      localStorage.removeItem(LEGACY_CACHE_KEY);
      this.persistCache();
      if (this.cache.pendingOps.length > 0) {
        this.scheduleFlush(300);
      }
    } catch {
      // ignore malformed legacy cache
    }
  }

  private ensureCacheLoaded() {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;
    if (typeof window === "undefined") return;

    const key = this.activeStorageKey;
    if (key) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<LocalCacheSnapshot>;
          if (
            parsed &&
            parsed.version === 2 &&
            parsed.organizationId === this.getOrgId() &&
            parsed.userId === this.getUserId()
          ) {
            this.cache = {
              ...emptyCache(this.getOrgId(), this.getUserId()),
              ...parsed,
            };
          }
        }
      } catch {
        this.cache = emptyCache(this.getOrgId(), this.getUserId());
      }
    }

    if (!this.onlineHooked) {
      this.onlineHooked = true;
      window.addEventListener("online", () => {
        this.nextRetryAtMs = 0;
        this.emit();
        this.scheduleFlush(200);
      });
      window.addEventListener("offline", () => {
        this.emit();
      });
    }
  }

  private persistCache() {
    if (typeof window === "undefined" || !this.activeStorageKey) return;
    try {
      localStorage.setItem(this.activeStorageKey, JSON.stringify(this.cache));
    } catch {
      // Ignore storage quota issues; in-memory cache stays valid.
    }
  }

  private getSkuWeight(skuCode: string): number {
    const orgSku = this.cache.skus.find((s) => s.sku_code === skuCode);
    if (orgSku) return Number(orgSku.case_weight_kg || 10);
    return SKU_CATALOG.find((s) => s.code === skuCode)?.case_weight_kg ?? 10.0;
  }

  private getWarehouseForLocation(locationId: string): Warehouse | undefined {
    return this.cache.warehouses.find(
      (w) => w.legacy_location_id === locationId || w.id === locationId
    );
  }

  private getLocationsPool(): HubLocation[] {
    const map = new Map<string, HubLocation>();
    for (const loc of this.cache.locations) {
      map.set(loc.id, loc);
    }
    for (const wh of this.cache.warehouses) {
      const locId = wh.legacy_location_id ?? wh.id;
      if (!map.has(locId)) {
        map.set(locId, {
          id: locId,
          code: wh.code,
          name: wh.name,
          kind: wh.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : wh.warehouse_type,
          lat: wh.lat,
          lng: wh.lng,
        });
      }
    }
    if (map.size === 0) {
      return HUB_LOCATIONS;
    }
    return Array.from(map.values());
  }

  private getSyncHealth(): CacheSyncHealth {
    const pendingCount = this.cache.pendingOps.length;
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    let status: CacheSyncHealth["status"] = "SYNCED";
    if (isOffline && pendingCount > 0) status = "OFFLINE";
    else if (this.isFlushing) status = "SYNCING";
    else if (this.lastError && pendingCount > 0) status = "ERROR";
    else if (pendingCount > 0) status = "QUEUED";

    return {
      status,
      pendingCount,
      lastSyncedAt: this.cache.lastSyncedAt,
      lastDbLatencyMs: this.lastDbLatencyMs,
      lastError: this.lastError,
    };
  }

  private mapShipmentRow(
    row: RawShipmentRow,
    locMap: Map<string, HubLocation>,
    vehMap: Map<string, RawVehicleRow>
  ): ExtendedShipment {
    const fallbackHub: HubLocation = this.getLocationsPool()[0] ?? HUB_LOCATIONS[0];
    const orig = locMap.get(row.origin_id) ?? fallbackHub;
    const dest = locMap.get(row.destination_id) ?? this.getLocationsPool()[1] ?? fallbackHub;
    const veh = row.vehicle_id ? vehMap.get(row.vehicle_id) : undefined;
    const baked = buildRouteForHubs(orig, dest);
    const routePoints =
      Array.isArray(row.route_points) && row.route_points.length >= 2
        ? row.route_points
        : baked.points;

    const plannedKm = Number(row.planned_distance_km || baked.distance_km);
    const progressKm = Number(row.route_progress_km || 0);
    const fallbackPos = positionAlongRoute(routePoints, progressKm);

    const h = computeHealth({
      status: row.current_status,
      priority: row.priority,
      promisedAt: row.promised_at,
      plannedDistanceKm: plannedKm,
      progressKm,
      signalLost: Boolean(row.signal_lost),
      exceptionType: row.exception_type,
    });

    return {
      id: row.id,
      organization_id: row.organization_id ?? this.getOrgId(),
      origin_warehouse_id: row.origin_warehouse_id ?? this.getWarehouseForLocation(row.origin_id)?.id ?? null,
      destination_warehouse_id: row.destination_warehouse_id ?? this.getWarehouseForLocation(row.destination_id)?.id ?? null,
      driver_user_id: row.driver_user_id ?? null,
      proof_of_delivery_url: row.proof_of_delivery_url ?? null,
      proof_of_delivery_note: row.proof_of_delivery_note ?? null,
      tracking_code: row.tracking_code,
      origin_id: row.origin_id,
      origin_code: orig.code,
      origin_name: orig.name,
      destination_id: row.destination_id,
      destination_code: dest.code,
      destination_name: dest.name,
      vehicle_id: row.vehicle_id,
      truck_code: veh?.truck_code ?? null,
      driver_name: veh?.driver_name ?? null,
      priority: row.priority,
      product_sku: row.product_sku,
      quantity_cases: Number(row.quantity_cases),
      weight_kg: Number(row.weight_kg),
      transport_mode: row.transport_mode ?? "ROAD",
      route_key: row.route_key ?? baked.key,
      corridor_label: row.corridor_label ?? baked.corridor_label,
      promised_at: row.promised_at,
      planned_distance_km: Number(plannedKm.toFixed(2)),
      expected_ping_seconds: Number(row.expected_ping_seconds || 30),
      data_source: row.data_source,
      sim_controlled: Boolean(row.sim_controlled),
      current_status: row.current_status,
      display_status: h.display_status,
      resume_status: row.resume_status,
      exception_type: row.exception_type,
      current_lat: row.current_lat ?? fallbackPos.lat,
      current_lng: row.current_lng ?? fallbackPos.lng,
      speed_kmh: row.speed_kmh,
      heading_deg: row.heading_deg ?? fallbackPos.heading_deg,
      route_progress_km: Number(progressKm.toFixed(2)),
      deviation_km: Number(row.deviation_km ?? 0),
      distance_travelled_km: Number(row.distance_travelled_km ?? progressKm),
      last_telemetry_at: row.last_telemetry_at,
      telemetry_stale: Boolean(row.telemetry_stale),
      signal_lost: Boolean(row.signal_lost),
      last_event_at: row.last_event_at,
      last_shipment_seq: Number(row.last_shipment_seq || 0),
      last_event_hash: row.last_event_hash,
      delivered_at: row.delivered_at,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
      carbon_estimate_kg: Number(row.carbon_estimate_kg || 0),
      route_points: routePoints,
    };
  }

  private buildInventoryProjection(
    row: RawInventoryRow,
    locMap: Map<string, HubLocation>,
    shipments: Shipment[]
  ): InventoryProjection {
    const locationsList = Array.from(locMap.values());
    const fallbackLoc = locationsList[0] ?? HUB_LOCATIONS[0];
    const loc = locMap.get(row.location_id) ?? fallbackLoc;
    const sourceLoc = locMap.get(row.source_location_id ?? "") ?? fallbackLoc;
    const effectiveSource =
      sourceLoc.id === loc.id
        ? locationsList.find((h) => h.id !== loc.id) ?? loc
        : sourceLoc;

    const inbound = shipments.filter(
      (s) =>
        s.destination_id === row.location_id &&
        s.product_sku === row.product_sku &&
        s.current_status !== "DELIVERED" &&
        s.current_status !== "CANCELLED"
    );
    const inboundCases = inbound.reduce((acc, s) => acc + s.quantity_cases, 0);
    const inboundDelayedCases = inbound
      .filter((s) => s.display_status === "DELAYED" || s.health_band === "AT_RISK")
      .reduce((acc, s) => acc + s.quantity_cases, 0);

    const onHand = Number(row.on_hand_cases);
    const reserved = Number(row.reserved_cases || 0);
    const available = Math.max(0, onHand - reserved);
    const dailyDemand = Math.max(0.5, Number(row.daily_demand_cases || 10));
    const leadHours = Math.max(1, Number(row.lead_time_hours || 18));
    const safetyStock = Number(row.safety_stock_cases || 30);
    const targetStock = Number(row.target_stock_cases || 250);
    const reorderPoint = Math.ceil((dailyDemand / 24) * leadHours + safetyStock);

    const daysOfSupply = Number((available / dailyDemand).toFixed(1));
    const hoursToStockout = Math.round(daysOfSupply * 24);

    let statusBand: InventoryStatusBand = "HEALTHY";
    if (available <= 0) statusBand = "OUT_OF_STOCK";
    else if (available <= reorderPoint) statusBand = "CRITICAL";
    else if (available <= targetStock * 0.55) statusBand = "LOW_STOCK";

    const netAfterInbound = available + inboundCases;
    const deficit = Math.max(0, targetStock - netAfterInbound);
    const recommendedCases =
      statusBand === "HEALTHY" && deficit < 20 ? 0 : Math.max(0, Math.ceil(deficit / 10) * 10);

    const earliestInbound = [...inbound].sort(
      (a, b) => new Date(a.promised_at).getTime() - new Date(b.promised_at).getTime()
    )[0];
    const effectiveEtaHours = earliestInbound
      ? Math.max(1, Math.round((new Date(earliestInbound.promised_at).getTime() - Date.now()) / 3600_000))
      : null;

    const projection7d: InventoryProjectionDay[] = [];
    let running = available;
    let stockoutDay: number | null = available <= 0 ? 0 : null;
    for (let d = 0; d < 7; d++) {
      const arriving = d === 1 ? inboundCases : 0;
      if (d > 0) {
        running = Math.max(0, Math.round(running - dailyDemand + arriving));
      }
      if (stockoutDay === null && running <= 0) {
        stockoutDay = d;
      }
      projection7d.push({
        day: d,
        label: d === 0 ? "Today" : `Day ${d}`,
        projected_cases: running,
        low_band: Math.max(0, Math.round(running - row.demand_std_cases * 1.2)),
        high_band: Math.round(running + row.demand_std_cases * 1.2),
        inbound_arriving: arriving,
      });
    }

    const baked = buildRouteForHubs(effectiveSource, loc);
    const estCo2 = Number(
      (((recommendedCases * this.getSkuWeight(row.product_sku)) / 1000) * baked.distance_km * 0.088).toFixed(2)
    );
    const stockoutRiskPct =
      statusBand === "OUT_OF_STOCK"
        ? 100
        : statusBand === "CRITICAL"
          ? Math.min(96, Math.max(68, Math.round(100 - daysOfSupply * 12)))
          : statusBand === "LOW_STOCK"
            ? Math.min(65, Math.max(30, Math.round(70 - daysOfSupply * 7)))
            : 12;

    const rationale =
      statusBand === "OUT_OF_STOCK"
        ? `0 units left at ${loc.code}. Dispatch ${recommendedCases} immediately.`
        : statusBand === "CRITICAL"
          ? `${daysOfSupply} days of cover (${available} vs ROP ${reorderPoint}). Lead time is ${leadHours}h.`
          : statusBand === "LOW_STOCK"
            ? `Running below target (${available}/${targetStock}). Plan replenishment within ${Math.max(1, Math.floor(daysOfSupply - 1))} days.`
            : `Healthy buffer (${daysOfSupply} days on shelf).`;

    return {
      id: row.id,
      location_id: row.location_id,
      location_code: loc.code,
      location_name: loc.name,
      product_sku: row.product_sku,
      on_hand_cases: onHand,
      reserved_cases: reserved,
      available_cases: available,
      daily_demand_cases: dailyDemand,
      demand_std_cases: Number(row.demand_std_cases || 4),
      safety_stock_cases: safetyStock,
      reorder_point_cases: reorderPoint,
      target_stock_cases: targetStock,
      lead_time_hours: leadHours,
      days_of_supply: daysOfSupply,
      hours_to_stockout: hoursToStockout,
      predicted_stockout_day: stockoutDay,
      stockout_risk_pct: stockoutRiskPct,
      status_band: statusBand,
      inbound_cases: inboundCases,
      inbound_delayed_cases: inboundDelayedCases,
      effective_eta_hours: effectiveEtaHours,
      missed_window: Boolean(
        effectiveEtaHours !== null && hoursToStockout > 0 && effectiveEtaHours > hoursToStockout
      ),
      recommended_cases: recommendedCases,
      recommended_priority:
        statusBand === "OUT_OF_STOCK"
          ? "CRITICAL"
          : statusBand === "CRITICAL"
            ? "RUSH"
            : "STANDARD",
      source_location_id: effectiveSource.id,
      source_location_code: effectiveSource.code,
      est_restock_co2e_kg: estCo2,
      rationale,
      projection_7d: projection7d,
    };
  }

  private computeSnapshot(): SupplyChainSnapshot {
    this.ensureCacheLoaded();
    const locations = this.getLocationsPool();
    const locMap = new Map(locations.map((l) => [l.id, l]));
    const shipments = [...this.cache.shipments];
    const vehicles: Vehicle[] = this.cache.vehicles.map((v) => {
      const active = shipments.find(
        (s) =>
          s.vehicle_id === v.id &&
          s.current_status !== "DELIVERED" &&
          s.current_status !== "CANCELLED"
      );
      return {
        id: v.id,
        truck_code: v.truck_code,
        driver_name: v.driver_name,
        current_shipment_id: active?.id ?? null,
        current_tracking_code: active?.tracking_code ?? null,
        dead_zone_active: Boolean(v.dead_zone_active),
        buffered_points: 0,
      };
    });

    const bandOrder: Record<InventoryStatusBand, number> = {
      OUT_OF_STOCK: 0,
      CRITICAL: 1,
      LOW_STOCK: 2,
      HEALTHY: 3,
    };
    const inventory = this.cache.inventoryRows
      .map((r) => this.buildInventoryProjection(r, locMap, shipments))
      .sort((a, b) => bandOrder[a.status_band] - bandOrder[b.status_band] || a.hours_to_stockout - b.hours_to_stockout);

    const totalDailyDemand = inventory.reduce((acc, i) => acc + i.daily_demand_cases, 0);
    const weeklyBase = Math.round(totalDailyDemand * 7);
    const forecast: InventoryForecastSummary = {
      total_sku_nodes: inventory.length,
      counts: {
        healthy: inventory.filter((i) => i.status_band === "HEALTHY").length,
        low_stock: inventory.filter((i) => i.status_band === "LOW_STOCK").length,
        critical: inventory.filter((i) => i.status_band === "CRITICAL").length,
        out_of_stock: inventory.filter((i) => i.status_band === "OUT_OF_STOCK").length,
      },
      total_on_hand_cases: inventory.reduce((acc, i) => acc + i.on_hand_cases, 0),
      total_recommended_cases: inventory.reduce((acc, i) => acc + i.recommended_cases, 0),
      demand_series: [
        { label: "W1", actual: Math.round(weeklyBase * 0.88), forecast: Math.round(weeklyBase * 0.9) },
        { label: "W2", actual: Math.round(weeklyBase * 0.94), forecast: Math.round(weeklyBase * 0.95) },
        { label: "W3", actual: Math.round(weeklyBase * 1.02), forecast: Math.round(weeklyBase * 1.0) },
        { label: "W4", actual: Math.round(weeklyBase * 0.98), forecast: Math.round(weeklyBase * 1.04) },
        { label: "W5", actual: Math.round(weeklyBase * 1.05), forecast: Math.round(weeklyBase * 1.08) },
        { label: "W6", actual: null, forecast: Math.round(weeklyBase * 1.12) },
        { label: "W7", actual: null, forecast: Math.round(weeklyBase * 1.16) },
        { label: "W8", actual: null, forecast: Math.round(weeklyBase * 1.2) },
      ],
      top_recommendations: inventory.filter((i) => i.recommended_cases > 0).slice(0, 6),
      recent_restock_orders: this.cache.restockOrders.slice(0, 12),
    };

    const overviewStats = this.computeOverviewStatsFromShipments(shipments, this.cache.alerts);
    const allEventsCount = Object.values(this.cache.eventsByShipment).reduce(
      (sum, arr) => sum + arr.length,
      0
    );
    const totalIngested = allEventsCount + this.cache.rejections.length;
    const totalCo2 = shipments.reduce((acc, s) => acc + s.carbon_estimate_kg, 0);
    const totalCases = shipments.reduce((acc, s) => acc + s.quantity_cases, 0);
    const casesAtRisk = shipments
      .filter((s) => s.health_band === "AT_RISK" || s.display_status === "DELAYED")
      .reduce((acc, s) => acc + s.quantity_cases, 0);

    const sustainabilityStats: SustainabilityStats = {
      include_simulated: true,
      ingest_acceptance_rate_pct:
        totalIngested === 0 ? 100 : Number(((allEventsCount / totalIngested) * 100).toFixed(1)),
      accepted_events: allEventsCount,
      rejected_events: this.cache.rejections.length,
      telemetry_replay_recovery_pct: 100,
      replayed_points: 0,
      audit_chain_verification_pct: 100,
      verified_chains: shipments.length,
      total_chains: shipments.length,
      cases_at_risk: casesAtRisk,
      avg_early_warning_lead_min: shipments.length > 0 ? 45 : null,
      est_total_co2e_kg: Number(totalCo2.toFixed(2)),
      est_co2e_per_shipment_kg:
        shipments.length === 0 ? 0 : Number((totalCo2 / shipments.length).toFixed(2)),
      est_co2e_per_case_kg: totalCases === 0 ? 0 : Number((totalCo2 / totalCases).toFixed(3)),
      est_excess_km_co2e_kg: 0,
      emission_factor_road_kg_per_tkm: 0.088,
      emission_factor_citation: "India GHG Program / GLEC Road Freight Factor (0.088 kg CO2e / t-km)",
    };

    const snap: SupplyChainSnapshot = {
      saasContext: this.saasContext,
      locations,
      warehouses: [...this.cache.warehouses],
      skus: [...this.cache.skus],
      members: [...this.cache.members],
      warehouseManagers: [...this.cache.warehouseManagers],
      invitations: [...this.cache.invitations],
      activityLogs: [...this.cache.activityLogs],
      vehicles,
      shipments,
      eventsByShipment: { ...this.cache.eventsByShipment },
      inventory,
      forecast,
      alerts: [...this.cache.alerts],
      rejections: [...this.cache.rejections],
      overviewStats,
      sustainabilityStats,
      ticker: [...this.cache.ticker],
      simStatus: this.getSimStatus(),
      syncHealth: this.getSyncHealth(),
      schemaStatus: this.schemaStatus,
    };
    this.cachedSnapshot = snap;
    return snap;
  }

  private computeOverviewStatsFromShipments(shipments: Shipment[], alerts: AlertItem[]): OverviewStats {
    const total = shipments.length;
    const inTransit = shipments.filter(
      (s) =>
        s.current_status === "IN_TRANSIT" ||
        s.current_status === "OUT_FOR_DELIVERY" ||
        s.current_status === "ORDER_PLACED" ||
        s.current_status === "PACKED_AT_WAREHOUSE"
    ).length;
    const delivered = shipments.filter((s) => s.current_status === "DELIVERED").length;
    const delayed = shipments.filter((s) => s.display_status === "DELAYED").length;
    const needsAttention = shipments.filter(
      (s) =>
        s.display_status === "DELAYED" ||
        s.display_status === "SIGNAL_LOST" ||
        s.current_status === "EXCEPTION" ||
        s.health_band === "AT_RISK"
    ).length;
    const onTimeCount = shipments.filter((s) => s.health_band === "HEALTHY").length;
    return {
      total,
      in_transit: inTransit,
      delivered,
      delayed,
      needs_attention: needsAttention,
      on_time_pct: total === 0 ? 100 : Number(((onTimeCount / total) * 100).toFixed(1)),
      open_alerts: alerts.filter((a) => a.status !== "RESOLVED").length,
    };
  }

  getInitialEmptySnapshot(): SupplyChainSnapshot {
    const base = emptyCache();
    return {
      saasContext: null,
      locations: [],
      warehouses: [],
      skus: [],
      members: [],
      warehouseManagers: [],
      invitations: [],
      activityLogs: [],
      vehicles: base.vehicles.map((v) => ({
        id: v.id,
        truck_code: v.truck_code,
        driver_name: v.driver_name,
        current_shipment_id: null,
        current_tracking_code: null,
        dead_zone_active: false,
        buffered_points: 0,
      })),
      shipments: [],
      eventsByShipment: {},
      inventory: [],
      forecast: {
        total_sku_nodes: 0,
        counts: { healthy: 0, low_stock: 0, critical: 0, out_of_stock: 0 },
        total_on_hand_cases: 0,
        total_recommended_cases: 0,
        demand_series: [
          { label: "W1", actual: 0, forecast: 0 },
          { label: "W2", actual: 0, forecast: 0 },
          { label: "W3", actual: 0, forecast: 0 },
          { label: "W4", actual: 0, forecast: 0 },
          { label: "W5", actual: 0, forecast: 0 },
          { label: "W6", actual: null, forecast: 0 },
          { label: "W7", actual: null, forecast: 0 },
          { label: "W8", actual: null, forecast: 0 },
        ],
        top_recommendations: [],
        recent_restock_orders: [],
      },
      alerts: [],
      rejections: [],
      overviewStats: {
        total: 0,
        in_transit: 0,
        delivered: 0,
        delayed: 0,
        needs_attention: 0,
        on_time_pct: 100,
        open_alerts: 0,
      },
      sustainabilityStats: {
        include_simulated: true,
        ingest_acceptance_rate_pct: 100,
        accepted_events: 0,
        rejected_events: 0,
        telemetry_replay_recovery_pct: 100,
        replayed_points: 0,
        audit_chain_verification_pct: 100,
        verified_chains: 0,
        total_chains: 0,
        cases_at_risk: 0,
        avg_early_warning_lead_min: null,
        est_total_co2e_kg: 0,
        est_co2e_per_shipment_kg: 0,
        est_co2e_per_case_kg: 0,
        est_excess_km_co2e_kg: 0,
        emission_factor_road_kg_per_tkm: 0.088,
        emission_factor_citation: "India GHG Program / GLEC Road Freight Factor (0.088 kg CO2e / t-km)",
      },
      ticker: [],
      simStatus: {
        running: true,
        speed: 1,
        base_warp: 1,
        sim_now: "2026-01-01T00:00:00.000Z",
        active_scenarios: [],
        judge_hud_step: null,
        tick_count: 0,
      },
      syncHealth: {
        status: "SYNCED",
        pendingCount: 0,
        lastSyncedAt: null,
        lastDbLatencyMs: null,
        lastError: null,
      },
      schemaStatus: {
        ready: true,
        checkedAt: "2026-01-01T00:00:00.000Z",
      },
    };
  }

  loadClientCache(): SupplyChainSnapshot {
    this.ensureCacheLoaded();
    return this.computeSnapshot();
  }

  getSnapshot(): SupplyChainSnapshot {
    if (!this.cachedSnapshot) {
      return this.computeSnapshot();
    }
    return this.cachedSnapshot;
  }

  private emit(shouldPersist = true) {
    if (shouldPersist) this.persistCache();
    const snap = this.computeSnapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        // ignore subscriber errors
      }
    }
  }

  subscribe(fn: (snap: SupplyChainSnapshot) => void): () => void {
    this.ensureCacheLoaded();
    this.listeners.add(fn);
    this.ensureMovementLoop();
    if (this.cache.pendingOps.length > 0) {
      this.scheduleFlush(500);
    }
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0 && this.movementTimer) {
        clearInterval(this.movementTimer);
        this.movementTimer = null;
      }
    };
  }

  private pushTicker(item: Omit<TickerItem, "id" | "timestamp">) {
    this.cache.ticker = [
      {
        id: `tk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        ...item,
      },
      ...this.cache.ticker,
    ].slice(0, 100);
  }

  private recordActivity(params: {
    activityType: string;
    entityType: string;
    entityId?: string | null;
    warehouseId?: string | null;
    previousData?: Record<string, unknown> | null;
    newData?: Record<string, unknown> | null;
  }) {
    const orgId = this.getOrgId();
    const userId = this.getUserId();
    if (!orgId || !userId) return;

    const item: ActivityLogItem = {
      id: generateUuid(),
      organization_id: orgId,
      user_id: userId,
      user_name: this.getUserName(),
      role: this.getRole(),
      warehouse_id: params.warehouseId ?? null,
      activity_type: params.activityType,
      entity_type: params.entityType,
      entity_id: params.entityId ?? null,
      previous_data: params.previousData ?? null,
      new_data: params.newData ?? null,
      created_at: new Date().toISOString(),
    };

    this.cache.activityLogs = [item, ...this.cache.activityLogs].slice(0, 300);
    this.markSelfMutation(item.id);
    this.broadcastDelta({ activityLog: item });
    this.enqueueOp({
      id: `act-${item.id}`,
      kind: "INSERT_ACTIVITY_LOG",
      entityKey: item.id,
      payload: item as unknown as Record<string, unknown>,
    });
  }

  private markSelfMutation(entityId: string) {
    this.selfMutationUntil.set(entityId, Date.now() + 9000);
  }

  isRecentSelfMutation(entityId?: string | null): boolean {
    if (!entityId) return false;
    const until = this.selfMutationUntil.get(entityId);
    if (!until) return false;
    if (Date.now() > until) {
      this.selfMutationUntil.delete(entityId);
      return false;
    }
    return true;
  }

  setRealtimeBroadcaster(fn: ((delta: Record<string, unknown>) => void) | null) {
    this.realtimeBroadcaster = fn;
  }

  private getTabBroadcastChannel(): BroadcastChannel | null {
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
    const orgId = this.getOrgId();
    if (!orgId) return null;
    if (this.localBroadcastChannel && this.lastBroadcastOrgId === orgId) {
      return this.localBroadcastChannel;
    }
    this.localBroadcastChannel?.close();
    this.lastBroadcastOrgId = orgId;
    this.localBroadcastChannel = new BroadcastChannel(`nocap_rt_${orgId}`);
    return this.localBroadcastChannel;
  }

  private broadcastDelta(delta: Record<string, unknown>) {
    const orgId = this.getOrgId();
    if (!orgId) return;
    const packet = {
      ...delta,
      orgId,
      senderId: this.clientInstanceId,
      sentAt: Date.now(),
    };
    try {
      this.realtimeBroadcaster?.(packet);
    } catch {
      // ignore socket send errors when offline
    }
    try {
      this.getTabBroadcastChannel()?.postMessage(packet);
    } catch {
      // ignore BroadcastChannel errors
    }
  }

  applyRealtimeDelta(raw: unknown) {
    if (!raw || typeof raw !== "object") return;
    const packet = raw as Record<string, unknown>;
    const orgId = this.getOrgId();
    if (!orgId || packet.orgId !== orgId) return;
    if (packet.senderId === this.clientInstanceId) return;

    this.ensureCacheLoaded();
    let changed = false;

    if (packet.location && typeof packet.location === "object") {
      const loc = packet.location as HubLocation;
      this.cache.locations = [loc, ...this.cache.locations.filter((l) => l.id !== loc.id)];
      changed = true;
    }

    if (packet.shipment && typeof packet.shipment === "object") {
      const incoming = packet.shipment as ExtendedShipment;
      const exists = this.cache.shipments.some((s) => s.id === incoming.id);
      this.cache.shipments = exists
        ? this.cache.shipments.map((s) => (s.id === incoming.id ? incoming : s))
        : [incoming, ...this.cache.shipments];
      changed = true;
    }

    if (packet.event && typeof packet.event === "object") {
      const ev = packet.event as ShipmentEvent;
      const list = this.cache.eventsByShipment[ev.shipment_id] ?? [];
      if (!list.some((x) => x.id === ev.id)) {
        this.cache.eventsByShipment[ev.shipment_id] = [...list, ev].sort(
          (a, b) => a.shipment_seq - b.shipment_seq
        );
      }
      changed = true;
    }

    if (Array.isArray(packet.events) && packet.shipment && typeof packet.shipment === "object") {
      const sid = (packet.shipment as ExtendedShipment).id;
      this.cache.eventsByShipment[sid] = packet.events as ShipmentEvent[];
      changed = true;
    }

    if (packet.alert && typeof packet.alert === "object") {
      const al = packet.alert as AlertItem;
      const exists = this.cache.alerts.some((a) => a.id === al.id);
      this.cache.alerts = exists
        ? this.cache.alerts.map((a) => (a.id === al.id ? al : a))
        : [al, ...this.cache.alerts];
      changed = true;
    }

    if (packet.inventoryRow && typeof packet.inventoryRow === "object") {
      const inv = packet.inventoryRow as RawInventoryRow;
      this.cache.inventoryRows = [
        inv,
        ...this.cache.inventoryRows.filter(
          (r) => !(r.location_id === inv.location_id && r.product_sku === inv.product_sku)
        ),
      ];
      changed = true;
    }

    if (typeof packet.tickerTitle === "string") {
      this.pushTicker({
        type: "shipment.updated",
        title: packet.tickerTitle,
        detail: typeof packet.tickerDetail === "string" ? packet.tickerDetail : "",
        severity: (packet.tickerSeverity as TickerItem["severity"]) ?? "info",
        shipment_id: (packet.shipment as ExtendedShipment | undefined)?.id,
      });
    }

    if (packet.member && typeof packet.member === "object") {
      const m = packet.member as OrganizationMember;
      const exists = this.cache.members.some((x) => x.id === m.id);
      this.cache.members = exists
        ? this.cache.members.map((x) => (x.id === m.id ? { ...x, ...m } : x))
        : [...this.cache.members, m];
      changed = true;
    }

    if (typeof packet.memberDeletedId === "string") {
      const removed = this.cache.members.find((m) => m.id === packet.memberDeletedId);
      this.cache.members = this.cache.members.filter((m) => m.id !== packet.memberDeletedId);
      if (removed) {
        this.cache.warehouseManagers = this.cache.warehouseManagers.filter(
          (wm) => wm.manager_user_id !== removed.user_id
        );
        this.cache.invitations = this.cache.invitations.filter(
          (inv) => inv.accepted_by !== removed.user_id
        );
      }
      changed = true;
    }

    if (packet.invitation && typeof packet.invitation === "object") {
      const inv = packet.invitation as InvitationItem;
      const exists = this.cache.invitations.some((x) => x.id === inv.id);
      this.cache.invitations = exists
        ? this.cache.invitations.map((x) => (x.id === inv.id ? inv : x))
        : [inv, ...this.cache.invitations];
      changed = true;
    }

    if (typeof packet.invitationDeletedId === "string") {
      this.cache.invitations = this.cache.invitations.filter((x) => x.id !== packet.invitationDeletedId);
      changed = true;
    }

    if (packet.warehouse && typeof packet.warehouse === "object") {
      const wh = packet.warehouse as Warehouse;
      this.cache.warehouses = [wh, ...this.cache.warehouses.filter((w) => w.id !== wh.id)].sort((a, b) =>
        a.code.localeCompare(b.code)
      );
      changed = true;
    }

    if (packet.sku && typeof packet.sku === "object") {
      const sku = packet.sku as SkuItem;
      this.cache.skus = [sku, ...this.cache.skus.filter((s) => s.id !== sku.id)].sort((a, b) =>
        a.sku_code.localeCompare(b.sku_code)
      );
      changed = true;
    }

    if (packet.warehouseManagers && typeof packet.warehouseManagers === "object") {
      const wmPkt = packet.warehouseManagers as {
        managerUserId?: string;
        rows?: WarehouseManagerAssignment[];
      };
      if (wmPkt.managerUserId && Array.isArray(wmPkt.rows)) {
        this.cache.warehouseManagers = [
          ...this.cache.warehouseManagers.filter((wm) => wm.manager_user_id !== wmPkt.managerUserId),
          ...wmPkt.rows,
        ];
        changed = true;
      }
    }

    if (packet.activityLog && typeof packet.activityLog === "object") {
      const act = packet.activityLog as ActivityLogItem;
      if (!this.cache.activityLogs.some((a) => a.id === act.id)) {
        this.cache.activityLogs = [act, ...this.cache.activityLogs].slice(0, 300);
        changed = true;
      }
    }

    if (packet.restockOrder && typeof packet.restockOrder === "object") {
      const ord = packet.restockOrder as RestockOrderSummary;
      const exists = this.cache.restockOrders.some((o) => o.id === ord.id);
      this.cache.restockOrders = exists
        ? this.cache.restockOrders.map((o) => (o.id === ord.id ? ord : o))
        : [ord, ...this.cache.restockOrders].slice(0, 50);
      changed = true;
    }

    if (packet.vehicle && typeof packet.vehicle === "object") {
      const veh = packet.vehicle as RawVehicleRow;
      const exists = this.cache.vehicles.some((v) => v.id === veh.id);
      this.cache.vehicles = exists
        ? this.cache.vehicles.map((v) => (v.id === veh.id ? veh : v))
        : [...this.cache.vehicles, veh];
      changed = true;
    }

    if (packet.rejection && typeof packet.rejection === "object") {
      const rej = packet.rejection as RejectedEvent;
      if (!this.cache.rejections.some((r) => r.id === rej.id)) {
        this.cache.rejections = [rej, ...this.cache.rejections].slice(0, 100);
        changed = true;
      }
    }

    if (changed) {
      this.cache.lastSyncedAt = new Date().toISOString();
      this.emit();
    }
  }

  applyPostgresChangeRow(
    table: string,
    eventType: string,
    newRow?: Record<string, unknown> | null,
    oldRow?: Record<string, unknown> | null
  ) {
    const orgId = this.getOrgId();
    if (!orgId) return;
    const row = newRow ?? oldRow;
    if (!row) return;
    if (typeof row.organization_id === "string" && row.organization_id !== orgId) return;

    const entityId =
      (row.shipment_id as string | undefined) ??
      (row.id as string | undefined) ??
      (row.location_id && row.product_sku ? `${row.location_id}::${row.product_sku}` : undefined);
    if (this.isRecentSelfMutation(entityId)) return;

    this.ensureCacheLoaded();
    const locMap = new Map(this.getLocationsPool().map((l) => [l.id, l]));
    const vehMap = new Map(this.cache.vehicles.map((v) => [v.id, v]));

    if (table === "locations" && newRow) {
      const loc = newRow as unknown as HubLocation;
      this.cache.locations = [loc, ...this.cache.locations.filter((l) => l.id !== loc.id)];
      this.emit();
      return;
    }

    if (table === "shipments") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.shipments = this.cache.shipments.filter((s) => s.id !== oldRow.id);
        this.emit();
        return;
      }
      if (newRow) {
        const raw = newRow as unknown as RawShipmentRow;
        if (!locMap.has(raw.destination_id) || !locMap.has(raw.origin_id)) {
          const missing = [raw.origin_id, raw.destination_id].filter((lid) => !locMap.has(lid));
          if (missing.length > 0 && typeof window !== "undefined") {
            void createClient()
              .from("locations")
              .select("id, code, name, kind, lat, lng")
              .in("id", missing)
              .then(({ data }) => {
                if (data && data.length > 0) {
                  const mergedLocs = new Map(this.cache.locations.map((l) => [l.id, l]));
                  for (const l of data as HubLocation[]) mergedLocs.set(l.id, l);
                  this.cache.locations = Array.from(mergedLocs.values());
                }
                const nextLocMap = new Map(this.getLocationsPool().map((l) => [l.id, l]));
                const mappedAsync = this.mapShipmentRow(
                  raw,
                  nextLocMap,
                  new Map(this.cache.vehicles.map((v) => [v.id, v]))
                );
                const existsAsync = this.cache.shipments.some((s) => s.id === mappedAsync.id);
                this.cache.shipments = existsAsync
                  ? this.cache.shipments.map((s) => (s.id === mappedAsync.id ? mappedAsync : s))
                  : [mappedAsync, ...this.cache.shipments];
                this.emit();
              });
          }
          return;
        }
        const mapped = this.mapShipmentRow(raw, locMap, vehMap);
        const exists = this.cache.shipments.some((s) => s.id === mapped.id);
        this.cache.shipments = exists
          ? this.cache.shipments.map((s) => (s.id === mapped.id ? mapped : s))
          : [mapped, ...this.cache.shipments];
        this.pushTicker({
          type: "shipment.updated",
          title: `${mapped.tracking_code} · ${(mapped.display_status ?? mapped.current_status ?? "").replace(/_/g, " ")}`,
          detail: mapped.last_telemetry_at ? `GPS ${mapped.current_lat?.toFixed(4)}, ${mapped.current_lng?.toFixed(4)}` : "Live status synced",
          severity: mapped.signal_lost || mapped.display_status === "DELAYED" ? "risk" : "healthy",
          shipment_id: mapped.id,
        });
        this.emit();
        return;
      }
    }

    if (table === "shipment_events" && newRow) {
      const ev = newRow as unknown as ShipmentEvent;
      const list = this.cache.eventsByShipment[ev.shipment_id] ?? [];
      if (!list.some((x) => x.id === ev.id)) {
        this.cache.eventsByShipment[ev.shipment_id] = [...list, ev].sort(
          (a, b) => a.shipment_seq - b.shipment_seq
        );
        this.emit();
      }
      return;
    }

    if (table === "alerts" && newRow) {
      const al = newRow as unknown as AlertItem;
      const exists = this.cache.alerts.some((a) => a.id === al.id);
      this.cache.alerts = exists
        ? this.cache.alerts.map((a) => (a.id === al.id ? al : a))
        : [al, ...this.cache.alerts];
      this.emit();
      return;
    }

    if (table === "inventory_levels" && newRow) {
      const inv = newRow as unknown as RawInventoryRow;
      this.cache.inventoryRows = [
        inv,
        ...this.cache.inventoryRows.filter(
          (r) => !(r.location_id === inv.location_id && r.product_sku === inv.product_sku)
        ),
      ];
      this.emit();
      return;
    }

    if (table === "activity_logs" && newRow) {
      const act = newRow as unknown as ActivityLogItem;
      if (!this.cache.activityLogs.some((a) => a.id === act.id)) {
        this.cache.activityLogs = [act, ...this.cache.activityLogs].slice(0, 300);
        this.emit();
      }
      return;
    }

    if (table === "organization_members") {
      if (eventType === "DELETE" && oldRow) {
        const deletedId = typeof oldRow.id === "string" ? oldRow.id : null;
        const deletedUserId = typeof oldRow.user_id === "string" ? oldRow.user_id : null;
        const existing = this.cache.members.find(
          (m) => (deletedId && m.id === deletedId) || (deletedUserId && m.user_id === deletedUserId)
        );
        const uid = deletedUserId ?? existing?.user_id ?? null;
        this.cache.members = this.cache.members.filter(
          (m) => !(deletedId && m.id === deletedId) && !(deletedUserId && m.user_id === deletedUserId)
        );
        if (uid) {
          this.cache.warehouseManagers = this.cache.warehouseManagers.filter(
            (wm) => wm.manager_user_id !== uid
          );
          this.cache.invitations = this.cache.invitations.filter((inv) => inv.accepted_by !== uid);
        }
        this.emit();
        return;
      }
      if (newRow) {
        const m = newRow as unknown as OrganizationMember;
        const existing = this.cache.members.find((x) => x.id === m.id);
        const prof = this.profilesById.get(m.user_id) ?? existing?.profile ?? null;
        const enriched: OrganizationMember = { ...m, profile: prof };
        this.cache.members = existing
          ? this.cache.members.map((x) => (x.id === m.id ? enriched : x))
          : [...this.cache.members, enriched];
        if (!prof && typeof window !== "undefined") {
          void createClient()
            .from("user_profiles")
            .select("id, full_name, email, avatar_url, custom_name_locked")
            .eq("id", m.user_id)
            .maybeSingle()
            .then(({ data }) => {
              if (!data) return;
              const p = data as {
                id: string;
                full_name: string;
                email: string;
                avatar_url?: string | null;
                custom_name_locked?: boolean;
              };
              this.profilesById.set(p.id, p);
              this.cache.members = this.cache.members.map((item) =>
                item.user_id === p.id ? { ...item, profile: p } : item
              );
              this.emit();
            });
        }
        this.emit();
        return;
      }
    }

    if (table === "user_profiles" && newRow) {
      const p = newRow as unknown as {
        id: string;
        full_name: string;
        email: string;
        avatar_url?: string | null;
        custom_name_locked?: boolean;
      };
      const belongsToOrg =
        this.cache.members.some((m) => m.user_id === p.id) || this.profilesById.has(p.id);
      if (!belongsToOrg) return;
      this.profilesById.set(p.id, p);
      this.cache.members = this.cache.members.map((m) =>
        m.user_id === p.id ? { ...m, profile: p } : m
      );
      this.emit();
      return;
    }

    if (table === "invitations") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.invitations = this.cache.invitations.filter((inv) => inv.id !== oldRow.id);
        this.emit();
        return;
      }
      if (newRow) {
        const inv = newRow as unknown as InvitationItem;
        const exists = this.cache.invitations.some((x) => x.id === inv.id);
        this.cache.invitations = exists
          ? this.cache.invitations.map((x) => (x.id === inv.id ? inv : x))
          : [inv, ...this.cache.invitations];
        this.emit();
        return;
      }
    }

    if (table === "warehouses") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.warehouses = this.cache.warehouses.filter((w) => w.id !== oldRow.id);
        this.emit();
        return;
      }
      if (newRow) {
        const wh = newRow as unknown as Warehouse;
        this.cache.warehouses = [
          wh,
          ...this.cache.warehouses.filter((w) => w.id !== wh.id),
        ].sort((a, b) => a.code.localeCompare(b.code));
        this.emit();
        return;
      }
    }

    if (table === "warehouse_managers") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.warehouseManagers = this.cache.warehouseManagers.filter(
          (wm) => wm.id !== oldRow.id
        );
        this.emit();
        return;
      }
      if (newRow) {
        const wm = newRow as unknown as WarehouseManagerAssignment;
        const exists = this.cache.warehouseManagers.some((x) => x.id === wm.id);
        this.cache.warehouseManagers = exists
          ? this.cache.warehouseManagers.map((x) => (x.id === wm.id ? wm : x))
          : [...this.cache.warehouseManagers, wm];
        this.emit();
        return;
      }
    }

    if (table === "skus") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.skus = this.cache.skus.filter((s) => s.id !== oldRow.id);
        this.emit();
        return;
      }
      if (newRow) {
        const sku = newRow as unknown as SkuItem;
        this.cache.skus = [sku, ...this.cache.skus.filter((s) => s.id !== sku.id)].sort((a, b) =>
          a.sku_code.localeCompare(b.sku_code)
        );
        this.emit();
        return;
      }
    }

    if (table === "warehouse_inventory" && newRow) {
      const whId = typeof newRow.warehouse_id === "string" ? newRow.warehouse_id : null;
      const skuId = typeof newRow.sku_id === "string" ? newRow.sku_id : null;
      if (!whId || !skuId) return;
      const wh = this.cache.warehouses.find((w) => w.id === whId);
      const skuObj = this.cache.skus.find((s) => s.id === skuId);
      const locId = wh?.legacy_location_id;
      if (!locId || !skuObj) return;
      const existing = this.cache.inventoryRows.find(
        (r) =>
          (r.warehouse_id === whId && r.sku_id === skuId) ||
          (r.location_id === locId && r.product_sku === skuObj.sku_code)
      );
      if (existing) {
        const updated: RawInventoryRow = {
          ...existing,
          on_hand_cases:
            typeof newRow.quantity === "number" ? newRow.quantity : existing.on_hand_cases,
          reserved_cases:
            typeof newRow.reserved_quantity === "number"
              ? newRow.reserved_quantity
              : existing.reserved_cases,
          daily_demand_cases:
            typeof newRow.daily_demand_cases === "number"
              ? newRow.daily_demand_cases
              : existing.daily_demand_cases,
          lead_time_hours:
            typeof newRow.lead_time_hours === "number"
              ? newRow.lead_time_hours
              : existing.lead_time_hours,
          safety_stock_cases:
            typeof newRow.safety_stock_cases === "number"
              ? newRow.safety_stock_cases
              : existing.safety_stock_cases,
          target_stock_cases:
            typeof newRow.target_capacity === "number"
              ? newRow.target_capacity
              : existing.target_stock_cases,
          updated_at:
            typeof newRow.updated_at === "string" ? newRow.updated_at : new Date().toISOString(),
        };
        this.cache.inventoryRows = [
          updated,
          ...this.cache.inventoryRows.filter(
            (r) => !(r.location_id === updated.location_id && r.product_sku === updated.product_sku)
          ),
        ];
        this.emit();
      }
      return;
    }

    if (table === "organization_settings" && newRow && this.saasContext) {
      this.saasContext = {
        ...this.saasContext,
        settings: newRow as unknown as OrganizationSettings,
      };
      this.emit(false);
      return;
    }

    if (table === "restock_orders" && newRow) {
      const ord = newRow as unknown as RestockOrderSummary;
      const exists = this.cache.restockOrders.some((o) => o.id === ord.id);
      this.cache.restockOrders = exists
        ? this.cache.restockOrders.map((o) => (o.id === ord.id ? ord : o))
        : [ord, ...this.cache.restockOrders].slice(0, 50);
      this.emit();
      return;
    }

    if (table === "vehicles") {
      if (eventType === "DELETE" && oldRow?.id) {
        this.cache.vehicles = this.cache.vehicles.filter((v) => v.id !== oldRow.id);
        this.emit();
        return;
      }
      if (newRow) {
        const veh = newRow as unknown as RawVehicleRow;
        const exists = this.cache.vehicles.some((v) => v.id === veh.id);
        this.cache.vehicles = exists
          ? this.cache.vehicles.map((v) => (v.id === veh.id ? veh : v))
          : [...this.cache.vehicles, veh];
        this.emit();
        return;
      }
    }

    if (table === "rejected_events" && newRow) {
      const rej = newRow as unknown as RejectedEvent;
      if (!this.cache.rejections.some((r) => r.id === rej.id)) {
        this.cache.rejections = [rej, ...this.cache.rejections].slice(0, 100);
        this.emit();
      }
    }
  }

  private enqueueOp(op: SyncOp, immediate = false) {
    if (op.kind === "UPDATE_SHIPMENT_PATCH") {
      const existingIdx = this.cache.pendingOps.findIndex(
        (x) => x.kind === "UPDATE_SHIPMENT_PATCH" && x.shipmentId === op.shipmentId
      );
      if (existingIdx >= 0) {
        const prev = this.cache.pendingOps[existingIdx] as Extract<SyncOp, { kind: "UPDATE_SHIPMENT_PATCH" }>;
        this.cache.pendingOps[existingIdx] = {
          ...prev,
          patch: { ...prev.patch, ...op.patch },
        };
        this.emit();
        this.scheduleFlush(immediate ? 10 : 450);
        return;
      }
    } else if (op.kind === "UPSERT_INVENTORY" || op.kind === "UPSERT_ALERT" || op.kind === "VEHICLE_SIGNAL") {
      const existingIdx = this.cache.pendingOps.findIndex(
        (x) => x.kind === op.kind && x.entityKey === op.entityKey
      );
      if (existingIdx >= 0) {
        this.cache.pendingOps[existingIdx] = op;
        this.emit();
        this.scheduleFlush(immediate ? 10 : 350);
        return;
      }
    }

    this.cache.pendingOps.push(op);
    this.emit();
    this.scheduleFlush(immediate ? 10 : 15);
  }

  private scheduleFlush(delayMs = 15) {
    if (typeof window === "undefined") return;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    const waitMs = Math.max(delayMs, this.nextRetryAtMs - Date.now());
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPendingQueue();
    }, Math.max(10, waitMs));
  }

  async flushNow(): Promise<CacheSyncHealth> {
    this.nextRetryAtMs = 0;
    await this.flushPendingQueue();
    return this.getSyncHealth();
  }

  private async flushPendingQueue() {
    if (typeof window === "undefined" || this.isFlushing || this.cache.pendingOps.length === 0) return;
    if (!this.getOrgId()) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.emit();
      return;
    }
    if (Date.now() < this.nextRetryAtMs) {
      this.scheduleFlush(this.nextRetryAtMs - Date.now());
      return;
    }

    this.isFlushing = true;
    this.emit();

    const sb = createClient();
    try {
      while (this.cache.pendingOps.length > 0) {
        if (typeof navigator !== "undefined" && !navigator.onLine) break;
        const op = this.cache.pendingOps[0];
        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
        let err: { code?: string; message?: string } | null = null;

        if (op.kind === "UPSERT_LOCATION") {
          this.markSelfMutation(op.entityKey);
          const res = await sb.from("locations").upsert(op.payload, { onConflict: "id" });
          err = res.error;
        } else if (op.kind === "UPSERT_SHIPMENT") {
          this.markSelfMutation(op.entityKey);
          const payload = { ...op.payload };
          const validVehIds = new Set(this.cache.vehicles.map((v) => v.id));
          if (typeof payload.vehicle_id === "string" && !validVehIds.has(payload.vehicle_id)) {
            payload.vehicle_id = null;
            op.payload = payload;
          }
          let res = await sb.from("shipments").upsert(payload, { onConflict: "id" });
          if (res.error?.code === "23503" && res.error.message?.includes("shipments_vehicle_id_fkey")) {
            const retryPayload = { ...payload, vehicle_id: null };
            op.payload = retryPayload;
            res = await sb.from("shipments").upsert(retryPayload, { onConflict: "id" });
          }
          err = res.error;
        } else if (op.kind === "UPDATE_SHIPMENT_PATCH") {
          this.markSelfMutation(op.shipmentId);
          const res = await sb.from("shipments").update(op.patch).eq("id", op.shipmentId);
          err = res.error;
        } else if (op.kind === "INSERT_EVENTS_BATCH") {
          this.markSelfMutation(op.entityKey);
          const res = await sb
            .from("shipment_events")
            .upsert(op.rows, { onConflict: "shipment_id,idempotency_key", ignoreDuplicates: true });
          err = res.error;
        } else if (op.kind === "UPSERT_INVENTORY") {
          this.markSelfMutation(op.entityKey);
          const res = await sb
            .from("inventory_levels")
            .upsert(op.payload, { onConflict: "location_id,product_sku" });
          err = res.error;
          if (!err && op.whPayload) {
            const whRes = await sb
              .from("warehouse_inventory")
              .upsert(op.whPayload, { onConflict: "warehouse_id,sku_id" });
            if (whRes.error) err = whRes.error;
          }
        } else if (op.kind === "INSERT_RESTOCK_ORDER") {
          this.markSelfMutation(op.entityKey);
          const res = await sb.from("restock_orders").upsert(op.payload, { onConflict: "id" });
          err = res.error;
        } else if (op.kind === "UPSERT_ALERT") {
          this.markSelfMutation(op.alertId);
          const res = await sb.from("alerts").upsert(op.payload, { onConflict: "id" });
          err = res.error;
        } else if (op.kind === "INSERT_REJECTED") {
          const res = await sb.from("rejected_events").upsert(op.payload, { onConflict: "id" });
          err = res.error;
        } else if (op.kind === "INSERT_ACTIVITY_LOG") {
          this.markSelfMutation(op.entityKey);
          const res = await sb.from("activity_logs").upsert(op.payload, { onConflict: "id" });
          err = res.error;
        } else if (op.kind === "VEHICLE_SIGNAL") {
          const res = await sb
            .from("vehicles")
            .update({ dead_zone_active: op.deadZone })
            .eq("id", op.vehicleId);
          err = res.error;
        } else if (op.kind === "RESET_ALL") {
          const orgId = this.getOrgId();
          if (orgId) {
            await Promise.all([
              sb.from("restock_orders").delete().eq("organization_id", orgId),
              sb.from("alerts").delete().eq("organization_id", orgId),
              sb.from("rejected_events").delete().eq("organization_id", orgId),
              sb.from("inventory_levels").delete().eq("organization_id", orgId),
              sb.from("warehouse_inventory").delete().eq("organization_id", orgId),
              sb.from("shipments").delete().eq("organization_id", orgId),
            ]);
          }
        }

        const elapsed = Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
        this.lastDbLatencyMs = elapsed;

        if (err) {
          if (isMissingSchemaError(err)) {
            this.schemaStatus = {
              ready: false,
              checkedAt: new Date().toISOString(),
              error: err.message,
            };
          }
          if (isPermanentPostgresError(err)) {
            // Drop poisoned permanent-failure op so it never deadlocks the write-behind queue
            this.lastError = err.message ?? "Rejected by database policy/constraint";
            this.cache.pendingOps.shift();
            this.consecutiveFailures = 0;
            this.nextRetryAtMs = 0;
            this.persistCache();
            this.emit();
            continue;
          }
          this.lastError = err.message ?? "Supabase sync error";
          this.consecutiveFailures += 1;
          const backoffSec = Math.min(45, Math.pow(2, this.consecutiveFailures) * 1.5);
          this.nextRetryAtMs = Date.now() + backoffSec * 1000;
          break;
        }

        this.schemaStatus = { ready: true, checkedAt: new Date().toISOString() };
        this.consecutiveFailures = 0;
        this.lastError = null;
        this.cache.pendingOps.shift();
        this.cache.lastSyncedAt = new Date().toISOString();
        this.persistCache();

        if (elapsed > 1200 && this.cache.pendingOps.length > 0) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : "Network unreachable";
      this.consecutiveFailures += 1;
      const backoffSec = Math.min(45, Math.pow(2, this.consecutiveFailures) * 1.5);
      this.nextRetryAtMs = Date.now() + backoffSec * 1000;
    } finally {
      this.isFlushing = false;
      this.emit();
      if (this.cache.pendingOps.length > 0 && typeof navigator !== "undefined" && navigator.onLine) {
        this.scheduleFlush(Math.max(1500, this.nextRetryAtMs - Date.now()));
      }
    }
  }

  private ensureMovementLoop() {
    // Disabled: system runs on real-time role actions & real driver GPS telemetry (no background simulation).
  }

  private stepLivePositions() {
    // Disabled in real-time mode; positions advance strictly via live driver GPS fixes.
  }

  private appendStatusMilestoneEvent(
    s: ExtendedShipment,
    eventType: EventType,
    note: string,
    progressPct: number
  ) {
    const occurredAt = new Date().toISOString();
    const seq = s.last_shipment_seq + 1;
    const prevHash = s.last_event_hash ?? "GENESIS";
    const payload = { note, progress_pct: progressPct };
    const eventHash = computeEventHashSync(
      prevHash,
      s.id,
      seq,
      eventType,
      occurredAt,
      s.current_lat,
      s.current_lng,
      payload
    );
    const ev: ShipmentEvent = {
      id: generateUuid(),
      seq,
      shipment_id: s.id,
      shipment_seq: seq,
      event_type: eventType,
      channel: "GPS_TELEMETRY",
      occurred_at: occurredAt,
      recorded_at: occurredAt,
      lat: s.current_lat,
      lng: s.current_lng,
      location_name: s.current_status === "DELIVERED" ? s.destination_name : s.corridor_label,
      status_after: s.current_status,
      is_late: false,
      source: s.data_source,
      actor_label: "Route Monitor",
      idempotency_key: `milestone-${s.id}-${seq}`,
      payload,
      prev_hash: prevHash,
      event_hash: eventHash,
    };

    s.last_shipment_seq = seq;
    s.last_event_hash = eventHash;
    s.last_event_at = occurredAt;

    const arr = this.cache.eventsByShipment[s.id] ?? [];
    this.cache.eventsByShipment[s.id] = [...arr, ev];
    this.pushTicker({
      type: "shipment.updated",
      title: `${s.tracking_code} · ${eventType.replace(/_/g, " ")}`,
      detail: note,
      severity: eventType === "DELIVERED" ? "healthy" : "info",
      shipment_id: s.id,
    });
    this.enqueueOp({
      id: `ev-${ev.id}`,
      kind: "INSERT_EVENTS_BATCH",
      entityKey: s.id,
      rows: [
        {
          id: ev.id,
          organization_id: this.getOrgId(),
          shipment_id: ev.shipment_id,
          shipment_seq: ev.shipment_seq,
          event_type: ev.event_type,
          channel: ev.channel,
          occurred_at: ev.occurred_at,
          lat: ev.lat,
          lng: ev.lng,
          location_name: ev.location_name,
          status_after: ev.status_after,
          is_late: ev.is_late,
          source: ev.source,
          actor_label: ev.actor_label,
          idempotency_key: ev.idempotency_key,
          payload: ev.payload,
          prev_hash: ev.prev_hash,
          event_hash: ev.event_hash,
        },
      ],
    });
  }

  async bootstrap(force = false): Promise<SupplyChainSnapshot> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    if (!orgId) {
      return this.getSnapshot();
    }

    const lastHydratedMs = this.cache.lastHydratedAt ? new Date(this.cache.lastHydratedAt).getTime() : 0;
    if (!force && this.sessionHydrated && Date.now() - lastHydratedMs < HYDRATE_COOLDOWN_MS) {
      return this.getSnapshot();
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return this.getSnapshot();
    }
    if (this.hydratePromise) {
      await this.hydratePromise;
      return this.getSnapshot();
    }

    const wasTeamLoaded = this.teamLoaded;
    const wasActivityLoaded = this.activityLoaded;
    const wasExtrasLoaded = this.extrasLoaded;
    if (force) {
      this.teamLoaded = false;
      this.activityLoaded = false;
      this.extrasLoaded = false;
    }

    this.hydratePromise = (async () => {
      try {
        const sb = createClient();
        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

        // Fast Core Bootstrap: 7 critical queries only (non-blocking).
        // Team/Invitations, Activity Logs, Events, and Extras load lazily per route.
        const [whRes, skuRes, locRes, vehRes, shipRes, invRes, alertRes] = await Promise.all([
          sb.from("warehouses").select("*").eq("organization_id", orgId).order("code"),
          sb.rpc("get_scoped_skus", { p_org_id: orgId }),
          sb.from("locations").select("id, code, name, kind, lat, lng").order("code"),
          sb.from("vehicles").select("*").eq("organization_id", orgId).order("truck_code"),
          sb
            .from("shipments")
            .select("*")
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false })
            .limit(120),
          sb
            .from("inventory_levels")
            .select("*")
            .eq("organization_id", orgId)
            .order("updated_at", { ascending: false }),
          sb.from("alerts").select("*").eq("organization_id", orgId).order("opened_at", { ascending: false }),
        ]);

        this.lastDbLatencyMs = Math.round(
          (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0
        );

        if (shipRes.error) {
          if (isMissingSchemaError(shipRes.error)) {
            this.schemaStatus = {
              ready: false,
              checkedAt: new Date().toISOString(),
              error: shipRes.error.message,
            };
          }
          this.lastError = shipRes.error.message;
          return;
        }

        this.schemaStatus = { ready: true, checkedAt: new Date().toISOString() };
        this.lastError = null;

        if (!whRes.error && whRes.data) {
          this.cache.warehouses = whRes.data as Warehouse[];
        }
        if (!skuRes.error && skuRes.data) {
          this.cache.skus = skuRes.data as SkuItem[];
        } else if (skuRes.error) {
          const fallbackSkus = await sb
            .from("skus")
            .select("id, organization_id, sku_code, name, category, unit, description, case_weight_kg, active")
            .eq("organization_id", orgId)
            .order("sku_code");
          if (!fallbackSkus.error && fallbackSkus.data) {
            this.cache.skus = fallbackSkus.data as SkuItem[];
          }
        }

        if (locRes.data && locRes.data.length > 0) {
          const pendingLocIds = new Set(
            this.cache.pendingOps.filter((o) => o.kind === "UPSERT_LOCATION").map((o) => o.entityKey)
          );
          const remoteLocs = locRes.data as HubLocation[];
          const localOnly = this.cache.locations.filter((l) => pendingLocIds.has(l.id));
          const merged = new Map(remoteLocs.map((l) => [l.id, l]));
          for (const l of localOnly) merged.set(l.id, l);
          this.cache.locations = Array.from(merged.values());
        }

        if (!vehRes.error && vehRes.data) {
          this.cache.vehicles = vehRes.data as RawVehicleRow[];
        }

        const locMap = new Map(this.getLocationsPool().map((l) => [l.id, l]));
        const vehMap = new Map(this.cache.vehicles.map((v) => [v.id, v]));

        const pendingShipmentIds = new Set(
          this.cache.pendingOps
            .filter((o) => o.kind === "UPSERT_SHIPMENT" || o.kind === "UPDATE_SHIPMENT_PATCH")
            .map((o) => o.entityKey)
        );
        const remoteShipments = ((shipRes.data ?? []) as RawShipmentRow[]).map((r) =>
          this.mapShipmentRow(r, locMap, vehMap)
        );
        const mergedShipments = new Map<string, ExtendedShipment>();
        for (const s of remoteShipments) mergedShipments.set(s.id, s);
        for (const localS of this.cache.shipments) {
          if (pendingShipmentIds.has(localS.id)) mergedShipments.set(localS.id, localS);
        }
        this.cache.shipments = Array.from(mergedShipments.values());

        if (!invRes.error && invRes.data) {
          const pendingInvKeys = new Set(
            this.cache.pendingOps.filter((o) => o.kind === "UPSERT_INVENTORY").map((o) => o.entityKey)
          );
          const mergedInv = new Map<string, RawInventoryRow>();
          for (const r of invRes.data as RawInventoryRow[]) {
            mergedInv.set(`${r.location_id}::${r.product_sku}`, r);
          }
          for (const localRow of this.cache.inventoryRows) {
            const k = `${localRow.location_id}::${localRow.product_sku}`;
            if (pendingInvKeys.has(k)) mergedInv.set(k, localRow);
          }
          this.cache.inventoryRows = Array.from(mergedInv.values());
        }

        if (!alertRes.error && alertRes.data) {
          const pendingAlertIds = new Set(
            this.cache.pendingOps.filter((o) => o.kind === "UPSERT_ALERT").map((o) => o.entityKey)
          );
          const mergedAlerts = new Map<string, AlertItem>();
          for (const a of alertRes.data as AlertItem[]) mergedAlerts.set(a.id, a);
          for (const localA of this.cache.alerts) {
            if (pendingAlertIds.has(localA.id) || this.isRecentSelfMutation(localA.id)) {
              mergedAlerts.set(localA.id, localA);
            }
          }
          this.cache.alerts = Array.from(mergedAlerts.values());
        }

        if (this.cache.ticker.length === 0 && this.cache.shipments.length > 0) {
          this.cache.ticker = this.cache.shipments.slice(0, 15).map(
            (s): TickerItem => ({
              id: `tick-${s.id}`,
              type: "shipment.updated",
              timestamp: s.last_event_at ?? new Date().toISOString(),
              title: `${s.tracking_code} · ${(s.display_status ?? s.current_status ?? "").replace(/_/g, " ")}`,
              detail: `${s.origin_code} → ${s.destination_code}`,
              severity: s.signal_lost || s.display_status === "DELAYED" ? "risk" : "healthy",
              shipment_id: s.id,
            })
          );
        }

        this.cache.lastHydratedAt = new Date().toISOString();
        this.sessionHydrated = true;
        this.emit();

        if (this.cache.pendingOps.length > 0) {
          void this.flushPendingQueue();
        }
        if (force) {
          if (wasTeamLoaded) void this.ensureTeamLoaded(true);
          if (wasActivityLoaded) void this.ensureActivityLoaded(150, 0, true);
          if (wasExtrasLoaded) void this.ensureExtrasLoaded(true);
        }
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : "Failed to load tenant data";
        this.emit();
      } finally {
        this.hydratePromise = null;
      }
    })();

    await this.hydratePromise;
    return this.getSnapshot();
  }

  async ensureTeamLoaded(force = false): Promise<void> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    if (!orgId) return;
    if (!force && this.teamLoaded) return;
    if (this.teamPromise && !force) {
      await this.teamPromise;
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    this.teamPromise = (async () => {
      try {
        const sb = createClient();
        const isOwner = this.getRole() === "OWNER";
        const [memRes, profRes, wmRes, invitRes] = await Promise.all([
          sb.from("organization_members").select("*").eq("organization_id", orgId),
          sb.from("user_profiles").select("id, full_name, email, avatar_url, custom_name_locked"),
          sb.from("warehouse_managers").select("*").eq("organization_id", orgId),
          isOwner
            ? sb
                .from("invitations")
                .select("*")
                .eq("organization_id", orgId)
                .order("created_at", { ascending: false })
            : Promise.resolve({ data: null, error: null }),
        ]);

        if (!profRes.error && profRes.data) {
          for (const p of profRes.data as {
            id: string;
            full_name: string;
            email: string;
            avatar_url?: string | null;
            custom_name_locked?: boolean;
          }[]) {
            this.profilesById.set(p.id, p);
          }
        }

        if (!memRes.error && memRes.data) {
          const merged = new Map<string, OrganizationMember>();
          for (const m of memRes.data as OrganizationMember[]) {
            merged.set(m.id, {
              ...m,
              profile: this.profilesById.get(m.user_id) ?? null,
            });
          }
          for (const localM of this.cache.members) {
            if (this.isRecentSelfMutation(localM.id)) {
              merged.set(localM.id, localM);
            }
          }
          this.cache.members = Array.from(merged.values());
        }

        if (!wmRes.error && wmRes.data) {
          this.cache.warehouseManagers = wmRes.data as WarehouseManagerAssignment[];
        }

        if (isOwner && !invitRes.error && invitRes.data) {
          const mergedInv = new Map<string, InvitationItem>();
          for (const inv of invitRes.data as InvitationItem[]) {
            mergedInv.set(inv.id, inv);
          }
          for (const localInv of this.cache.invitations) {
            if (this.isRecentSelfMutation(localInv.id)) {
              mergedInv.set(localInv.id, localInv);
            }
          }
          this.cache.invitations = Array.from(mergedInv.values()).sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
        }

        this.teamLoaded = true;
        this.emit();
      } finally {
        this.teamPromise = null;
      }
    })();

    await this.teamPromise;
  }

  async ensureActivityLoaded(limit = 150, offset = 0, force = false): Promise<void> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    if (!orgId) return;
    if (!force && offset === 0 && this.activityLoaded) return;
    if (this.activityPromise && offset === 0 && !force) {
      await this.activityPromise;
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    this.activityPromise = (async () => {
      try {
        const sb = createClient();
        const { data, error } = await sb
          .from("activity_logs")
          .select("*")
          .eq("organization_id", orgId)
          .order("created_at", { ascending: false })
          .range(offset, offset + limit - 1);

        if (!error && data) {
          const pendingActIds = new Set(
            this.cache.pendingOps.filter((o) => o.kind === "INSERT_ACTIVITY_LOG").map((o) => o.entityKey)
          );
          const mapAct = new Map<string, ActivityLogItem>();
          for (const existing of this.cache.activityLogs) {
            if (offset > 0 || pendingActIds.has(existing.id) || this.isRecentSelfMutation(existing.id)) {
              mapAct.set(existing.id, existing);
            }
          }
          for (const row of data as ActivityLogItem[]) {
            mapAct.set(row.id, row);
          }
          this.cache.activityLogs = Array.from(mapAct.values())
            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
            .slice(0, 300);
          if (offset === 0) this.activityLoaded = true;
          this.emit();
        }
      } finally {
        this.activityPromise = null;
      }
    })();

    await this.activityPromise;
  }

  async ensureExtrasLoaded(force = false): Promise<void> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    if (!orgId) return;
    if (!force && this.extrasLoaded) return;
    if (this.extrasPromise && !force) {
      await this.extrasPromise;
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    this.extrasPromise = (async () => {
      try {
        const sb = createClient();
        const [ordRes, rejRes] = await Promise.all([
          sb
            .from("restock_orders")
            .select("*")
            .eq("organization_id", orgId)
            .order("created_at", { ascending: false })
            .limit(20),
          sb
            .from("rejected_events")
            .select("*")
            .eq("organization_id", orgId)
            .order("received_at", { ascending: false })
            .limit(50),
        ]);

        if (!ordRes.error && ordRes.data) {
          this.cache.restockOrders = ordRes.data as RestockOrderSummary[];
        }
        if (!rejRes.error && rejRes.data) {
          this.cache.rejections = rejRes.data as RejectedEvent[];
        }
        this.extrasLoaded = true;
        this.emit();
      } finally {
        this.extrasPromise = null;
      }
    })();

    await this.extrasPromise;
  }

  getLastSchemaStatus(): SupabaseSchemaStatus {
    return this.schemaStatus;
  }

  async checkSchemaStatus(): Promise<SupabaseSchemaStatus> {
    await this.bootstrap(true);
    return this.schemaStatus;
  }

  async getLocations(): Promise<HubLocation[]> {
    this.ensureCacheLoaded();
    return this.getLocationsPool();
  }

  async addLocation(input: Omit<HubLocation, "id"> & { capacity_cases?: number }): Promise<HubLocation> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    const id = `loc-${input.code.toLowerCase().replace(/[^a-z0-9]/g, "")}-${Date.now().toString(36)}`;
    const loc: HubLocation = {
      id,
      code: input.code.toUpperCase(),
      name: input.name.trim(),
      kind: input.kind,
      lat: input.lat,
      lng: input.lng,
    };
    this.cache.locations = [...this.cache.locations, loc];
    this.enqueueOp({
      id: `loc-${id}`,
      kind: "UPSERT_LOCATION",
      entityKey: id,
      payload: { ...loc, organization_id: orgId, capacity_cases: input.capacity_cases ?? 3500 },
    });
    return loc;
  }

  async getShipments(params?: {
    q?: string;
    status?: string;
    display_status?: string;
    health?: string;
    priority?: string;
    source?: string;
  }): Promise<Shipment[]> {
    await this.bootstrap(false);
    let items = [...this.cache.shipments];
    if (params?.q) {
      const q = params.q.toLowerCase();
      items = items.filter(
        (s) =>
          s.tracking_code.toLowerCase().includes(q) ||
          s.product_sku.toLowerCase().includes(q) ||
          s.origin_code.toLowerCase().includes(q) ||
          s.destination_code.toLowerCase().includes(q) ||
          (s.truck_code ?? "").toLowerCase().includes(q)
      );
    }
    if (params?.status) items = items.filter((s) => s.current_status === params.status);
    if (params?.display_status) items = items.filter((s) => s.display_status === params.display_status);
    if (params?.health) items = items.filter((s) => s.health_band === params.health);
    if (params?.priority) items = items.filter((s) => s.priority === params.priority);
    if (params?.source) items = items.filter((s) => s.data_source === params.source);
    return items;
  }

  async getShipment(id: string): Promise<Shipment> {
    await this.bootstrap(false);
    const found = this.cache.shipments.find((s) => s.id === id);
    if (found) return found;
    const sb = createClient();
    const { data, error } = await sb.from("shipments").select("*").eq("id", id).single();
    if (error || !data) throw new Error(error?.message ?? "Shipment not found");
    const locMap = new Map(this.getLocationsPool().map((l) => [l.id, l]));
    const vehMap = new Map(this.cache.vehicles.map((v) => [v.id, v]));
    const mapped = this.mapShipmentRow(data as RawShipmentRow, locMap, vehMap);
    this.cache.shipments = [mapped, ...this.cache.shipments.filter((s) => s.id !== mapped.id)];
    this.emit();
    return mapped;
  }

  async getShipmentEvents(id: string): Promise<ShipmentEvent[]> {
    await this.bootstrap(false);
    const cached = this.cache.eventsByShipment[id];
    if (cached && cached.length > 0) return cached;
    const sb = createClient();
    const { data, error } = await sb
      .from("shipment_events")
      .select("*")
      .eq("shipment_id", id)
      .order("shipment_seq", { ascending: true });
    if (error) return cached ?? [];
    const list = (data ?? []) as ShipmentEvent[];
    this.cache.eventsByShipment[id] = list;
    this.emit();
    return list;
  }

  async createShipment(
    input: CreateShipmentInput & { driver_user_id?: string | null },
    actor: User
  ): Promise<Shipment> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    let pool = this.getLocationsPool();
    let locMap = new Map(pool.map((l) => [l.id, l]));
    const vehMap = new Map(this.cache.vehicles.map((v) => [v.id, v]));
    const orig = locMap.get(input.origin_id) ?? pool[0] ?? HUB_LOCATIONS[0];

    let resolvedDestId = input.destination_id;
    if (!resolvedDestId && input.custom_destination) {
      const cd = input.custom_destination;
      const nearby = pool.find((l) => haversineKm(l.lat, l.lng, cd.lat, cd.lng) < 0.15);
      if (nearby) {
        resolvedDestId = nearby.id;
      } else {
        const prefix = cd.name
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .slice(0, 4) || "DEST";
        const suffix = Math.floor(10 + Math.random() * 89);
        const createdDest = await this.addLocation({
          code: (cd.code ?? `${prefix}${suffix}`).toUpperCase().slice(0, 12),
          name: cd.name.trim(),
          kind: "BRANCH",
          lat: cd.lat,
          lng: cd.lng,
          capacity_cases: 500,
        });
        resolvedDestId = createdDest.id;
        pool = this.getLocationsPool();
        locMap = new Map(pool.map((l) => [l.id, l]));
      }
    }

    const dest =
      (resolvedDestId ? locMap.get(resolvedDestId) : undefined) ??
      pool.find((l) => l.id !== orig.id) ??
      pool[1] ??
      HUB_LOCATIONS[1];
    if (orig.id === dest.id) {
      throw new Error("Origin and destination locations must be different");
    }

    const origWh = this.getWarehouseForLocation(orig.id);
    const destWh = this.getWarehouseForLocation(dest.id);
    const skuObj = this.cache.skus.find((s) => s.sku_code === input.product_sku);

    const baked = buildRouteForHubs(orig, dest);
    const initialStatus: ShipmentStatus = "ORDER_PLACED";
    const pct = 0;
    const progressKm = 0;
    const pos = {
      lat: orig.lat,
      lng: orig.lng,
      heading_deg: bearingDeg(orig.lat, orig.lng, dest.lat, dest.lng),
    };

    const busyVehicleIds = new Set(
      this.cache.shipments
        .filter((s) => s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED")
        .map((s) => s.vehicle_id)
        .filter(Boolean)
    );
    const chosenVehicle =
      (input.vehicle_id ? vehMap.get(input.vehicle_id) : undefined) ??
      this.cache.vehicles.find((v) => !busyVehicleIds.has(v.id)) ??
      this.cache.vehicles[0];

    const shipmentId = generateUuid();
    const trackingCode = `NC-${orig.code}-${Math.floor(1000 + Math.random() * 8999)}`;
    const promisedHours = Math.max(1, input.promised_in_hours || PRIORITY_SLA_HOURS[input.priority]);
    const promisedAt = new Date(Date.now() + promisedHours * 3600_000).toISOString();
    const weightKg = Number(
      (input.weight_kg || input.quantity_cases * this.getSkuWeight(input.product_sku)).toFixed(1)
    );
    const carbonKg = Number(((weightKg / 1000) * baked.distance_km * 0.088).toFixed(2));
    const isMoving = false;
    const nowIso = new Date().toISOString();

    const h = computeHealth({
      status: initialStatus,
      priority: input.priority,
      promisedAt,
      plannedDistanceKm: baked.distance_km,
      progressKm,
      signalLost: false,
      exceptionType: null,
    });

    const stageEvents: { type: EventType; statusAfter: ShipmentStatus; note: string; atKm: number }[] = [
      {
        type: "ORDER_PLACED",
        statusAfter: "ORDER_PLACED",
        note: input.note || `Logged in Control Tower (${input.quantity_cases} units ${input.product_sku})`,
        atKm: 0,
      },
    ];

    let prevHash = "GENESIS";
    let seq = 0;
    const createdEvents: ShipmentEvent[] = [];
    for (const se of stageEvents) {
      seq += 1;
      const ep = positionAlongRoute(baked.points, se.atKm);
      const payload = { note: se.note, progress_pct: pct };
      const eventHash = computeEventHashSync(prevHash, shipmentId, seq, se.type, nowIso, ep.lat, ep.lng, payload);
      createdEvents.push({
        id: generateUuid(),
        seq,
        shipment_id: shipmentId,
        shipment_seq: seq,
        event_type: se.type,
        channel: "OPERATOR",
        occurred_at: nowIso,
        recorded_at: nowIso,
        lat: ep.lat,
        lng: ep.lng,
        location_name: orig.name,
        status_after: se.statusAfter,
        is_late: false,
        source: input.data_source ?? "MANUAL",
        actor_label: actor.full_name,
        idempotency_key: `init-${shipmentId}-${seq}`,
        payload,
        prev_hash: prevHash,
        event_hash: eventHash,
      });
      prevHash = eventHash;
    }

    const rawRow: RawShipmentRow = {
      id: shipmentId,
      organization_id: orgId,
      origin_warehouse_id: origWh?.id ?? null,
      destination_warehouse_id: destWh?.id ?? null,
      sku_id: skuObj?.id ?? null,
      driver_user_id: input.driver_user_id ?? chosenVehicle?.driver_user_id ?? null,
      created_by_user_id: this.getUserId(),
      tracking_code: trackingCode,
      origin_id: orig.id,
      destination_id: dest.id,
      vehicle_id: chosenVehicle?.id ?? null,
      priority: input.priority,
      product_sku: input.product_sku,
      quantity_cases: input.quantity_cases,
      weight_kg: weightKg,
      transport_mode: "ROAD",
      route_key: baked.key,
      corridor_label: baked.corridor_label,
      promised_at: promisedAt,
      planned_distance_km: baked.distance_km,
      expected_ping_seconds: 30,
      data_source: input.data_source ?? "MANUAL",
      sim_controlled: isMoving,
      current_status: initialStatus,
      display_status: h.display_status,
      resume_status: null,
      exception_type: null,
      current_lat: pos.lat,
      current_lng: pos.lng,
      speed_kmh: 0,
      heading_deg: Math.round(pos.heading_deg),
      route_progress_km: progressKm,
      deviation_km: 0,
      distance_travelled_km: progressKm,
      last_telemetry_at: null,
      telemetry_stale: false,
      signal_lost: false,
      last_event_at: nowIso,
      last_shipment_seq: seq,
      last_event_hash: prevHash,
      delivered_at: null,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
      carbon_estimate_kg: carbonKg,
      route_points: baked.points,
    };

    const shipment = this.mapShipmentRow(rawRow, locMap, vehMap);
    this.cache.shipments = [shipment, ...this.cache.shipments];
    this.cache.eventsByShipment[shipmentId] = createdEvents;
    this.pushTicker({
      type: "shipment.created",
      title: `${shipment.tracking_code} logged (${orig.code} → ${dest.code})`,
      detail: `${shipment.quantity_cases} units ${shipment.product_sku} · ${shipment.current_status.replace(/_/g, " ")}`,
      severity: "healthy",
      shipment_id: shipment.id,
    });

    this.enqueueOp(
      {
        id: `ship-${shipmentId}`,
        kind: "UPSERT_SHIPMENT",
        entityKey: shipmentId,
        payload: rawRow as unknown as Record<string, unknown>,
      },
      true
    );
    this.enqueueOp(
      {
        id: `evbatch-${shipmentId}`,
        kind: "INSERT_EVENTS_BATCH",
        entityKey: shipmentId,
        rows: createdEvents.map((ev) => ({
          id: ev.id,
          organization_id: orgId,
          shipment_id: ev.shipment_id,
          shipment_seq: ev.shipment_seq,
          event_type: ev.event_type,
          channel: ev.channel,
          occurred_at: ev.occurred_at,
          lat: ev.lat,
          lng: ev.lng,
          location_name: ev.location_name,
          status_after: ev.status_after,
          is_late: ev.is_late,
          source: ev.source,
          actor_label: ev.actor_label,
          idempotency_key: ev.idempotency_key,
          payload: ev.payload,
          prev_hash: ev.prev_hash,
          event_hash: ev.event_hash,
        })),
      },
      true
    );

    this.broadcastDelta({
      shipment,
      events: createdEvents,
      location: dest,
      tickerTitle: `${shipment.tracking_code} logged (${orig.code} → ${dest.code})`,
      tickerDetail: `${shipment.quantity_cases} units ${shipment.product_sku} · ORDER PLACED`,
      tickerSeverity: "healthy",
    });

    this.recordActivity({
      activityType: "DELIVERY_LOGGED",
      entityType: "shipment",
      entityId: shipmentId,
      warehouseId: origWh?.id ?? null,
      newData: {
        tracking_code: trackingCode,
        origin: orig.code,
        destination: dest.code,
        sku: input.product_sku,
        quantity: input.quantity_cases,
        status: initialStatus,
      },
    });

    return shipment;
  }

  async updateDeliveryProgress(
    input: UpdateDeliveryProgressInput,
    actor: User
  ): Promise<Shipment> {
    this.ensureCacheLoaded();
    const s = (await this.getShipment(input.shipment_id)) as ExtendedShipment;
    const pts = s.route_points ?? [];
    const targetPct =
      input.progress_pct !== undefined
        ? Math.max(0, Math.min(100, input.progress_pct))
        : Math.round((s.route_progress_km / Math.max(0.1, s.planned_distance_km)) * 100);
    const nextProgressKm = Number(((s.planned_distance_km * targetPct) / 100).toFixed(2));
    const nextStatus: ShipmentStatus =
      input.status ?? (targetPct >= 100 ? "DELIVERED" : targetPct >= 85 ? "OUT_FOR_DELIVERY" : s.current_status);
    const fallbackPos = positionAlongRoute(pts, nextProgressKm);
    const pos =
      s.last_telemetry_at && s.current_lat !== null && s.current_lng !== null
        ? { lat: s.current_lat, lng: s.current_lng, heading_deg: s.heading_deg ?? fallbackPos.heading_deg }
        : fallbackPos;
    const nowIso = new Date().toISOString();

    const eventType: EventType =
      nextStatus === "DELIVERED"
        ? "DELIVERED"
        : nextStatus === "OUT_FOR_DELIVERY"
          ? "OUT_FOR_DELIVERY"
          : nextStatus === "PACKED_AT_WAREHOUSE"
            ? "PACKED"
            : nextStatus === "IN_TRANSIT" && s.current_status !== "IN_TRANSIT"
              ? "DISPATCHED"
              : "GPS_MILESTONE";

    const nextSeq = s.last_shipment_seq + 1;
    const prevHash = s.last_event_hash ?? "GENESIS";
    const payload = {
      note: input.note || `Position updated to ${targetPct}% (${nextStatus.replace(/_/g, " ")})`,
      progress_pct: targetPct,
    };
    const eventHash = computeEventHashSync(prevHash, s.id, nextSeq, eventType, nowIso, pos.lat, pos.lng, payload);

    const newEv: ShipmentEvent = {
      id: generateUuid(),
      seq: nextSeq,
      shipment_id: s.id,
      shipment_seq: nextSeq,
      event_type: eventType,
      channel: "OPERATOR",
      occurred_at: nowIso,
      recorded_at: nowIso,
      lat: pos.lat,
      lng: pos.lng,
      location_name: `${targetPct}% along ${s.corridor_label ?? "corridor"}`,
      status_after: nextStatus,
      is_late: false,
      source: "MANUAL",
      actor_label: actor.full_name,
      idempotency_key: `upd-${s.id}-${nextSeq}-${Date.now()}`,
      payload,
      prev_hash: prevHash,
      event_hash: eventHash,
    };

    const h = computeHealth({
      status: nextStatus,
      priority: s.priority,
      promisedAt: s.promised_at,
      plannedDistanceKm: s.planned_distance_km,
      progressKm: nextProgressKm,
      signalLost: false,
      exceptionType: nextStatus === "EXCEPTION" ? s.exception_type : null,
    });
    const isMoving = nextStatus === "IN_TRANSIT" || nextStatus === "OUT_FOR_DELIVERY";

    const updated: ExtendedShipment = {
      ...s,
      current_status: nextStatus,
      display_status: h.display_status,
      current_lat: pos.lat,
      current_lng: pos.lng,
      heading_deg: Math.round(pos.heading_deg),
      speed_kmh: isMoving ? PRIORITY_SPEED_KMH[s.priority] : 0,
      route_progress_km: nextProgressKm,
      distance_travelled_km: Math.max(s.distance_travelled_km, nextProgressKm),
      last_telemetry_at: nowIso,
      last_event_at: nowIso,
      last_shipment_seq: nextSeq,
      last_event_hash: eventHash,
      delivered_at: nextStatus === "DELIVERED" ? nowIso : null,
      signal_lost: false,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
    };

    this.cache.shipments = this.cache.shipments.map((item) => (item.id === s.id ? updated : item));
    this.cache.eventsByShipment[s.id] = [...(this.cache.eventsByShipment[s.id] ?? []), newEv];
    this.pushTicker({
      type: "shipment.updated",
      title: `${updated.tracking_code} updated (${targetPct}%)`,
      detail: updated.current_status.replace(/_/g, " "),
      severity: nextStatus === "DELIVERED" ? "healthy" : "info",
      shipment_id: updated.id,
    });

    this.enqueueOp(
      {
        id: `updship-${s.id}-${nowMsString()}`,
        kind: "UPDATE_SHIPMENT_PATCH",
        entityKey: s.id,
        shipmentId: s.id,
        patch: {
          current_status: updated.current_status,
          display_status: updated.display_status,
          current_lat: updated.current_lat,
          current_lng: updated.current_lng,
          heading_deg: updated.heading_deg,
          speed_kmh: updated.speed_kmh,
          route_progress_km: updated.route_progress_km,
          distance_travelled_km: updated.distance_travelled_km,
          last_telemetry_at: updated.last_telemetry_at,
          last_event_at: updated.last_event_at,
          last_shipment_seq: updated.last_shipment_seq,
          last_event_hash: updated.last_event_hash,
          delivered_at: updated.delivered_at,
          signal_lost: false,
          sla_risk_pct: updated.sla_risk_pct,
          health_score: updated.health_score,
          health_band: updated.health_band,
          health_reasons: updated.health_reasons,
          why_late_summary: updated.why_late_summary,
          recommended_action: updated.recommended_action,
        },
      },
      true
    );
    this.enqueueOp(
      {
        id: `ev-${newEv.id}`,
        kind: "INSERT_EVENTS_BATCH",
        entityKey: s.id,
        rows: [
          {
            id: newEv.id,
            organization_id: this.getOrgId(),
            shipment_id: newEv.shipment_id,
            shipment_seq: newEv.shipment_seq,
            event_type: newEv.event_type,
            channel: newEv.channel,
            occurred_at: newEv.occurred_at,
            lat: newEv.lat,
            lng: newEv.lng,
            location_name: newEv.location_name,
            status_after: newEv.status_after,
            is_late: newEv.is_late,
            source: newEv.source,
            actor_label: newEv.actor_label,
            idempotency_key: newEv.idempotency_key,
            payload: newEv.payload,
            prev_hash: newEv.prev_hash,
            event_hash: newEv.event_hash,
          },
        ],
      },
      true
    );

    this.broadcastDelta({
      shipment: updated,
      event: newEv,
      tickerTitle: `${updated.tracking_code} updated (${targetPct}%)`,
      tickerDetail: updated.current_status.replace(/_/g, " "),
      tickerSeverity: nextStatus === "DELIVERED" ? "healthy" : "info",
    });

    this.recordActivity({
      activityType: "DELIVERY_STATUS_UPDATED",
      entityType: "shipment",
      entityId: s.id,
      warehouseId: s.origin_warehouse_id ?? null,
      previousData: { status: s.current_status },
      newData: { status: nextStatus, progress_pct: targetPct },
    });

    return updated;
  }

  async postEvent(
    shipmentId: string,
    body: PostEventInput,
    actor: User
  ): Promise<{ event: ShipmentEvent; duplicate: boolean }> {
    this.ensureCacheLoaded();
    const s = (await this.getShipment(shipmentId)) as ExtendedShipment;
    const existingList = this.cache.eventsByShipment[shipmentId] ?? [];
    const existing = existingList.find((e) => e.idempotency_key === body.idempotency_key);
    if (existing) {
      return { event: existing, duplicate: true };
    }

    const reject = (
      reasonCode: RejectedEvent["reason_code"],
      reasonDetail: string
    ): never => {
      const rej: RejectedEvent = {
        id: generateUuid(),
        shipment_id: s.id,
        tracking_code: s.tracking_code,
        attempted_event_type: body.event_type,
        attempted_payload: body as unknown as Record<string, unknown>,
        reason_code: reasonCode,
        reason_detail: reasonDetail,
        source: "MANUAL",
        received_at: new Date().toISOString(),
      };
      this.cache.rejections = [rej, ...this.cache.rejections];
      this.markSelfMutation(rej.id);
      this.broadcastDelta({ rejection: rej });
      this.pushTicker({
        type: "quality.rejected",
        title: `Rejected ${body.event_type} for ${s.tracking_code}`,
        detail: reasonDetail,
        severity: "risk",
        shipment_id: s.id,
      });
      this.enqueueOp({
        id: `rej-${rej.id}`,
        kind: "INSERT_REJECTED",
        entityKey: rej.id,
        payload: { ...rej, organization_id: this.getOrgId() },
      });
      throw new Error(`${reasonCode}: ${reasonDetail}`);
    };

    const occMs = new Date(body.occurred_at).getTime();
    if (Number.isNaN(occMs) || occMs > Date.now() + 5 * 60_000) {
      reject("FUTURE_TIMESTAMP", "Event timestamp cannot be more than 5 minutes in the future.");
    }
    if (s.current_status === "DELIVERED" || s.current_status === "CANCELLED") {
      reject("TERMINAL_STATE", `Shipment ${s.tracking_code} is already ${s.current_status}.`);
    }

    let statusAfter: ShipmentStatus = s.current_status;
    let exceptionType = s.exception_type;
    let resumeStatus = s.resume_status;
    let progressKm = s.route_progress_km;

    switch (body.event_type) {
      case "PACKED":
        statusAfter = "PACKED_AT_WAREHOUSE";
        break;
      case "DISPATCHED":
      case "DEPARTED_HUB":
        statusAfter = "IN_TRANSIT";
        break;
      case "OUT_FOR_DELIVERY":
        statusAfter = "OUT_FOR_DELIVERY";
        break;
      case "DELIVERED":
        statusAfter = "DELIVERED";
        progressKm = s.planned_distance_km;
        break;
      case "EXCEPTION_RAISED":
        resumeStatus = s.current_status;
        statusAfter = "EXCEPTION";
        exceptionType = body.exception_type ?? "DELAY";
        break;
      case "EXCEPTION_RESOLVED":
        statusAfter = s.resume_status ?? "IN_TRANSIT";
        exceptionType = null;
        resumeStatus = null;
        break;
      case "CANCELLED":
        statusAfter = "CANCELLED";
        break;
      default:
        break;
    }

    if (
      statusAfter !== s.current_status &&
      !ALLOWED_TRANSITIONS[s.current_status].includes(statusAfter)
    ) {
      reject(
        "INVALID_TRANSITION",
        `Cannot transition from ${s.current_status} to ${statusAfter} via ${body.event_type}.`
      );
    }

    const pos = positionAlongRoute(s.route_points ?? [], progressKm);
    const lat = body.lat ?? s.current_lat ?? pos.lat;
    const lng = body.lng ?? s.current_lng ?? pos.lng;
    const nextSeq = s.last_shipment_seq + 1;
    const prevHash = s.last_event_hash ?? "GENESIS";
    const payload = { note: body.note ?? "", exception_type: body.exception_type ?? null };
    const eventHash = computeEventHashSync(prevHash, s.id, nextSeq, body.event_type, body.occurred_at, lat, lng, payload);

    const insertedEv: ShipmentEvent = {
      id: generateUuid(),
      seq: nextSeq,
      shipment_id: s.id,
      shipment_seq: nextSeq,
      event_type: body.event_type,
      channel: body.channel,
      occurred_at: body.occurred_at,
      recorded_at: new Date().toISOString(),
      lat,
      lng,
      location_name: body.location_name ?? s.corridor_label,
      status_after: statusAfter,
      is_late: occMs < Date.now() - 120_000,
      source: "MANUAL",
      actor_label: actor.full_name,
      idempotency_key: body.idempotency_key,
      payload,
      prev_hash: prevHash,
      event_hash: eventHash,
    };

    const h = computeHealth({
      status: statusAfter,
      priority: s.priority,
      promisedAt: s.promised_at,
      plannedDistanceKm: s.planned_distance_km,
      progressKm,
      signalLost: s.signal_lost,
      exceptionType,
    });

    const updatedShipment: ExtendedShipment = {
      ...s,
      current_status: statusAfter,
      display_status: h.display_status,
      resume_status: resumeStatus,
      exception_type: exceptionType,
      current_lat: lat,
      current_lng: lng,
      route_progress_km: progressKm,
      distance_travelled_km: Math.max(s.distance_travelled_km, progressKm),
      last_event_at: body.occurred_at,
      last_shipment_seq: nextSeq,
      last_event_hash: eventHash,
      delivered_at: statusAfter === "DELIVERED" ? new Date().toISOString() : s.delivered_at,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
    };

    this.cache.shipments = this.cache.shipments.map((item) => (item.id === s.id ? updatedShipment : item));
    this.cache.eventsByShipment[s.id] = [...existingList, insertedEv];

    if (body.event_type === "EXCEPTION_RAISED") {
      const al: AlertItem = {
        id: generateUuid(),
        shipment_id: s.id,
        tracking_code: s.tracking_code,
        alert_type: "EXCEPTION_OPEN",
        severity: "CRITICAL",
        status: "OPEN",
        title: `Exception raised on ${s.tracking_code}`,
        explanation: body.note || `Exception (${exceptionType}) reported by ${actor.full_name}`,
        evidence: { exception_type: exceptionType },
        opened_at: new Date().toISOString(),
        acknowledged_at: null,
        resolved_at: null,
        resolution: null,
      };
      this.cache.alerts = [al, ...this.cache.alerts];
      this.enqueueOp({
        id: `al-${al.id}`,
        kind: "UPSERT_ALERT",
        entityKey: al.id,
        alertId: al.id,
        payload: { ...al, organization_id: this.getOrgId(), warehouse_id: s.origin_warehouse_id ?? null },
      });
    } else if (body.event_type === "EXCEPTION_RESOLVED") {
      const nowIso = new Date().toISOString();
      this.cache.alerts = this.cache.alerts.map((al) => {
        if (al.shipment_id === s.id && al.alert_type === "EXCEPTION_OPEN" && al.status !== "RESOLVED") {
          const resolvedAl: AlertItem = { ...al, status: "RESOLVED", resolved_at: nowIso, resolution: "AUTO" };
          this.enqueueOp({
            id: `al-${al.id}`,
            kind: "UPSERT_ALERT",
            entityKey: al.id,
            alertId: al.id,
            payload: { ...resolvedAl, organization_id: this.getOrgId(), warehouse_id: s.origin_warehouse_id ?? null },
          });
          return resolvedAl;
        }
        return al;
      });
    }

    this.pushTicker({
      type: "shipment.updated",
      title: `${s.tracking_code} · ${body.event_type.replace(/_/g, " ")}`,
      detail: body.note || `Updated to ${statusAfter.replace(/_/g, " ")}`,
      severity: body.event_type === "EXCEPTION_RAISED" ? "risk" : "info",
      shipment_id: s.id,
    });

    this.enqueueOp(
      {
        id: `patch-${s.id}-${nowMsString()}`,
        kind: "UPDATE_SHIPMENT_PATCH",
        entityKey: s.id,
        shipmentId: s.id,
        patch: {
          current_status: updatedShipment.current_status,
          display_status: updatedShipment.display_status,
          resume_status: updatedShipment.resume_status,
          exception_type: updatedShipment.exception_type,
          current_lat: updatedShipment.current_lat,
          current_lng: updatedShipment.current_lng,
          route_progress_km: updatedShipment.route_progress_km,
          distance_travelled_km: updatedShipment.distance_travelled_km,
          last_event_at: updatedShipment.last_event_at,
          last_shipment_seq: updatedShipment.last_shipment_seq,
          last_event_hash: updatedShipment.last_event_hash,
          delivered_at: updatedShipment.delivered_at,
          sla_risk_pct: updatedShipment.sla_risk_pct,
          health_score: updatedShipment.health_score,
          health_band: updatedShipment.health_band,
          health_reasons: updatedShipment.health_reasons,
          why_late_summary: updatedShipment.why_late_summary,
          recommended_action: updatedShipment.recommended_action,
        },
      },
      true
    );
    this.enqueueOp(
      {
        id: `ev-${insertedEv.id}`,
        kind: "INSERT_EVENTS_BATCH",
        entityKey: s.id,
        rows: [
          {
            id: insertedEv.id,
            organization_id: this.getOrgId(),
            shipment_id: insertedEv.shipment_id,
            shipment_seq: insertedEv.shipment_seq,
            event_type: insertedEv.event_type,
            channel: insertedEv.channel,
            occurred_at: insertedEv.occurred_at,
            lat: insertedEv.lat,
            lng: insertedEv.lng,
            location_name: insertedEv.location_name,
            status_after: insertedEv.status_after,
            is_late: insertedEv.is_late,
            source: insertedEv.source,
            actor_label: insertedEv.actor_label,
            idempotency_key: insertedEv.idempotency_key,
            payload: insertedEv.payload,
            prev_hash: insertedEv.prev_hash,
            event_hash: insertedEv.event_hash,
          },
        ],
      },
      true
    );

    this.broadcastDelta({
      shipment: updatedShipment,
      event: insertedEv,
      tickerTitle: `${s.tracking_code} · ${body.event_type.replace(/_/g, " ")}`,
      tickerDetail: body.note || `Updated to ${statusAfter.replace(/_/g, " ")}`,
      tickerSeverity: body.event_type === "EXCEPTION_RAISED" ? "risk" : "info",
    });

    this.recordActivity({
      activityType: `SHIPMENT_${body.event_type}`,
      entityType: "shipment",
      entityId: s.id,
      warehouseId: s.origin_warehouse_id ?? null,
      previousData: { status: s.current_status },
      newData: { status: statusAfter, note: body.note ?? "" },
    });

    return { event: insertedEv, duplicate: false };
  }

  async submitDriverProof(
    shipmentId: string,
    note: string,
    proofUrl: string,
    markDelivered: boolean,
    actor: User
  ): Promise<Shipment> {
    const s = (await this.getShipment(shipmentId)) as ExtendedShipment;
    const nowIso = new Date().toISOString();
    const updated: ExtendedShipment = {
      ...s,
      proof_of_delivery_note: note,
      proof_of_delivery_url: proofUrl || null,
    };
    this.cache.shipments = this.cache.shipments.map((x) => (x.id === s.id ? updated : x));
    this.enqueueOp({
      id: `pod-${s.id}-${nowMsString()}`,
      kind: "UPDATE_SHIPMENT_PATCH",
      entityKey: s.id,
      shipmentId: s.id,
      patch: {
        proof_of_delivery_note: note,
        proof_of_delivery_url: proofUrl || null,
      },
    });
    if (markDelivered && s.current_status !== "DELIVERED") {
      return this.updateDeliveryProgress(
        {
          shipment_id: shipmentId,
          status: "DELIVERED",
          progress_pct: 100,
          note: note || `POD submitted at ${nowIso}`,
        },
        actor
      );
    }
    this.recordActivity({
      activityType: "DRIVER_POD_UPLOADED",
      entityType: "shipment",
      entityId: s.id,
      warehouseId: s.destination_warehouse_id ?? null,
      newData: { note, proof_url: proofUrl },
    });
    return updated;
  }

  async ingestDeviceTelemetry(
    shipmentId: string,
    lat: number,
    lng: number,
    speedKmh: number,
    headingDeg: number
  ) {
    this.ensureCacheLoaded();
    const s = (await this.getShipment(shipmentId)) as ExtendedShipment;
    const nowIso = new Date().toISOString();
    const computedHeading =
      headingDeg ||
      (s.current_lat != null && s.current_lng != null
        ? Math.round(bearingDeg(s.current_lat, s.current_lng, lat, lng))
        : 0);

    // Compute live route progress from origin warehouse -> destination address using driver GPS
    const pool = this.getLocationsPool();
    const locMap = new Map(pool.map((l) => [l.id, l]));
    const orig = locMap.get(s.origin_id);
    const dest = locMap.get(s.destination_id);
    const pts =
      s.route_points && s.route_points.length >= 2
        ? s.route_points
        : orig && dest
          ? [
              { lat: orig.lat, lng: orig.lng, cum_km: 0 },
              {
                lat: dest.lat,
                lng: dest.lng,
                cum_km: Math.max(0.1, Number(haversineKm(orig.lat, orig.lng, dest.lat, dest.lng).toFixed(2))),
              },
            ]
          : [];

    const projected = projectOntoRoute(pts, lat, lng);
    const nextProgressKm =
      pts.length >= 2 ? projected.progress_km : s.route_progress_km;
    const nextDeviationKm = pts.length >= 2 ? projected.deviation_km : s.deviation_km ?? 0;

    const h = computeHealth({
      status: s.current_status,
      priority: s.priority,
      promisedAt: s.promised_at,
      plannedDistanceKm: Math.max(0.1, s.planned_distance_km),
      progressKm: nextProgressKm,
      signalLost: false,
      exceptionType: s.exception_type,
    });

    const patch: Record<string, unknown> = {
      current_lat: lat,
      current_lng: lng,
      speed_kmh: speedKmh,
      heading_deg: computedHeading,
      route_progress_km: nextProgressKm,
      deviation_km: nextDeviationKm,
      distance_travelled_km: Math.max(s.distance_travelled_km, nextProgressKm),
      last_telemetry_at: nowIso,
      data_source: "DEVICE",
      signal_lost: false,
      telemetry_stale: false,
      display_status: h.display_status,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
    };

    const updated: ExtendedShipment = {
      ...s,
      current_lat: lat,
      current_lng: lng,
      speed_kmh: speedKmh,
      heading_deg: computedHeading,
      route_progress_km: nextProgressKm,
      deviation_km: nextDeviationKm,
      distance_travelled_km: Math.max(s.distance_travelled_km, nextProgressKm),
      last_telemetry_at: nowIso,
      data_source: "DEVICE",
      signal_lost: false,
      telemetry_stale: false,
      display_status: h.display_status,
      sla_risk_pct: h.sla_risk_pct,
      health_score: h.health_score,
      health_band: h.health_band,
      health_reasons: h.health_reasons,
      why_late_summary: h.why_late_summary,
      recommended_action: h.recommended_action,
    };

    this.cache.shipments = this.cache.shipments.map((item) => (item.id === s.id ? updated : item));
    this.pushTicker({
      type: "telemetry.updated",
      title: `Device GPS fix · ${s.tracking_code}`,
      detail: `${nextProgressKm.toFixed(1)}/${s.planned_distance_km.toFixed(1)} km @ ${speedKmh} km/h`,
      severity: "healthy",
      shipment_id: s.id,
    });
    this.enqueueOp(
      {
        id: `gps-${s.id}-${nowMsString()}`,
        kind: "UPDATE_SHIPMENT_PATCH",
        entityKey: s.id,
        shipmentId: s.id,
        patch,
      },
      true
    );

    this.broadcastDelta({
      shipment: updated,
      tickerTitle: `Device GPS fix · ${s.tracking_code}`,
      tickerDetail: `${nextProgressKm.toFixed(1)}/${s.planned_distance_km.toFixed(1)} km @ ${speedKmh} km/h`,
      tickerSeverity: "healthy",
    });
  }

  async verifyIntegrity(shipmentId: string): Promise<IntegrityResult> {
    const events = await this.getShipmentEvents(shipmentId);
    let prevHash = "GENESIS";
    let firstBrokenSeq: number | null = null;
    for (const ev of events) {
      const expected = computeEventHashSync(
        prevHash,
        ev.shipment_id,
        ev.shipment_seq,
        ev.event_type,
        ev.occurred_at,
        ev.lat,
        ev.lng,
        ev.payload ?? {}
      );
      if (ev.prev_hash !== prevHash || ev.event_hash !== expected) {
        firstBrokenSeq = ev.shipment_seq;
        break;
      }
      prevHash = ev.event_hash;
    }

    return {
      shipment_id: shipmentId,
      valid: firstBrokenSeq === null,
      checked_events: events.length,
      first_broken_seq: firstBrokenSeq,
      last_event_hash: events.length > 0 ? events[events.length - 1].event_hash : null,
      checked_at: new Date().toISOString(),
    };
  }

  async getVehicles(): Promise<Vehicle[]> {
    await this.bootstrap(false);
    return this.getSnapshot().vehicles;
  }

  async getAlerts(): Promise<AlertItem[]> {
    await this.bootstrap(false);
    return this.getSnapshot().alerts;
  }

  async ackAlert(id: string) {
    this.ensureCacheLoaded();
    const nowIso = new Date().toISOString();
    this.cache.alerts = this.cache.alerts.map((al) => {
      if (al.id !== id) return al;
      const updated: AlertItem = { ...al, status: "ACKNOWLEDGED" as AlertStatus, acknowledged_at: nowIso };
      this.enqueueOp(
        {
          id: `al-${id}`,
          kind: "UPSERT_ALERT",
          entityKey: id,
          alertId: id,
          payload: { ...updated, organization_id: this.getOrgId() },
        },
        true
      );
      this.broadcastDelta({ alert: updated });
      return updated;
    });
    this.recordActivity({ activityType: "ALERT_ACKNOWLEDGED", entityType: "alert", entityId: id });
    this.emit();
  }

  async resolveAlertManual(id: string) {
    this.ensureCacheLoaded();
    const nowIso = new Date().toISOString();
    this.cache.alerts = this.cache.alerts.map((al) => {
      if (al.id !== id) return al;
      const updated: AlertItem = {
        ...al,
        status: "RESOLVED" as AlertStatus,
        resolved_at: nowIso,
        resolution: "MANUAL",
      };
      this.enqueueOp(
        {
          id: `al-${id}`,
          kind: "UPSERT_ALERT",
          entityKey: id,
          alertId: id,
          payload: { ...updated, organization_id: this.getOrgId() },
        },
        true
      );
      this.broadcastDelta({ alert: updated });
      return updated;
    });
    this.recordActivity({ activityType: "ALERT_RESOLVED", entityType: "alert", entityId: id });
    this.emit();
  }

  async getRejections(): Promise<RejectedEvent[]> {
    await this.bootstrap(false);
    await this.ensureExtrasLoaded();
    return this.getSnapshot().rejections;
  }

  async getOverviewStats(includeSimulated = true): Promise<OverviewStats> {
    await this.bootstrap(false);
    const snap = this.getSnapshot();
    const filtered = includeSimulated ? snap.shipments : snap.shipments.filter((s) => s.data_source !== "SIMULATED");
    return this.computeOverviewStatsFromShipments(filtered, snap.alerts);
  }

  async getSustainabilityStats(_includeSimulated = true): Promise<SustainabilityStats> {
    await this.bootstrap(false);
    return this.getSnapshot().sustainabilityStats;
  }

  async getInventory(params?: {
    location_code?: string;
    sku?: string;
    status_band?: string;
  }): Promise<InventoryProjection[]> {
    await this.bootstrap(false);
    let items = this.getSnapshot().inventory;
    if (params?.location_code) items = items.filter((i) => i.location_code === params.location_code);
    if (params?.sku) items = items.filter((i) => i.product_sku === params.sku);
    if (params?.status_band) items = items.filter((i) => i.status_band === params.status_band);
    return items;
  }

  async getInventoryForecast(): Promise<InventoryForecastSummary> {
    await this.bootstrap(false);
    return this.getSnapshot().forecast;
  }

  async upsertInventory(input: UpsertInventoryInput): Promise<InventoryProjection> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    const pool = this.getLocationsPool();
    const locMap = new Map(pool.map((l) => [l.id, l]));
    const loc = locMap.get(input.location_id) ?? pool[0] ?? HUB_LOCATIONS[0];
    const wh = this.getWarehouseForLocation(input.location_id);
    const skuObj = this.cache.skus.find((s) => s.sku_code === input.product_sku);

    const safety =
      input.safety_stock_cases ?? Math.max(15, Math.round(input.daily_demand_cases * 2));
    const sourceLoc = pool.find((p) => p.id !== loc.id) ?? loc;
    const nowIso = new Date().toISOString();

    const existing = this.cache.inventoryRows.find(
      (r) => r.location_id === input.location_id && r.product_sku === input.product_sku
    );

    const row: RawInventoryRow = {
      id: existing?.id ?? generateUuid(),
      organization_id: orgId,
      warehouse_id: wh?.id ?? null,
      sku_id: skuObj?.id ?? null,
      location_id: input.location_id,
      product_sku: input.product_sku,
      on_hand_cases: Math.max(0, Math.round(input.on_hand_cases)),
      reserved_cases: existing?.reserved_cases ?? 0,
      daily_demand_cases: Math.max(0.5, Number(input.daily_demand_cases)),
      demand_std_cases: Math.max(2, Number((input.daily_demand_cases * 0.2).toFixed(1))),
      safety_stock_cases: safety,
      lead_time_hours: Math.max(1, Math.round(input.lead_time_hours)),
      target_stock_cases: Math.max(10, Math.round(input.target_stock_cases)),
      source_location_id: sourceLoc.id,
      updated_at: nowIso,
    };

    const entityKey = `${row.location_id}::${row.product_sku}`;
    this.cache.inventoryRows = [
      row,
      ...this.cache.inventoryRows.filter(
        (r) => !(r.location_id === row.location_id && r.product_sku === row.product_sku)
      ),
    ];

    const projection = this.buildInventoryProjection(row, locMap, this.cache.shipments);

    this.pushTicker({
      type: "shipment.updated",
      title: `Stock recorded · ${loc.code} (${row.product_sku})`,
      detail: `${row.on_hand_cases} units on shelf · ${projection.days_of_supply}d cover`,
      severity:
        projection.status_band === "CRITICAL" || projection.status_band === "OUT_OF_STOCK"
          ? "risk"
          : "healthy",
    });

    this.enqueueOp({
      id: `inv-${entityKey}-${nowMsString()}`,
      kind: "UPSERT_INVENTORY",
      entityKey,
      payload: {
        organization_id: orgId,
        warehouse_id: wh?.id ?? null,
        sku_id: skuObj?.id ?? null,
        location_id: row.location_id,
        product_sku: row.product_sku,
        on_hand_cases: row.on_hand_cases,
        reserved_cases: row.reserved_cases,
        daily_demand_cases: row.daily_demand_cases,
        demand_std_cases: row.demand_std_cases,
        safety_stock_cases: row.safety_stock_cases,
        lead_time_hours: row.lead_time_hours,
        target_stock_cases: row.target_stock_cases,
        source_location_id: row.source_location_id,
      },
      whPayload:
        orgId && wh?.id && skuObj?.id
          ? {
              organization_id: orgId,
              warehouse_id: wh.id,
              sku_id: skuObj.id,
              quantity: row.on_hand_cases,
              reserved_quantity: row.reserved_cases,
              daily_demand_cases: row.daily_demand_cases,
              lead_time_hours: row.lead_time_hours,
              safety_stock_cases: row.safety_stock_cases,
              target_capacity: row.target_stock_cases,
              updated_by: this.getUserId(),
            }
          : undefined,
    });

    this.recordActivity({
      activityType: existing ? "INVENTORY_UPDATED" : "STOCK_RECORD_CREATED",
      entityType: "inventory",
      entityId: `${loc.code}:${row.product_sku}`,
      warehouseId: wh?.id ?? null,
      previousData: existing ? { on_hand_cases: existing.on_hand_cases } : null,
      newData: { on_hand_cases: row.on_hand_cases, target_stock_cases: row.target_stock_cases },
    });

    this.broadcastDelta({
      inventoryRow: row,
      tickerTitle: `Stock updated · ${loc.code} (${row.product_sku})`,
      tickerDetail: `${row.on_hand_cases} units on shelf`,
      tickerSeverity: projection.status_band === "CRITICAL" ? "risk" : "healthy",
    });

    return projection;
  }

  async consumeStock(
    locationId: string,
    productSku: string,
    cases: number
  ): Promise<InventoryProjection> {
    this.ensureCacheLoaded();
    const existing = this.cache.inventoryRows.find(
      (r) => r.location_id === locationId && r.product_sku === productSku
    );
    if (!existing) throw new Error("Inventory record not found");

    return this.upsertInventory({
      location_id: locationId,
      product_sku: productSku,
      on_hand_cases: Math.max(0, existing.on_hand_cases - Math.max(1, cases)),
      daily_demand_cases: existing.daily_demand_cases,
      lead_time_hours: existing.lead_time_hours,
      target_stock_cases: existing.target_stock_cases,
      safety_stock_cases: existing.safety_stock_cases,
    });
  }

  async executeRestock(
    locationId: string,
    productSku: string,
    cases: number,
    priority: Priority,
    actor: User
  ): Promise<{ restock_order_id: string; shipment_id: string | null; tracking_code: string | null; status: string }> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    const pool = this.getLocationsPool();
    const locMap = new Map(pool.map((l) => [l.id, l]));
    const dest = locMap.get(locationId);
    if (!dest) throw new Error("Unknown destination warehouse");

    const destWh = this.getWarehouseForLocation(dest.id);
    const sourceCode = "SUPPLIER";

    const orderId = generateUuid();
    const order: RestockOrderSummary = {
      id: orderId,
      location_code: dest.code,
      source_code: sourceCode,
      product_sku: productSku,
      recommended_cases: cases,
      status: "PENDING",
      shipment_id: null,
      rationale: `Restock request received (${cases} cases · ${priority}) by ${actor.full_name || actor.email}. Your warehouse will receive the item soon.`,
      created_at: new Date().toISOString(),
    };
    this.cache.restockOrders = [order, ...this.cache.restockOrders];
    this.markSelfMutation(orderId);
    this.broadcastDelta({ restockOrder: order });
    this.enqueueOp({
      id: `ord-${orderId}`,
      kind: "INSERT_RESTOCK_ORDER",
      entityKey: orderId,
      payload: { ...order, organization_id: orgId, warehouse_id: destWh?.id ?? null },
    });

    this.recordActivity({
      activityType: "RESTOCK_ORDERED",
      entityType: "restock_order",
      entityId: orderId,
      warehouseId: destWh?.id ?? null,
      newData: { product_sku: productSku, cases, priority, status: "PENDING" },
    });
    this.emit();

    return {
      restock_order_id: orderId,
      shipment_id: null,
      tracking_code: null,
      status: "PENDING",
    };
  }

  async receiveRestockOrder(orderId: string, actor: User): Promise<RestockOrderSummary> {
    this.ensureCacheLoaded();
    const orgId = this.getOrgId();
    const existingOrder = this.cache.restockOrders.find((o) => o.id === orderId);
    if (!existingOrder) throw new Error("Restock order not found");
    if (existingOrder.status === "APPROVED") {
      throw new Error("This restock order has already been marked received");
    }

    const pool = this.getLocationsPool();
    const dest = pool.find((l) => l.code === existingOrder.location_code);
    if (!dest) throw new Error(`Warehouse ${existingOrder.location_code} not found`);

    const existingInv = this.cache.inventoryRows.find(
      (i) => i.location_id === dest.id && i.product_sku === existingOrder.product_sku
    );
    await this.upsertInventory({
      location_id: dest.id,
      product_sku: existingOrder.product_sku,
      on_hand_cases: (existingInv?.on_hand_cases ?? 0) + existingOrder.recommended_cases,
      daily_demand_cases: existingInv?.daily_demand_cases ?? 10,
      lead_time_hours: existingInv?.lead_time_hours ?? 24,
      target_stock_cases: existingInv?.target_stock_cases ?? 100,
      safety_stock_cases: existingInv?.safety_stock_cases ?? 20,
    });

    const destWh = this.getWarehouseForLocation(dest.id);
    const updatedOrder: RestockOrderSummary = {
      ...existingOrder,
      status: "APPROVED",
      rationale: `Received & restocked (+${existingOrder.recommended_cases} cases) by ${actor.full_name || actor.email}`,
    };
    this.cache.restockOrders = this.cache.restockOrders.map((o) => (o.id === orderId ? updatedOrder : o));
    this.markSelfMutation(orderId);
    this.broadcastDelta({ restockOrder: updatedOrder });
    this.enqueueOp({
      id: `ord-recv-${orderId}-${Date.now()}`,
      kind: "INSERT_RESTOCK_ORDER",
      entityKey: orderId,
      payload: { ...updatedOrder, organization_id: orgId, warehouse_id: destWh?.id ?? null },
    });

    this.recordActivity({
      activityType: "RESTOCK_RECEIVED",
      entityType: "restock_order",
      entityId: orderId,
      warehouseId: destWh?.id ?? null,
      previousData: { status: existingOrder.status },
      newData: { status: "APPROVED", cases_added: existingOrder.recommended_cases },
    });
    this.emit();
    return updatedOrder;
  }

  // =========================================================================
  // Owner Administration Methods (Settings, Warehouses, Managers, SKUs)
  // =========================================================================

  async updateOrganizationProfile(patch: Record<string, unknown>) {
    const orgId = this.getOrgId();
    if (!orgId) throw new Error("No active organization");
    const sb = createClient();
    const { data, error } = await sb
      .from("organizations")
      .update(patch)
      .eq("id", orgId)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    if (this.saasContext) {
      this.saasContext = { ...this.saasContext, organization: data };
    }
    this.recordActivity({
      activityType: "ORG_PROFILE_UPDATED",
      entityType: "organization",
      entityId: orgId,
      newData: patch,
    });
    this.emit();
    return data;
  }

  async updateOrganizationSettings(patch: Partial<OrganizationSettings>) {
    const orgId = this.getOrgId();
    if (!orgId) throw new Error("No active organization");
    const sb = createClient();
    const { data, error } = await sb
      .from("organization_settings")
      .upsert({ organization_id: orgId, ...patch }, { onConflict: "organization_id" })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    if (this.saasContext) {
      this.saasContext = { ...this.saasContext, settings: data as OrganizationSettings };
    }
    this.recordActivity({
      activityType: "ORG_SETTINGS_UPDATED",
      entityType: "organization_settings",
      entityId: orgId,
      newData: patch as Record<string, unknown>,
    });
    this.emit();
    return data;
  }

  async upsertWarehouse(wh: {
    id?: string;
    name: string;
    code: string;
    warehouse_type: Warehouse["warehouse_type"];
    city?: string;
    state?: string;
    country?: string;
    address?: string;
    lat: number;
    lng: number;
    contact_person?: string;
    contact_number?: string;
    capacity_cases: number;
    status: "ACTIVE" | "INACTIVE";
  }) {
    const orgId = this.getOrgId();
    if (!orgId) throw new Error("No active organization");
    const sb = createClient();

    const existing = wh.id ? this.cache.warehouses.find((w) => w.id === wh.id) : undefined;
    let locId = existing?.legacy_location_id ?? null;
    if (!locId) {
      locId = `loc-${generateUuid().slice(0, 12)}`;
    }

    const { error: locErr } = await sb.from("locations").upsert(
      {
        id: locId,
        organization_id: orgId,
        code: wh.code.trim().toUpperCase(),
        name: wh.name.trim(),
        kind: wh.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : wh.warehouse_type,
        lat: wh.lat,
        lng: wh.lng,
        capacity_cases: wh.capacity_cases,
      },
      { onConflict: "id" }
    );
    if (locErr) throw new Error(locErr.message);

    const { data, error } = await sb
      .from("warehouses")
      .upsert(
        {
          ...(wh.id ? { id: wh.id } : {}),
          organization_id: orgId,
          legacy_location_id: locId,
          name: wh.name.trim(),
          code: wh.code.trim().toUpperCase(),
          warehouse_type: wh.warehouse_type,
          city: wh.city ?? null,
          state: wh.state ?? null,
          country: wh.country ?? "India",
          address: wh.address ?? null,
          lat: wh.lat,
          lng: wh.lng,
          contact_person: wh.contact_person ?? null,
          contact_number: wh.contact_number ?? null,
          capacity_cases: wh.capacity_cases,
          status: wh.status,
        },
        { onConflict: "organization_id,code" }
      )
      .select("*")
      .single();

    if (error || !data) throw new Error(error?.message ?? "Failed to save warehouse");
    const saved = data as Warehouse;
    this.cache.warehouses = [
      saved,
      ...this.cache.warehouses.filter((w) => w.id !== saved.id),
    ].sort((a, b) => a.code.localeCompare(b.code));

    this.recordActivity({
      activityType: existing ? "WAREHOUSE_UPDATED" : "WAREHOUSE_CREATED",
      entityType: "warehouse",
      entityId: saved.id,
      warehouseId: saved.id,
      previousData: existing ? { name: existing.name, status: existing.status } : null,
      newData: { code: saved.code, name: saved.name, status: saved.status },
    });
    const locObj: HubLocation = {
      id: locId,
      code: saved.code,
      name: saved.name,
      kind: saved.warehouse_type === "FULFILLMENT_CENTER" ? "WAREHOUSE" : saved.warehouse_type,
      lat: saved.lat,
      lng: saved.lng,
    };
    this.cache.locations = [locObj, ...this.cache.locations.filter((l) => l.id !== locId)];
    this.markSelfMutation(saved.id);
    this.broadcastDelta({ warehouse: saved });
    this.emit();
    return saved;
  }

  async saveManagerAssignments(
    managerUserId: string,
    warehouseIds: string[],
    permissions?: Partial<Record<string, boolean>>
  ) {
    const orgId = this.getOrgId();
    const uid = this.getUserId();
    if (!orgId || !uid) throw new Error("No active organization");
    const sb = createClient();

    const prevIds = this.cache.warehouseManagers
      .filter((wm) => wm.manager_user_id === managerUserId)
      .map((wm) => wm.warehouse_id);

    const { error: delErr } = await sb
      .from("warehouse_managers")
      .delete()
      .eq("organization_id", orgId)
      .eq("manager_user_id", managerUserId);
    if (delErr) throw new Error(delErr.message);

    let insertedRows: WarehouseManagerAssignment[] = [];
    if (warehouseIds.length > 0) {
      const baseRows = warehouseIds.map((wid) => ({
        organization_id: orgId,
        warehouse_id: wid,
        manager_user_id: managerUserId,
        can_manage_inventory: permissions?.can_manage_inventory ?? true,
        can_dispatch: permissions?.can_dispatch ?? false,
        assigned_by: uid,
      }));
      const fullRows = permissions
        ? baseRows.map((r) => ({ ...r, ...permissions }))
        : baseRows;

      let { data: insData, error: insErr } = await sb
        .from("warehouse_managers")
        .insert(fullRows)
        .select("*");
      // Graceful fallback if migration 003 permission columns are not yet applied
      if (insErr && permissions) {
        const retry = await sb.from("warehouse_managers").insert(baseRows).select("*");
        insData = retry.data;
        insErr = retry.error;
      }
      if (insErr) throw new Error(insErr.message);
      insertedRows = (insData ?? []) as WarehouseManagerAssignment[];
    }

    this.cache.warehouseManagers = [
      ...this.cache.warehouseManagers.filter((wm) => wm.manager_user_id !== managerUserId),
      ...insertedRows,
    ];

    this.recordActivity({
      activityType: "MANAGER_ASSIGNMENTS_UPDATED",
      entityType: "warehouse_managers",
      entityId: managerUserId,
      previousData: { warehouse_ids: prevIds },
      newData: { warehouse_ids: warehouseIds },
    });
    this.broadcastDelta({ warehouseManagers: { managerUserId, rows: insertedRows } });
    this.emit();
  }

  async updateOrgMemberName(memberId: string, fullName: string): Promise<void> {
    const trimmed = fullName.trim();
    if (trimmed.length < 2) throw new Error("Employee name must be at least 2 characters.");
    const sb = createClient();
    const { error } = await sb.rpc("update_org_member_name", {
      p_member_id: memberId,
      p_full_name: trimmed,
    });
    if (error) throw new Error(error.message);

    this.markSelfMutation(memberId);
    let updatedMember: OrganizationMember | null = null;
    this.cache.members = this.cache.members.map((m) => {
      if (m.id !== memberId) return m;
      const nextProf = m.profile ? { ...m.profile, full_name: trimmed } : null;
      if (nextProf) {
        const cachedP = this.profilesById.get(m.user_id);
        this.profilesById.set(m.user_id, {
          ...cachedP,
          id: m.user_id,
          email: nextProf.email,
          avatar_url: nextProf.avatar_url,
          full_name: trimmed,
          custom_name_locked: true,
        });
      }
      updatedMember = { ...m, display_name: trimmed, profile: nextProf };
      return updatedMember;
    });
    if (updatedMember) {
      this.broadcastDelta({ member: updatedMember });
    }
    this.emit();
  }

  async setOrgMemberStatus(memberId: string, status: "ACTIVE" | "SUSPENDED"): Promise<void> {
    const sb = createClient();
    const { error } = await sb.rpc("set_org_member_status", {
      p_member_id: memberId,
      p_status: status,
    });
    if (error) throw new Error(error.message);

    this.markSelfMutation(memberId);
    let updatedMember: OrganizationMember | null = null;
    this.cache.members = this.cache.members.map((m) => {
      if (m.id !== memberId) return m;
      updatedMember = { ...m, status };
      return updatedMember;
    });
    if (updatedMember) {
      this.broadcastDelta({ member: updatedMember });
    }
    this.emit();
  }

  async deleteOrgMember(memberId: string): Promise<void> {
    const sb = createClient();
    const { error } = await sb.rpc("delete_org_member", {
      p_member_id: memberId,
    });
    if (error) throw new Error(error.message);

    this.markSelfMutation(memberId);
    const removed = this.cache.members.find((m) => m.id === memberId);
    this.cache.members = this.cache.members.filter((m) => m.id !== memberId);
    if (removed) {
      this.cache.warehouseManagers = this.cache.warehouseManagers.filter(
        (wm) => wm.manager_user_id !== removed.user_id
      );
      this.cache.invitations = this.cache.invitations.filter(
        (inv) => inv.accepted_by !== removed.user_id
      );
      this.cache.activityLogs = this.cache.activityLogs.filter(
        (act) => act.user_id !== removed.user_id
      );
      this.cache.shipments = this.cache.shipments.map((s) =>
        s.driver_user_id === removed.user_id ? { ...s, driver_user_id: null } : s
      );
    }
    this.broadcastDelta({ memberDeletedId: memberId });
    this.emit();
  }

  async updateInvitationName(invitationId: string, invitedName: string): Promise<void> {
    const trimmed = invitedName.trim();
    if (trimmed.length < 2) throw new Error("Employee name must be at least 2 characters.");
    const sb = createClient();
    const { error } = await sb.rpc("update_invitation_name", {
      p_invitation_id: invitationId,
      p_invited_name: trimmed,
    });
    if (error) throw new Error(error.message);

    this.markSelfMutation(invitationId);
    let updatedInv: InvitationItem | null = null;
    this.cache.invitations = this.cache.invitations.map((inv) => {
      if (inv.id !== invitationId) return inv;
      updatedInv = { ...inv, invited_name: trimmed };
      return updatedInv;
    });
    if (updatedInv) {
      this.broadcastDelta({ invitation: updatedInv });
    }
    this.emit();
  }

  async deleteOrgInvitation(invitationId: string): Promise<void> {
    const sb = createClient();
    const { error } = await sb.rpc("delete_org_invitation", {
      p_invitation_id: invitationId,
    });
    if (error) throw new Error(error.message);

    this.markSelfMutation(invitationId);
    this.cache.invitations = this.cache.invitations.filter((inv) => inv.id !== invitationId);
    this.broadcastDelta({ invitationDeletedId: invitationId });
    this.emit();
  }

  async upsertSku(sku: {
    id?: string;
    sku_code: string;
    name: string;
    category: string;
    unit: string;
    case_weight_kg: number;
    description?: string;
    barcode?: string;
    purchase_price?: number;
    selling_price?: number;
    reorder_level?: number;
    active?: boolean;
  }) {
    const orgId = this.getOrgId();
    if (!orgId) throw new Error("No active organization");
    const sb = createClient();

    const rpcRes = await sb.rpc("upsert_sku_safe", {
      p_org_id: orgId,
      p_sku_code: sku.sku_code.trim().toUpperCase(),
      p_name: sku.name.trim(),
      p_category: sku.category.trim() || "General",
      p_unit: sku.unit.trim() || "Unit",
      p_case_weight_kg: sku.case_weight_kg,
      p_description: sku.description ?? null,
      p_barcode: sku.barcode ? sku.barcode.trim() : null,
      p_purchase_price: sku.purchase_price ?? null,
      p_selling_price: sku.selling_price ?? null,
      p_reorder_level: sku.reorder_level !== undefined ? Math.max(0, Math.round(sku.reorder_level)) : null,
      p_active: sku.active ?? true,
    });

    let data: unknown = null;
    let error: { message: string } | null = null;

    if (!rpcRes.error && rpcRes.data) {
      data = Array.isArray(rpcRes.data) ? rpcRes.data[0] : rpcRes.data;
    } else if (
      rpcRes.error &&
      !rpcRes.error.message.toLowerCase().includes("could not find the function") &&
      !rpcRes.error.message.toLowerCase().includes("does not exist")
    ) {
      error = rpcRes.error;
    } else {
      const basePayload = {
        ...(sku.id ? { id: sku.id } : {}),
        organization_id: orgId,
        sku_code: sku.sku_code.trim().toUpperCase(),
        name: sku.name.trim(),
        category: sku.category.trim() || "General",
        unit: sku.unit.trim() || "Unit",
        case_weight_kg: sku.case_weight_kg,
        description: sku.description ?? null,
        active: sku.active ?? true,
      };

      const fullPayload = {
        ...basePayload,
        ...(sku.barcode ? { barcode: sku.barcode.trim() } : {}),
        ...(sku.purchase_price !== undefined ? { purchase_price: sku.purchase_price } : {}),
        ...(sku.selling_price !== undefined ? { selling_price: sku.selling_price } : {}),
        ...(sku.reorder_level !== undefined ? { reorder_level: Math.max(0, Math.round(sku.reorder_level)) } : {}),
      };

      let res = await sb
        .from("skus")
        .upsert(fullPayload, { onConflict: "organization_id,sku_code" })
        .select("id, organization_id, sku_code, name, category, unit, description, case_weight_kg, active")
        .single();

      if (res.error && res.error.message.toLowerCase().includes("does not exist")) {
        res = await sb
          .from("skus")
          .upsert(basePayload, { onConflict: "organization_id,sku_code" })
          .select("id, organization_id, sku_code, name, category, unit, description, case_weight_kg, active")
          .single();
      }
      data = res.data;
      error = res.error;
    }

    if (error || !data) throw new Error(error?.message ?? "Failed to save SKU");
    const saved = data as SkuItem;
    this.cache.skus = [saved, ...this.cache.skus.filter((s) => s.id !== saved.id)].sort((a, b) =>
      a.sku_code.localeCompare(b.sku_code)
    );
    this.recordActivity({
      activityType: sku.id ? "SKU_UPDATED" : "SKU_CREATED",
      entityType: "sku",
      entityId: saved.id,
      newData: { sku_code: saved.sku_code, name: saved.name },
    });
    this.markSelfMutation(saved.id);
    this.broadcastDelta({ sku: saved });
    this.emit();
    return saved;
  }

  getSimStatus(): SimStatus {
    return {
      running: this.simRunning,
      speed: this.simSpeed,
      base_warp: 1,
      sim_now: new Date().toISOString(),
      active_scenarios: [],
      judge_hud_step: null,
      tick_count: this.tickCount,
    };
  }

  async controlSim(action: "play" | "pause" | "step" | "speed" | "reset", _speed?: number) {
    this.ensureCacheLoaded();
    if (action === "reset") {
      this.cache.shipments = [];
      this.cache.eventsByShipment = {};
      this.cache.inventoryRows = [];
      this.cache.restockOrders = [];
      this.cache.alerts = [];
      this.cache.rejections = [];
      this.cache.ticker = [];
      this.cache.pendingOps = [{ id: `reset-${Date.now()}`, kind: "RESET_ALL", entityKey: "all" }];
      this.pushTicker({
        type: "sim.status",
        title: "Board reset",
        detail: "Cleared local cache and queued database wipe",
        severity: "info",
      });
      this.emit();
      this.scheduleFlush(150);
      return;
    }
    this.emit();
  }

  async toggleVehicleSignal(vehicleId: string, state: "lost" | "restored") {
    this.ensureCacheLoaded();
    this.cache.vehicles = this.cache.vehicles.map((v) =>
      v.id === vehicleId ? { ...v, dead_zone_active: state === "lost" } : v
    );
    const changedVehicle = this.cache.vehicles.find((v) => v.id === vehicleId);
    if (changedVehicle) {
      this.markSelfMutation(vehicleId);
      this.broadcastDelta({ vehicle: changedVehicle });
    }
    this.enqueueOp({
      id: `vehsig-${vehicleId}`,
      kind: "VEHICLE_SIGNAL",
      entityKey: vehicleId,
      vehicleId,
      deadZone: state === "lost",
    });

    const affected = this.cache.shipments.find(
      (s) =>
        s.vehicle_id === vehicleId &&
        s.current_status !== "DELIVERED" &&
        s.current_status !== "CANCELLED"
    );
    if (affected) {
      const lost = state === "lost";
      const updated: ExtendedShipment = {
        ...affected,
        signal_lost: lost,
        display_status: lost ? "SIGNAL_LOST" : affected.current_status,
      };
      this.cache.shipments = this.cache.shipments.map((s) => (s.id === affected.id ? updated : s));
      this.enqueueOp({
        id: `sig-${affected.id}-${nowMsString()}`,
        kind: "UPDATE_SHIPMENT_PATCH",
        entityKey: affected.id,
        shipmentId: affected.id,
        patch: {
          signal_lost: lost,
          display_status: updated.display_status,
        },
      });
      if (lost) {
        const al: AlertItem = {
          id: generateUuid(),
          shipment_id: affected.id,
          tracking_code: affected.tracking_code,
          alert_type: "SIGNAL_LOST",
          severity: "CRITICAL",
          status: "OPEN",
          title: `Signal lost for ${affected.tracking_code}`,
          explanation: "Vehicle stopped transmitting GPS updates along corridor.",
          evidence: { vehicle_id: vehicleId },
          opened_at: new Date().toISOString(),
          acknowledged_at: null,
          resolved_at: null,
          resolution: null,
        };
        this.cache.alerts = [al, ...this.cache.alerts];
        this.enqueueOp({
          id: `al-${al.id}`,
          kind: "UPSERT_ALERT",
          entityKey: al.id,
          alertId: al.id,
          payload: { ...al, organization_id: this.getOrgId(), warehouse_id: affected.origin_warehouse_id ?? null },
        });
      }
      this.emit();
    }
  }

  getTicker(): TickerItem[] {
    this.ensureCacheLoaded();
    return this.cache.ticker;
  }
}

function nowMsString(): string {
  return String(Date.now());
}

export const supabaseStore = new CacheFirstSupabaseStore();
