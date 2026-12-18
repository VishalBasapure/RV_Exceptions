-- No Cap Delivery — Multi-Tenant SaaS Migration (002)
-- Extends 001 schema WITHOUT wiping existing records (SK-BLR-2960, COPY-20LB, locations, vehicles).
-- Run this ONCE in Supabase Dashboard -> SQL Editor.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. Core SaaS Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  industry TEXT NOT NULL DEFAULT 'Logistics',
  company_size TEXT,
  description TEXT,
  logo_url TEXT,
  official_email TEXT,
  contact_number TEXT,
  website TEXT,
  country TEXT NOT NULL DEFAULT 'India',
  state TEXT,
  city TEXT,
  address TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  onboarding_completed_at TIMESTAMPTZ,
  setup_version INT NOT NULL DEFAULT 1,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.organization_settings (
  organization_id UUID PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  delivery_workflow JSONB NOT NULL DEFAULT '["ORDER_PLACED","PACKED_AT_WAREHOUSE","IN_TRANSIT","OUT_FOR_DELIVERY","DELIVERED"]'::jsonb,
  default_priority TEXT NOT NULL DEFAULT 'STANDARD' CHECK (default_priority IN ('STANDARD', 'RUSH', 'CRITICAL')),
  driver_assignment_mode TEXT NOT NULL DEFAULT 'AUTO' CHECK (driver_assignment_mode IN ('AUTO', 'MANUAL')),
  tracking_interval_seconds INT NOT NULL DEFAULT 30 CHECK (tracking_interval_seconds >= 5),
  enable_proof_of_delivery BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  custom_name_locked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS custom_name_locked BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role TEXT PRIMARY KEY CHECK (role IN ('OWNER', 'MANAGER', 'INVENTORY_STAFF', 'DRIVER')),
  description TEXT NOT NULL,
  permissions JSONB NOT NULL DEFAULT '{}'::jsonb
);

INSERT INTO public.role_permissions (role, description, permissions) VALUES
  (
    'OWNER',
    'Super Admin with full organization configuration, warehouses, SKUs, invitations, and reporting.',
    '{"manage_org":true,"manage_warehouses":true,"manage_members":true,"manage_skus":true,"manage_inventory":true,"dispatch_shipments":true,"view_all_activity":true,"driver_console":false}'::jsonb
  ),
  (
    'MANAGER',
    'Warehouse Manager scoped to one or more assigned warehouses and their deliveries/stock.',
    '{"manage_org":false,"manage_warehouses":false,"manage_members":false,"manage_skus":true,"manage_inventory":true,"dispatch_shipments":true,"view_own_activity":true,"driver_console":false}'::jsonb
  ),
  (
    'INVENTORY_STAFF',
    'Inventory / SKU staff scoped to assigned warehouses for stock counting, forecasts, and restocks.',
    '{"manage_org":false,"manage_warehouses":false,"manage_members":false,"manage_skus":true,"manage_inventory":true,"dispatch_shipments":false,"view_own_activity":true,"driver_console":false}'::jsonb
  ),
  (
    'DRIVER',
    'Mobile delivery operator restricted to assigned deliveries, live route GPS, and proof of delivery.',
    '{"manage_org":false,"manage_warehouses":false,"manage_members":false,"manage_skus":false,"manage_inventory":false,"dispatch_shipments":false,"view_own_activity":false,"driver_console":true}'::jsonb
  )
ON CONFLICT (role) DO UPDATE SET
  description = EXCLUDED.description,
  permissions = EXCLUDED.permissions;

CREATE TABLE IF NOT EXISTS public.organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('OWNER', 'MANAGER', 'INVENTORY_STAFF', 'DRIVER')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVITED', 'SUSPENDED')),
  display_name TEXT,
  invited_by UUID REFERENCES auth.users(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);
ALTER TABLE public.organization_members ADD COLUMN IF NOT EXISTS display_name TEXT;

CREATE INDEX IF NOT EXISTS idx_org_members_user ON public.organization_members (user_id);
CREATE INDEX IF NOT EXISTS idx_org_members_org ON public.organization_members (organization_id);

CREATE TABLE IF NOT EXISTS public.warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  legacy_location_id TEXT REFERENCES public.locations(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  warehouse_type TEXT NOT NULL DEFAULT 'WAREHOUSE' CHECK (warehouse_type IN ('WAREHOUSE', 'HUB', 'BRANCH', 'FULFILLMENT_CENTER')),
  address TEXT,
  city TEXT,
  state TEXT,
  country TEXT NOT NULL DEFAULT 'India',
  lat DOUBLE PRECISION NOT NULL DEFAULT 13.0285,
  lng DOUBLE PRECISION NOT NULL DEFAULT 77.5197,
  contact_person TEXT,
  contact_number TEXT,
  capacity_cases INT NOT NULL DEFAULT 5000 CHECK (capacity_cases > 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);

CREATE INDEX IF NOT EXISTS idx_warehouses_org ON public.warehouses (organization_id);
CREATE INDEX IF NOT EXISTS idx_warehouses_legacy_loc ON public.warehouses (legacy_location_id);

CREATE TABLE IF NOT EXISTS public.warehouse_managers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  manager_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  can_manage_inventory BOOLEAN NOT NULL DEFAULT true,
  can_dispatch BOOLEAN NOT NULL DEFAULT true,
  assigned_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (warehouse_id, manager_user_id)
);

CREATE INDEX IF NOT EXISTS idx_wh_managers_user ON public.warehouse_managers (manager_user_id);
CREATE INDEX IF NOT EXISTS idx_wh_managers_wh ON public.warehouse_managers (warehouse_id);

CREATE TABLE IF NOT EXISTS public.skus (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  sku_code TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  unit TEXT NOT NULL DEFAULT 'Case',
  description TEXT,
  case_weight_kg NUMERIC(10, 2) NOT NULL DEFAULT 10.0,
  industry_template TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, sku_code)
);

CREATE INDEX IF NOT EXISTS idx_skus_org ON public.skus (organization_id);

CREATE TABLE IF NOT EXISTS public.warehouse_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  warehouse_id UUID NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  sku_id UUID NOT NULL REFERENCES public.skus(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reserved_quantity INT NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  daily_demand_cases NUMERIC(10, 2) NOT NULL DEFAULT 15 CHECK (daily_demand_cases >= 0),
  lead_time_hours INT NOT NULL DEFAULT 18 CHECK (lead_time_hours >= 1),
  safety_stock_cases INT NOT NULL DEFAULT 30 CHECK (safety_stock_cases >= 0),
  target_capacity INT NOT NULL DEFAULT 250 CHECK (target_capacity > 0),
  active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (warehouse_id, sku_id)
);

CREATE INDEX IF NOT EXISTS idx_wh_inv_org_wh ON public.warehouse_inventory (organization_id, warehouse_id);

