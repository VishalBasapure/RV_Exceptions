-- SuppyKodi — Supabase Schema, Immutability Triggers, Reference Seed & Open-Board RLS Policies
-- Fresh-data ready: seeds ONLY reference hub locations and fleet vehicles (0 fake shipments, 0 fake inventory).
-- Run this once in your Supabase Dashboard -> SQL Editor.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Reference Locations (Warehouse, Hubs, Branches, Supplier Sites)
CREATE TABLE IF NOT EXISTS public.locations (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('WAREHOUSE', 'HUB', 'BRANCH', 'SUPPLIER_SITE')),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  capacity_cases INT NOT NULL DEFAULT 5000,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Fleet Vehicles
CREATE TABLE IF NOT EXISTS public.vehicles (
  id TEXT PRIMARY KEY,
  truck_code TEXT UNIQUE NOT NULL,
  driver_name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  dead_zone_active BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Real-World Shipments & Deliveries
CREATE TABLE IF NOT EXISTS public.shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_code TEXT UNIQUE NOT NULL,
  origin_id TEXT NOT NULL REFERENCES public.locations(id),
  destination_id TEXT NOT NULL REFERENCES public.locations(id),
  vehicle_id TEXT REFERENCES public.vehicles(id),
  priority TEXT NOT NULL DEFAULT 'STANDARD' CHECK (priority IN ('STANDARD', 'RUSH', 'CRITICAL')),
  product_sku TEXT NOT NULL,
  quantity_cases INT NOT NULL CHECK (quantity_cases > 0),
  weight_kg NUMERIC(10, 2) NOT NULL DEFAULT 0,
  transport_mode TEXT NOT NULL DEFAULT 'ROAD' CHECK (transport_mode IN ('ROAD', 'RAIL', 'AIR', 'SEA')),
  route_key TEXT,
  corridor_label TEXT,
  promised_at TIMESTAMPTZ NOT NULL,
  planned_distance_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
  expected_ping_seconds INT NOT NULL DEFAULT 30,
  data_source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (data_source IN ('SIMULATED', 'MANUAL', 'DEVICE', 'API')),
  sim_controlled BOOLEAN NOT NULL DEFAULT false,
  current_status TEXT NOT NULL DEFAULT 'ORDER_PLACED' CHECK (
    current_status IN (
      'ORDER_PLACED',
      'PACKED_AT_WAREHOUSE',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'EXCEPTION',
      'CANCELLED'
    )
  ),
  display_status TEXT NOT NULL DEFAULT 'ORDER_PLACED' CHECK (
    display_status IN (
      'ORDER_PLACED',
      'PACKED_AT_WAREHOUSE',
      'IN_TRANSIT',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'EXCEPTION',
      'CANCELLED',
      'DELAYED',
      'SIGNAL_LOST'
    )
  ),
  resume_status TEXT,
  exception_type TEXT CHECK (exception_type IN ('DELAY', 'BREAKDOWN', 'WEATHER', 'WAREHOUSE_ISSUE', 'OTHER')),
  current_lat DOUBLE PRECISION,
  current_lng DOUBLE PRECISION,
  speed_kmh DOUBLE PRECISION,
  heading_deg DOUBLE PRECISION,
  route_progress_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
  deviation_km NUMERIC(10, 2) DEFAULT 0,
  distance_travelled_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
  last_telemetry_at TIMESTAMPTZ,
  telemetry_stale BOOLEAN NOT NULL DEFAULT false,
  signal_lost BOOLEAN NOT NULL DEFAULT false,
  last_event_at TIMESTAMPTZ,
  last_shipment_seq INT NOT NULL DEFAULT 0,
  last_event_hash TEXT,
  delivered_at TIMESTAMPTZ,
  sla_risk_pct INT NOT NULL DEFAULT 10,
  health_score INT NOT NULL DEFAULT 95,
  health_band TEXT NOT NULL DEFAULT 'HEALTHY' CHECK (health_band IN ('HEALTHY', 'WATCH', 'AT_RISK')),
  health_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  why_late_summary TEXT,
  recommended_action TEXT,
  carbon_estimate_kg NUMERIC(10, 2) NOT NULL DEFAULT 0,
  route_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (origin_id <> destination_id)
);

