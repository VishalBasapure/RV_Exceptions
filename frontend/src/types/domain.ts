export type UserRole =
  | "OWNER"
  | "MANAGER"
  | "INVENTORY_STAFF"
  | "DRIVER"
  | "ADMIN"
  | "OPERATOR"
  | "VIEWER";

export type SaaSRole = "OWNER" | "ADMIN" | "MANAGER" | "INVENTORY_STAFF" | "DRIVER";

export type IndustryType =
  | "E-commerce"
  | "Retail Distribution"
  | "Manufacturing"
  | "Logistics"
  | "Paper Distribution"
  | "Wholesale"
  | "FMCG"
  | "Other";

export interface Organization {
  id: string;
  name: string;
  slug: string;
  industry: string;
  company_size?: string | null;
  description?: string | null;
  logo_url?: string | null;
  official_email?: string | null;
  contact_number?: string | null;
  website?: string | null;
  country: string;
  state?: string | null;
  city?: string | null;
  address?: string | null;
  postal_code?: string | null;
  default_currency?: string | null;
  timezone: string;
  onboarding_completed: boolean;
  onboarding_completed_at?: string | null;
  setup_version: number;
  created_at?: string;
}

export interface OrganizationSettings {
  organization_id: string;
  delivery_workflow: ShipmentStatus[];
  default_priority: Priority;
  driver_assignment_mode: "AUTO" | "MANUAL";
  tracking_interval_seconds: number;
  enable_proof_of_delivery: boolean;
  allow_negative_stock?: boolean;
}

export interface Warehouse {
  id: string;
  organization_id: string;
  legacy_location_id?: string | null;
  name: string;
  code: string;
  warehouse_type: "WAREHOUSE" | "HUB" | "BRANCH" | "FULFILLMENT_CENTER";
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country: string;
  lat: number;
  lng: number;
  contact_person?: string | null;
  contact_number?: string | null;
  operating_hours?: string | null;
  capacity_cases: number;
  status: "ACTIVE" | "INACTIVE";
  created_at?: string;
}

export interface OrganizationMember {
  id: string;
  organization_id: string;
  user_id: string;
  role: SaaSRole;
  status: "ACTIVE" | "INVITED" | "SUSPENDED";
  display_name?: string | null;
  joined_at?: string;
  profile?: {
    id: string;
    full_name: string;
    email: string;
    avatar_url?: string | null;
  } | null;
}

export interface WarehouseManagerAssignment {
  id: string;
  organization_id: string;
  warehouse_id: string;
  manager_user_id: string;
  can_manage_inventory: boolean;
  can_dispatch: boolean;
  can_adjust_stock?: boolean;
  can_transfer_stock?: boolean;
  can_manage_products?: boolean;
  can_manage_suppliers?: boolean;
  can_create_po?: boolean;
  can_approve_po?: boolean;
  can_manage_drivers?: boolean;
  can_view_gps?: boolean;
  can_view_evidence?: boolean;
  can_manage_shipments?: boolean;
  can_view_financials?: boolean;
  can_approve_ai?: boolean;
  can_export_reports?: boolean;
  created_at?: string;
}

export interface SkuItem {
  id: string;
  organization_id: string;
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  description?: string | null;
  case_weight_kg: number;
  barcode?: string | null;
  image_url?: string | null;
  purchase_price?: number | null;
  selling_price?: number | null;
  preferred_supplier_id?: string | null;
  reorder_level?: number | null;
  max_stock_level?: number | null;
  lead_time_days?: number | null;
  industry_template?: string | null;
  active: boolean;
}

export interface InvitationItem {
  id: string;
  organization_id: string;
  invited_name: string;
  invited_email?: string | null;
  assigned_role: "ADMIN" | "MANAGER" | "INVENTORY_STAFF" | "DRIVER";
  assigned_warehouse_ids: string[];
  status: "PENDING" | "ACCEPTED" | "EXPIRED" | "REVOKED";
  accepted_by?: string | null;
  expires_at: string;
  created_at: string;
}

