import type {
  AgentChatTurn,
  AgentProposal,
  AgentResponse,
  AgentStatus,
  AlertItem,
  CacheSyncHealth,
  CreateShipmentInput,
  HubLocation,
  IntegrityResult,
  InventoryForecastSummary,
  InventoryProjection,
  OverviewStats,
  PostEventInput,
  Priority,
  RejectedEvent,
  Shipment,
  ShipmentEvent,
  SimStatus,
  SupabaseSchemaStatus,
  SustainabilityStats,
  TickerItem,
  UpdateDeliveryProgressInput,
  UpsertInventoryInput,
  User,
  Vehicle,
} from "@/types/domain";
import { mockEngine } from "./mockEngine";
import { HUB_LOCATIONS } from "./mockData";
import { supabaseStore } from "./supabaseStore";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api";
const HAS_SUPABASE_ENV = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
);
export const DATA_MODE: "supabase" | "mock" | "backend" =
  (process.env.NEXT_PUBLIC_DATA_MODE as "supabase" | "mock" | "backend" | undefined) ??
  (HAS_SUPABASE_ENV ? "supabase" : process.env.NEXT_PUBLIC_MOCK_MODE !== "false" ? "mock" : "backend");

export const IS_SUPABASE_MODE = DATA_MODE === "supabase";
export const IS_MOCK_MODE = DATA_MODE === "mock";