CREATE INDEX IF NOT EXISTS idx_shipments_status ON public.shipments (current_status);
CREATE INDEX IF NOT EXISTS idx_shipments_vehicle ON public.shipments (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_shipments_updated ON public.shipments (updated_at DESC);

-- 4. Append-Only Hash-Chained Shipment Events
CREATE TABLE IF NOT EXISTS public.shipment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq BIGSERIAL,
  shipment_id UUID NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
  shipment_seq INT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'ORDER_PLACED',
      'PACKED',
      'DISPATCHED',
      'GPS_MILESTONE',
      'ARRIVED_AT_HUB',
      'DEPARTED_HUB',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'EXCEPTION_RAISED',
      'EXCEPTION_RESOLVED',
      'CANCELLED',
      'NOTE'
    )
  ),
  channel TEXT NOT NULL DEFAULT 'OPERATOR' CHECK (
    channel IN ('WAREHOUSE_SCAN', 'GPS_TELEMETRY', 'OPERATOR', 'INCIDENT_REPORT', 'SYSTEM')
  ),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  location_name TEXT,
  status_after TEXT NOT NULL,
  is_late BOOLEAN NOT NULL DEFAULT false,
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('SIMULATED', 'MANUAL', 'DEVICE', 'API')),
  actor_label TEXT,
  idempotency_key TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT NOT NULL DEFAULT 'GENESIS',
  event_hash TEXT NOT NULL,
  UNIQUE (shipment_id, shipment_seq),
  UNIQUE (shipment_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_shipment_events_lookup ON public.shipment_events (shipment_id, shipment_seq ASC);

-- Immutability guard: block updates, and block direct deletes while permitting parent shipment cascade delete.
CREATE OR REPLACE FUNCTION public.prevent_shipment_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'shipment_events is append-only; updates are forbidden';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.shipments WHERE id = OLD.shipment_id) THEN
      RAISE EXCEPTION 'shipment_events is append-only; direct deletes are forbidden';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shipment_events_immutable ON public.shipment_events;
CREATE TRIGGER trg_shipment_events_immutable
  BEFORE UPDATE OR DELETE ON public.shipment_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_shipment_events_mutation();

-- 5. Rejected / Anomalous Events Log
CREATE TABLE IF NOT EXISTS public.rejected_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID REFERENCES public.shipments(id) ON DELETE SET NULL,
  tracking_code TEXT,
  attempted_event_type TEXT,
  attempted_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('INVALID_TRANSITION', 'FUTURE_TIMESTAMP', 'TERMINAL_STATE', 'VALIDATION')),
  reason_detail TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('SIMULATED', 'MANUAL', 'DEVICE', 'API')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Operational Alerts
CREATE TABLE IF NOT EXISTS public.alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID REFERENCES public.shipments(id) ON DELETE CASCADE,
  tracking_code TEXT NOT NULL,
  alert_type TEXT NOT NULL CHECK (alert_type IN ('DELAY_RISK', 'DELAYED', 'SIGNAL_LOST', 'EXCEPTION_OPEN', 'DATA_QUALITY')),
  severity TEXT NOT NULL DEFAULT 'WARNING' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  title TEXT NOT NULL,
  explanation TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolution TEXT CHECK (resolution IN ('AUTO', 'MANUAL'))
);

CREATE INDEX IF NOT EXISTS idx_alerts_status ON public.alerts (status, opened_at DESC);

-- 7. Real-World Warehouse Inventory Levels
CREATE TABLE IF NOT EXISTS public.inventory_levels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id TEXT NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  product_sku TEXT NOT NULL,
  on_hand_cases INT NOT NULL DEFAULT 0 CHECK (on_hand_cases >= 0),
  reserved_cases INT NOT NULL DEFAULT 0 CHECK (reserved_cases >= 0),
  daily_demand_cases NUMERIC(10, 2) NOT NULL DEFAULT 15 CHECK (daily_demand_cases >= 0),
  demand_std_cases NUMERIC(10, 2) NOT NULL DEFAULT 4 CHECK (demand_std_cases >= 0),
  safety_stock_cases INT NOT NULL DEFAULT 30 CHECK (safety_stock_cases >= 0),
  lead_time_hours INT NOT NULL DEFAULT 18 CHECK (lead_time_hours >= 1),
  target_stock_cases INT NOT NULL DEFAULT 250 CHECK (target_stock_cases > 0),
  source_location_id TEXT REFERENCES public.locations(id) DEFAULT 'hub-blr',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (location_id, product_sku)
);

CREATE INDEX IF NOT EXISTS idx_inventory_location ON public.inventory_levels (location_id);

-- 8. Restock Purchase / Dispatch Orders
CREATE TABLE IF NOT EXISTS public.restock_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location_code TEXT NOT NULL,
  source_code TEXT NOT NULL,
  product_sku TEXT NOT NULL,
  recommended_cases INT NOT NULL CHECK (recommended_cases > 0),
  status TEXT NOT NULL DEFAULT 'DISPATCHED' CHECK (status IN ('PENDING', 'APPROVED', 'DISPATCHED', 'DISMISSED')),
  shipment_id UUID REFERENCES public.shipments(id) ON DELETE SET NULL,
  rationale TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shipments_updated_at ON public.shipments;
CREATE TRIGGER trg_shipments_updated_at
  BEFORE UPDATE ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_inventory_updated_at ON public.inventory_levels;