export interface ActivityLogItem {
  id: string;
  organization_id: string;
  user_id: string;
  user_name: string;
  role: string;
  warehouse_id?: string | null;
  activity_type: string;
  entity_type: string;
  entity_id?: string | null;
  previous_data?: Record<string, unknown> | null;
  new_data?: Record<string, unknown> | null;
  created_at: string;
}

export interface SaaSContext {
  authenticated: boolean;
  has_organization: boolean;
  onboarding_completed: boolean;
  migration_required?: boolean;
  migration_error?: string;
  profile?: {
    id: string;
    full_name: string;
    email: string;
    avatar_url?: string | null;
  };
  membership?: {
    id: string;
    organization_id: string;
    role: SaaSRole;
    status: "ACTIVE" | "INVITED" | "SUSPENDED";
  };
  organization?: Organization;
  settings?: OrganizationSettings;
  permissions?: Record<string, boolean>;
  assigned_warehouse_ids?: string[];
  warehouses?: Warehouse[];
}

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
  avatar_url?: string | null;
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
  destination_id?: string;
  custom_destination?: {
    name: string;
    code?: string;
    lat: number;
    lng: number;
  };
  product_sku: string;
  quantity_cases: number;
  weight_kg: number;
  priority: Priority;
  promised_in_hours: number;
  vehicle_id?: string | null;
  driver_user_id?: string | null;
  initial_status?: ShipmentStatus;
  initial_progress_pct?: number;
  data_source?: DataSource;
  note?: string;
}

export interface UpsertInventoryInput {
  location_id: string;
  product_sku: string;
  on_hand_cases: number;
  daily_demand_cases: number;
  lead_time_hours: number;
  target_stock_cases: number;
  safety_stock_cases?: number;
}

export interface UpdateDeliveryProgressInput {
  shipment_id: string;
  status?: ShipmentStatus;
  progress_pct?: number;
  note?: string;
}

export interface SupabaseSchemaStatus {
  ready: boolean;
  checkedAt: string;
  error?: string;
}