const TOKEN_STORAGE_KEY = "paper_trail_token";
const USER_STORAGE_KEY = "paper_trail_user";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function getStoredUser(): User | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: User) {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: { message: res.statusText } }));
    throw new Error(err?.error?.message ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

function currentActor(): User {
  return (
    getStoredUser() ?? {
      id: "usr-op",
      email: "operator@nocapdelivery.app",
      full_name: "Operations User",
      role: "MANAGER",
    }
  );
}

export const api = {
  async loginLocal(email: string, password: string): Promise<{ token: string; user: User }> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) {
      const res = mockEngine.loginLocal(email, password);
      saveSession(res.token, res.user);
      return res;
    }
    const res = await request<{ access_token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    saveSession(res.access_token, res.user);
    return { token: res.access_token, user: res.user };
  },

  async loginFirebaseToken(idToken: string): Promise<{ token: string; user: User }> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) {
      const user = currentActor();
      saveSession(idToken, user);
      return { token: idToken, user };
    }
    localStorage.setItem(TOKEN_STORAGE_KEY, idToken);
    const user = await request<User>("/me");
    saveSession(idToken, user);
    return { token: idToken, user };
  },

  async getSupabaseSchemaStatus(): Promise<SupabaseSchemaStatus> {
    if (!IS_SUPABASE_MODE) return { ready: true, checkedAt: new Date().toISOString() };
    return supabaseStore.checkSchemaStatus();
  },

  getSyncHealth(): CacheSyncHealth {
    return supabaseStore.getSnapshot().syncHealth;
  },

  async flushSyncNow(): Promise<CacheSyncHealth> {
    if (IS_SUPABASE_MODE) return supabaseStore.flushNow();
    return supabaseStore.getSnapshot().syncHealth;
  },

  async getLocations(): Promise<HubLocation[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getLocations();
    return HUB_LOCATIONS;
  },

  async addLocation(input: Omit<HubLocation, "id"> & { capacity_cases?: number }): Promise<HubLocation> {
    if (IS_SUPABASE_MODE) return supabaseStore.addLocation(input);
    throw new Error("Adding custom hubs requires Supabase mode");
  },

  async getShipments(params?: {
    q?: string;
    status?: string;
    display_status?: string;
    health?: string;
    priority?: string;
    source?: string;
  }): Promise<Shipment[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getShipments(params);
    if (IS_MOCK_MODE) return mockEngine.getShipments(params);
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
    if (params?.display_status) qs.set("display_status", params.display_status);
    if (params?.health) qs.set("health", params.health);
    if (params?.priority) qs.set("priority", params.priority);
    if (params?.source) qs.set("source", params.source);
    const query = qs.toString();
    const res = await request<{ items: Shipment[] } | Shipment[]>(`/shipments${query ? `?${query}` : ""}`);
    return Array.isArray(res) ? res : res.items;
  },

  async getShipment(id: string): Promise<Shipment> {
    if (IS_SUPABASE_MODE) return supabaseStore.getShipment(id);
    if (IS_MOCK_MODE) {
      const s = mockEngine.getShipment(id);
      if (!s) throw new Error("Shipment not found");
      return s;
    }
    return request<Shipment>(`/shipments/${encodeURIComponent(id)}`);
  },

  async getShipmentEvents(id: string): Promise<ShipmentEvent[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getShipmentEvents(id);
    if (IS_MOCK_MODE) return mockEngine.getShipmentEvents(id);
    const res = await request<{ items: ShipmentEvent[] } | ShipmentEvent[]>(`/shipments/${encodeURIComponent(id)}/events`);
    return Array.isArray(res) ? res : res.items;
  },

  async createShipment(input: CreateShipmentInput): Promise<Shipment> {
    if (IS_SUPABASE_MODE) return supabaseStore.createShipment(input, currentActor());
    if (IS_MOCK_MODE) return mockEngine.createShipment(input, currentActor());
    return request<Shipment>("/shipments", { method: "POST", body: JSON.stringify(input) });
  },

  async updateDeliveryProgress(input: UpdateDeliveryProgressInput): Promise<Shipment> {
    if (IS_SUPABASE_MODE) return supabaseStore.updateDeliveryProgress(input, currentActor());
    throw new Error("Progress slider update is available in Supabase mode");
  },

  async postEvent(shipmentId: string, body: PostEventInput): Promise<{ event: ShipmentEvent; duplicate: boolean }> {
    if (IS_SUPABASE_MODE) return supabaseStore.postEvent(shipmentId, body, currentActor());
    if (IS_MOCK_MODE) return mockEngine.postEvent(shipmentId, body, currentActor());
    return request<{ event: ShipmentEvent; duplicate: boolean }>(`/shipments/${encodeURIComponent(shipmentId)}/events`, {
      method: "POST",
      headers: { "Idempotency-Key": body.idempotency_key },
      body: JSON.stringify(body),
    });
  },

  async ingestDevicePoint(
    shipmentId: string,
    vehicleCode: string,
    deviceSeq: number,
    lat: number,
    lng: number,
    speedKmh: number,
    headingDeg: number
  ) {
    if (IS_SUPABASE_MODE) {
      await supabaseStore.ingestDeviceTelemetry(shipmentId, lat, lng, speedKmh, headingDeg);
      return { accepted: 1, duplicates: 0, replayed: 0, rejected: 0 };
    }
    if (IS_MOCK_MODE) {
      mockEngine.ingestDeviceTelemetry(shipmentId, lat, lng, speedKmh, headingDeg);
      return { accepted: 1, duplicates: 0, replayed: 0, rejected: 0 };
    }
    return request("/telemetry/ingest", {
      method: "POST",
      body: JSON.stringify({
        vehicle_code: vehicleCode,
        device_seq: deviceSeq,
        recorded_at: new Date().toISOString(),
        lat,
        lng,
        speed_kmh: speedKmh,
        heading_deg: headingDeg,
      }),
    });
  },

  async verifyIntegrity(shipmentId: string): Promise<IntegrityResult> {
    if (IS_SUPABASE_MODE) return supabaseStore.verifyIntegrity(shipmentId);
    if (IS_MOCK_MODE) return mockEngine.verifyIntegrity(shipmentId);
    return request<IntegrityResult>(`/shipments/${encodeURIComponent(shipmentId)}/integrity`);
  },

  async getVehicles(): Promise<Vehicle[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getVehicles();
    if (IS_MOCK_MODE) return mockEngine.getVehicles();
    return request<Vehicle[]>("/vehicles");
  },

  async getAlerts(): Promise<AlertItem[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getAlerts();
    if (IS_MOCK_MODE) return mockEngine.getAlerts();
    return request<AlertItem[]>("/alerts");
  },

  async ackAlert(id: string): Promise<void> {
    if (IS_SUPABASE_MODE) return supabaseStore.ackAlert(id);
    if (IS_MOCK_MODE) {
      mockEngine.ackAlert(id);
      return;
    }
    await request(`/alerts/${encodeURIComponent(id)}/ack`, { method: "POST" });
  },

  async resolveAlert(id: string): Promise<void> {
    if (IS_SUPABASE_MODE) return supabaseStore.resolveAlertManual(id);
    if (IS_MOCK_MODE) {
      mockEngine.resolveAlertManual(id);
      return;
    }
    await request(`/alerts/${encodeURIComponent(id)}/resolve`, { method: "POST" });
  },

  async getRejections(): Promise<RejectedEvent[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getRejections();
    if (IS_MOCK_MODE) return mockEngine.getRejections();
    return request<RejectedEvent[]>("/quality/rejections");
  },

  async getOverviewStats(includeSimulated = true): Promise<OverviewStats> {
    if (IS_SUPABASE_MODE) return supabaseStore.getOverviewStats(includeSimulated);
    if (IS_MOCK_MODE) return mockEngine.getOverviewStats(includeSimulated);
    return request<OverviewStats>(`/stats/overview?include_simulated=${includeSimulated}`);
  },

  async getSustainabilityStats(includeSimulated = true): Promise<SustainabilityStats> {
    if (IS_SUPABASE_MODE) return supabaseStore.getSustainabilityStats(includeSimulated);
    if (IS_MOCK_MODE) return mockEngine.getSustainabilityStats(includeSimulated);
    return request<SustainabilityStats>(`/stats/sustainability?include_simulated=${includeSimulated}`);
  },

  async getSimStatus(): Promise<SimStatus> {
    if (IS_SUPABASE_MODE) return supabaseStore.getSimStatus();
    if (IS_MOCK_MODE) return mockEngine.getSimStatus();
    return request<SimStatus>("/sim/status");
  },

  async controlSim(action: "play" | "pause" | "step" | "speed" | "reset", speed?: number): Promise<void> {
    if (IS_SUPABASE_MODE) return supabaseStore.controlSim(action, speed);
    if (IS_MOCK_MODE) {
      mockEngine.controlSim(action, speed);
      return;
    }
    await request("/sim/control", { method: "POST", body: JSON.stringify({ action, speed }) });
  },

  async triggerScenario(name: string, params?: Record<string, unknown>): Promise<void> {
    if (IS_SUPABASE_MODE) return;
    if (IS_MOCK_MODE) {
      mockEngine.triggerScenario(name, currentActor());
      return;
    }
    await request("/sim/scenario", { method: "POST", body: JSON.stringify({ name, params: params ?? {} }) });
  },

  async toggleVehicleSignal(vehicleId: string, state: "lost" | "restored"): Promise<void> {
    if (IS_SUPABASE_MODE) return supabaseStore.toggleVehicleSignal(vehicleId, state);
    if (IS_MOCK_MODE) {
      mockEngine.toggleVehicleSignal(vehicleId, state);
      return;
    }
    await request(`/sim/vehicles/${encodeURIComponent(vehicleId)}/signal`, {
      method: "POST",
      body: JSON.stringify({ state }),
    });
  },

  async getTicker(): Promise<TickerItem[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getTicker();
    if (IS_MOCK_MODE) return mockEngine.getTicker();
    return [];
  },

  async ping(): Promise<number> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) return 14;
    const t0 = performance.now();
    await fetch(`${API_URL}/ping`);
    return Math.round(performance.now() - t0);
  },

  async getStreamTicket(): Promise<string> {
    const res = await request<{ ticket: string }>("/stream/ticket", { method: "POST" });
    return res.ticket;
  },

  async getInventory(params?: { location_code?: string; sku?: string; status_band?: string }): Promise<InventoryProjection[]> {
    if (IS_SUPABASE_MODE) return supabaseStore.getInventory(params);
    if (IS_MOCK_MODE) return mockEngine.getInventory(params);
    const qs = new URLSearchParams();
    if (params?.location_code) qs.set("location_code", params.location_code);
    if (params?.sku) qs.set("sku", params.sku);
    if (params?.status_band) qs.set("status_band", params.status_band);
    const q = qs.toString();
    const res = await request<{ items: InventoryProjection[] }>(`/inventory${q ? `?${q}` : ""}`);
    return res.items;
  },

  async getInventoryForecast(): Promise<InventoryForecastSummary> {
    if (IS_SUPABASE_MODE) return supabaseStore.getInventoryForecast();
    if (IS_MOCK_MODE) return mockEngine.getInventoryForecast();
    return request<InventoryForecastSummary>("/inventory/forecast");
  },

  async upsertInventory(input: UpsertInventoryInput): Promise<InventoryProjection> {
    if (IS_SUPABASE_MODE) return supabaseStore.upsertInventory(input);
    throw new Error("Inventory entry requires Supabase mode");
  },

  async consumeStock(locationId: string, productSku: string, cases: number): Promise<InventoryProjection> {
    if (IS_SUPABASE_MODE) return supabaseStore.consumeStock(locationId, productSku, cases);
    if (IS_MOCK_MODE) return mockEngine.consumeStock(locationId, productSku, cases);
    return request<InventoryProjection>("/inventory/consume", {
      method: "POST",
      body: JSON.stringify({ location_id: locationId, product_sku: productSku, cases }),
    });
  },

  async executeRestock(
    locationId: string,
    productSku: string,
    cases: number,
    priority: Priority = "RUSH"
  ): Promise<{ restock_order_id: string; shipment_id: string | null; tracking_code: string | null; status: string }> {
    if (IS_SUPABASE_MODE) return supabaseStore.executeRestock(locationId, productSku, cases, priority, currentActor());
    if (IS_MOCK_MODE) return mockEngine.executeRestock(locationId, productSku, cases, priority, currentActor());
    return request("/inventory/restock", {
      method: "POST",
      body: JSON.stringify({ location_id: locationId, product_sku: productSku, cases, priority }),
    });
  },

  async receiveRestockOrder(orderId: string): Promise<import("@/types/domain").RestockOrderSummary> {
    if (IS_SUPABASE_MODE) return supabaseStore.receiveRestockOrder(orderId, currentActor());
    if (IS_MOCK_MODE) return mockEngine.receiveRestockOrder(orderId, currentActor());
    return request(`/inventory/restock/${orderId}/receive`, { method: "POST" });
  },

  // ---------------------------------------------------------------- Agentic AI copilot
  async getAgentStatus(): Promise<AgentStatus> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) return { enabled: false, model: null, mode: "fallback", pending_proposals: 0 };
    return request<AgentStatus>("/agent/status");
  },

  async explainShipment(shipmentId: string): Promise<AgentResponse> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) return mockAgentAnswer(shipmentId);
    return request<AgentResponse>(`/agent/explain/${encodeURIComponent(shipmentId)}`, { method: "POST" });
  },

  async agentChat(message: string, shipmentId?: string, history: AgentChatTurn[] = []): Promise<AgentResponse> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) return mockAgentAnswer(shipmentId);
    return request<AgentResponse>("/agent/chat", {
      method: "POST",
      body: JSON.stringify({ message, shipment_id: shipmentId, history: history.slice(-8) }),
    });
  },

  async getAgentProposals(params?: { status?: string; shipment_id?: string }): Promise<AgentProposal[]> {
    if (IS_MOCK_MODE || IS_SUPABASE_MODE) return [];
    const qs = new URLSearchParams();
    qs.set("status", params?.status ?? "PENDING");
    if (params?.shipment_id) qs.set("shipment_id", params.shipment_id);
    const res = await request<{ items: AgentProposal[] }>(`/agent/proposals?${qs.toString()}`);
    return res.items;
  },

  async approveProposal(id: string, editedMessage?: string): Promise<AgentProposal> {
    return request<AgentProposal>(`/agent/proposals/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      body: JSON.stringify(editedMessage ? { message: editedMessage } : {}),
    });
  },

  async rejectProposal(id: string): Promise<AgentProposal> {
    return request<AgentProposal>(`/agent/proposals/${encodeURIComponent(id)}/reject`, { method: "POST" });
  },
};

function mockAgentAnswer(shipmentId?: string): AgentResponse {
  const s = shipmentId ? mockEngine.getShipment(shipmentId) : undefined;
  const answer = s
    ? `**Status:** ${s.display_status} · SLA risk ${s.sla_risk_pct ?? 0}%\n\n**Why:**\n- ${
        s.why_late_summary ?? "No delay signals detected."
      }\n\n**Next step:** ${s.recommended_action ?? "Keep monitoring."}`
    : "Rule-based operational insights are active on Supabase open-board mode.";
  return {
    answer,
    mode: "fallback",
    model: null,
    tool_calls: [],
    proposals: [],
    notice: "Open-board mode — rule-based insights run live against Supabase data.",
  };
}

export { API_URL };
