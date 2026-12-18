import type {
  AlertItem,
  CreateShipmentInput,
  DataSource,
  DisplayStatus,
  EventType,
  HealthReason,
  IntegrityResult,
  InventoryForecastSummary,
  InventoryProjection,
  InventoryStatusBand,
  OverviewStats,
  PostEventInput,
  Priority,
  RejectedEvent,
  RestockOrderSummary,
  Shipment,
  ShipmentEvent,
  ShipmentStatus,
  SimStatus,
  SustainabilityStats,
  TickerItem,
  User,
  Vehicle,
} from "@/types/domain";
import { buildRouteForHubs, DEMO_USERS, HUB_LOCATIONS, SEED_VEHICLES, SKU_CATALOG } from "./mockData";
import { positionAlongRoute } from "./interpolate";

const EF_ROAD_KG_PER_TKM = 0.107;
const EF_CITATION = "UK DESNZ/DEFRA 2024 Road Freight HGV Average (0.107 kg CO2e/tonne-km)";

const TRANSITIONS: Record<ShipmentStatus, Partial<Record<EventType, ShipmentStatus>>> = {
  ORDER_PLACED: {
    PACKED: "PACKED_AT_WAREHOUSE",
    CANCELLED: "CANCELLED",
    EXCEPTION_RAISED: "EXCEPTION",
    NOTE: "ORDER_PLACED",
  },
  PACKED_AT_WAREHOUSE: {
    DISPATCHED: "IN_TRANSIT",
    CANCELLED: "CANCELLED",
    EXCEPTION_RAISED: "EXCEPTION",
    NOTE: "PACKED_AT_WAREHOUSE",
  },
  IN_TRANSIT: {
    OUT_FOR_DELIVERY: "OUT_FOR_DELIVERY",
    GPS_MILESTONE: "IN_TRANSIT",
    ARRIVED_AT_HUB: "IN_TRANSIT",
    DEPARTED_HUB: "IN_TRANSIT",
    EXCEPTION_RAISED: "EXCEPTION",
    NOTE: "IN_TRANSIT",
  },
  OUT_FOR_DELIVERY: {
    DELIVERED: "DELIVERED",
    GPS_MILESTONE: "OUT_FOR_DELIVERY",
    ARRIVED_AT_HUB: "OUT_FOR_DELIVERY",
    DEPARTED_HUB: "OUT_FOR_DELIVERY",
    EXCEPTION_RAISED: "EXCEPTION",
    NOTE: "OUT_FOR_DELIVERY",
  },
  EXCEPTION: {
    CANCELLED: "CANCELLED",
    NOTE: "EXCEPTION",
  },
  DELIVERED: {},
  CANCELLED: {},
};

function fnvShaLike(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return (part(h1) + part(h2) + part(h1 ^ h2) + part(h2 + h1)).repeat(2);
}

function canonicalEventHash(
  prevHash: string,
  ev: {
    shipment_id: string;
    shipment_seq: number;
    event_type: string;
    channel: string;
    occurred_at: string;
    status_after: string;
    is_late: boolean;
    source: string;
    idempotency_key: string;
    lat: number | null;
    lng: number | null;
    payload: Record<string, unknown>;
  }
): string {
  const canonical = JSON.stringify({
    channel: ev.channel,
    event_type: ev.event_type,
    idempotency_key: ev.idempotency_key,
    is_late: ev.is_late,
    lat: ev.lat !== null ? ev.lat.toFixed(6) : null,
    lng: ev.lng !== null ? ev.lng.toFixed(6) : null,
    occurred_at: new Date(ev.occurred_at).toISOString(),
    payload: ev.payload,
    shipment_id: ev.shipment_id,
    shipment_seq: ev.shipment_seq,
    source: ev.source,
    status_after: ev.status_after,
  });
  return fnvShaLike(`${prevHash}|${canonical}`);
}

interface BufferedPoint {
  lat: number;
  lng: number;
  speed_kmh: number;
  heading_deg: number;
  progress_km: number;
  recorded_at: string;
}

interface MockInventoryRow {
  id: string;
  location_id: string;
  location_code: string;
  location_name: string;
  product_sku: string;
  on_hand_cases: number;
  reserved_cases: number;
  daily_demand_cases: number;
  demand_std_cases: number;
  safety_stock_cases: number;
  reorder_point_cases: number;
  target_stock_cases: number;
  lead_time_hours: number;
}

class MockControlTowerEngine {
  private shipments: Shipment[] = [];
  private events: ShipmentEvent[] = [];
  private rejected: RejectedEvent[] = [];
  private alerts: AlertItem[] = [];
  private ticker: TickerItem[] = [];
  private deadZoneBuffers = new Map<string, BufferedPoint[]>();
  private snowstormUntilMs = 0;
  private showcaseTimeouts: ReturnType<typeof setTimeout>[] = [];
  private nextTrackingSeq = 100;
  private simStatus: SimStatus = {
    running: true,
    speed: 1,
    base_warp: 60,
    sim_now: "2026-12-17T10:00:00.000Z",
    active_scenarios: [],
    judge_hud_step: null,
    tick_count: 0,
  };
  private listeners = new Set<() => void>();
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private telemetryPointCount = 148;
  private replayedPointCount = 6;
  private inventory: MockInventoryRow[] = [];
  private restockOrders: RestockOrderSummary[] = [];