CREATE TABLE IF NOT EXISTS public.invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  invited_name TEXT NOT NULL DEFAULT '',
  invited_email TEXT,
  assigned_role TEXT NOT NULL CHECK (assigned_role IN ('MANAGER', 'INVENTORY_STAFF', 'DRIVER')),
  assigned_warehouse_ids UUID[] NOT NULL DEFAULT '{}',
  token_hash TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'REVOKED')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES auth.users(id),
  created_by UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.invitations ALTER COLUMN invited_email DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_invitations_org ON public.invitations (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON public.invitations (lower(invited_email));

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL,
  warehouse_id UUID REFERENCES public.warehouses(id) ON DELETE SET NULL,
  activity_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  previous_data JSONB,
  new_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_org_time ON public.activity_logs (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_wh ON public.activity_logs (warehouse_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON public.activity_logs (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_activity_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'activity_logs is append-only; updates are forbidden';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('nocap.allow_member_purge', true) = '1' THEN
      RETURN OLD;
    END IF;
    IF EXISTS (SELECT 1 FROM public.organizations WHERE id = OLD.organization_id) THEN
      RAISE EXCEPTION 'activity_logs is append-only; direct deletes are forbidden';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_activity_logs_immutable ON public.activity_logs;
CREATE TRIGGER trg_activity_logs_immutable
  BEFORE UPDATE OR DELETE ON public.activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_activity_logs_mutation();

-- Touch updated_at triggers
DROP TRIGGER IF EXISTS trg_organizations_updated_at ON public.organizations;
CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_user_profiles_updated_at ON public.user_profiles;
CREATE TRIGGER trg_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_warehouses_updated_at ON public.warehouses;
CREATE TRIGGER trg_warehouses_updated_at
  BEFORE UPDATE ON public.warehouses FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_skus_updated_at ON public.skus;
CREATE TRIGGER trg_skus_updated_at
  BEFORE UPDATE ON public.skus FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_wh_inventory_updated_at ON public.warehouse_inventory;
CREATE TRIGGER trg_wh_inventory_updated_at
  BEFORE UPDATE ON public.warehouse_inventory FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================================
-- 2. Extend Existing 001 Tables Non-Destructively (Preserves Live Data)
-- ============================================================================

ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
-- Replace global unique code on locations with org-scoped uniqueness while preserving legacy null-org codes
ALTER TABLE public.locations DROP CONSTRAINT IF EXISTS locations_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_locations_org_code
  ON public.locations (COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), code);

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS driver_user_id UUID REFERENCES auth.users(id);
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS vehicles_truck_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_org_code
  ON public.vehicles (COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), truck_code);

ALTER TABLE public.shipments
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS origin_warehouse_id UUID REFERENCES public.warehouses(id),
  ADD COLUMN IF NOT EXISTS destination_warehouse_id UUID REFERENCES public.warehouses(id),
  ADD COLUMN IF NOT EXISTS sku_id UUID REFERENCES public.skus(id),
  ADD COLUMN IF NOT EXISTS driver_user_id UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS proof_of_delivery_url TEXT,
  ADD COLUMN IF NOT EXISTS proof_of_delivery_note TEXT,
  ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES auth.users(id);

CREATE INDEX IF NOT EXISTS idx_shipments_org ON public.shipments (organization_id);
CREATE INDEX IF NOT EXISTS idx_shipments_driver ON public.shipments (driver_user_id);

CREATE OR REPLACE FUNCTION public.prevent_shipment_events_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Permit ONLY one-time legacy tenant adoption (NULL -> org UUID) without touching any immutable event field
    IF OLD.organization_id IS NULL
       AND NEW.organization_id IS NOT NULL
       AND NEW.shipment_id = OLD.shipment_id
       AND NEW.shipment_seq = OLD.shipment_seq
       AND NEW.event_type = OLD.event_type
       AND NEW.occurred_at = OLD.occurred_at
       AND NEW.status_after = OLD.status_after
       AND NEW.idempotency_key = OLD.idempotency_key
       AND NEW.payload = OLD.payload
       AND NEW.prev_hash = OLD.prev_hash
       AND NEW.event_hash = OLD.event_hash THEN
      RETURN NEW;
    END IF;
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

ALTER TABLE public.shipment_events
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_shipment_events_org ON public.shipment_events (organization_id);

ALTER TABLE public.rejected_events
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id);
CREATE INDEX IF NOT EXISTS idx_alerts_org ON public.alerts (organization_id);

ALTER TABLE public.inventory_levels
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id),
  ADD COLUMN IF NOT EXISTS sku_id UUID REFERENCES public.skus(id);
CREATE INDEX IF NOT EXISTS idx_inv_levels_org ON public.inventory_levels (organization_id);

ALTER TABLE public.restock_orders
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS warehouse_id UUID REFERENCES public.warehouses(id);

-- ============================================================================
-- 3. Security Helper Functions (SECURITY DEFINER to avoid RLS recursion)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.my_org_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT organization_id
  FROM public.organization_members
  WHERE user_id = auth.uid()
    AND status = 'ACTIVE';
$$;

CREATE OR REPLACE FUNCTION public.is_org_member(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT p_org_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.organization_members
    WHERE organization_id = p_org_id
      AND user_id = auth.uid()
      AND status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.my_role_in_org(p_org_id UUID)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT role
  FROM public.organization_members
  WHERE organization_id = p_org_id
    AND user_id = auth.uid()
    AND status = 'ACTIVE'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_org_owner(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.my_role_in_org(p_org_id) = 'OWNER';
$$;

CREATE OR REPLACE FUNCTION public.can_access_warehouse(p_org_id UUID, p_warehouse_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT CASE
    WHEN p_org_id IS NULL THEN false
    WHEN public.is_org_owner(p_org_id) THEN true
    WHEN p_warehouse_id IS NULL THEN false
    WHEN public.my_role_in_org(p_org_id) IN ('MANAGER', 'INVENTORY_STAFF') THEN EXISTS (
      SELECT 1
      FROM public.warehouse_managers wm
      JOIN public.warehouses w ON w.id = wm.warehouse_id
      WHERE wm.organization_id = p_org_id
        AND wm.warehouse_id = p_warehouse_id
        AND wm.manager_user_id = auth.uid()
        AND w.status = 'ACTIVE'
    )
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_location_legacy(p_org_id UUID, p_location_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT CASE
    WHEN p_org_id IS NULL THEN false
    WHEN public.is_org_owner(p_org_id) THEN true
    WHEN p_location_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.warehouses w
      WHERE w.organization_id = p_org_id
        AND (w.legacy_location_id = p_location_id OR w.id::text = p_location_id)
        AND public.can_access_warehouse(p_org_id, w.id)
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.can_access_shipment_row(
  p_org_id UUID,
  p_origin_wh_id UUID,
  p_dest_wh_id UUID,
  p_origin_loc_id TEXT,
  p_dest_loc_id TEXT,
  p_driver_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT CASE
    WHEN p_org_id IS NULL THEN false
    WHEN public.is_org_owner(p_org_id) THEN true
    WHEN public.my_role_in_org(p_org_id) = 'DRIVER' THEN p_driver_user_id = auth.uid()
    WHEN public.my_role_in_org(p_org_id) IN ('MANAGER', 'INVENTORY_STAFF') THEN (
      public.can_access_warehouse(p_org_id, p_origin_wh_id)
      OR public.can_access_warehouse(p_org_id, p_dest_wh_id)
      OR public.can_access_location_legacy(p_org_id, p_origin_loc_id)
      OR public.can_access_location_legacy(p_org_id, p_dest_loc_id)
    )
    ELSE false
  END;
$$;

-- ============================================================================
-- 4. Atomic SaaS Onboarding, Context & Invitation RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_my_user_profile()
RETURNS public.user_profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_email TEXT;
  v_name TEXT;
  v_avatar TEXT;
  v_row public.user_profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT
    u.email,
    COALESCE(u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(COALESCE(u.email, 'user'), '@', 1)),
    COALESCE(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture')
  INTO v_email, v_name, v_avatar
  FROM auth.users u
  WHERE u.id = v_uid;

  INSERT INTO public.user_profiles (id, full_name, email, avatar_url)
  VALUES (v_uid, COALESCE(v_name, ''), COALESCE(v_email, ''), v_avatar)
  ON CONFLICT (id) DO UPDATE SET
    full_name = CASE
      WHEN public.user_profiles.custom_name_locked = true AND public.user_profiles.full_name <> '' THEN public.user_profiles.full_name
      WHEN EXCLUDED.full_name <> '' THEN EXCLUDED.full_name
      ELSE public.user_profiles.full_name
    END,
    email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE public.user_profiles.email END,
    avatar_url = COALESCE(EXCLUDED.avatar_url, public.user_profiles.avatar_url),
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_saas_context()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.user_profiles;
  v_member RECORD;
  v_org public.organizations;
  v_settings public.organization_settings;
  v_permissions JSONB;
  v_warehouses JSONB;
  v_assigned_ids JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false);
  END IF;

  v_profile := public.sync_my_user_profile();

  SELECT m.*
  INTO v_member
  FROM public.organization_members m
  WHERE m.user_id = v_uid
    AND m.status = 'ACTIVE'
  ORDER BY m.joined_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'authenticated', true,
      'has_organization', false,
      'onboarding_completed', false,
      'profile', to_jsonb(v_profile)
    );
  END IF;

  SELECT * INTO v_org FROM public.organizations WHERE id = v_member.organization_id;
  SELECT * INTO v_settings FROM public.organization_settings WHERE organization_id = v_member.organization_id;
  SELECT permissions INTO v_permissions FROM public.role_permissions WHERE role = v_member.role;

  IF v_member.role = 'OWNER' THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(w) ORDER BY w.code), '[]'::jsonb),
           COALESCE(jsonb_agg(w.id), '[]'::jsonb)
    INTO v_warehouses, v_assigned_ids
    FROM public.warehouses w
    WHERE w.organization_id = v_member.organization_id;
  ELSIF v_member.role IN ('MANAGER', 'INVENTORY_STAFF') THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(w) ORDER BY w.code), '[]'::jsonb),
           COALESCE(jsonb_agg(w.id), '[]'::jsonb)
    INTO v_warehouses, v_assigned_ids
    FROM public.warehouses w
    JOIN public.warehouse_managers wm ON wm.warehouse_id = w.id
    WHERE wm.organization_id = v_member.organization_id
      AND wm.manager_user_id = v_uid
      AND w.status = 'ACTIVE';
  ELSE
    -- Drivers only see active warehouse headers needed for route stops on assigned deliveries
    SELECT COALESCE(jsonb_agg(DISTINCT to_jsonb(w)), '[]'::jsonb), '[]'::jsonb
    INTO v_warehouses, v_assigned_ids
    FROM public.warehouses w
    JOIN public.shipments s ON (s.origin_warehouse_id = w.id OR s.destination_warehouse_id = w.id)
    WHERE s.organization_id = v_member.organization_id
      AND s.driver_user_id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'authenticated', true,
    'has_organization', true,
    'onboarding_completed', COALESCE(v_org.onboarding_completed, false),
    'profile', to_jsonb(v_profile),
    'membership', jsonb_build_object(
      'id', v_member.id,
      'organization_id', v_member.organization_id,
      'role', v_member.role,
      'status', v_member.status
    ),
    'organization', to_jsonb(v_org),
    'settings', COALESCE(to_jsonb(v_settings), '{}'::jsonb),
    'permissions', COALESCE(v_permissions, '{}'::jsonb),
    'assigned_warehouse_ids', v_assigned_ids,
    'warehouses', v_warehouses
  );