CREATE TRIGGER trg_inventory_updated_at
  BEFORE UPDATE ON public.inventory_levels
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- 9. Minimal Reference Seed (Hubs & Fleet Vehicles ONLY — Fresh Shipments & Inventory = Empty)
INSERT INTO public.locations (id, code, name, kind, lat, lng, capacity_cases) VALUES
  ('hub-blr', 'BLR', 'Peenya Warehouse, Bengaluru', 'WAREHOUSE', 13.0285, 77.5197, 8000),
  ('hub-ecp', 'ECP', 'Electronic City Hub', 'HUB', 12.8452, 77.6602, 3500),
  ('hub-wfd', 'WFD', 'Whitefield Branch', 'BRANCH', 12.9698, 77.7499, 3000),
  ('hub-yhk', 'YHK', 'Yelahanka Hub', 'HUB', 13.1007, 77.5963, 3500),
  ('hub-mys', 'MYS', 'Mysuru Branch', 'BRANCH', 12.2958, 76.6394, 4000),
  ('hub-tum', 'TUM', 'Tumakuru Hub', 'HUB', 13.3379, 77.1173, 3000),
  ('hub-hsn', 'HSN', 'Hassan Branch', 'BRANCH', 13.0068, 76.1004, 2500),
  ('hub-mng', 'MNG', 'Mangaluru Branch', 'BRANCH', 12.9141, 74.8560, 4500),
  ('hub-hos', 'HOS', 'Hosur Branch', 'BRANCH', 12.7409, 77.8253, 3000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.vehicles (id, truck_code, driver_name) VALUES
  ('veh-01', 'KA-01-TRK-01', 'Darryl Philbin'),
  ('veh-02', 'KA-01-TRK-02', 'Lonny Collins'),
  ('veh-03', 'KA-02-TRK-03', 'Ravi Kumar'),
  ('veh-04', 'KA-02-TRK-04', 'Madge Madsen'),
  ('veh-05', 'KA-03-TRK-05', 'Arjun Gowda'),
  ('veh-06', 'KA-03-TRK-06', 'Jerry DiCanio'),
  ('veh-07', 'KA-04-TRK-07', 'Nate Nickerson'),
  ('veh-08', 'KA-04-TRK-08', 'Karthik Nair'),
  ('veh-09', 'KA-05-TRK-09', 'Val Johnson'),
  ('veh-10', 'KA-05-TRK-10', 'Deepak Shetty'),
  ('veh-11', 'KA-09-TRK-11', 'Matt Vance'),
  ('veh-12', 'KA-19-TRK-12', 'Suresh Rao')
ON CONFLICT (id) DO NOTHING;

-- 10. Row-Level Security (RLS) Rules & Open-Board Policies
-- Currently configured as an Open Board (anon + authenticated) so team members can enter data
-- immediately without sign-in. When Google Sign-In is enabled later, tighten USING (true) to
-- auth.role() = 'authenticated' (see commented template below).

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rejected_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_levels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restock_orders ENABLE ROW LEVEL SECURITY;

-- Locations: read + add warehouses/branches
DROP POLICY IF EXISTS open_board_locations_select ON public.locations;
CREATE POLICY open_board_locations_select ON public.locations
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS open_board_locations_insert ON public.locations;
CREATE POLICY open_board_locations_insert ON public.locations
  FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Vehicles: read + update operational status
DROP POLICY IF EXISTS open_board_vehicles_select ON public.vehicles;
CREATE POLICY open_board_vehicles_select ON public.vehicles
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS open_board_vehicles_write ON public.vehicles;
CREATE POLICY open_board_vehicles_write ON public.vehicles
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Shipments: full operational board CRUD (with schema CHECK guards for positive cases & valid status)
DROP POLICY IF EXISTS open_board_shipments_all ON public.shipments;
CREATE POLICY open_board_shipments_all ON public.shipments
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Shipment Events: strictly append-only (SELECT + INSERT ONLY; no UPDATE or DELETE RLS policy)
DROP POLICY IF EXISTS open_board_events_select ON public.shipment_events;
CREATE POLICY open_board_events_select ON public.shipment_events
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS open_board_events_insert ON public.shipment_events;
CREATE POLICY open_board_events_insert ON public.shipment_events
  FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Rejected Events: read + log anomalous ingestion payloads
DROP POLICY IF EXISTS open_board_rejected_select ON public.rejected_events;
CREATE POLICY open_board_rejected_select ON public.rejected_events
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS open_board_rejected_insert ON public.rejected_events;
CREATE POLICY open_board_rejected_insert ON public.rejected_events
  FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Alerts: read, open, acknowledge, resolve
DROP POLICY IF EXISTS open_board_alerts_all ON public.alerts;
CREATE POLICY open_board_alerts_all ON public.alerts
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Inventory Levels: full operational CRUD
DROP POLICY IF EXISTS open_board_inventory_all ON public.inventory_levels;
CREATE POLICY open_board_inventory_all ON public.inventory_levels
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Restock Orders: full operational read/insert/update
DROP POLICY IF EXISTS open_board_restock_all ON public.restock_orders;
CREATE POLICY open_board_restock_all ON public.restock_orders
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Future Google Auth Hardening Template (keep commented until Google Sign-In is turned on):
-- DROP POLICY IF EXISTS open_board_shipments_all ON public.shipments;
-- CREATE POLICY authenticated_shipments_all ON public.shipments
--   FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 11. Enable Supabase Realtime Replication for Live Control Tower Updates
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.shipments;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.shipment_events;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.alerts;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_levels;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.restock_orders;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
