export type UserRole = "ADMIN" | "OPERATOR" | "VIEWER";

export type DataSource = "SIMULATED" | "MANUAL" | "DEVICE" | "API";

export type Priority = "STANDARD" | "RUSH" | "CRITICAL";

export type TransportMode = "ROAD" | "RAIL" | "AIR" | "SEA";

export type ShipmentStatus =
  | "ORDER_PLACED"
  | "PACKED_AT_WAREHOUSE"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "EXCEPTION"
  | "CANCELLED";

export type DisplayStatus = ShipmentStatus | "DELAYED" | "SIGNAL_LOST";

export type ExceptionType =
  | "DELAY"
  | "BREAKDOWN"
  | "WEATHER"
  | "WAREHOUSE_ISSUE"
  | "OTHER";

export type EventType =
  | "ORDER_PLACED"
  | "PACKED"
  | "DISPATCHED"
  | "GPS_MILESTONE"
  | "ARRIVED_AT_HUB"
  | "DEPARTED_HUB"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "EXCEPTION_RAISED"
  | "EXCEPTION_RESOLVED"
  | "CANCELLED"
  | "NOTE";

export type EventChannel =
  | "WAREHOUSE_SCAN"
  | "GPS_TELEMETRY"
  | "OPERATOR"
  | "INCIDENT_REPORT"
  | "SYSTEM";

export type HealthBand = "HEALTHY" | "WATCH" | "AT_RISK";

export type AlertType =
  | "DELAY_RISK"
  | "DELAYED"
  | "SIGNAL_LOST"
  | "EXCEPTION_OPEN"
  | "DATA_QUALITY";

export type AlertSeverity = "INFO" | "WARNING" | "CRITICAL";
export type AlertStatus = "OPEN" | "ACKNOWLEDGED" | "RESOLVED";

export interface User {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  branch_id?: string | null;
}

export interface HubLocation {
  id: string;
  code: string;
  name: string;
  kind: "WAREHOUSE" | "HUB" | "BRANCH" | "SUPPLIER_SITE";
  lat: number;
  lng: number;
}

export interface Vehicle {
  id: string;
  truck_code: string;
  driver_name: string;
  current_shipment_id?: string | null;
  current_tracking_code?: string | null;
  dead_zone_active?: boolean;
  buffered_points?: number;
}

export interface HealthReason {
  rule: string;
  points: number;
  detail: string;
}

export interface RoutePoint {
  lat: number;
  lng: number;
  cum_km: number;
}

export interface BakedRoute {
  key: string;
  corridor_label: string;
  distance_km: number;
  points: RoutePoint[];
}

export interface Shipment {
  id: string;
  tracking_code: string;
  origin_id: string;
  origin_code: string;
  origin_name: string;
  destination_id: string;
  destination_code: string;
  destination_name: string;
  vehicle_id: string | null;
  truck_code: string | null;
  driver_name: string | null;
  priority: Priority;
  product_sku: string;
  quantity_cases: number;
  weight_kg: number;
  transport_mode: TransportMode;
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
  exception_type: ExceptionType | null;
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
  health_reasons: HealthReason[];
  why_late_summary: string | null;
  recommended_action: string | null;
  carbon_estimate_kg: number;
  route_points?: RoutePoint[];
}

export interface ShipmentEvent {
  id: string;
  seq: number;
  shipment_id: string;
  shipment_seq: number;
  event_type: EventType;
  channel: EventChannel;
  occurred_at: string;
  recorded_at: string;
  lat: number | null;
  lng: number | null;
  location_name: string | null;
  status_after: ShipmentStatus;
  is_late: boolean;
  source: DataSource;
  actor_label: string | null;
  idempotency_key: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  event_hash: string;
}

export interface RejectedEvent {
  id: string;
  shipment_id: string | null;
  tracking_code?: string | null;
  attempted_event_type: string | null;
  attempted_payload: Record<string, unknown>;
  reason_code: "INVALID_TRANSITION" | "FUTURE_TIMESTAMP" | "TERMINAL_STATE" | "VALIDATION";
  reason_detail: string;
  source: DataSource;
  received_at: string;
}

export interface AlertItem {
  id: string;
  shipment_id: string;
  tracking_code: string;
  alert_type: AlertType;
  severity: AlertSeverity;
  status: AlertStatus;
  title: string;
  explanation: string;
  evidence: Record<string, unknown>;
  opened_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  resolution: "AUTO" | "MANUAL" | null;
}

export interface OverviewStats {
  total: number;
  in_transit: number;
  delivered: number;
  delayed: number;
  needs_attention: number;
  on_time_pct: number;
  open_alerts: number;
}