END;
$$;

-- Atomic Organization Onboarding + Automatic Preservation/Linking of Pre-SaaS Records
CREATE OR REPLACE FUNCTION public.complete_organization_onboarding(
  p_org JSONB,
  p_warehouses JSONB,
  p_skus JSONB,
  p_inventory JSONB,
  p_managers JSONB DEFAULT '[]'::jsonb,
  p_delivery_settings JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.user_profiles;
  v_org_id UUID;
  v_org_name TEXT;
  v_slug TEXT;
  v_wh JSONB;
  v_wh_id UUID;
  v_loc_id TEXT;
  v_wh_map JSONB := '{}'::jsonb;
  v_sku JSONB;
  v_sku_id UUID;
  v_sku_map JSONB := '{}'::jsonb;
  v_inv JSONB;
  v_mgr JSONB;
  v_mgr_wh_ids UUID[];
  v_code_elem TEXT;
  v_is_first_org BOOLEAN;
  v_legacy_loc RECORD;
  v_legacy_inv RECORD;
  v_legacy_ship RECORD;
  v_default_wh_id UUID;
  v_adopted_shipments INT := 0;
  v_adopted_inventory INT := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Prevent duplicate organization creation by someone already in an active org
  IF EXISTS (
    SELECT 1 FROM public.organization_members WHERE user_id = v_uid AND status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'User already belongs to an active organization';
  END IF;

  v_profile := public.sync_my_user_profile();

  v_org_name := NULLIF(trim(COALESCE(p_org->>'name', '')), '');
  IF v_org_name IS NULL THEN
    RAISE EXCEPTION 'Organization name is required';
  END IF;

  IF jsonb_array_length(COALESCE(p_warehouses, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'At least one warehouse is required';
  END IF;

  v_slug := regexp_replace(lower(v_org_name), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  IF v_slug = '' THEN v_slug := 'org'; END IF;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  SELECT NOT EXISTS (SELECT 1 FROM public.organizations) INTO v_is_first_org;

  INSERT INTO public.organizations (
    name, slug, industry, company_size, description, logo_url,
    official_email, contact_number, website, country, state, city, address, timezone,
    onboarding_completed, onboarding_completed_at, setup_version, created_by
  )
  VALUES (
    v_org_name,
    v_slug,
    COALESCE(NULLIF(p_org->>'industry', ''), 'Logistics'),
    NULLIF(p_org->>'company_size', ''),
    NULLIF(p_org->>'description', ''),
    NULLIF(p_org->>'logo_url', ''),
    COALESCE(NULLIF(p_org->>'official_email', ''), v_profile.email),
    NULLIF(p_org->>'contact_number', ''),
    NULLIF(p_org->>'website', ''),
    COALESCE(NULLIF(p_org->>'country', ''), 'India'),
    NULLIF(p_org->>'state', ''),
    NULLIF(p_org->>'city', ''),
    NULLIF(p_org->>'address', ''),
    COALESCE(NULLIF(p_org->>'timezone', ''), 'Asia/Kolkata'),
    true,
    now(),
    1,
    v_uid
  )
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_settings (
    organization_id, delivery_workflow, default_priority, driver_assignment_mode, tracking_interval_seconds, enable_proof_of_delivery
  )
  VALUES (
    v_org_id,
    COALESCE(p_delivery_settings->'delivery_workflow', '["ORDER_PLACED","PACKED_AT_WAREHOUSE","IN_TRANSIT","OUT_FOR_DELIVERY","DELIVERED"]'::jsonb),
    COALESCE(NULLIF(p_delivery_settings->>'default_priority', ''), 'STANDARD'),
    COALESCE(NULLIF(p_delivery_settings->>'driver_assignment_mode', ''), 'AUTO'),
    COALESCE((p_delivery_settings->>'tracking_interval_seconds')::int, 30),
    COALESCE((p_delivery_settings->>'enable_proof_of_delivery')::boolean, true)
  );

  -- First user registering the organization becomes OWNER
  INSERT INTO public.organization_members (organization_id, user_id, role, status)
  VALUES (v_org_id, v_uid, 'OWNER', 'ACTIVE');

  -- 1) Create warehouses + backing org-scoped locations row (reusing legacy location if matched by code for first org)
  FOR v_wh IN SELECT * FROM jsonb_array_elements(p_warehouses)
  LOOP
    v_loc_id := NULL;
    IF v_is_first_org THEN
      SELECT id INTO v_loc_id
      FROM public.locations
      WHERE organization_id IS NULL AND upper(code) = upper(v_wh->>'code')
      LIMIT 1;
    END IF;

    IF v_loc_id IS NULL THEN
      v_loc_id := 'loc-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
      INSERT INTO public.locations (id, organization_id, code, name, kind, lat, lng, capacity_cases)
      VALUES (
        v_loc_id,
        v_org_id,
        upper(trim(v_wh->>'code')),
        trim(v_wh->>'name'),
        CASE
          WHEN (v_wh->>'warehouse_type') IN ('WAREHOUSE', 'HUB', 'BRANCH') THEN (v_wh->>'warehouse_type')
          ELSE 'WAREHOUSE'
        END,
        COALESCE((v_wh->>'lat')::double precision, 13.0285),
        COALESCE((v_wh->>'lng')::double precision, 77.5197),
        GREATEST(1, COALESCE((v_wh->>'capacity_cases')::int, 5000))
      );
    ELSE
      UPDATE public.locations SET organization_id = v_org_id WHERE id = v_loc_id;
    END IF;

    INSERT INTO public.warehouses (
      organization_id, legacy_location_id, name, code, warehouse_type,
      address, city, state, country, lat, lng, contact_person, contact_number, capacity_cases, status
    )
    VALUES (
      v_org_id,
      v_loc_id,
      trim(v_wh->>'name'),
      upper(trim(v_wh->>'code')),
      COALESCE(NULLIF(v_wh->>'warehouse_type', ''), 'WAREHOUSE'),
      NULLIF(v_wh->>'address', ''),
      NULLIF(v_wh->>'city', ''),
      NULLIF(v_wh->>'state', ''),
      COALESCE(NULLIF(v_wh->>'country', ''), 'India'),
      COALESCE((v_wh->>'lat')::double precision, 13.0285),
      COALESCE((v_wh->>'lng')::double precision, 77.5197),
      NULLIF(v_wh->>'contact_person', ''),
      NULLIF(v_wh->>'contact_number', ''),
      GREATEST(1, COALESCE((v_wh->>'capacity_cases')::int, 5000)),
      COALESCE(NULLIF(v_wh->>'status', ''), 'ACTIVE')
    )
    RETURNING id INTO v_wh_id;

    IF v_default_wh_id IS NULL THEN
      v_default_wh_id := v_wh_id;
    END IF;

    v_wh_map := v_wh_map || jsonb_build_object(upper(trim(v_wh->>'code')), jsonb_build_object('warehouse_id', v_wh_id, 'location_id', v_loc_id));
  END LOOP;

  -- 2) Create SKUs
  FOR v_sku IN SELECT * FROM jsonb_array_elements(COALESCE(p_skus, '[]'::jsonb))
  LOOP
    INSERT INTO public.skus (
      organization_id, sku_code, name, category, unit, description, case_weight_kg, industry_template
    )
    VALUES (
      v_org_id,
      upper(trim(v_sku->>'sku_code')),
      trim(v_sku->>'name'),
      COALESCE(NULLIF(v_sku->>'category', ''), 'General'),
      COALESCE(NULLIF(v_sku->>'unit', ''), 'Case'),
      NULLIF(v_sku->>'description', ''),
      GREATEST(0.1, COALESCE((v_sku->>'case_weight_kg')::numeric, 10.0)),
      NULLIF(v_sku->>'industry_template', '')
    )
    ON CONFLICT (organization_id, sku_code) DO UPDATE SET
      name = EXCLUDED.name,
      category = EXCLUDED.category,
      unit = EXCLUDED.unit
    RETURNING id INTO v_sku_id;

    v_sku_map := v_sku_map || jsonb_build_object(upper(trim(v_sku->>'sku_code')), v_sku_id);
  END LOOP;

  -- 3) Warehouse-specific SKU allocations & opening stock
  FOR v_inv IN SELECT * FROM jsonb_array_elements(COALESCE(p_inventory, '[]'::jsonb))
  LOOP
    v_wh_id := (v_wh_map->upper(trim(v_inv->>'warehouse_code'))->>'warehouse_id')::uuid;
    v_loc_id := v_wh_map->upper(trim(v_inv->>'warehouse_code'))->>'location_id';
    v_sku_id := (v_sku_map->>upper(trim(v_inv->>'sku_code')))::uuid;

    IF v_wh_id IS NOT NULL AND v_sku_id IS NOT NULL THEN
      INSERT INTO public.warehouse_inventory (
        organization_id, warehouse_id, sku_id, quantity, daily_demand_cases, lead_time_hours, safety_stock_cases, target_capacity, updated_by
      )
      VALUES (
        v_org_id,
        v_wh_id,
        v_sku_id,
        GREATEST(0, COALESCE((v_inv->>'quantity')::int, 0)),
        GREATEST(0.5, COALESCE((v_inv->>'daily_demand_cases')::numeric, 15)),
        GREATEST(1, COALESCE((v_inv->>'lead_time_hours')::int, 18)),
        GREATEST(0, COALESCE((v_inv->>'safety_stock_cases')::int, 30)),
        GREATEST(10, COALESCE((v_inv->>'target_capacity')::int, 250)),
        v_uid
      )
      ON CONFLICT (warehouse_id, sku_id) DO UPDATE SET
        quantity = EXCLUDED.quantity,
        daily_demand_cases = EXCLUDED.daily_demand_cases,
        target_capacity = EXCLUDED.target_capacity;

      INSERT INTO public.inventory_levels (
        organization_id, warehouse_id, sku_id, location_id, product_sku,
        on_hand_cases, daily_demand_cases, safety_stock_cases, lead_time_hours, target_stock_cases, source_location_id
      )
      VALUES (
        v_org_id,
        v_wh_id,
        v_sku_id,
        v_loc_id,
        upper(trim(v_inv->>'sku_code')),
        GREATEST(0, COALESCE((v_inv->>'quantity')::int, 0)),
        GREATEST(0.5, COALESCE((v_inv->>'daily_demand_cases')::numeric, 15)),
        GREATEST(0, COALESCE((v_inv->>'safety_stock_cases')::int, 30)),
        GREATEST(1, COALESCE((v_inv->>'lead_time_hours')::int, 18)),
        GREATEST(10, COALESCE((v_inv->>'target_capacity')::int, 250)),
        v_loc_id
      )
      ON CONFLICT (location_id, product_sku) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        warehouse_id = EXCLUDED.warehouse_id,
        sku_id = EXCLUDED.sku_id,
        on_hand_cases = EXCLUDED.on_hand_cases,
        daily_demand_cases = EXCLUDED.daily_demand_cases,
        target_stock_cases = EXCLUDED.target_stock_cases;
    END IF;
  END LOOP;

  -- 4) Manager Invitations created during Onboarding (token_hash computed if passed from client, or random hash placeholder + UI regenerates link if needed)
  FOR v_mgr IN SELECT * FROM jsonb_array_elements(COALESCE(p_managers, '[]'::jsonb))
  LOOP
    v_mgr_wh_ids := '{}';
    FOR v_code_elem IN SELECT jsonb_array_elements_text(COALESCE(v_mgr->'warehouse_codes', '[]'::jsonb))
    LOOP
      v_wh_id := (v_wh_map->upper(trim(v_code_elem))->>'warehouse_id')::uuid;
      IF v_wh_id IS NOT NULL THEN
        v_mgr_wh_ids := array_append(v_mgr_wh_ids, v_wh_id);
      END IF;
    END LOOP;

    IF NULLIF(trim(COALESCE(v_mgr->>'email', '')), '') IS NOT NULL THEN
      INSERT INTO public.invitations (
        organization_id, invited_name, invited_email, assigned_role, assigned_warehouse_ids,
        token_hash, status, expires_at, created_by
      )
      VALUES (
        v_org_id,
        COALESCE(trim(v_mgr->>'name'), 'Warehouse Manager'),
        lower(trim(v_mgr->>'email')),
        'MANAGER',
        v_mgr_wh_ids,
        COALESCE(
          NULLIF(v_mgr->>'token_hash', ''),
          encode(sha256((gen_random_uuid()::text || clock_timestamp()::text || coalesce(v_mgr->>'email', ''))::bytea), 'hex')
        ),
        'PENDING',
        now() + interval '7 days',
        v_uid
      );
    END IF;
  END LOOP;

  -- 5) Adopt & Preserve Existing Pre-SaaS Data (ONLY if unowned rows exist, e.g. SK-BLR-2960 & COPY-20LB)
  IF v_is_first_org THEN
    -- Adopt unowned vehicles
    UPDATE public.vehicles SET organization_id = v_org_id WHERE organization_id IS NULL;

    -- Ensure any legacy locations referenced by unowned shipments or inventory have a warehouse in this org
    FOR v_legacy_loc IN
      SELECT DISTINCT l.*
      FROM public.locations l
      WHERE l.organization_id IS NULL
        AND (
          EXISTS (SELECT 1 FROM public.shipments s WHERE s.organization_id IS NULL AND (s.origin_id = l.id OR s.destination_id = l.id))
          OR EXISTS (SELECT 1 FROM public.inventory_levels il WHERE il.organization_id IS NULL AND il.location_id = l.id)
        )
    LOOP
      SELECT id INTO v_wh_id FROM public.warehouses WHERE organization_id = v_org_id AND legacy_location_id = v_legacy_loc.id LIMIT 1;
      IF v_wh_id IS NULL THEN
        INSERT INTO public.warehouses (
          organization_id, legacy_location_id, name, code, warehouse_type, lat, lng, capacity_cases, status
        )
        VALUES (
          v_org_id, v_legacy_loc.id, v_legacy_loc.name, v_legacy_loc.code,
          CASE WHEN v_legacy_loc.kind IN ('WAREHOUSE','HUB','BRANCH') THEN v_legacy_loc.kind ELSE 'WAREHOUSE' END,
          v_legacy_loc.lat, v_legacy_loc.lng, v_legacy_loc.capacity_cases, 'ACTIVE'
        )
        ON CONFLICT (organization_id, code) DO UPDATE SET legacy_location_id = v_legacy_loc.id
        RETURNING id INTO v_wh_id;
      END IF;
      UPDATE public.locations SET organization_id = v_org_id WHERE id = v_legacy_loc.id;
    END LOOP;

    -- Adopt legacy inventory_levels rows (e.g. COPY-20LB) & mirror into skus + warehouse_inventory
    FOR v_legacy_inv IN SELECT * FROM public.inventory_levels WHERE organization_id IS NULL
    LOOP
      SELECT id INTO v_wh_id FROM public.warehouses WHERE organization_id = v_org_id AND legacy_location_id = v_legacy_inv.location_id LIMIT 1;
      IF v_wh_id IS NULL THEN v_wh_id := v_default_wh_id; END IF;

      INSERT INTO public.skus (organization_id, sku_code, name, category, unit, industry_template)
      VALUES (v_org_id, upper(v_legacy_inv.product_sku), v_legacy_inv.product_sku, 'Legacy Imported', 'Case', 'Migrated')
      ON CONFLICT (organization_id, sku_code) DO UPDATE SET active = true
      RETURNING id INTO v_sku_id;

      INSERT INTO public.warehouse_inventory (
        organization_id, warehouse_id, sku_id, quantity, reserved_quantity,
        daily_demand_cases, lead_time_hours, safety_stock_cases, target_capacity, updated_by
      )
      VALUES (
        v_org_id, v_wh_id, v_sku_id, v_legacy_inv.on_hand_cases, v_legacy_inv.reserved_cases,
        v_legacy_inv.daily_demand_cases, v_legacy_inv.lead_time_hours, v_legacy_inv.safety_stock_cases,
        v_legacy_inv.target_stock_cases, v_uid
      )
      ON CONFLICT (warehouse_id, sku_id) DO NOTHING;

      UPDATE public.inventory_levels
      SET organization_id = v_org_id, warehouse_id = v_wh_id, sku_id = v_sku_id
      WHERE id = v_legacy_inv.id;

      v_adopted_inventory := v_adopted_inventory + 1;
    END LOOP;

    -- Adopt legacy shipments (e.g. SK-BLR-2960) & shipment_events
    FOR v_legacy_ship IN SELECT * FROM public.shipments WHERE organization_id IS NULL
    LOOP
      INSERT INTO public.skus (organization_id, sku_code, name, category, unit, industry_template)
      VALUES (v_org_id, upper(v_legacy_ship.product_sku), v_legacy_ship.product_sku, 'Legacy Imported', 'Case', 'Migrated')
      ON CONFLICT (organization_id, sku_code) DO UPDATE SET active = true
      RETURNING id INTO v_sku_id;

      UPDATE public.shipments
      SET
        organization_id = v_org_id,
        sku_id = v_sku_id,
        origin_warehouse_id = (SELECT id FROM public.warehouses WHERE organization_id = v_org_id AND legacy_location_id = v_legacy_ship.origin_id LIMIT 1),
        destination_warehouse_id = (SELECT id FROM public.warehouses WHERE organization_id = v_org_id AND legacy_location_id = v_legacy_ship.destination_id LIMIT 1),
        created_by_user_id = v_uid
      WHERE id = v_legacy_ship.id;

      UPDATE public.shipment_events SET organization_id = v_org_id WHERE shipment_id = v_legacy_ship.id AND organization_id IS NULL;
      UPDATE public.alerts SET organization_id = v_org_id WHERE shipment_id = v_legacy_ship.id AND organization_id IS NULL;
      v_adopted_shipments := v_adopted_shipments + 1;
    END LOOP;

    UPDATE public.restock_orders SET organization_id = v_org_id WHERE organization_id IS NULL;
    UPDATE public.rejected_events SET organization_id = v_org_id WHERE organization_id IS NULL;
  END IF;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, activity_type, entity_type, entity_id, new_data
  )
  VALUES (
    v_org_id, v_uid, COALESCE(NULLIF(v_profile.full_name, ''), v_profile.email), 'OWNER',
    'ONBOARDING_COMPLETED', 'organization', v_org_id::text,
    jsonb_build_object(
      'organization_name', v_org_name,
      'adopted_legacy_shipments', v_adopted_shipments,
      'adopted_legacy_inventory', v_adopted_inventory
    )
  );

  RETURN jsonb_build_object(
    'organization_id', v_org_id,
    'role', 'OWNER',
    'onboarding_completed', true,
    'adopted_shipments', v_adopted_shipments,
    'adopted_inventory', v_adopted_inventory
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_org_invitation(
  p_invited_name TEXT,
  p_invited_email TEXT DEFAULT NULL,
  p_assigned_role TEXT DEFAULT 'MANAGER',
  p_warehouse_ids UUID[] DEFAULT '{}',
  p_token_hash TEXT DEFAULT '',
  p_expires_hours INT DEFAULT 168
)
RETURNS public.invitations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
  v_profile public.user_profiles;
  v_clean_name TEXT := NULLIF(trim(COALESCE(p_invited_name, '')), '');
  v_clean_email TEXT := NULLIF(lower(trim(COALESCE(p_invited_email, ''))), '');
  v_inv public.invitations;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT organization_id INTO v_org_id
  FROM public.organization_members
  WHERE user_id = v_uid AND status = 'ACTIVE' AND role = 'OWNER'
  LIMIT 1;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Only an organization OWNER can invite employees';
  END IF;

  IF v_clean_name IS NULL THEN
    RAISE EXCEPTION 'Employee name is required';
  END IF;

  IF p_assigned_role NOT IN ('MANAGER', 'INVENTORY_STAFF', 'DRIVER') THEN
    RAISE EXCEPTION 'Invalid invitation role: %', p_assigned_role;
  END IF;

  -- Verify all warehouse IDs belong to caller organization
  IF EXISTS (
    SELECT 1 FROM unnest(COALESCE(p_warehouse_ids, '{}')) wid
    WHERE NOT EXISTS (SELECT 1 FROM public.warehouses w WHERE w.id = wid AND w.organization_id = v_org_id)
  ) THEN
    RAISE EXCEPTION 'One or more warehouse assignments do not belong to your organization';
  END IF;

  v_profile := public.sync_my_user_profile();

  -- If an optional email was specified, revoke any earlier pending invites for that same email
  IF v_clean_email IS NOT NULL THEN
    UPDATE public.invitations
    SET status = 'REVOKED'
    WHERE organization_id = v_org_id
      AND lower(COALESCE(invited_email, '')) = v_clean_email
      AND status = 'PENDING';
  END IF;

  INSERT INTO public.invitations (
    organization_id, invited_name, invited_email, assigned_role, assigned_warehouse_ids,
    token_hash, status, expires_at, created_by
  )
  VALUES (
    v_org_id,
    v_clean_name,
    v_clean_email,
    p_assigned_role,
    COALESCE(p_warehouse_ids, '{}'),
    p_token_hash,
    'PENDING',
    now() + make_interval(hours => GREATEST(1, COALESCE(p_expires_hours, 168))),
    v_uid
  )
  RETURNING * INTO v_inv;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, activity_type, entity_type, entity_id, new_data
  )
  VALUES (
    v_org_id, v_uid, COALESCE(NULLIF(v_profile.full_name, ''), v_profile.email), 'OWNER',
    'INVITATION_CREATED', 'invitation', v_inv.id::text,
    jsonb_build_object('invited_name', v_clean_name, 'invited_email', v_clean_email, 'assigned_role', v_inv.assigned_role, 'warehouse_count', cardinality(v_inv.assigned_warehouse_ids))
  );

  RETURN v_inv;