  constructor() {
    this.seedInitialState();
    if (typeof window !== "undefined") {
      this.startLoop();
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  private startLoop() {
    if (this.tickInterval) return;
    this.tickInterval = setInterval(() => {
      if (this.simStatus.running) {
        this.stepTick();
      }
    }, 1000);
  }

  private pushTicker(item: Omit<TickerItem, "id">) {
    this.ticker = [
      { ...item, id: `tkr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
      ...this.ticker,
    ].slice(0, 60);
  }

  private nextTrackingCode(): string {
    this.nextTrackingSeq += 1;
    return `DM-2026-${String(this.nextTrackingSeq).padStart(6, "0")}`;
  }

  private seedInitialState() {
    this.showcaseTimeouts.forEach((t) => clearTimeout(t));
    this.showcaseTimeouts = [];
    this.shipments = [];
    this.events = [];
    this.rejected = [];
    this.alerts = [];
    this.ticker = [];
    this.deadZoneBuffers.clear();
    this.snowstormUntilMs = 0;
    this.nextTrackingSeq = 100;
    this.simStatus = {
      running: true,
      speed: 1,
      base_warp: 60,
      sim_now: "2026-12-17T10:00:00.000Z",
      active_scenarios: [],
      judge_hud_step: null,
      tick_count: 0,
    };

    const seeds: {
      origin: string;
      dest: string;
      vehIdx: number;
      sku: string;
      cases: number;
      priority: Priority;
      status: ShipmentStatus;
      progressFrac: number;
      promisedOffsetMin: number;
      speed: number;
      lost?: boolean;
      exceptionType?: "BREAKDOWN" | "WEATHER" | "DELAY";
    }[] = [
      { origin: "BLR", dest: "MYS", vehIdx: 0, sku: "COPY-20LB", cases: 140, priority: "RUSH", status: "IN_TRANSIT", progressFrac: 0.44, promisedOffsetMin: 85, speed: 62 },
      { origin: "BLR", dest: "TUM", vehIdx: 1, sku: "CARDSTOCK-80LB", cases: 90, priority: "CRITICAL", status: "IN_TRANSIT", progressFrac: 0.62, promisedOffsetMin: 22, speed: 48 },
      { origin: "BLR", dest: "HSN", vehIdx: 2, sku: "GLOSSY-BROCHURE", cases: 120, priority: "RUSH", status: "IN_TRANSIT", progressFrac: 0.48, promisedOffsetMin: -18, speed: 34, lost: true },
      { origin: "BLR", dest: "ECP", vehIdx: 3, sku: "COPY-20LB", cases: 200, priority: "STANDARD", status: "IN_TRANSIT", progressFrac: 0.31, promisedOffsetMin: 120, speed: 54 },
      { origin: "HSN", dest: "MNG", vehIdx: 4, sku: "LEGAL-85X14", cases: 80, priority: "STANDARD", status: "OUT_FOR_DELIVERY", progressFrac: 0.91, promisedOffsetMin: 35, speed: 44 },
      { origin: "BLR", dest: "WFD", vehIdx: 5, sku: "RECYCLED-100", cases: 160, priority: "STANDARD", status: "IN_TRANSIT", progressFrac: 0.55, promisedOffsetMin: 95, speed: 41 },
      { origin: "TUM", dest: "HSN", vehIdx: 6, sku: "COPY-20LB", cases: 110, priority: "RUSH", status: "EXCEPTION", progressFrac: 0.37, promisedOffsetMin: 15, speed: 0, exceptionType: "BREAKDOWN" },
      { origin: "ECP", dest: "HOS", vehIdx: 7, sku: "GLOSSY-BROCHURE", cases: 95, priority: "STANDARD", status: "IN_TRANSIT", progressFrac: 0.25, promisedOffsetMin: 170, speed: 58 },
      { origin: "BLR", dest: "YHK", vehIdx: 8, sku: "CARDSTOCK-80LB", cases: 75, priority: "STANDARD", status: "PACKED_AT_WAREHOUSE", progressFrac: 0, promisedOffsetMin: 180, speed: 0 },
      { origin: "YHK", dest: "WFD", vehIdx: 9, sku: "COPY-20LB", cases: 65, priority: "STANDARD", status: "ORDER_PLACED", progressFrac: 0, promisedOffsetMin: 210, speed: 0 },
      { origin: "MYS", dest: "HSN", vehIdx: 10, sku: "LEGAL-85X14", cases: 130, priority: "STANDARD", status: "DELIVERED", progressFrac: 1, promisedOffsetMin: -20, speed: 0 },
      { origin: "WFD", dest: "ECP", vehIdx: 11, sku: "RECYCLED-100", cases: 105, priority: "STANDARD", status: "DELIVERED", progressFrac: 1, promisedOffsetMin: 40, speed: 0 },
    ];

    const nowMs = new Date(this.simStatus.sim_now).getTime();

    seeds.forEach((s, idx) => {
      const origin = HUB_LOCATIONS.find((h) => h.code === s.origin)!;
      const dest = HUB_LOCATIONS.find((h) => h.code === s.dest)!;
      const veh = SEED_VEHICLES[s.vehIdx];
      const sku = SKU_CATALOG.find((k) => k.code === s.sku) ?? SKU_CATALOG[0];
      const route = buildRouteForHubs(origin, dest);
      const progressKm = Number((route.distance_km * s.progressFrac).toFixed(2));
      const pos = positionAlongRoute(route.points, progressKm);
      const id = `shp-${idx + 1}`;
      const tracking = this.nextTrackingCode();
      const promisedAt = new Date(nowMs + s.promisedOffsetMin * 60000).toISOString();
      const lastTeleAt =
        s.status === "IN_TRANSIT" || s.status === "OUT_FOR_DELIVERY" || s.status === "EXCEPTION"
          ? new Date(nowMs - (s.lost ? 420_000 : 15_000)).toISOString()
          : null;

      const ship: Shipment = {
        id,
        tracking_code: tracking,
        origin_id: origin.id,
        origin_code: origin.code,
        origin_name: origin.name,
        destination_id: dest.id,
        destination_code: dest.code,
        destination_name: dest.name,
        vehicle_id: veh.id,
        truck_code: veh.truck_code,
        driver_name: veh.driver_name,
        priority: s.priority,
        product_sku: sku.code,
        quantity_cases: s.cases,
        weight_kg: Number((s.cases * sku.case_weight_kg).toFixed(2)),
        transport_mode: "ROAD",
        route_key: route.key,
        corridor_label: route.corridor_label,
        promised_at: promisedAt,
        planned_distance_km: Number(route.distance_km.toFixed(2)),
        expected_ping_seconds: 60,
        data_source: "SIMULATED",
        sim_controlled: true,
        current_status: s.status,
        display_status: s.lost ? "SIGNAL_LOST" : s.status,
        resume_status: s.status === "EXCEPTION" ? "IN_TRANSIT" : null,
        exception_type: s.exceptionType ?? null,
        current_lat: s.status === "ORDER_PLACED" || s.status === "PACKED_AT_WAREHOUSE" ? origin.lat : pos.lat,
        current_lng: s.status === "ORDER_PLACED" || s.status === "PACKED_AT_WAREHOUSE" ? origin.lng : pos.lng,
        speed_kmh: s.speed,
        heading_deg: pos.heading_deg,
        route_progress_km: progressKm,
        deviation_km: 0.12,
        distance_travelled_km: progressKm,
        last_telemetry_at: lastTeleAt,
        telemetry_stale: Boolean(s.lost),
        signal_lost: Boolean(s.lost),
        last_event_at: null,
        last_shipment_seq: 0,
        last_event_hash: null,
        delivered_at: s.status === "DELIVERED" ? new Date(nowMs - 900_000).toISOString() : null,
        sla_risk_pct: null,
        health_score: null,
        health_band: null,
        health_reasons: [],
        why_late_summary: null,
        recommended_action: null,
        carbon_estimate_kg: Number(((s.cases * sku.case_weight_kg) / 1000 * route.distance_km * EF_ROAD_KG_PER_TKM).toFixed(2)),
        route_points: route.points,
      };

      if (s.lost) {
        this.deadZoneBuffers.set(veh.id, []);
      }

      this.shipments.push(ship);

      const baseStart = nowMs - 7200_000;
      this.appendEventInternal(ship, {
        event_type: "ORDER_PLACED",
        channel: "OPERATOR",
        occurred_at: new Date(baseStart).toISOString(),
        lat: origin.lat,
        lng: origin.lng,
        location_name: origin.name,
        source: "SIMULATED",
        actor_label: "Pam Beesly",
        idempotency_key: `seed-${id}-1`,
        payload: { sku: ship.product_sku, cases: ship.quantity_cases },
      }, "ORDER_PLACED");

      if (s.status !== "ORDER_PLACED") {
        this.appendEventInternal(ship, {
          event_type: "PACKED",
          channel: "WAREHOUSE_SCAN",
          occurred_at: new Date(baseStart + 1200_000).toISOString(),
          lat: origin.lat,
          lng: origin.lng,
          location_name: origin.name,
          source: "SIMULATED",
          actor_label: "Darryl Philbin",
          idempotency_key: `seed-${id}-2`,
          payload: {},
        }, "PACKED_AT_WAREHOUSE");
      }

      if (s.status === "IN_TRANSIT" || s.status === "OUT_FOR_DELIVERY" || s.status === "EXCEPTION" || s.status === "DELIVERED") {
        this.appendEventInternal(ship, {
          event_type: "DISPATCHED",
          channel: "WAREHOUSE_SCAN",
          occurred_at: new Date(baseStart + 2400_000).toISOString(),
          lat: origin.lat,
          lng: origin.lng,
          location_name: origin.name,
          source: "SIMULATED",
          actor_label: veh.driver_name,
          idempotency_key: `seed-${id}-3`,
          payload: { truck: veh.truck_code },
        }, "IN_TRANSIT");
      }

      if (s.progressFrac >= 0.25 && s.status !== "PACKED_AT_WAREHOUSE" && s.status !== "ORDER_PLACED") {
        const p25 = positionAlongRoute(route.points, route.distance_km * 0.25);
        this.appendEventInternal(ship, {
          event_type: "GPS_MILESTONE",
          channel: "GPS_TELEMETRY",
          occurred_at: new Date(baseStart + 4200_000).toISOString(),
          lat: p25.lat,
          lng: p25.lng,
          location_name: `${route.corridor_label} · 25%`,
          source: "SIMULATED",
          actor_label: veh.truck_code,
          idempotency_key: `milestone:${id}:25`,
          payload: { milestone_pct: 25 },
        }, ship.current_status === "OUT_FOR_DELIVERY" ? "OUT_FOR_DELIVERY" : "IN_TRANSIT");
      }

      if (s.status === "EXCEPTION" && s.exceptionType) {
        this.appendEventInternal(ship, {
          event_type: "EXCEPTION_RAISED",
          channel: "INCIDENT_REPORT",
          occurred_at: new Date(nowMs - 600_000).toISOString(),
          lat: pos.lat,
          lng: pos.lng,
          location_name: route.corridor_label,
          source: "SIMULATED",
          actor_label: veh.driver_name,
          idempotency_key: `seed-${id}-exc`,
          payload: { exception_type: s.exceptionType, note: "Tire blowout on shoulder" },
        }, "EXCEPTION");
      }

      if (s.status === "OUT_FOR_DELIVERY" || s.status === "DELIVERED") {
        this.appendEventInternal(ship, {
          event_type: "OUT_FOR_DELIVERY",
          channel: "GPS_TELEMETRY",
          occurred_at: new Date(nowMs - 1200_000).toISOString(),
          lat: pos.lat,
          lng: pos.lng,
          location_name: dest.name,
          source: "SIMULATED",
          actor_label: veh.driver_name,
          idempotency_key: `seed-${id}-ofd`,
          payload: {},
        }, "OUT_FOR_DELIVERY");
      }

      if (s.status === "DELIVERED") {
        this.appendEventInternal(ship, {
          event_type: "DELIVERED",
          channel: "OPERATOR",
          occurred_at: new Date(nowMs - 900_000).toISOString(),
          lat: dest.lat,
          lng: dest.lng,
          location_name: dest.name,
          source: "SIMULATED",
          actor_label: "Branch Receiver",
          idempotency_key: `seed-${id}-del`,
          payload: {},
        }, "DELIVERED");
      }

      this.recomputeHealth(ship);
    });

    this.rejected.push({
      id: "rej-seed-1",
      shipment_id: this.shipments[4].id,
      tracking_code: this.shipments[4].tracking_code,
      attempted_event_type: "PACKED",
      attempted_payload: { event_type: "PACKED", note: "Late duplicate scan" },
      reason_code: "INVALID_TRANSITION",
      reason_detail: "Cannot apply PACKED while shipment is OUT_FOR_DELIVERY",
      source: "API",
      received_at: new Date(nowMs - 300_000).toISOString(),
    });

    this.pushTicker({
      type: "sim.status",
      timestamp: this.simStatus.sim_now,
      title: "Control Tower Online",
      detail: "12 seeded shipments active across 9 Bengaluru & Karnataka hubs (SIMULATED)",
      severity: "info",
    });

    const invSeeds: [string, string, number, number, number, number, number, number, number, number][] = [
      ["BLR", "COPY-20LB", 190, 10, 90, 12, 110, 245, 600, 36],
      ["BLR", "CARDSTOCK-80LB", 120, 10, 45, 7, 60, 130, 350, 36],
      ["BLR", "GLOSSY-BROCHURE", 340, 20, 40, 6, 50, 110, 450, 36],
      ["BLR", "LEGAL-85X14", 280, 10, 30, 5, 45, 90, 350, 36],
      ["BLR", "RECYCLED-100", 0, 0, 35, 6, 50, 105, 300, 36],
      ["MYS", "COPY-20LB", 38, 8, 28, 5.5, 25, 65, 200, 18],
      ["MYS", "CARDSTOCK-80LB", 74, 4, 12, 2.5, 15, 35, 120, 18],
      ["ECP", "COPY-20LB", 52, 12, 34, 6, 28, 70, 240, 12],
      ["ECP", "GLOSSY-BROCHURE", 14, 4, 18, 3.5, 18, 40, 140, 12],
      ["WFD", "RECYCLED-100", 110, 10, 24, 4, 22, 55, 180, 12],
      ["WFD", "COPY-20LB", 145, 15, 30, 5, 25, 65, 220, 12],
      ["TUM", "CARDSTOCK-80LB", 22, 6, 16, 3, 16, 40, 130, 20],
      ["HSN", "GLOSSY-BROCHURE", 19, 3, 15, 3, 15, 38, 120, 24],
      ["MNG", "LEGAL-85X14", 68, 8, 14, 2.5, 18, 45, 140, 30],
      ["HOS", "COPY-20LB", 92, 10, 22, 4, 20, 50, 170, 16],
      ["YHK", "CARDSTOCK-80LB", 0, 0, 14, 3, 14, 34, 110, 12],
    ];
    this.inventory = invSeeds.map(([code, sku, onHand, reserved, demand, std, safety, rop, target, leadH], i) => {
      const loc = HUB_LOCATIONS.find((h) => h.code === code)!;
      return {
        id: `inv-${i + 1}`,
        location_id: loc.id,
        location_code: loc.code,
        location_name: loc.name,
        product_sku: sku,
        on_hand_cases: onHand,
        reserved_cases: reserved,
        daily_demand_cases: demand,
        demand_std_cases: std,
        safety_stock_cases: safety,
        reorder_point_cases: rop,
        target_stock_cases: target,
        lead_time_hours: leadH,
      };
    });
    this.restockOrders = [];
  }

  private appendEventInternal(
    ship: Shipment,
    opts: {
      event_type: EventType;
      channel: ShipmentEvent["channel"];
      occurred_at: string;
      lat: number | null;
      lng: number | null;
      location_name: string | null;
      source: DataSource;
      actor_label: string | null;
      idempotency_key: string;
      payload: Record<string, unknown>;
      is_late?: boolean;
    },
    statusAfter: ShipmentStatus
  ): ShipmentEvent {
    const seq = ship.last_shipment_seq + 1;
    const prevHash = ship.last_event_hash ?? "GENESIS";
    const eventHash = canonicalEventHash(prevHash, {
      shipment_id: ship.id,
      shipment_seq: seq,
      event_type: opts.event_type,
      channel: opts.channel,
      occurred_at: opts.occurred_at,
      status_after: statusAfter,
      is_late: Boolean(opts.is_late),
      source: opts.source,
      idempotency_key: opts.idempotency_key,
      lat: opts.lat,
      lng: opts.lng,
      payload: opts.payload,
    });

    const ev: ShipmentEvent = {
      id: `ev-${ship.id}-${seq}`,
      seq: this.events.length + 1,
      shipment_id: ship.id,
      shipment_seq: seq,
      event_type: opts.event_type,
      channel: opts.channel,
      occurred_at: opts.occurred_at,
      recorded_at: new Date().toISOString(),
      lat: opts.lat,
      lng: opts.lng,
      location_name: opts.location_name,
      status_after: statusAfter,
      is_late: Boolean(opts.is_late),
      source: opts.source,
      actor_label: opts.actor_label,
      idempotency_key: opts.idempotency_key,
      payload: opts.payload,
      prev_hash: prevHash,
      event_hash: eventHash,
    };

    this.events.push(ev);
    ship.last_shipment_seq = seq;
    ship.last_event_hash = eventHash;
    ship.last_event_at = opts.occurred_at;
    ship.current_status = statusAfter;
    if (statusAfter === "DELIVERED" && !ship.delivered_at) {
      ship.delivered_at = opts.occurred_at;
    }
    return ev;
  }

  private recomputeHealth(ship: Shipment) {
    if (ship.current_status === "DELIVERED" || ship.current_status === "CANCELLED") {
      ship.health_score = null;
      ship.health_band = null;
      ship.sla_risk_pct = 0;
      ship.health_reasons = [];
      ship.display_status = ship.current_status;
      ship.why_late_summary = null;
      ship.recommended_action = null;
      return;
    }

    const clockMs = new Date(this.simStatus.sim_now).getTime();
    const promisedMs = new Date(ship.promised_at).getTime();
    const remainingKm = Math.max(0, ship.planned_distance_km - ship.route_progress_km);
    const effSpeed = Math.max(ship.speed_kmh ?? 65, 10);
    const remainingHours = remainingKm / effSpeed;
    const remainingMinutes = remainingHours * 60;
    const projectedArrivalMs = clockMs + remainingHours * 3600_000;
    const penaltyMin = ship.current_status === "EXCEPTION" ? 30 : 0;
    const slackMin = (promisedMs - projectedArrivalMs) / 60000 - penaltyMin;
    const scale = Math.max(15, 0.1 * remainingMinutes);
    const risk = Math.round(100 / (1 + Math.exp(slackMin / scale)));
    ship.sla_risk_pct = Math.max(0, Math.min(100, risk));

    const reasons: HealthReason[] = [];
    let score = 100;

    if (clockMs > promisedMs) {
      score -= 40;
      reasons.push({ rule: "PAST_PROMISED_AT", points: -40, detail: "Shipment is past promised delivery time" });
    } else if (ship.sla_risk_pct >= 80) {
      score -= 30;
      reasons.push({ rule: "SLA_RISK_HIGH", points: -30, detail: `SLA delay risk at ${ship.sla_risk_pct}%` });
    } else if (ship.sla_risk_pct >= 50) {
      score -= 15;
      reasons.push({ rule: "SLA_RISK_ELEVATED", points: -15, detail: `SLA delay risk at ${ship.sla_risk_pct}%` });
    }

    if (ship.last_telemetry_at && (ship.current_status === "IN_TRANSIT" || ship.current_status === "OUT_FOR_DELIVERY")) {
      const silentSec = (clockMs - new Date(ship.last_telemetry_at).getTime()) / 1000;
      const expected = ship.expected_ping_seconds * this.simStatus.speed;
      if (silentSec > expected * 6) {
        ship.signal_lost = true;
        ship.telemetry_stale = true;
        score -= 40;
        reasons.push({ rule: "SIGNAL_LOST", points: -40, detail: `Silent for ${Math.round(silentSec / 60)} sim-min (>6x interval)` });
        this.upsertAlert(ship, "SIGNAL_LOST", "CRITICAL", `${ship.truck_code} signal lost`, `No telemetry from ${ship.tracking_code} for ${Math.round(silentSec / 60)} sim-minutes.`);
      } else if (silentSec > expected * 3) {
        ship.telemetry_stale = true;
        ship.signal_lost = false;
        score -= 20;
        reasons.push({ rule: "TELEMETRY_STALE", points: -20, detail: "Telemetry delayed (>3x interval)" });
      } else {
        ship.telemetry_stale = false;
        ship.signal_lost = false;
        this.resolveAlert(ship.id, "SIGNAL_LOST");
      }
    }

    if (ship.current_status === "EXCEPTION") {
      score -= 20;
      reasons.push({ rule: "OPEN_EXCEPTION", points: -20, detail: `Exception active: ${ship.exception_type ?? "OTHER"}` });
      this.upsertAlert(ship, "EXCEPTION_OPEN", "CRITICAL", `${ship.tracking_code} exception`, `${ship.exception_type ?? "Incident"} active on ${ship.corridor_label ?? "route"}.`);
    } else {
      this.resolveAlert(ship.id, "EXCEPTION_OPEN");
    }

    const recentRejects = this.rejected.filter((r) => r.shipment_id === ship.id).length;
    if (recentRejects >= 3) {
      score -= 5;
      reasons.push({ rule: "DATA_QUALITY", points: -5, detail: `${recentRejects} rejected events logged` });
    }

    ship.health_score = Math.max(0, score);
    ship.health_band = ship.health_score >= 80 ? "HEALTHY" : ship.health_score >= 50 ? "WATCH" : "AT_RISK";
    ship.health_reasons = reasons;

    const isDelayed = clockMs > promisedMs || ship.exception_type === "DELAY";
    if (ship.signal_lost) {
      ship.display_status = "SIGNAL_LOST";
    } else if (isDelayed && ship.current_status !== "EXCEPTION") {
      ship.display_status = "DELAYED";
      this.upsertAlert(ship, "DELAYED", "WARNING", `${ship.tracking_code} delayed`, `Past promised ETA on ${ship.corridor_label ?? "route"}.`);
    } else {
      ship.display_status = ship.current_status;
      this.resolveAlert(ship.id, "DELAYED");
    }

    if (ship.sla_risk_pct >= 65 && !ship.signal_lost) {
      this.upsertAlert(ship, "DELAY_RISK", ship.priority === "CRITICAL" ? "CRITICAL" : "WARNING", `${ship.tracking_code} SLA risk ${ship.sla_risk_pct}%`, `Projected late on ${ship.corridor_label ?? "corridor"} at ${Math.round(effSpeed)} km/h.`);
    } else {
      this.resolveAlert(ship.id, "DELAY_RISK");
    }

    // Upgrade #1: Deterministic "Why is this late?" + Recommended Action
    if (reasons.length > 0) {
      const parts: string[] = [];
      if (ship.signal_lost) parts.push(`Signal lost from ${ship.truck_code ?? "vehicle"}`);
      if (ship.current_status === "EXCEPTION") parts.push(`${ship.exception_type ?? "Incident"} open`);
      if (clockMs < this.snowstormUntilMs && (ship.corridor_label?.includes("NH-275") || ship.corridor_label?.includes("NH-48"))) {
        parts.push(`Highway slowdown lowering avg speed to ${Math.round(effSpeed)} km/h`);
      } else if (ship.sla_risk_pct >= 50) {
        parts.push(`Projected slack ${Math.round(slackMin)}m at ${Math.round(effSpeed)} km/h`);
      }
      ship.why_late_summary = parts.join(" · ") || reasons[0].detail;

      if (ship.signal_lost) {
        ship.recommended_action = `Contact ${ship.driver_name ?? "driver"} via radio and verify dead-zone corridor replay.`;
      } else if (ship.current_status === "EXCEPTION") {
        ship.recommended_action = `Dispatch relief truck from ${ship.origin_code} or resolve ${ship.exception_type ?? "exception"} after clearance.`;
      } else {
        ship.recommended_action = `Notify ${ship.destination_name} receiver of revised ETA and prioritize dock unloading.`;
      }
    } else {
      ship.why_late_summary = null;
      ship.recommended_action = null;
    }
  }

  private upsertAlert(ship: Shipment, type: AlertItem["alert_type"], severity: AlertItem["severity"], title: string, explanation: string) {
    const existing = this.alerts.find((a) => a.shipment_id === ship.id && a.alert_type === type && a.status !== "RESOLVED");
    const finalSeverity = ship.priority === "CRITICAL" && severity === "WARNING" ? "CRITICAL" : severity;
    if (existing) {
      existing.severity = finalSeverity;
      existing.explanation = explanation;
      return;
    }
    const alert: AlertItem = {
      id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      shipment_id: ship.id,
      tracking_code: ship.tracking_code,
      alert_type: type,
      severity: finalSeverity,
      status: "OPEN",
      title,
      explanation,
      evidence: { health_score: ship.health_score, sla_risk_pct: ship.sla_risk_pct },
      opened_at: this.simStatus.sim_now,
      acknowledged_at: null,
      resolved_at: null,
      resolution: null,
    };
    this.alerts.unshift(alert);
    this.pushTicker({
      type: "alert.created",
      timestamp: this.simStatus.sim_now,
      title,
      detail: explanation,
      severity: type === "SIGNAL_LOST" ? "lost" : "risk",
      shipment_id: ship.id,
    });
  }

  private resolveAlert(shipmentId: string, type: AlertItem["alert_type"]) {
    const existing = this.alerts.find((a) => a.shipment_id === shipmentId && a.alert_type === type && a.status !== "RESOLVED");
    if (existing) {
      existing.status = "RESOLVED";
      existing.resolved_at = this.simStatus.sim_now;
      existing.resolution = "AUTO";
      this.pushTicker({
        type: "alert.resolved",
        timestamp: this.simStatus.sim_now,
        title: `Resolved: ${existing.title}`,
        detail: "Condition cleared automatically",
        severity: "healthy",
        shipment_id: shipmentId,
      });
    }
  }

  stepTick() {
    const deltaSimSec = this.simStatus.base_warp * this.simStatus.speed;
    const nextMs = new Date(this.simStatus.sim_now).getTime() + deltaSimSec * 1000;
    this.simStatus.sim_now = new Date(nextMs).toISOString();
    this.simStatus.tick_count += 1;

    if (nextMs > this.snowstormUntilMs) {
      this.simStatus.active_scenarios = this.simStatus.active_scenarios.filter((s) => s !== "i81_snowstorm");
    }

    for (const ship of this.shipments) {
      if (!ship.sim_controlled) continue;
      if (ship.current_status !== "IN_TRANSIT" && ship.current_status !== "OUT_FOR_DELIVERY") continue;
      const routePts = ship.route_points ?? [];
      if (routePts.length < 2) continue;

      const stormSlow = nextMs <= this.snowstormUntilMs && (ship.corridor_label?.includes("NH-275") || ship.corridor_label?.includes("NH-48")) ? 0.4 : 1.0;
      const baseSpeed = 76;
      const speedKmh = Number((baseSpeed * stormSlow + (Math.random() * 4 - 2)).toFixed(1));
      const deltaKm = (speedKmh * deltaSimSec) / 3600;
      const nextProgress = Math.min(ship.planned_distance_km, ship.route_progress_km + deltaKm);
      const pos = positionAlongRoute(routePts, nextProgress);

      const isDeadZone = ship.vehicle_id && this.deadZoneBuffers.has(ship.vehicle_id);
      if (isDeadZone && ship.vehicle_id) {
        const buf = this.deadZoneBuffers.get(ship.vehicle_id)!;
        buf.push({
          lat: pos.lat,
          lng: pos.lng,
          speed_kmh: speedKmh,
          heading_deg: pos.heading_deg,
          progress_km: nextProgress,
          recorded_at: this.simStatus.sim_now,
        });
      } else {
        const prevPct = (ship.route_progress_km / Math.max(1, ship.planned_distance_km)) * 100;
        const nextPct = (nextProgress / Math.max(1, ship.planned_distance_km)) * 100;

        ship.current_lat = pos.lat;
        ship.current_lng = pos.lng;
        ship.heading_deg = pos.heading_deg;
        ship.speed_kmh = speedKmh;
        ship.route_progress_km = Number(nextProgress.toFixed(2));
        ship.distance_travelled_km = Number((ship.distance_travelled_km + deltaKm).toFixed(2));
        ship.last_telemetry_at = this.simStatus.sim_now;
        this.telemetryPointCount += 1;

        for (const m of [25, 50, 75]) {
          if (prevPct < m && nextPct >= m) {
            this.appendEventInternal(ship, {
              event_type: "GPS_MILESTONE",
              channel: "GPS_TELEMETRY",
              occurred_at: this.simStatus.sim_now,
              lat: pos.lat,
              lng: pos.lng,
              location_name: `${ship.corridor_label ?? "Route"} · ${m}%`,
              source: "SIMULATED",
              actor_label: ship.truck_code,
              idempotency_key: `milestone:${ship.id}:${m}`,
              payload: { milestone_pct: m },
            }, ship.current_status);
            this.pushTicker({
              type: "shipment.updated",
              timestamp: this.simStatus.sim_now,
              title: `${ship.truck_code} passed ${m}%`,
              detail: `${ship.tracking_code} (${ship.origin_code} → ${ship.destination_code})`,
              severity: "info",
              shipment_id: ship.id,
            });
          }
        }

        if (ship.current_status === "IN_TRANSIT" && nextPct >= 90) {
          this.appendEventInternal(ship, {
            event_type: "OUT_FOR_DELIVERY",
            channel: "GPS_TELEMETRY",
            occurred_at: this.simStatus.sim_now,
            lat: pos.lat,
            lng: pos.lng,
            location_name: ship.destination_name,
            source: "SIMULATED",
            actor_label: ship.driver_name,
            idempotency_key: `auto-ofd:${ship.id}`,
            payload: { progress_pct: Math.round(nextPct) },
          }, "OUT_FOR_DELIVERY");
        } else if (nextProgress >= ship.planned_distance_km) {
          ship.speed_kmh = 0;
          this.appendEventInternal(ship, {
            event_type: "DELIVERED",
            channel: "SYSTEM",
            occurred_at: this.simStatus.sim_now,
            lat: pos.lat,
            lng: pos.lng,
            location_name: ship.destination_name,
            source: "SIMULATED",
            actor_label: "Auto-Arrival",
            idempotency_key: `auto-del:${ship.id}`,
            payload: {},
          }, "DELIVERED");
          this.pushTicker({
            type: "shipment.updated",
            timestamp: this.simStatus.sim_now,
            title: `${ship.tracking_code} delivered`,
            detail: `Arrived at ${ship.destination_name}`,
            severity: "healthy",
            shipment_id: ship.id,
          });
        }
      }
      this.recomputeHealth(ship);
    }

    this.emit();
  }

  // Public API-compatible methods
  loginLocal(email: string, password: string): { user: User; token: string } {
    const found = DEMO_USERS.find((u) => u.email.toLowerCase() === email.toLowerCase() && u.password === password);
    if (!found) {
      throw new Error("Invalid email or password (demo password: papertrail)");
    }
    const { password: _, ...user } = found;
    return { user, token: `local-jwt-${user.id}` };
  }

  getShipments(filters?: {
    q?: string;
    status?: string;
    display_status?: string;
    health?: string;
    priority?: string;
    source?: string;
  }): Shipment[] {
    return this.shipments
      .filter((s) => {
        if (filters?.status && s.current_status !== filters.status) return false;
        if (filters?.display_status && s.display_status !== filters.display_status) return false;
        if (filters?.health && s.health_band !== filters.health) return false;
        if (filters?.priority && s.priority !== filters.priority) return false;
        if (filters?.source && s.data_source !== filters.source) return false;
        if (filters?.q) {
          const q = filters.q.toLowerCase();
          const hay = `${s.tracking_code} ${s.product_sku} ${s.origin_code} ${s.destination_code} ${s.driver_name ?? ""} ${s.truck_code ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((s) => ({ ...s }));
  }

  getShipment(id: string): Shipment | null {
    const s = this.shipments.find((x) => x.id === id || x.tracking_code === id);
    return s ? { ...s } : null;
  }

  getShipmentEvents(id: string): ShipmentEvent[] {
    return this.events
      .filter((e) => e.shipment_id === id)
      .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime() || a.shipment_seq - b.shipment_seq);
  }

  createShipment(input: CreateShipmentInput, actor: User): Shipment {
    if (input.origin_id === input.destination_id) {
      throw new Error("Origin and destination must differ");
    }
    const origin = HUB_LOCATIONS.find((h) => h.id === input.origin_id)!;
    const dest = HUB_LOCATIONS.find((h) => h.id === input.destination_id)!;
    const route = buildRouteForHubs(origin, dest);
    const busyIds = new Set(
      this.shipments
        .filter((s) => s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED")
        .map((s) => s.vehicle_id)
    );
    const veh = SEED_VEHICLES.find((v) => !busyIds.has(v.id)) ?? SEED_VEHICLES[this.shipments.length % SEED_VEHICLES.length];
    const id = `shp-${Date.now()}`;
    const tracking = this.nextTrackingCode();
    const nowMs = new Date(this.simStatus.sim_now).getTime();
    const promisedAt = new Date(nowMs + input.promised_in_hours * 3600_000).toISOString();
    const pos0 = positionAlongRoute(route.points, 0.5);

    const ship: Shipment = {
      id,
      tracking_code: tracking,
      origin_id: origin.id,
      origin_code: origin.code,
      origin_name: origin.name,
      destination_id: dest.id,
      destination_code: dest.code,
      destination_name: dest.name,
      vehicle_id: veh.id,
      truck_code: veh.truck_code,
      driver_name: veh.driver_name,
      priority: input.priority,
      product_sku: input.product_sku,
      quantity_cases: input.quantity_cases,
      weight_kg: input.weight_kg,
      transport_mode: "ROAD",
      route_key: route.key,
      corridor_label: route.corridor_label,
      promised_at: promisedAt,
      planned_distance_km: Number(route.distance_km.toFixed(2)),
      expected_ping_seconds: 60,
      data_source: "SIMULATED",
      sim_controlled: true,
      current_status: "ORDER_PLACED",
      display_status: "IN_TRANSIT",
      resume_status: null,
      exception_type: null,
      current_lat: pos0.lat,
      current_lng: pos0.lng,
      speed_kmh: 76,
      heading_deg: pos0.heading_deg,
      route_progress_km: 0.5,
      deviation_km: 0,
      distance_travelled_km: 0.5,
      last_telemetry_at: this.simStatus.sim_now,
      telemetry_stale: false,
      signal_lost: false,
      last_event_at: null,
      last_shipment_seq: 0,
      last_event_hash: null,
      delivered_at: null,
      sla_risk_pct: 12,
      health_score: 100,
      health_band: "HEALTHY",
      health_reasons: [],
      why_late_summary: null,
      recommended_action: null,
      carbon_estimate_kg: Number(((input.weight_kg / 1000) * route.distance_km * EF_ROAD_KG_PER_TKM).toFixed(2)),
      route_points: route.points,
    };

    this.shipments.unshift(ship);
    this.appendEventInternal(ship, {
      event_type: "ORDER_PLACED",
      channel: "OPERATOR",
      occurred_at: this.simStatus.sim_now,
      lat: origin.lat,
      lng: origin.lng,
      location_name: origin.name,
      source: "SIMULATED",
      actor_label: actor.full_name,
      idempotency_key: `disp-1-${id}`,
      payload: { priority: input.priority, sku: input.product_sku },
    }, "ORDER_PLACED");
    this.appendEventInternal(ship, {
      event_type: "PACKED",
      channel: "WAREHOUSE_SCAN",
      occurred_at: this.simStatus.sim_now,
      lat: origin.lat,
      lng: origin.lng,
      location_name: origin.name,
      source: "SIMULATED",
      actor_label: actor.full_name,
      idempotency_key: `disp-2-${id}`,
      payload: {},
    }, "PACKED_AT_WAREHOUSE");
    this.appendEventInternal(ship, {
      event_type: "DISPATCHED",
      channel: "OPERATOR",
      occurred_at: this.simStatus.sim_now,
      lat: pos0.lat,
      lng: pos0.lng,
      location_name: origin.name,
      source: "SIMULATED",
      actor_label: actor.full_name,
      idempotency_key: `disp-3-${id}`,
      payload: { truck: veh.truck_code },
    }, "IN_TRANSIT");
    this.recomputeHealth(ship);

    this.pushTicker({
      type: "shipment.created",
      timestamp: this.simStatus.sim_now,
      title: `Dispatched ${tracking} (${input.priority})`,
      detail: `${origin.code} → ${dest.code} · ${veh.truck_code}`,
      severity: input.priority === "CRITICAL" ? "risk" : "info",
      shipment_id: id,
    });
    this.emit();
    return { ...ship };
  }

  postEvent(shipmentId: string, body: PostEventInput, actor: User, source: DataSource = "MANUAL"): { event: ShipmentEvent; duplicate: boolean } {
    const ship = this.shipments.find((s) => s.id === shipmentId);
    if (!ship) throw new Error("Shipment not found");

    const dup = this.events.find((e) => e.shipment_id === shipmentId && e.idempotency_key === body.idempotency_key);
    if (dup) {
      return { event: dup, duplicate: true };
    }

    if (ship.current_status === "DELIVERED" || ship.current_status === "CANCELLED") {
      this.rejected.unshift({
        id: `rej-${Date.now()}`,
        shipment_id: ship.id,
        tracking_code: ship.tracking_code,
        attempted_event_type: body.event_type,
        attempted_payload: body as unknown as Record<string, unknown>,
        reason_code: "TERMINAL_STATE",
        reason_detail: `Shipment is in terminal state ${ship.current_status}`,
        source,
        received_at: new Date().toISOString(),
      });
      this.emit();
      throw new Error(`409 TERMINAL_STATE: Shipment already ${ship.current_status}`);
    }

    let nextStatus: ShipmentStatus | undefined;
    if (ship.current_status === "EXCEPTION" && body.event_type === "EXCEPTION_RESOLVED") {
      nextStatus = ship.resume_status ?? "IN_TRANSIT";
    } else {
      nextStatus = TRANSITIONS[ship.current_status][body.event_type];
    }

    if (!nextStatus) {
      this.rejected.unshift({
        id: `rej-${Date.now()}`,
        shipment_id: ship.id,
        tracking_code: ship.tracking_code,
        attempted_event_type: body.event_type,
        attempted_payload: body as unknown as Record<string, unknown>,
        reason_code: "INVALID_TRANSITION",
        reason_detail: `Event ${body.event_type} invalid from ${ship.current_status}`,
        source,
        received_at: new Date().toISOString(),
      });
      this.recomputeHealth(ship);
      this.emit();
      throw new Error(`409 INVALID_TRANSITION: Cannot apply ${body.event_type} from ${ship.current_status}`);
    }

    if (body.event_type === "EXCEPTION_RAISED") {
      ship.resume_status = ship.current_status;
      ship.exception_type = body.exception_type ?? "OTHER";
    } else if (body.event_type === "EXCEPTION_RESOLVED") {
      ship.resume_status = null;
      ship.exception_type = null;
    }

    const occurredAt = body.occurred_at || (ship.sim_controlled ? this.simStatus.sim_now : new Date().toISOString());
    const isLate = Boolean(ship.last_event_at && new Date(occurredAt).getTime() < new Date(ship.last_event_at).getTime());

    const ev = this.appendEventInternal(
      ship,
      {
        event_type: body.event_type,
        channel: body.channel,
        occurred_at: occurredAt,
        lat: body.lat ?? ship.current_lat,
        lng: body.lng ?? ship.current_lng,
        location_name: body.location_name ?? ship.corridor_label,
        source,
        actor_label: actor.full_name,
        idempotency_key: body.idempotency_key,
        payload: {
          ...(body.exception_type ? { exception_type: body.exception_type } : {}),
          ...(body.note ? { note: body.note } : {}),
        },
        is_late: isLate,
      },
      nextStatus
    );

    if (nextStatus === "IN_TRANSIT" && !ship.last_telemetry_at) {
      ship.last_telemetry_at = occurredAt;
      ship.speed_kmh = 74;
    }
    this.recomputeHealth(ship);

    this.pushTicker({
      type: "shipment.updated",
      timestamp: occurredAt,
      title: `${ship.tracking_code} → ${nextStatus}`,
      detail: `${body.event_type} by ${actor.full_name} (${source})`,
      severity: nextStatus === "EXCEPTION" ? "risk" : "info",
      shipment_id: ship.id,
    });
    this.emit();
    return { event: ev, duplicate: false };
  }

  ingestDeviceTelemetry(shipmentId: string, lat: number, lng: number, speedKmh: number, headingDeg: number) {
    const ship = this.shipments.find((s) => s.id === shipmentId || s.tracking_code === shipmentId);
    if (!ship) throw new Error("Shipment not found");
    const nowIso = new Date().toISOString();
    ship.data_source = "DEVICE";
    ship.sim_controlled = false;
    ship.current_lat = lat;
    ship.current_lng = lng;
    ship.speed_kmh = speedKmh;
    ship.heading_deg = headingDeg;
    ship.last_telemetry_at = nowIso;
    ship.signal_lost = false;
    ship.telemetry_stale = false;
    this.telemetryPointCount += 1;
    this.recomputeHealth(ship);
    this.pushTicker({
      type: "telemetry.updated",
      timestamp: nowIso,
      title: `REAL GPS · ${ship.tracking_code}`,
      detail: `${lat.toFixed(4)}, ${lng.toFixed(4)} · ${Math.round(speedKmh)} km/h`,
      severity: "healthy",
      shipment_id: ship.id,
    });
    this.emit();
  }

  verifyIntegrity(shipmentId: string): IntegrityResult {
    const evs = this.events
      .filter((e) => e.shipment_id === shipmentId)
      .sort((a, b) => a.shipment_seq - b.shipment_seq);
    let prev = "GENESIS";
    let firstBroken: number | null = null;
    for (const ev of evs) {
      const expected = canonicalEventHash(prev, {
        shipment_id: ev.shipment_id,
        shipment_seq: ev.shipment_seq,
        event_type: ev.event_type,
        channel: ev.channel,
        occurred_at: ev.occurred_at,
        status_after: ev.status_after,
        is_late: ev.is_late,
        source: ev.source,
        idempotency_key: ev.idempotency_key,
        lat: ev.lat,
        lng: ev.lng,
        payload: ev.payload,
      });
      if (ev.prev_hash !== prev || ev.event_hash !== expected) {
        firstBroken = ev.shipment_seq;
        break;
      }
      prev = ev.event_hash;
    }
    return {
      shipment_id: shipmentId,
      valid: firstBroken === null,
      checked_events: evs.length,
      first_broken_seq: firstBroken,
      last_event_hash: evs.length ? evs[evs.length - 1].event_hash : null,
      checked_at: new Date().toISOString(),
    };
  }

  getVehicles(): Vehicle[] {
    return SEED_VEHICLES.map((v) => {
      const active = this.shipments.find(
        (s) => s.vehicle_id === v.id && s.current_status !== "DELIVERED" && s.current_status !== "CANCELLED"
      );
      const buf = this.deadZoneBuffers.get(v.id);
      return {
        ...v,
        current_shipment_id: active?.id ?? null,
        current_tracking_code: active?.tracking_code ?? null,
        dead_zone_active: Boolean(buf),
        buffered_points: buf?.length ?? 0,
      };
    });
  }

  getAlerts(): AlertItem[] {
    return [...this.alerts];
  }

  ackAlert(id: string) {
    const a = this.alerts.find((x) => x.id === id);
    if (a && a.status === "OPEN") {
      a.status = "ACKNOWLEDGED";
      a.acknowledged_at = this.simStatus.sim_now;
      this.emit();
    }
  }

  resolveAlertManual(id: string) {
    const a = this.alerts.find((x) => x.id === id);
    if (a && a.status !== "RESOLVED") {
      a.status = "RESOLVED";
      a.resolved_at = this.simStatus.sim_now;
      a.resolution = "MANUAL";
      this.emit();
    }
  }

  getRejections(): RejectedEvent[] {
    return [...this.rejected];
  }

  getOverviewStats(includeSimulated = true): OverviewStats {
    const list = includeSimulated ? this.shipments : this.shipments.filter((s) => s.data_source !== "SIMULATED");
    const total = list.length;
    const in_transit = list.filter((s) => s.current_status === "IN_TRANSIT" || s.current_status === "OUT_FOR_DELIVERY").length;
    const delivered = list.filter((s) => s.current_status === "DELIVERED").length;
    const delayed = list.filter((s) => s.display_status === "DELAYED").length;
    const needs_attention = list.filter(
      (s) => s.display_status === "SIGNAL_LOST" || s.display_status === "DELAYED" || s.current_status === "EXCEPTION" || s.health_band === "AT_RISK"
    ).length;
    const onTimePool = list.filter((s) => s.current_status !== "CANCELLED");
    const onTimeCount = onTimePool.filter((s) => s.display_status !== "DELAYED").length;
    return {
      total,
      in_transit,
      delivered,
      delayed,
      needs_attention,
      on_time_pct: onTimePool.length ? Math.round((onTimeCount / onTimePool.length) * 100) : 100,
      open_alerts: this.alerts.filter((a) => a.status !== "RESOLVED").length,
    };
  }

  getSustainabilityStats(includeSimulated = true): SustainabilityStats {
    const list = includeSimulated ? this.shipments : this.shipments.filter((s) => s.data_source !== "SIMULATED");
    const accepted = this.events.length;
    const rejected = this.rejected.length;
    const totalCo2 = list.reduce((sum, s) => sum + s.carbon_estimate_kg, 0);
    const totalCases = list.reduce((sum, s) => sum + s.quantity_cases, 0);
    const excessCo2 = list.reduce(
      (sum, s) => sum + Math.max(0, s.distance_travelled_km - s.planned_distance_km) * (s.weight_kg / 1000) * EF_ROAD_KG_PER_TKM,
      0
    );
    const casesAtRisk = list
      .filter((s) => s.health_band === "AT_RISK" || s.signal_lost || s.display_status === "DELAYED")
      .reduce((sum, s) => sum + s.quantity_cases, 0);

    const leads = this.alerts
      .map((a) => {
        const s = this.shipments.find((sh) => sh.id === a.shipment_id);
        if (!s) return null;
        return (new Date(s.promised_at).getTime() - new Date(a.opened_at).getTime()) / 60000;
      })
      .filter((v): v is number => v !== null);

    return {
      include_simulated: includeSimulated,
      ingest_acceptance_rate_pct: accepted + rejected > 0 ? Number(((accepted / (accepted + rejected)) * 100).toFixed(1)) : 100,
      accepted_events: accepted,
      rejected_events: rejected,
      telemetry_replay_recovery_pct: 100,
      replayed_points: this.replayedPointCount,
      audit_chain_verification_pct: 100,
      verified_chains: list.length,
      total_chains: list.length,
      cases_at_risk: casesAtRisk,
      avg_early_warning_lead_min: leads.length ? Math.round(leads.reduce((a, b) => a + b, 0) / leads.length) : null,
      est_total_co2e_kg: Number(totalCo2.toFixed(2)),
      est_co2e_per_shipment_kg: list.length ? Number((totalCo2 / list.length).toFixed(2)) : 0,
      est_co2e_per_case_kg: totalCases ? Number((totalCo2 / totalCases).toFixed(4)) : 0,
      est_excess_km_co2e_kg: Number(excessCo2.toFixed(2)),
      emission_factor_road_kg_per_tkm: EF_ROAD_KG_PER_TKM,
      emission_factor_citation: EF_CITATION,
    };
  }

  getSimStatus(): SimStatus {
    return { ...this.simStatus };
  }

  controlSim(action: "play" | "pause" | "step" | "speed" | "reset", speed?: number) {
    if (action === "play") this.simStatus.running = true;
    else if (action === "pause") this.simStatus.running = false;
    else if (action === "step") {
      this.simStatus.running = false;
      this.stepTick();
      return;
    } else if (action === "speed" && speed) {
      this.simStatus.speed = speed;
    } else if (action === "reset") {
      this.seedInitialState();
      return;
    }
    this.emit();
  }

  toggleVehicleSignal(vehicleId: string, state: "lost" | "restored") {
    const ship = this.shipments.find(
      (s) => s.vehicle_id === vehicleId && (s.current_status === "IN_TRANSIT" || s.current_status === "OUT_FOR_DELIVERY")
    );
    if (state === "lost") {
      if (!this.deadZoneBuffers.has(vehicleId)) {
        this.deadZoneBuffers.set(vehicleId, []);
      }
      if (ship) {
        ship.signal_lost = true;
        ship.telemetry_stale = true;
        ship.display_status = "SIGNAL_LOST";
        this.recomputeHealth(ship);
      }
      this.pushTicker({
        type: "alert.created",
        timestamp: this.simStatus.sim_now,
        title: `Dead-zone entered (${vehicleId})`,
        detail: "Buffering GPS locally until signal returns",
        severity: "lost",
        shipment_id: ship?.id,
      });
    } else {
      const buf = this.deadZoneBuffers.get(vehicleId) ?? [];
      this.deadZoneBuffers.delete(vehicleId);
      if (ship && buf.length > 0) {
        const last = buf[buf.length - 1];
        ship.current_lat = last.lat;
        ship.current_lng = last.lng;
        ship.speed_kmh = last.speed_kmh;
        ship.heading_deg = last.heading_deg;
        ship.route_progress_km = Number(last.progress_km.toFixed(2));
        ship.last_telemetry_at = last.recorded_at;
        this.replayedPointCount += buf.length;
        this.telemetryPointCount += buf.length;
      } else if (ship) {
        ship.last_telemetry_at = this.simStatus.sim_now;
      }
      if (ship) {
        ship.signal_lost = false;
        ship.telemetry_stale = false;
        this.recomputeHealth(ship);
      }
      this.pushTicker({
        type: "telemetry.updated",
        timestamp: this.simStatus.sim_now,
        title: `Signal restored (${vehicleId})`,
        detail: `Replayed ${buf.length} buffered points (is_replayed=true)`,
        severity: "healthy",
        shipment_id: ship?.id,
      });
    }
    this.emit();
  }

  triggerScenario(name: string, actor: User) {
    const nowMs = new Date(this.simStatus.sim_now).getTime();
    if (name === "i81_snowstorm") {
      this.snowstormUntilMs = nowMs + 90 * 60_000;
      if (!this.simStatus.active_scenarios.includes("i81_snowstorm")) {
        this.simStatus.active_scenarios.push("i81_snowstorm");
      }
      this.shipments.filter((s) => s.corridor_label?.includes("NH-275") || s.corridor_label?.includes("NH-48")).forEach((s) => {
        s.speed_kmh = 28;
        this.recomputeHealth(s);
      });
      this.pushTicker({
        type: "sim.status",
        timestamp: this.simStatus.sim_now,
        title: "Scenario: Highway Disruption (NH-275 / NH-48)",
        detail: "Corridor speeds reduced to 40% for 90 sim-min",
        severity: "watch",
      });
    } else if (name === "flat_tire") {
      const target = this.shipments.find((s) => s.current_status === "IN_TRANSIT");
      if (target) {
        this.postEvent(
          target.id,
          {
            event_type: "EXCEPTION_RAISED",
            channel: "INCIDENT_REPORT",
            occurred_at: this.simStatus.sim_now,
            exception_type: "BREAKDOWN",
            note: "Flat tire reported on highway shoulder",
            idempotency_key: `scen-flat-${Date.now()}`,
          },
          actor,
          "SIMULATED"
        );
      }
    } else if (name === "rush_reorder") {
      this.createShipment(
        {
          origin_id: "hub-blr",
          destination_id: "hub-ecp",
          product_sku: "COPY-20LB",
          quantity_cases: 180,
          weight_kg: 1656,
          priority: "RUSH",
          promised_in_hours: 1.5,
        },
        actor
      );
    } else if (name === "duplicate_burst") {
      const target = this.shipments[0];
      const existingKey = this.events.find((e) => e.shipment_id === target.id)?.idempotency_key ?? "seed-1";
      this.postEvent(
        target.id,
        {
          event_type: "NOTE",
          channel: "OPERATOR",
          occurred_at: this.simStatus.sim_now,
          note: "Duplicate replay probe",
          idempotency_key: existingKey,
        },
        actor,
        "API"
      );
      this.pushTicker({
        type: "quality.rejected",
        timestamp: this.simStatus.sim_now,
        title: `200 Duplicate ignored (${target.tracking_code})`,
        detail: `Idempotency key ${existingKey} returned existing event`,
        severity: "info",
        shipment_id: target.id,
      });
    } else if (name === "invalid_transition") {
      const target = this.shipments.find((s) => s.current_status === "IN_TRANSIT") ?? this.shipments[0];
      try {
        this.postEvent(
          target.id,
          {
            event_type: "DELIVERED",
            channel: "OPERATOR",
            occurred_at: this.simStatus.sim_now,
            note: "Invalid jump straight from IN_TRANSIT",
            idempotency_key: `bad-${Date.now()}`,
          },
          actor,
          "API"
        );
      } catch {
        this.pushTicker({
          type: "quality.rejected",
          timestamp: this.simStatus.sim_now,
          title: `409 Invalid transition (${target.tracking_code})`,
          detail: "Blocked IN_TRANSIT → DELIVERED; logged to Data Quality",
          severity: "risk",
          shipment_id: target.id,
        });
      }
    } else if (name === "judge_showcase") {
      this.seedInitialState();
      this.simStatus.running = true;
      this.simStatus.judge_hud_step = "Step 1/5: Fleet live — dispatching RUSH order";
      this.triggerScenario("rush_reorder", actor);

      const t1 = setTimeout(() => {
        this.simStatus.judge_hud_step = "Step 2/5: Corridor disruption active — SLA risk climbing";
        this.triggerScenario("i81_snowstorm", actor);
      }, 4000);
      const t2 = setTimeout(() => {
        this.simStatus.judge_hud_step = "Step 3/5: Dead-zone triggered on KA-01-TRK-01 — buffering GPS";
        this.toggleVehicleSignal("veh-01", "lost");
      }, 9000);
      const t3 = setTimeout(() => {
        this.simStatus.judge_hud_step = "Step 4/5: Data Quality probe — 200 duplicate & 409 invalid";
        this.triggerScenario("duplicate_burst", actor);
        this.triggerScenario("invalid_transition", actor);
      }, 14000);
      const t4 = setTimeout(() => {
        this.simStatus.judge_hud_step = "Step 5/5: Signal restored — buffered GPS replayed & alerts cleared";
        this.toggleVehicleSignal("veh-01", "restored");
      }, 19000);
      this.showcaseTimeouts.push(t1, t2, t3, t4);
    }
    this.emit();
  }

  getTicker(): TickerItem[] {
    return [...this.ticker];
  }

  private projectInventoryRow(row: MockInventoryRow): InventoryProjection {
    const available = Math.max(0, row.on_hand_cases - row.reserved_cases);
    const dailyDemand = Math.max(0.5, row.daily_demand_cases);
    const leadDays = row.lead_time_hours / 24;
    const calcSafety = Math.ceil(1.65 * row.demand_std_cases * Math.sqrt(leadDays));
    const safetyStock = Math.max(row.safety_stock_cases, calcSafety);
    const rop = Math.max(row.reorder_point_cases, Math.ceil(dailyDemand * leadDays + safetyStock));
    const daysOfSupply = Number((available / dailyDemand).toFixed(2));
    const hoursToStockout = Number((daysOfSupply * 24).toFixed(1));

    const inbound = this.shipments.filter(
      (s) =>
        s.destination_id === row.location_id &&
        s.product_sku === row.product_sku &&
        s.current_status !== "DELIVERED" &&
        s.current_status !== "CANCELLED"
    );
    const inboundCases = inbound.reduce((sum, s) => sum + s.quantity_cases, 0);
    const delayedShips = inbound.filter(
      (s) => s.display_status === "DELAYED" || s.display_status === "SIGNAL_LOST" || s.current_status === "EXCEPTION"
    );
    const healthyInbound = inbound
      .filter((s) => !delayedShips.includes(s))
      .reduce((sum, s) => sum + s.quantity_cases, 0);

    let earliestEtaHours: number | null = null;
    for (const s of inbound) {
      const remKm = Math.max(0, s.planned_distance_km - s.route_progress_km);
      const effSpeed = Math.max(s.speed_kmh ?? 50, 12);
      const eta = remKm / effSpeed + (s.current_status === "EXCEPTION" ? 1.5 : 0);
      if (earliestEtaHours === null || eta < earliestEtaHours) earliestEtaHours = eta;
    }

    const missedWindow = Boolean(
      (earliestEtaHours !== null && hoursToStockout < earliestEtaHours) ||
        (inboundCases === 0 && hoursToStockout <= row.lead_time_hours)
    );

    const arrivalDay = earliestEtaHours !== null ? Math.ceil(earliestEtaHours / 24) : null;
    const projection7d = [];
    let curMid = available;
    let curLow = available;
    let curHigh = available;
    let stockoutDay: number | null = available === 0 ? 0 : null;

    for (let d = 0; d <= 7; d++) {
      const arriving = arrivalDay !== null && d === Math.max(1, arrivalDay) ? inboundCases : 0;
      if (d > 0) {
        curMid = Math.max(0, curMid - dailyDemand + arriving);
        curLow = Math.max(0, curLow - (dailyDemand + row.demand_std_cases) + arriving);
        curHigh = Math.max(0, curHigh - Math.max(0.5, dailyDemand - row.demand_std_cases) + arriving);
      }
      if (stockoutDay === null && curMid <= 0) stockoutDay = d;
      projection7d.push({
        day: d,
        label: `D+${d}`,
        projected_cases: Math.round(curMid),
        low_band: Math.round(curLow),
        high_band: Math.round(curHigh),
        inbound_arriving: arriving,
      });
    }

    let riskPct: number;
    if (available === 0) {
      riskPct = 100;
    } else {
      const slackDays = daysOfSupply - leadDays + (healthyInbound / dailyDemand) * 0.5;
      riskPct = Math.round(100 / (1 + Math.exp(Math.max(-20, Math.min(20, slackDays * 1.4)))));
      if (delayedShips.length > 0) riskPct = Math.min(99, riskPct + 22);
      if (missedWindow) riskPct = Math.max(riskPct, 82);
    }
    riskPct = Math.max(2, Math.min(100, riskPct));

    let statusBand: InventoryStatusBand = "HEALTHY";
    if (available === 0) statusBand = "OUT_OF_STOCK";
    else if (riskPct >= 75 || hoursToStockout <= row.lead_time_hours) statusBand = "CRITICAL";
    else if (available <= rop || delayedShips.length > 0) statusBand = "LOW_STOCK";

    const netPos = available + healthyInbound;
    const rawNeeded = statusBand === "HEALTHY" && netPos > rop ? 0 : Math.max(0, row.target_stock_cases - netPos);
    const recommendedCases = rawNeeded > 0 ? Math.ceil(rawNeeded / 10) * 10 : 0;
    const recommendedPriority: Priority =
      statusBand === "OUT_OF_STOCK" || statusBand === "CRITICAL"
        ? "CRITICAL"
        : statusBand === "LOW_STOCK"
        ? "RUSH"
        : "STANDARD";

    const srcCode = row.location_code === "BLR" ? "SUPPLIER" : "BLR";
    const srcHub = HUB_LOCATIONS.find((h) => h.code === "BLR")!;
    const destHub = HUB_LOCATIONS.find((h) => h.id === row.location_id)!;
    const route = row.location_code !== "BLR" ? buildRouteForHubs(srcHub, destHub) : null;
    const unitWeight = SKU_CATALOG.find((s) => s.code === row.product_sku)?.case_weight_kg ?? 10;
    const estCo2 =
      recommendedCases > 0
        ? Number(((recommendedCases * unitWeight) / 1000 * (route?.distance_km ?? 35) * EF_ROAD_KG_PER_TKM).toFixed(2))
        : 0;

    let rationale: string;
    if (recommendedCases > 0) {
      const headline =
        available === 0
          ? `${row.product_sku} is completely out of stock at ${row.location_name}.`
          : `${row.product_sku} at ${row.location_name} will run out in ${daysOfSupply.toFixed(1)} days (${available} cases left at ~${Math.round(dailyDemand)}/day).`;
      const delayNote =
        delayedShips.length > 0
          ? ` Incoming truck ${delayedShips[0].tracking_code} is currently delayed.`
          : inboundCases > 0
          ? ` ${inboundCases} cases are already on the way.`
          : ` Restocking takes ~${leadDays.toFixed(1)} days to arrive.`;
      rationale = `${headline}${delayNote} Order ${recommendedCases} cases to stay stocked.`;
    } else {
      rationale = `Healthy buffer: ${available} cases on hand (~${daysOfSupply.toFixed(1)} days of supply at ${Math.round(dailyDemand)}/day).`;
    }

    return {
      id: row.id,
      location_id: row.location_id,
      location_code: row.location_code,
      location_name: row.location_name,
      product_sku: row.product_sku,
      on_hand_cases: row.on_hand_cases,
      reserved_cases: row.reserved_cases,
      available_cases: available,
      daily_demand_cases: row.daily_demand_cases,
      demand_std_cases: row.demand_std_cases,
      safety_stock_cases: safetyStock,
      reorder_point_cases: rop,
      target_stock_cases: row.target_stock_cases,
      lead_time_hours: row.lead_time_hours,
      days_of_supply: daysOfSupply,
      hours_to_stockout: hoursToStockout,
      predicted_stockout_day: stockoutDay,
      stockout_risk_pct: riskPct,
      status_band: statusBand,
      inbound_cases: inboundCases,
      inbound_delayed_cases: delayedShips.reduce((s, x) => s + x.quantity_cases, 0),
      effective_eta_hours: earliestEtaHours !== null ? Number(earliestEtaHours.toFixed(1)) : null,
      missed_window: missedWindow,
      recommended_cases: recommendedCases,
      recommended_priority: recommendedPriority,
      source_location_id: row.location_code === "BLR" ? row.location_id : srcHub.id,
      source_location_code: srcCode,
      est_restock_co2e_kg: estCo2,
      rationale,
      projection_7d: projection7d,
    };
  }

  getInventory(filters?: { location_code?: string; sku?: string; status_band?: string }): InventoryProjection[] {
    return this.inventory
      .filter((r) => {
        if (filters?.location_code && r.location_code !== filters.location_code) return false;
        if (filters?.sku && r.product_sku !== filters.sku) return false;
        return true;
      })
      .map((r) => this.projectInventoryRow(r))
      .filter((p) => (!filters?.status_band ? true : p.status_band === filters.status_band))
      .sort((a, b) => b.stockout_risk_pct - a.stockout_risk_pct || a.days_of_supply - b.days_of_supply);
  }

  getInventoryForecast(): InventoryForecastSummary {
    const items = this.getInventory();
    const totalDaily = items.reduce((s, i) => s + i.daily_demand_cases, 0);
    const demandSeries = Array.from({ length: 7 }, (_, idx) => {
      const d = idx + 1;
      const forecast = Math.round(totalDaily * (1 + 0.06 * Math.sin(d * 0.9)));
      const actual = d <= 4 ? Math.round(totalDaily * (0.94 + 0.05 * Math.cos(d))) : null;
      return { label: `D+${d}`, actual, forecast };
    });

    return {
      total_sku_nodes: items.length,
      counts: {
        healthy: items.filter((i) => i.status_band === "HEALTHY").length,
        low_stock: items.filter((i) => i.status_band === "LOW_STOCK").length,
        critical: items.filter((i) => i.status_band === "CRITICAL").length,
        out_of_stock: items.filter((i) => i.status_band === "OUT_OF_STOCK").length,
      },
      total_on_hand_cases: items.reduce((s, i) => s + i.on_hand_cases, 0),
      total_recommended_cases: items.reduce((s, i) => s + i.recommended_cases, 0),
      demand_series: demandSeries,
      top_recommendations: items.filter((i) => i.recommended_cases > 0).slice(0, 6),
      recent_restock_orders: [...this.restockOrders],
    };
  }

  consumeStock(locationId: string, sku: string, cases: number): InventoryProjection {
    const row = this.inventory.find((r) => r.location_id === locationId && r.product_sku === sku);
    if (!row) throw new Error("Inventory record not found");
    row.on_hand_cases = Math.max(0, row.on_hand_cases - cases);
    const proj = this.projectInventoryRow(row);
    this.pushTicker({
      type: "alert.created",
      timestamp: this.simStatus.sim_now,
      title: `Stock consumed: ${row.location_code} ${sku}`,
      detail: `-${cases} cases (${proj.available_cases} left · ${proj.status_band})`,
      severity: proj.status_band === "CRITICAL" || proj.status_band === "OUT_OF_STOCK" ? "risk" : "watch",
    });
    this.emit();
    return proj;
  }

  executeRestock(locationId: string, sku: string, cases: number, priority: Priority, actor: User) {
    const dest = HUB_LOCATIONS.find((h) => h.id === locationId);
    if (!dest) throw new Error("Destination hub not found");
    const order: RestockOrderSummary = {
      id: `rst-${Date.now()}`,
      location_code: dest.code,
      source_code: "SUPPLIER",
      product_sku: sku,
      recommended_cases: cases,
      status: "PENDING",
      shipment_id: null,
      rationale: `Restock request received (${cases} cases · ${priority}). Your warehouse will receive the item soon.`,
      created_at: this.simStatus.sim_now,
    };
    this.restockOrders.unshift(order);
    this.emit();
    return {
      restock_order_id: order.id,
      shipment_id: null,
      tracking_code: null,
      status: order.status,
    };
  }

  receiveRestockOrder(orderId: string, actor: User): RestockOrderSummary {
    const order = this.restockOrders.find((o) => o.id === orderId);
    if (!order) throw new Error("Restock order not found");
    if (order.status === "APPROVED") throw new Error("Already received");
    const dest = HUB_LOCATIONS.find((h) => h.code === order.location_code);
    if (dest) {
      const row = this.inventory.find(
        (r) => r.location_id === dest.id && r.product_sku === order.product_sku
      );
      if (row) {
        row.on_hand_cases += order.recommended_cases;
      }
    }
    order.status = "APPROVED";
    order.rationale = `Received & restocked (+${order.recommended_cases} cases) by ${actor.full_name || actor.email}`;
    this.emit();
    return { ...order };
  }
}

export const mockEngine = new MockControlTowerEngine();