export interface CacheSyncHealth {
  status: "SYNCED" | "SYNCING" | "QUEUED" | "OFFLINE" | "ERROR";
  pendingCount: number;
  lastSyncedAt: string | null;
  lastDbLatencyMs: number | null;
  lastError: string | null;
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


// ---------------------------------------------------------------- Procurement, Inventory Ledger & R2 Evidence

export interface Supplier {
  id: string;
  organization_id: string;
  name: string;
  code: string;
  contact_person?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
  payment_terms?: string | null;
  status: "ACTIVE" | "INACTIVE";
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface SupplierProduct {
  id: string;
  organization_id: string;
  supplier_id: string;
  sku_id: string;
  agreed_purchase_price?: number | null;
  min_order_qty: number;
  expected_lead_time_days: number;
  is_preferred: boolean;
  active: boolean;
}

export interface SupplierPerformanceMetric {
  organization_id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_code: string;
  total_completed_orders: number;
  on_time_orders: number;
  late_orders: number;
  on_time_delivery_pct: number | null;
  avg_delay_hours: number;
  fulfilment_pct: number | null;
  damaged_rejected_pct: number | null;
  price_variance_pct: number | null;
  insufficient_data: boolean;
}

export interface SupplierWarehouse {
  id: string;
  organization_id: string;
  supplier_id: string;
  warehouse_id: string;
  is_primary: boolean;
  created_at?: string;
}

export type InboundDeliveryStage =
  | "AWAITING_SUPPLIER"
  | "SUPPLIER_DISPATCHED"
  | "ARRIVED_AT_WAREHOUSE"
  | "RECEIVING_IN_PROGRESS"
  | "RECEIVED"
  | "CANCELLED";

export type ProductCondition = "GOOD" | "MINOR_DAMAGE" | "DAMAGED" | "SPOILED" | "MIXED";
export type PackagingCondition = "INTACT" | "TORN" | "CRUSHED" | "WET" | "UNSEALED";
export type ItemDisposition = "ACCEPTED" | "PARTIALLY_ACCEPTED" | "DAMAGED" | "REJECTED" | "DISCARDED";

export type PurchaseOrderStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "ORDERED"
  | "PARTIALLY_RECEIVED"
  | "RECEIVED"
  | "CANCELLED";

export interface PurchaseOrder {
  id: string;
  organization_id: string;
  supplier_id: string;
  warehouse_id: string;
  po_number: string;
  status: PurchaseOrderStatus;
  order_date: string;
  expected_delivery_date?: string | null;
  currency: string;
  total_amount?: number | null;
  notes?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  inbound_stage?: InboundDeliveryStage | null;
  supplier_dispatched_at?: string | null;
  arrived_at_warehouse_at?: string | null;
  external_tracking_ref?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PurchaseOrderItem {
  id: string;
  organization_id: string;
  purchase_order_id: string;
  sku_id: string;
  quantity_ordered: number;
  quantity_received: number;
  quantity_damaged: number;
  quantity_rejected: number;
  unit_price?: number | null;
  agreed_unit_price?: number | null;
}

export interface GoodsReceiptItem {
  id: string;
  organization_id: string;
  goods_receipt_id: string;
  purchase_order_item_id: string;
  sku_id: string;
  quantity_ordered: number;
  quantity_received: number;
  quantity_damaged: number;
  quantity_rejected: number;
  disposition?: ItemDisposition;
  missing_quantity?: number;
  item_notes?: string | null;
  created_at?: string;
}

export interface GoodsReceipt {
  id: string;
  organization_id: string;
  purchase_order_id: string;
  warehouse_id: string;
  receipt_number: string;
  actual_arrival_at: string;
  inspection_result: "PASSED" | "PARTIAL_ISSUE" | "REJECTED";
  product_condition?: ProductCondition;
  packaging_condition?: PackagingCondition;
  meets_standard?: boolean;
  damage_observations?: string | null;
  rejection_reason?: string | null;
  discard_reason?: string | null;
  notes?: string | null;
  document_object_keys: string[];
  received_by: string;
  idempotency_key: string;
  created_at: string;
  items?: GoodsReceiptItem[];
}

export type InventoryTransactionType =
  | "OPENING_STOCK"
  | "STOCK_RECEIVED"
  | "STOCK_ISSUED"
  | "STOCK_TRANSFERRED"
  | "STOCK_DAMAGED"
  | "STOCK_RETURNED"
  | "STOCK_ADJUSTED"
  | "STOCK_RESERVED"
  | "STOCK_RELEASED";

export interface InventoryTransaction {
  id: string;
  organization_id: string;
  warehouse_id: string;
  sku_id: string;
  transaction_type: InventoryTransactionType;
  quantity: number;
  previous_quantity: number;
  new_quantity: number;
  unit: string;
  stock_valuation?: number | null;
  reference_document?: string | null;
  related_shipment_id?: string | null;
  related_purchase_order_id?: string | null;
  reason: string;
  idempotency_key?: string | null;
  performed_by?: string | null;
  occurred_at: string;
}

export type EvidenceType = "PACKING" | "PICKUP" | "DELIVERY";

export interface ShipmentEvidence {
  id: string;
  organization_id: string;
  shipment_id: string;
  evidence_type: EvidenceType;
  storage_provider: "CLOUDFLARE_R2";
  bucket_name: string;
  object_key: string;
  mime_type: string;
  file_size_bytes: number;
  uploaded_by: string;
  verified_r2: boolean;
  verification_checked_at?: string | null;
  gps_lat?: number | null;
  gps_lng?: number | null;
  gps_accuracy_m?: number | null;
  captured_at: string;
  uploaded_at: string;
}

// ---------------------------------------------------------------- Checkpoint 4: XGBoost ML & NetworkX Optimizer

export type TrafficLevel = "LOW" | "MODERATE" | "HIGH";
export type WeatherCondition = "CLEAR" | "RAIN" | "STORM";

export interface MlFeatureImportance {
  feature: string;
  importance: number;
}

export interface MlModelMetrics {
  trained_at: string;
  dataset_path: string;
  dataset_rows: number;
  train_rows: number;
  test_rows: number;
  features_count: number;
  feature_names: string[];
  eta_model: {
    algorithm: string;
    n_estimators: number;
    max_depth: number;
    mae_minutes: number;
    rmse_minutes: number;
    r2_score: number;
    baseline_naive_mae_minutes: number;
    baseline_naive_rmse_minutes: number;
    mae_improvement_vs_naive_pct: number;
    top_features: MlFeatureImportance[];
  };
  route_risk_model: {
    algorithm: string;
    n_estimators: number;
    max_depth: number;
    roc_auc: number;
    accuracy: number;
    f1_score: number;
    top_features: MlFeatureImportance[];
  };
}

export interface MlEtaFactor {
  factor: string;
  impact_minutes: number;
}

export interface MlEtaPrediction {
  predicted_eta_minutes: number;
  optimistic_eta_minutes: number;
  pessimistic_eta_minutes: number;
  baseline_naive_minutes: number;
  predicted_effective_speed_kmh: number;
  ml_delay_risk_pct: number;
  reliability_score: number;
  route_type: string;
  factors: MlEtaFactor[];
  model: string;
}

export interface OptimizedRouteLeg {
  from_code: string;
  from_name: string;
  to_code: string;
  to_name: string;
  corridor_label: string;
  route_type: string;
  distance_km: number;
  eta_minutes: number;
  delay_risk_pct: number;
  co2_kg: number;
  cost_inr: number;
}

export interface OptimizedRouteOption {
  tag: string;
  badges?: string[];
  hops: string[];
  hop_names: string[];
  via_summary: string;
  corridors_summary: string;
  total_distance_km: number;
  predicted_eta_minutes: number;
  optimistic_eta_minutes: number;
  pessimistic_eta_minutes: number;
  delay_risk_pct: number;
  reliability_score: number;
  co2_kg: number;
  cost_inr: number;
  legs: OptimizedRouteLeg[];
  waypoints: { lat: number; lng: number }[];
}

export interface RouteOptimizationNode {
  id?: string | null;
  code: string;
  name: string;
  kind: string;
  lat: number;
  lng: number;
  failed?: boolean;
}

export interface RouteOptimizationResult {
  origin: RouteOptimizationNode;
  destination: RouteOptimizationNode;
  reachable: boolean;
  rerouted_due_to_disruption?: boolean;
  failed_nodes: string[];
  blocked_corridors: string[];
  recommended: OptimizedRouteOption | null;
  alternatives: OptimizedRouteOption[];
  savings: {
    time_saved_minutes: number;
    co2_saved_kg: number;
    cost_saved_inr: number;
  };
  network_nodes: RouteOptimizationNode[];
  network_edges?: {
    from: string;
    to: string;
    corridor_label: string;
    distance_km: number;
    eta_minutes: number;
    delay_risk_pct: number;
    co2_kg: number;
  }[];
  network_edges_count: number;
}

export interface SmartWarehouseDispatch {
  location_id: string;
  destination_code: string;
  destination_name: string;
  source_code: string;
  source_name: string;
  source_location_id?: string | null;
  product_sku: string;
  status_band: string;
  available_cases: number;
  hours_to_stockout: number;
  stockout_risk_pct: number;
  recommended_cases: number;
  recommended_priority: Priority;
  weight_kg: number;
  will_prevent_stockout: boolean;
  rerouted_around_failure: boolean;
  optimal_route: OptimizedRouteOption;
  alternative_routes: OptimizedRouteOption[];
  savings: {
    time_saved_minutes: number;
    co2_saved_kg: number;
    cost_saved_inr: number;
  };
}

export interface SmartWarehousePlan {
  monitored_nodes: number;
  healthy_count: number;
  at_risk_count: number;
  failed_nodes: string[];
  total_recommended_cases: number;
  total_savings: {
    time_saved_minutes: number;
    co2_saved_kg: number;
    cost_saved_inr: number;
  };
  dispatches: SmartWarehouseDispatch[];
}