END;
$$;

CREATE OR REPLACE FUNCTION public.preview_invitation(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_wh_names JSONB;
BEGIN
  SELECT i.*, o.name AS org_name, o.industry AS org_industry
  INTO v_inv
  FROM public.invitations i
  JOIN public.organizations o ON o.id = i.organization_id
  WHERE i.token_hash = p_token_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'Invitation not found');
  END IF;

  IF v_inv.status = 'PENDING' AND v_inv.expires_at < now() THEN
    UPDATE public.invitations SET status = 'EXPIRED' WHERE id = v_inv.id;
    v_inv.status := 'EXPIRED';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', w.id, 'code', w.code, 'name', w.name)), '[]'::jsonb)
  INTO v_wh_names
  FROM public.warehouses w
  WHERE w.id = ANY(v_inv.assigned_warehouse_ids);

  RETURN jsonb_build_object(
    'valid', v_inv.status = 'PENDING',
    'status', v_inv.status,
    'organization_name', v_inv.org_name,
    'industry', v_inv.org_industry,
    'invited_name', v_inv.invited_name,
    'invited_email', v_inv.invited_email,
    'assigned_role', v_inv.assigned_role,
    'warehouses', v_wh_names,
    'expires_at', v_inv.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_org_invitation(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_auth_email TEXT;
  v_profile public.user_profiles;
  v_inv public.invitations;
  v_wh_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Google authentication required before accepting invitation';
  END IF;

  SELECT email INTO v_auth_email FROM auth.users WHERE id = v_uid;
  v_profile := public.sync_my_user_profile();

  SELECT * INTO v_inv
  FROM public.invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invitation token';
  END IF;

  IF v_inv.status = 'PENDING' AND v_inv.expires_at < now() THEN
    UPDATE public.invitations SET status = 'EXPIRED' WHERE id = v_inv.id;
    RAISE EXCEPTION 'Invitation has expired';
  END IF;

  IF v_inv.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Invitation is % and cannot be reused', v_inv.status;
  END IF;

  IF v_inv.invited_email IS NOT NULL AND trim(v_inv.invited_email) <> '' THEN
    IF lower(COALESCE(v_auth_email, '')) <> lower(v_inv.invited_email) THEN
      RAISE EXCEPTION 'Signed-in Google email (%) does not match invited email (%)', v_auth_email, v_inv.invited_email;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE user_id = v_uid AND organization_id <> v_inv.organization_id AND status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'This account already belongs to another organization';
  END IF;

  -- Preserve the Admin-chosen employee name (do NOT use Google account display name for invited employees)
  IF NULLIF(trim(COALESCE(v_inv.invited_name, '')), '') IS NOT NULL THEN
    UPDATE public.user_profiles
    SET full_name = trim(v_inv.invited_name),
        custom_name_locked = true,
        updated_at = now()
    WHERE id = v_uid;
    v_profile.full_name := trim(v_inv.invited_name);
  END IF;

  INSERT INTO public.organization_members (organization_id, user_id, role, status, display_name, invited_by)
  VALUES (
    v_inv.organization_id,
    v_uid,
    v_inv.assigned_role,
    'ACTIVE',
    COALESCE(NULLIF(trim(COALESCE(v_inv.invited_name, '')), ''), v_profile.full_name),
    v_inv.created_by
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    role = v_inv.assigned_role,
    status = 'ACTIVE',
    display_name = COALESCE(NULLIF(trim(COALESCE(v_inv.invited_name, '')), ''), public.organization_members.display_name);

  IF v_inv.assigned_role IN ('MANAGER', 'INVENTORY_STAFF') THEN
    FOREACH v_wh_id IN ARRAY v_inv.assigned_warehouse_ids
    LOOP
      INSERT INTO public.warehouse_managers (
        organization_id, warehouse_id, manager_user_id,
        can_manage_inventory, can_dispatch, assigned_by
      )
      VALUES (
        v_inv.organization_id, v_wh_id, v_uid,
        true, v_inv.assigned_role = 'MANAGER', v_inv.created_by
      )
      ON CONFLICT (warehouse_id, manager_user_id) DO UPDATE SET
        can_dispatch = EXCLUDED.can_dispatch,
        assigned_by = EXCLUDED.assigned_by;
    END LOOP;
  END IF;

  UPDATE public.invitations
  SET status = 'ACCEPTED', accepted_at = now(), accepted_by = v_uid
  WHERE id = v_inv.id;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, activity_type, entity_type, entity_id, new_data
  )
  VALUES (
    v_inv.organization_id, v_uid, COALESCE(NULLIF(v_profile.full_name, ''), v_auth_email), v_inv.assigned_role,
    'INVITATION_ACCEPTED', 'organization_member', v_uid::text,
    jsonb_build_object('role', v_inv.assigned_role, 'warehouse_ids', v_inv.assigned_warehouse_ids)
  );

  RETURN jsonb_build_object(
    'accepted', true,
    'organization_id', v_inv.organization_id,
    'role', v_inv.assigned_role,
    'redirect_path',
    CASE v_inv.assigned_role
      WHEN 'DRIVER' THEN '/driver'
      WHEN 'INVENTORY_STAFF' THEN '/inventory'
      ELSE '/overview'
    END
  );
END;
$$;

-- Owner Roster Controls: Edit Name, Suspend/Reactivate, Delete Employee & Clear Data, Manage Pending Invites
CREATE OR REPLACE FUNCTION public.update_org_member_name(
  p_member_id UUID,
  p_display_name TEXT
)
RETURNS public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target public.organization_members;
  v_clean TEXT := NULLIF(trim(COALESCE(p_display_name, '')), '');
  v_updated public.organization_members;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_clean IS NULL OR length(v_clean) < 2 THEN RAISE EXCEPTION 'Name must be at least 2 characters'; END IF;

  SELECT * INTO v_target FROM public.organization_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member not found'; END IF;
  IF NOT public.is_org_owner(v_target.organization_id) THEN RAISE EXCEPTION 'Owner access required'; END IF;

  UPDATE public.organization_members
  SET display_name = v_clean
  WHERE id = p_member_id
  RETURNING * INTO v_updated;

  UPDATE public.user_profiles
  SET full_name = v_clean,
      custom_name_locked = true,
      updated_at = now()
  WHERE id = v_target.user_id;

  UPDATE public.invitations
  SET invited_name = v_clean
  WHERE organization_id = v_target.organization_id
    AND accepted_by = v_target.user_id;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, activity_type, entity_type, entity_id, new_data
  )
  VALUES (
    v_target.organization_id, v_uid, 'Owner', 'OWNER',
    'MEMBER_NAME_UPDATED', 'organization_member', p_member_id::text,
    jsonb_build_object('display_name', v_clean)
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_org_member_status(
  p_member_id UUID,
  p_status TEXT
)
RETURNS public.organization_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target public.organization_members;
  v_updated public.organization_members;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_status NOT IN ('ACTIVE', 'SUSPENDED') THEN RAISE EXCEPTION 'Invalid status: %', p_status; END IF;

  SELECT * INTO v_target FROM public.organization_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member not found'; END IF;
  IF NOT public.is_org_owner(v_target.organization_id) THEN RAISE EXCEPTION 'Owner access required'; END IF;
  IF v_target.user_id = v_uid OR v_target.role = 'OWNER' THEN
    RAISE EXCEPTION 'Cannot suspend the organization Owner';
  END IF;

  UPDATE public.organization_members
  SET status = p_status
  WHERE id = p_member_id
  RETURNING * INTO v_updated;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, activity_type, entity_type, entity_id, new_data
  )
  VALUES (
    v_target.organization_id, v_uid, 'Owner', 'OWNER',
    CASE WHEN p_status = 'SUSPENDED' THEN 'MEMBER_SUSPENDED' ELSE 'MEMBER_REACTIVATED' END,
    'organization_member', p_member_id::text,
    jsonb_build_object('status', p_status)
  );

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_org_member(p_member_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_target public.organization_members;
  v_target_email TEXT;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_target FROM public.organization_members WHERE id = p_member_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Member not found'; END IF;
  IF NOT public.is_org_owner(v_target.organization_id) THEN RAISE EXCEPTION 'Owner access required'; END IF;
  IF v_target.user_id = v_uid OR v_target.role = 'OWNER' THEN
    RAISE EXCEPTION 'Cannot delete the organization Owner';
  END IF;

  SELECT email INTO v_target_email FROM public.user_profiles WHERE id = v_target.user_id;

  DELETE FROM public.warehouse_managers
  WHERE organization_id = v_target.organization_id AND manager_user_id = v_target.user_id;

  UPDATE public.shipments
  SET driver_user_id = NULL
  WHERE organization_id = v_target.organization_id AND driver_user_id = v_target.user_id;

  UPDATE public.vehicles
  SET driver_user_id = NULL
  WHERE organization_id = v_target.organization_id AND driver_user_id = v_target.user_id;

  DELETE FROM public.invitations
  WHERE organization_id = v_target.organization_id
    AND (accepted_by = v_target.user_id OR (v_target_email IS NOT NULL AND lower(COALESCE(invited_email, '')) = lower(v_target_email)));

  PERFORM set_config('nocap.allow_member_purge', '1', true);
  DELETE FROM public.activity_logs
  WHERE organization_id = v_target.organization_id AND user_id = v_target.user_id;

  DELETE FROM public.organization_members WHERE id = p_member_id;

  IF NOT EXISTS (SELECT 1 FROM public.organization_members WHERE user_id = v_target.user_id) THEN
    DELETE FROM public.user_profiles WHERE id = v_target.user_id;
  END IF;

  RETURN jsonb_build_object('deleted', true, 'user_id', v_target.user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_invitation_name(p_invitation_id UUID, p_invited_name TEXT)
RETURNS public.invitations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_inv public.invitations;
  v_clean TEXT := NULLIF(trim(COALESCE(p_invited_name, '')), '');
  v_updated public.invitations;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF v_clean IS NULL OR length(v_clean) < 2 THEN RAISE EXCEPTION 'Name must be at least 2 characters'; END IF;
  SELECT * INTO v_inv FROM public.invitations WHERE id = p_invitation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found'; END IF;
  IF NOT public.is_org_owner(v_inv.organization_id) THEN RAISE EXCEPTION 'Owner access required'; END IF;
  UPDATE public.invitations SET invited_name = v_clean WHERE id = p_invitation_id RETURNING * INTO v_updated;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_org_invitation(p_invitation_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_inv public.invitations;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  SELECT * INTO v_inv FROM public.invitations WHERE id = p_invitation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found'; END IF;
  IF NOT public.is_org_owner(v_inv.organization_id) THEN RAISE EXCEPTION 'Owner access required'; END IF;
  DELETE FROM public.invitations WHERE id = p_invitation_id;
  RETURN jsonb_build_object('deleted', true, 'id', p_invitation_id);
END;
$$;

-- ============================================================================
-- 5. Drop Legacy Open-Board RLS Policies & Enforce Multi-Tenant Isolation
-- ============================================================================

-- Remove all anonymous open-board policies from 001
DROP POLICY IF EXISTS open_board_locations_select ON public.locations;
DROP POLICY IF EXISTS open_board_locations_insert ON public.locations;
DROP POLICY IF EXISTS open_board_vehicles_select ON public.vehicles;
DROP POLICY IF EXISTS open_board_vehicles_write ON public.vehicles;
DROP POLICY IF EXISTS open_board_shipments_all ON public.shipments;
DROP POLICY IF EXISTS open_board_events_select ON public.shipment_events;
DROP POLICY IF EXISTS open_board_events_insert ON public.shipment_events;
DROP POLICY IF EXISTS open_board_rejected_select ON public.rejected_events;
DROP POLICY IF EXISTS open_board_rejected_insert ON public.rejected_events;
DROP POLICY IF EXISTS open_board_alerts_all ON public.alerts;
DROP POLICY IF EXISTS open_board_inventory_all ON public.inventory_levels;
DROP POLICY IF EXISTS open_board_restock_all ON public.restock_orders;

-- Enable RLS on all new tables
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.skus ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- role_permissions: read-only catalog for authenticated users
DROP POLICY IF EXISTS rp_select_auth ON public.role_permissions;
CREATE POLICY rp_select_auth ON public.role_permissions
  FOR SELECT TO authenticated USING (true);

-- user_profiles: own profile OR co-members in same organization
DROP POLICY IF EXISTS profiles_select_org ON public.user_profiles;
CREATE POLICY profiles_select_org ON public.user_profiles
  FOR SELECT TO authenticated USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.organization_members m
      WHERE m.user_id = public.user_profiles.id
        AND m.organization_id IN (SELECT public.my_org_ids())
    )
  );
DROP POLICY IF EXISTS profiles_upsert_own ON public.user_profiles;
CREATE POLICY profiles_upsert_own ON public.user_profiles
  FOR ALL TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- organizations: members read; OWNER updates
DROP POLICY IF EXISTS orgs_select_member ON public.organizations;
CREATE POLICY orgs_select_member ON public.organizations
  FOR SELECT TO authenticated USING (public.is_org_member(id));
DROP POLICY IF EXISTS orgs_update_owner ON public.organizations;
CREATE POLICY orgs_update_owner ON public.organizations
  FOR UPDATE TO authenticated USING (public.is_org_owner(id)) WITH CHECK (public.is_org_owner(id));

-- organization_settings: members read; OWNER updates
DROP POLICY IF EXISTS org_settings_select ON public.organization_settings;
CREATE POLICY org_settings_select ON public.organization_settings
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
DROP POLICY IF EXISTS org_settings_write_owner ON public.organization_settings;
CREATE POLICY org_settings_write_owner ON public.organization_settings
  FOR ALL TO authenticated USING (public.is_org_owner(organization_id)) WITH CHECK (public.is_org_owner(organization_id));

-- organization_members: members view roster; OWNER manages (cannot alter own OWNER row)
DROP POLICY IF EXISTS org_members_select ON public.organization_members;
CREATE POLICY org_members_select ON public.organization_members
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
DROP POLICY IF EXISTS org_members_write_owner ON public.organization_members;
CREATE POLICY org_members_write_owner ON public.organization_members
  FOR ALL TO authenticated
  USING (public.is_org_owner(organization_id) AND user_id <> auth.uid())
  WITH CHECK (public.is_org_owner(organization_id) AND role <> 'OWNER');

-- warehouses: OWNER sees all org warehouses; Managers/Inventory see assigned; Drivers see origin/dest of their shipments
DROP POLICY IF EXISTS warehouses_select_scoped ON public.warehouses;
CREATE POLICY warehouses_select_scoped ON public.warehouses
  FOR SELECT TO authenticated USING (
    public.can_access_warehouse(organization_id, id)
    OR (
      public.my_role_in_org(organization_id) = 'DRIVER'
      AND EXISTS (
        SELECT 1 FROM public.shipments s
        WHERE s.organization_id = public.warehouses.organization_id
          AND s.driver_user_id = auth.uid()
          AND (s.origin_warehouse_id = public.warehouses.id OR s.destination_warehouse_id = public.warehouses.id)
      )
    )
  );
DROP POLICY IF EXISTS warehouses_write_owner ON public.warehouses;
CREATE POLICY warehouses_write_owner ON public.warehouses
  FOR ALL TO authenticated
  USING (public.is_org_owner(organization_id))
  WITH CHECK (public.is_org_owner(organization_id));

-- warehouse_managers: OWNER or self-view; OWNER only writes
DROP POLICY IF EXISTS wh_managers_select ON public.warehouse_managers;
CREATE POLICY wh_managers_select ON public.warehouse_managers
  FOR SELECT TO authenticated USING (
    public.is_org_owner(organization_id) OR manager_user_id = auth.uid()
  );
DROP POLICY IF EXISTS wh_managers_write_owner ON public.warehouse_managers;
CREATE POLICY wh_managers_write_owner ON public.warehouse_managers
  FOR ALL TO authenticated
  USING (public.is_org_owner(organization_id))
  WITH CHECK (public.is_org_owner(organization_id));

-- skus: OWNER, MANAGER, INVENTORY_STAFF read in org; Drivers blocked; OWNER/MANAGER/INVENTORY_STAFF write
DROP POLICY IF EXISTS skus_select_staff ON public.skus;
CREATE POLICY skus_select_staff ON public.skus
  FOR SELECT TO authenticated USING (
    public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER', 'INVENTORY_STAFF')
  );
DROP POLICY IF EXISTS skus_write_staff ON public.skus;
CREATE POLICY skus_write_staff ON public.skus
  FOR ALL TO authenticated
  USING (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER', 'INVENTORY_STAFF'))
  WITH CHECK (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER', 'INVENTORY_STAFF'));

-- warehouse_inventory & inventory_levels: strictly scoped by assigned warehouse (Drivers blocked)
DROP POLICY IF EXISTS wh_inv_scoped ON public.warehouse_inventory;
CREATE POLICY wh_inv_scoped ON public.warehouse_inventory
  FOR ALL TO authenticated
  USING (public.can_access_warehouse(organization_id, warehouse_id))
  WITH CHECK (public.can_access_warehouse(organization_id, warehouse_id));

DROP POLICY IF EXISTS inv_levels_scoped ON public.inventory_levels;
CREATE POLICY inv_levels_scoped ON public.inventory_levels
  FOR ALL TO authenticated
  USING (
    public.can_access_warehouse(organization_id, warehouse_id)
    OR public.can_access_location_legacy(organization_id, location_id)
  )
  WITH CHECK (
    public.can_access_warehouse(organization_id, warehouse_id)
    OR public.can_access_location_legacy(organization_id, location_id)
  );

-- invitations: OWNER only
DROP POLICY IF EXISTS invitations_owner_all ON public.invitations;
CREATE POLICY invitations_owner_all ON public.invitations
  FOR ALL TO authenticated
  USING (public.is_org_owner(organization_id))
  WITH CHECK (public.is_org_owner(organization_id));

-- activity_logs: append-only (SELECT + INSERT only; OWNER views all in org; Manager/Inventory see self/assigned warehouse)
DROP POLICY IF EXISTS activity_logs_select_scoped ON public.activity_logs;
CREATE POLICY activity_logs_select_scoped ON public.activity_logs
  FOR SELECT TO authenticated USING (
    public.is_org_owner(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND (
        user_id = auth.uid()
        OR (warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
      )
    )
  );
DROP POLICY IF EXISTS activity_logs_insert_scoped ON public.activity_logs;
CREATE POLICY activity_logs_insert_scoped ON public.activity_logs
  FOR INSERT TO authenticated WITH CHECK (
    public.is_org_member(organization_id) AND user_id = auth.uid()
  );

-- locations: org-owned locations visible to org members; legacy NULL-org locations readable for onboarding reference templates only
DROP POLICY IF EXISTS locations_select_auth ON public.locations;
CREATE POLICY locations_select_auth ON public.locations
  FOR SELECT TO authenticated USING (
    organization_id IS NULL OR public.is_org_member(organization_id)
  );
DROP POLICY IF EXISTS locations_write_owner ON public.locations;
DROP POLICY IF EXISTS locations_write_staff ON public.locations;
CREATE POLICY locations_write_staff ON public.locations
  FOR ALL TO authenticated
  USING (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER'))
  WITH CHECK (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER'));

-- vehicles: scoped by org
DROP POLICY IF EXISTS vehicles_select_org ON public.vehicles;
CREATE POLICY vehicles_select_org ON public.vehicles
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
DROP POLICY IF EXISTS vehicles_write_staff ON public.vehicles;
CREATE POLICY vehicles_write_staff ON public.vehicles
  FOR ALL TO authenticated
  USING (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER'))
  WITH CHECK (public.my_role_in_org(organization_id) IN ('OWNER', 'MANAGER'));

-- shipments: scoped by org + warehouse assignment or assigned driver
DROP POLICY IF EXISTS shipments_select_scoped ON public.shipments;
CREATE POLICY shipments_select_scoped ON public.shipments
  FOR SELECT TO authenticated USING (
    public.can_access_shipment_row(
      organization_id, origin_warehouse_id, destination_warehouse_id, origin_id, destination_id, driver_user_id
    )
  );
DROP POLICY IF EXISTS shipments_insert_scoped ON public.shipments;
CREATE POLICY shipments_insert_scoped ON public.shipments
  FOR INSERT TO authenticated WITH CHECK (
    public.is_org_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF')
      AND (
        public.can_access_warehouse(organization_id, origin_warehouse_id)
        OR public.can_access_warehouse(organization_id, destination_warehouse_id)
        OR public.can_access_location_legacy(organization_id, origin_id)
        OR public.can_access_location_legacy(organization_id, destination_id)
      )
    )
  );
DROP POLICY IF EXISTS shipments_update_scoped ON public.shipments;
CREATE POLICY shipments_update_scoped ON public.shipments
  FOR UPDATE TO authenticated
  USING (
    public.can_access_shipment_row(
      organization_id, origin_warehouse_id, destination_warehouse_id, origin_id, destination_id, driver_user_id
    )
  )
  WITH CHECK (
    public.can_access_shipment_row(
      organization_id, origin_warehouse_id, destination_warehouse_id, origin_id, destination_id, driver_user_id
    )
  );

-- shipment_events: strictly append-only (SELECT + INSERT only), gated via parent shipment access
DROP POLICY IF EXISTS events_select_scoped ON public.shipment_events;
CREATE POLICY events_select_scoped ON public.shipment_events
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.shipments s
      WHERE s.id = shipment_id
        AND public.can_access_shipment_row(
          s.organization_id, s.origin_warehouse_id, s.destination_warehouse_id, s.origin_id, s.destination_id, s.driver_user_id
        )
    )
  );
DROP POLICY IF EXISTS events_insert_scoped ON public.shipment_events;
CREATE POLICY events_insert_scoped ON public.shipment_events
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shipments s
      WHERE s.id = shipment_id
        AND public.can_access_shipment_row(
          s.organization_id, s.origin_warehouse_id, s.destination_warehouse_id, s.origin_id, s.destination_id, s.driver_user_id
        )
    )
  );

-- alerts, restock_orders, rejected_events: org & warehouse scoped
DROP POLICY IF EXISTS alerts_scoped ON public.alerts;
CREATE POLICY alerts_scoped ON public.alerts
  FOR ALL TO authenticated
  USING (
    public.is_org_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND (warehouse_id IS NULL OR public.can_access_warehouse(organization_id, warehouse_id)))
  )
  WITH CHECK (
    public.is_org_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF'))
  );

DROP POLICY IF EXISTS restock_scoped ON public.restock_orders;
CREATE POLICY restock_scoped ON public.restock_orders
  FOR ALL TO authenticated
  USING (
    public.is_org_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND (warehouse_id IS NULL OR public.can_access_warehouse(organization_id, warehouse_id)))
  )
  WITH CHECK (
    public.is_org_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF'))
  );

DROP POLICY IF EXISTS rejected_scoped ON public.rejected_events;
CREATE POLICY rejected_scoped ON public.rejected_events
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));
DROP POLICY IF EXISTS rejected_insert_scoped ON public.rejected_events;
CREATE POLICY rejected_insert_scoped ON public.rejected_events
  FOR INSERT TO authenticated WITH CHECK (public.is_org_member(organization_id));