export interface SustainabilityStats {
  include_simulated: boolean;
  ingest_acceptance_rate_pct: number;
  accepted_events: number;
  rejected_events: number;
  telemetry_replay_recovery_pct: number;
  replayed_points: number;
  audit_chain_verification_pct: number;
  verified_chains: number;
  total_chains: number;
  cases_at_risk: number;
  avg_early_warning_lead_min: number | null;
  est_total_co2e_kg: number;
  est_co2e_per_shipment_kg: number;
  est_co2e_per_case_kg: number;
  est_excess_km_co2e_kg: number;
  emission_factor_road_kg_per_tkm: number;
  emission_factor_citation: string;
}

export interface SimStatus {
  running: boolean;
  speed: number;
  base_warp: number;
  sim_now: string;
  active_scenarios: string[];
  judge_hud_step: string | null;
  tick_count: number;
}

export interface TickerItem {
  id: string;
  type: "shipment.created" | "shipment.updated" | "telemetry.updated" | "alert.created" | "alert.resolved" | "sim.status" | "quality.rejected";
  timestamp: string;
  title: string;
  detail: string;
  severity?: "info" | "watch" | "risk" | "lost" | "healthy";
  shipment_id?: string;
}

export interface IntegrityResult {
  shipment_id: string;
  valid: boolean;
  checked_events: number;
  first_broken_seq: number | null;
  last_event_hash: string | null;
  checked_at: string;
}

export interface CreateShipmentInput {
  origin_id: string;
  destination_id: string;
  product_sku: string;
  quantity_cases: number;
  weight_kg: number;
  priority: Priority;
  promised_in_hours: number;
}

export interface PostEventInput {
  event_type: EventType;
  channel: EventChannel;
  occurred_at: string;
  lat?: number;
  lng?: number;
  location_name?: string;
  exception_type?: ExceptionType;
  note?: string;
  idempotency_key: string;
}

export type InventoryStatusBand = "HEALTHY" | "LOW_STOCK" | "CRITICAL" | "OUT_OF_STOCK";

export interface InventoryProjectionDay {
  day: number;
  label: string;
  projected_cases: number;
  low_band: number;
  high_band: number;
  inbound_arriving: number;
}

export interface InventoryProjection {
  id: string;
  location_id: string;
  location_code: string;
  location_name: string;
  product_sku: string;
  on_hand_cases: number;
  reserved_cases: number;
  available_cases: number;
  daily_demand_cases: number;
  demand_std_cases: number;
  safety_stock_cases: number;
  reorder_point_cases: number;
  target_stock_cases: number;
  lead_time_hours: number;
  days_of_supply: number;
  hours_to_stockout: number;
  predicted_stockout_day: number | null;
  stockout_risk_pct: number;
  status_band: InventoryStatusBand;
  inbound_cases: number;
  inbound_delayed_cases: number;
  effective_eta_hours: number | null;
  missed_window: boolean;
  recommended_cases: number;
  recommended_priority: Priority;
  source_location_id: string;
  source_location_code: string;
  est_restock_co2e_kg: number;
  rationale: string;
  projection_7d: InventoryProjectionDay[];
}

export interface RestockOrderSummary {
  id: string;
  location_code: string;
  source_code: string;
  product_sku: string;
  recommended_cases: number;
  status: "PENDING" | "APPROVED" | "DISPATCHED" | "DISMISSED";
  shipment_id: string | null;
  rationale: string;
  created_at: string;
}

export interface InventoryForecastSummary {
  total_sku_nodes: number;
  counts: {
    healthy: number;
    low_stock: number;
    critical: number;
    out_of_stock: number;
  };
  total_on_hand_cases: number;
  total_recommended_cases: number;
  demand_series: { label: string; actual: number | null; forecast: number }[];
  top_recommendations: InventoryProjection[];
  recent_restock_orders: RestockOrderSummary[];
}

// ---------------------------------------------------------------- Agentic AI (Gemini copilot)

export type AgentMode = "gemini" | "fallback" | "mock";
export type ProposalKind = "RESTOCK" | "NOTIFY_CUSTOMER";
export type ProposalStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUPERSEDED";

export interface AgentToolCall {
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  ok: boolean;
  ms: number;
}

export interface AgentProposal {
  id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  title: string;
  summary: string;
  params: Record<string, unknown>;
  shipment_id: string | null;
  tracking_code: string | null;
  created_by: string;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  result: Record<string, unknown> | null;
}

export interface AgentResponse {
  answer: string;
  mode: AgentMode;
  model: string | null;
  tool_calls: AgentToolCall[];
  proposals: AgentProposal[];
  notice: string | null;
}

export interface AgentStatus {
  enabled: boolean;
  model: string | null;
  mode: AgentMode;
  pending_proposals: number;
}

export interface AgentChatTurn {
  role: "user" | "assistant";
  text: string;
}