-- ============================================================================
-- 6. Enable Realtime on New Multi-Tenant Tables
-- ============================================================================

-- Ensure full row payloads stream cleanly over Supabase Realtime postgres_changes
ALTER TABLE public.shipments REPLICA IDENTITY FULL;
ALTER TABLE public.shipment_events REPLICA IDENTITY FULL;
ALTER TABLE public.alerts REPLICA IDENTITY FULL;
ALTER TABLE public.inventory_levels REPLICA IDENTITY FULL;
ALTER TABLE public.locations REPLICA IDENTITY FULL;
ALTER TABLE public.organization_members REPLICA IDENTITY FULL;
ALTER TABLE public.invitations REPLICA IDENTITY FULL;
ALTER TABLE public.warehouses REPLICA IDENTITY FULL;
ALTER TABLE public.warehouse_managers REPLICA IDENTITY FULL;
ALTER TABLE public.skus REPLICA IDENTITY FULL;
ALTER TABLE public.warehouse_inventory REPLICA IDENTITY FULL;
ALTER TABLE public.user_profiles REPLICA IDENTITY FULL;
ALTER TABLE public.vehicles REPLICA IDENTITY FULL;
ALTER TABLE public.rejected_events REPLICA IDENTITY FULL;

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.locations; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.warehouses; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.warehouse_managers; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.skus; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.warehouse_inventory; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_logs; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.invitations; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.organization_members; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.organization_settings; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.user_profiles; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.vehicles; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.rejected_events; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
