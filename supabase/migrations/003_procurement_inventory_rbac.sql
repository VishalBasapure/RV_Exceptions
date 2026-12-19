-- ============================================================================
-- No Cap Delivery — Migration 003 (Security & Data-Integrity Hardened):
-- Progressive Onboarding, Suppliers, Purchase Orders, Goods Receiving,
-- Atomic Inventory Ledger, Verified R2 Shipment Evidence, and Granular RBAC
-- ============================================================================
-- REVIEW ONLY — Do NOT execute remotely without manual approval.
-- Non-destructive: preserves all existing organizations, warehouses, skus,
-- warehouse_inventory, inventory_levels, shipments, shipment_events, and users.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. Extend Existing Organization, Settings, Warehouse & Role Tables
-- ============================================================================

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS postal_code TEXT,
  ADD COLUMN IF NOT EXISTS default_currency TEXT NOT NULL DEFAULT 'INR';

ALTER TABLE public.organization_settings
  ADD COLUMN IF NOT EXISTS allow_negative_stock BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.warehouses
  ADD COLUMN IF NOT EXISTS operating_hours TEXT DEFAULT '08:00-20:00',
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

-- Composite unique keys on existing parent tables for cross-org FK enforcement
ALTER TABLE public.warehouses
  DROP CONSTRAINT IF EXISTS uq_warehouses_org_id,
  ADD CONSTRAINT uq_warehouses_org_id UNIQUE (organization_id, id);

ALTER TABLE public.skus
  DROP CONSTRAINT IF EXISTS uq_skus_org_id,
  ADD CONSTRAINT uq_skus_org_id UNIQUE (organization_id, id);

ALTER TABLE public.shipments
  DROP CONSTRAINT IF EXISTS uq_shipments_org_id,
  ADD CONSTRAINT uq_shipments_org_id UNIQUE (organization_id, id);

-- Safely widen role CHECK constraints on role_permissions, organization_members, invitations
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.role_permissions'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.role_permissions DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.role_permissions
    ADD CONSTRAINT role_permissions_role_check
    CHECK (role IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF', 'DRIVER'));

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.organization_members'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.organization_members DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.organization_members
    ADD CONSTRAINT organization_members_role_check
    CHECK (role IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF', 'DRIVER'));

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.invitations'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%assigned_role%'
  LOOP
    EXECUTE format('ALTER TABLE public.invitations DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.invitations
    ADD CONSTRAINT invitations_assigned_role_check
    CHECK (assigned_role IN ('ADMIN', 'MANAGER', 'INVENTORY_STAFF', 'DRIVER'));
END $$;

INSERT INTO public.role_permissions (role, description, permissions) VALUES
  (
    'OWNER',
    'Super Admin with full organization configuration, ownership, warehouses, suppliers, POs, RBAC, and reporting.',
    '{"manage_org":true,"manage_ownership":true,"manage_warehouses":true,"manage_members":true,"manage_skus":true,"manage_inventory":true,"manage_suppliers":true,"manage_purchase_orders":true,"dispatch_shipments":true,"view_all_activity":true,"view_financials":true,"approve_ai":true,"export_reports":true,"driver_console":false}'::jsonb
  ),
  (
    'ADMIN',
    'Organization-wide operational administrator (cannot transfer ownership or alter global owner-only security).',
    '{"manage_org":true,"manage_ownership":false,"manage_warehouses":true,"manage_members":true,"manage_skus":true,"manage_inventory":true,"manage_suppliers":true,"manage_purchase_orders":true,"dispatch_shipments":true,"view_all_activity":true,"view_financials":true,"approve_ai":true,"export_reports":true,"driver_console":false}'::jsonb
  ),
  (
    'MANAGER',
    'Warehouse/Branch Manager strictly scoped to assigned facilities and explicit per-warehouse permissions (sensitive flags default false).',
    '{"manage_org":false,"manage_ownership":false,"manage_warehouses":false,"manage_members":false,"manage_skus":false,"manage_inventory":true,"manage_suppliers":false,"manage_purchase_orders":false,"dispatch_shipments":false,"view_own_activity":true,"view_financials":false,"approve_ai":false,"export_reports":false,"driver_console":false}'::jsonb
  ),
  (
    'INVENTORY_STAFF',
    'Warehouse inventory, packing evidence, and goods-receiving operator scoped to assigned warehouses (read-only SKU catalogue).',
    '{"manage_org":false,"manage_ownership":false,"manage_warehouses":false,"manage_members":false,"manage_skus":false,"manage_inventory":true,"manage_suppliers":false,"manage_purchase_orders":false,"dispatch_shipments":false,"view_own_activity":true,"view_financials":false,"approve_ai":false,"export_reports":false,"driver_console":false}'::jsonb
  ),
  (
    'DRIVER',
    'Mobile delivery operator restricted to assigned deliveries, GPS telemetry, and pickup/delivery evidence.',
    '{"manage_org":false,"manage_ownership":false,"manage_warehouses":false,"manage_members":false,"manage_skus":false,"manage_inventory":false,"manage_suppliers":false,"manage_purchase_orders":false,"dispatch_shipments":false,"view_own_activity":false,"view_financials":false,"approve_ai":false,"export_reports":false,"driver_console":true}'::jsonb
  )
ON CONFLICT (role) DO UPDATE SET
  description = EXCLUDED.description,
  permissions = EXCLUDED.permissions;

-- Granular per-warehouse Manager permissions — ALL sensitive capabilities default to false
ALTER TABLE public.warehouse_managers
  ADD COLUMN IF NOT EXISTS can_adjust_stock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_transfer_stock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_manage_products BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_manage_suppliers BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_create_po BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_approve_po BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_manage_drivers BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_view_gps BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_view_evidence BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_manage_shipments BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_view_financials BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_approve_ai BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_export_reports BOOLEAN NOT NULL DEFAULT false;

-- ============================================================================
-- 2. Suppliers & Supplier-Product Catalogue (created BEFORE skus FK)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  contact_person TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  payment_terms TEXT DEFAULT 'NET_30',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code),
  UNIQUE (organization_id, id)
);

CREATE INDEX IF NOT EXISTS idx_suppliers_org ON public.suppliers (organization_id, status);

-- Extend skus now that public.suppliers exists (composite org-safe FK)
ALTER TABLE public.skus
  ADD COLUMN IF NOT EXISTS barcode TEXT,
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(12, 2) CHECK (purchase_price IS NULL OR purchase_price >= 0),
  ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12, 2) CHECK (selling_price IS NULL OR selling_price >= 0),
  ADD COLUMN IF NOT EXISTS preferred_supplier_id UUID,
  ADD COLUMN IF NOT EXISTS reorder_level INT NOT NULL DEFAULT 30 CHECK (reorder_level >= 0),
  ADD COLUMN IF NOT EXISTS max_stock_level INT CHECK (max_stock_level IS NULL OR max_stock_level >= 0),
  ADD COLUMN IF NOT EXISTS lead_time_days INT CHECK (lead_time_days IS NULL OR lead_time_days >= 0),
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id);

ALTER TABLE public.skus
  DROP CONSTRAINT IF EXISTS fk_skus_preferred_supplier_org,
  ADD CONSTRAINT fk_skus_preferred_supplier_org
  FOREIGN KEY (organization_id, preferred_supplier_id)
  REFERENCES public.suppliers(organization_id, id)
  ON DELETE SET NULL (preferred_supplier_id);

CREATE INDEX IF NOT EXISTS idx_skus_barcode ON public.skus (organization_id, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.supplier_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL,
  sku_id UUID NOT NULL,
  agreed_purchase_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (agreed_purchase_price >= 0),
  min_order_qty INT NOT NULL DEFAULT 1 CHECK (min_order_qty >= 1),
  expected_lead_time_days INT NOT NULL DEFAULT 3 CHECK (expected_lead_time_days >= 0),
  is_preferred BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, supplier_id, sku_id),
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.suppliers(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, sku_id) REFERENCES public.skus(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_sku ON public.supplier_products (organization_id, sku_id);
CREATE INDEX IF NOT EXISTS idx_supplier_products_supplier ON public.supplier_products (organization_id, supplier_id);

-- ============================================================================
-- 3. Purchase Orders & Goods Receiving (Cross-Org Composite FKs)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  po_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')
  ),
  order_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_delivery_date TIMESTAMPTZ,
  currency TEXT NOT NULL DEFAULT 'INR',
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  notes TEXT,
  approved_by UUID REFERENCES auth.users(id),
  approved_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id),
  updated_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, po_number),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, supplier_id) REFERENCES public.suppliers(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES public.warehouses(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_po_org_wh ON public.purchase_orders (organization_id, warehouse_id, status);
CREATE INDEX IF NOT EXISTS idx_po_supplier ON public.purchase_orders (organization_id, supplier_id, status);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  purchase_order_id UUID NOT NULL,
  sku_id UUID NOT NULL,
  quantity_ordered INT NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INT NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
  quantity_damaged INT NOT NULL DEFAULT 0 CHECK (quantity_damaged >= 0),
  quantity_rejected INT NOT NULL DEFAULT 0 CHECK (quantity_rejected >= 0),
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  agreed_unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (agreed_unit_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (purchase_order_id, sku_id),
  UNIQUE (organization_id, id),
  CHECK (quantity_received + quantity_damaged + quantity_rejected <= quantity_ordered),
  FOREIGN KEY (organization_id, purchase_order_id) REFERENCES public.purchase_orders(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, sku_id) REFERENCES public.skus(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_po_items_po ON public.purchase_order_items (purchase_order_id);

CREATE TABLE IF NOT EXISTS public.goods_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  purchase_order_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  receipt_number TEXT NOT NULL,
  actual_arrival_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  inspection_result TEXT NOT NULL DEFAULT 'PASSED' CHECK (inspection_result IN ('PASSED', 'PARTIAL_ISSUE', 'REJECTED')),
  notes TEXT,
  document_object_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  received_by UUID NOT NULL REFERENCES auth.users(id),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, receipt_number),
  UNIQUE (organization_id, id),
  UNIQUE (purchase_order_id, idempotency_key),
  FOREIGN KEY (organization_id, purchase_order_id) REFERENCES public.purchase_orders(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES public.warehouses(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_goods_receipts_po ON public.goods_receipts (purchase_order_id, actual_arrival_at DESC);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_wh ON public.goods_receipts (organization_id, warehouse_id);

CREATE TABLE IF NOT EXISTS public.goods_receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  goods_receipt_id UUID NOT NULL,
  purchase_order_item_id UUID NOT NULL,
  sku_id UUID NOT NULL,
  quantity_ordered INT NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INT NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
  quantity_damaged INT NOT NULL DEFAULT 0 CHECK (quantity_damaged >= 0),
  quantity_rejected INT NOT NULL DEFAULT 0 CHECK (quantity_rejected >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (quantity_received + quantity_damaged + quantity_rejected > 0),
  FOREIGN KEY (organization_id, goods_receipt_id) REFERENCES public.goods_receipts(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, purchase_order_item_id) REFERENCES public.purchase_order_items(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, sku_id) REFERENCES public.skus(organization_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_gr_items_receipt ON public.goods_receipt_items (goods_receipt_id);

-- ============================================================================
-- 4. Immutable Inventory Transaction Ledger & Negative-Stock Consistency
-- ============================================================================

-- Allow signed stock balances ONLY when organization_settings.allow_negative_stock = true;
-- enforce policy consistently via trigger so ledger and balance never diverge.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.warehouse_inventory'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~ 'quantity\s*>=\s*0'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%reserved_quantity%'
  LOOP
    EXECUTE format('ALTER TABLE public.warehouse_inventory DROP CONSTRAINT %I', r.conname);
  END LOOP;

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.inventory_levels'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~ 'on_hand_cases\s*>=\s*0'
  LOOP
    EXECUTE format('ALTER TABLE public.inventory_levels DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_negative_stock_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_allow BOOLEAN := false;
  v_qty INT;
BEGIN
  IF TG_TABLE_NAME = 'warehouse_inventory' THEN
    v_qty := NEW.quantity;
  ELSE
    v_qty := NEW.on_hand_cases;
  END IF;
  IF v_qty < 0 THEN
    SELECT COALESCE(os.allow_negative_stock, false) INTO v_allow
    FROM public.organization_settings os
    WHERE os.organization_id = NEW.organization_id;

    IF NOT COALESCE(v_allow, false) THEN
      RAISE EXCEPTION 'NEGATIVE_STOCK_FORBIDDEN: Stock quantity (%) cannot be negative when allow_negative_stock is disabled', v_qty;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wh_inv_negative_guard ON public.warehouse_inventory;
CREATE TRIGGER trg_wh_inv_negative_guard
  BEFORE INSERT OR UPDATE OF quantity ON public.warehouse_inventory
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_negative_stock_policy();

DROP TRIGGER IF EXISTS trg_inv_levels_negative_guard ON public.inventory_levels;
CREATE TRIGGER trg_inv_levels_negative_guard
  BEFORE INSERT OR UPDATE OF on_hand_cases ON public.inventory_levels
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_negative_stock_policy();

CREATE TABLE IF NOT EXISTS public.inventory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  warehouse_id UUID NOT NULL,
  sku_id UUID NOT NULL,
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN (
      'OPENING_STOCK',
      'STOCK_RECEIVED',
      'STOCK_ISSUED',
      'STOCK_TRANSFERRED',
      'STOCK_DAMAGED',
      'STOCK_RETURNED',
      'STOCK_ADJUSTED',
      'STOCK_RESERVED',
      'STOCK_RELEASED'
    )
  ),
  quantity INT NOT NULL,
  previous_quantity INT NOT NULL,
  new_quantity INT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Case',
  stock_valuation NUMERIC(14, 2),
  reference_document TEXT,
  related_shipment_id UUID,
  related_purchase_order_id UUID,
  reason TEXT NOT NULL,
  idempotency_key TEXT,
  performed_by UUID REFERENCES auth.users(id),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, warehouse_id) REFERENCES public.warehouses(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, sku_id) REFERENCES public.skus(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, related_shipment_id) REFERENCES public.shipments(organization_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organization_id, related_purchase_order_id) REFERENCES public.purchase_orders(organization_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_inv_tx_idemp
  ON public.inventory_transactions (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inv_tx_wh_sku_time
  ON public.inventory_transactions (organization_id, warehouse_id, sku_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_inventory_tx_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('nocap.allow_member_purge', true) = '1' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'inventory_transactions is append-only; updates and deletes are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_inv_tx_immutable ON public.inventory_transactions;
CREATE TRIGGER trg_inv_tx_immutable
  BEFORE UPDATE OR DELETE ON public.inventory_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_inventory_tx_mutation();

-- Safe reconciliation of ALL non-zero existing warehouse_inventory balances (including negative)
-- WITHOUT double-counting or altering existing warehouse_inventory.quantity.
INSERT INTO public.inventory_transactions (
  organization_id, warehouse_id, sku_id, transaction_type,
  quantity, previous_quantity, new_quantity, unit,
  reference_document, reason, idempotency_key, performed_by, occurred_at
)
SELECT
  wi.organization_id, wi.warehouse_id, wi.sku_id, 'OPENING_STOCK',
  ABS(wi.quantity), 0, wi.quantity, COALESCE(s.unit, 'Case'),
  'RECONCILIATION-003',
  'Baseline opening ledger reconciled from existing warehouse_inventory balance',
  'reconcile-opening-' || wi.id::text,
  wi.updated_by, COALESCE(wi.updated_at, now())
FROM public.warehouse_inventory wi
JOIN public.skus s ON s.id = wi.sku_id
WHERE wi.quantity <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.inventory_transactions it
    WHERE it.organization_id = wi.organization_id
      AND it.warehouse_id = wi.warehouse_id
      AND it.sku_id = wi.sku_id
  )
ON CONFLICT (organization_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;

-- ============================================================================
-- 5. Dedicated Shipment Evidence Table (Verified R2 Private Object Keys)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shipment_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  shipment_id UUID NOT NULL,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('PACKING', 'PICKUP', 'DELIVERY')),
  storage_provider TEXT NOT NULL DEFAULT 'CLOUDFLARE_R2' CHECK (storage_provider IN ('CLOUDFLARE_R2')),
  bucket_name TEXT NOT NULL,
  object_key TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')),
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400),
  uploaded_by UUID NOT NULL REFERENCES auth.users(id),
  verified_r2 BOOLEAN NOT NULL DEFAULT false,
  verification_checked_at TIMESTAMPTZ,
  gps_lat DOUBLE PRECISION,
  gps_lng DOUBLE PRECISION,
  gps_accuracy_m DOUBLE PRECISION CHECK (gps_accuracy_m IS NULL OR gps_accuracy_m >= 0),
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  idempotency_key TEXT NOT NULL,
  UNIQUE (organization_id, object_key),
  UNIQUE (shipment_id, idempotency_key),
  FOREIGN KEY (organization_id, shipment_id) REFERENCES public.shipments(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_shipment_evidence_ship
  ON public.shipment_evidence (shipment_id, evidence_type, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_shipment_evidence_org
  ON public.shipment_evidence (organization_id, uploaded_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_shipment_evidence_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('nocap.allow_org_cascade', true) = '1' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'shipment_evidence is append-only; updates and deletes are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_shipment_evidence_immutable ON public.shipment_evidence;
CREATE TRIGGER trg_shipment_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.shipment_evidence
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_shipment_evidence_mutation();

-- Stage-specific grandfathering on shipments:
-- Existing in-flight shipments only grandfather stages already passed; all future stages remain mandatory.
-- New shipments always default to 'NONE' (all applicable checkpoints required).
ALTER TABLE public.shipments
  ADD COLUMN IF NOT EXISTS grandfathered_until_stage TEXT NOT NULL DEFAULT 'NONE'
    CHECK (grandfathered_until_stage IN ('NONE', 'PACKING', 'PICKUP', 'DELIVERY'));

UPDATE public.shipments
SET grandfathered_until_stage = CASE
  WHEN current_status IN ('DELIVERED', 'CANCELLED') THEN 'DELIVERY'
  WHEN current_status IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY') THEN 'PICKUP'
  WHEN current_status = 'EXCEPTION' AND resume_status IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY') THEN 'PICKUP'
  WHEN current_status = 'PACKED_AT_WAREHOUSE' THEN 'PACKING'
  WHEN current_status = 'EXCEPTION' AND resume_status = 'PACKED_AT_WAREHOUSE' THEN 'PACKING'
  ELSE 'NONE'
END
WHERE grandfathered_until_stage = 'NONE'
  AND current_status <> 'ORDER_PLACED';

-- Prevent authenticated/anon users from setting or toggling grandfathered_until_stage,
-- and enforce strict role-based column update boundaries on shipments.
CREATE OR REPLACE FUNCTION public.guard_shipment_field_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role TEXT;
BEGIN
  -- Privileged backend / migration sessions (no JWT user) bypass client field locks
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.grandfathered_until_stage := 'NONE';
    RETURN NEW;
  END IF;

  IF NEW.grandfathered_until_stage IS DISTINCT FROM OLD.grandfathered_until_stage THEN
    RAISE EXCEPTION 'grandfathered_until_stage cannot be modified by clients';
  END IF;

  v_role := public.my_role_in_org(OLD.organization_id);

  IF v_role IN ('OWNER', 'ADMIN') THEN
    RETURN NEW;
  END IF;

  IF v_role = 'DRIVER' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.tracking_code IS DISTINCT FROM OLD.tracking_code
       OR NEW.origin_id IS DISTINCT FROM OLD.origin_id
       OR NEW.destination_id IS DISTINCT FROM OLD.destination_id
       OR NEW.origin_warehouse_id IS DISTINCT FROM OLD.origin_warehouse_id
       OR NEW.destination_warehouse_id IS DISTINCT FROM OLD.destination_warehouse_id
       OR NEW.driver_user_id IS DISTINCT FROM OLD.driver_user_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
       OR NEW.product_sku IS DISTINCT FROM OLD.product_sku
       OR NEW.sku_id IS DISTINCT FROM OLD.sku_id
       OR NEW.quantity_cases IS DISTINCT FROM OLD.quantity_cases
       OR NEW.priority IS DISTINCT FROM OLD.priority
       OR NEW.promised_at IS DISTINCT FROM OLD.promised_at THEN
      RAISE EXCEPTION 'DRIVER_FORBIDDEN: Drivers can only update delivery progress and live GPS telemetry';
    END IF;

    -- Strict forward-only delivery state transitions for Drivers
    IF NEW.current_status IS DISTINCT FROM OLD.current_status THEN
      IF OLD.current_status IN ('DELIVERED', 'CANCELLED') THEN
        RAISE EXCEPTION 'DRIVER_FORBIDDEN: Terminal shipment status % cannot be modified', OLD.current_status;
      ELSIF OLD.current_status IN ('ORDER_PLACED', 'PACKED_AT_WAREHOUSE')
            AND NEW.current_status NOT IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY', 'EXCEPTION') THEN
        RAISE EXCEPTION 'DRIVER_FORBIDDEN: Invalid transition from % to %', OLD.current_status, NEW.current_status;
      ELSIF OLD.current_status = 'IN_TRANSIT'
            AND NEW.current_status NOT IN ('OUT_FOR_DELIVERY', 'DELIVERED', 'EXCEPTION') THEN
        RAISE EXCEPTION 'DRIVER_FORBIDDEN: Cannot roll shipment backward from IN_TRANSIT to %', NEW.current_status;
      ELSIF OLD.current_status = 'OUT_FOR_DELIVERY'
            AND NEW.current_status NOT IN ('DELIVERED', 'EXCEPTION') THEN
        RAISE EXCEPTION 'DRIVER_FORBIDDEN: Cannot roll shipment backward from OUT_FOR_DELIVERY to %', NEW.current_status;
      ELSIF OLD.current_status = 'EXCEPTION' THEN
        IF COALESCE(OLD.resume_status, 'IN_TRANSIT') IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY')
           AND NEW.current_status IN ('ORDER_PLACED', 'PACKED_AT_WAREHOUSE') THEN
          RAISE EXCEPTION 'DRIVER_FORBIDDEN: Cannot resume EXCEPTION backward to %', NEW.current_status;
        ELSIF NEW.current_status NOT IN (COALESCE(OLD.resume_status, 'IN_TRANSIT'), 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED') THEN
          RAISE EXCEPTION 'DRIVER_FORBIDDEN: Invalid EXCEPTION resume transition to %', NEW.current_status;
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF v_role = 'INVENTORY_STAFF' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.tracking_code IS DISTINCT FROM OLD.tracking_code
       OR NEW.origin_id IS DISTINCT FROM OLD.origin_id
       OR NEW.destination_id IS DISTINCT FROM OLD.destination_id
       OR NEW.origin_warehouse_id IS DISTINCT FROM OLD.origin_warehouse_id
       OR NEW.destination_warehouse_id IS DISTINCT FROM OLD.destination_warehouse_id
       OR NEW.driver_user_id IS DISTINCT FROM OLD.driver_user_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
       OR NEW.product_sku IS DISTINCT FROM OLD.product_sku
       OR NEW.quantity_cases IS DISTINCT FROM OLD.quantity_cases
       OR OLD.current_status <> 'ORDER_PLACED'
       OR NEW.current_status NOT IN ('ORDER_PLACED', 'PACKED_AT_WAREHOUSE') THEN
      RAISE EXCEPTION 'INVENTORY_STAFF_FORBIDDEN: Staff can only transition assigned ORDER_PLACED shipments to PACKED_AT_WAREHOUSE';
    END IF;
    RETURN NEW;
  END IF;

  IF v_role = 'MANAGER' THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id THEN
      RAISE EXCEPTION 'MANAGER_FORBIDDEN: Cannot reassign shipment organization or creator';
    END IF;
    IF NOT (
      public.has_warehouse_permission(OLD.organization_id, OLD.origin_warehouse_id, 'can_manage_shipments')
      OR public.has_warehouse_permission(OLD.organization_id, OLD.destination_warehouse_id, 'can_manage_shipments')
    ) THEN
      RAISE EXCEPTION 'Permission can_manage_shipments required';
    END IF;
    IF NEW.driver_user_id IS DISTINCT FROM OLD.driver_user_id
       AND NOT (
         public.has_warehouse_permission(OLD.organization_id, OLD.origin_warehouse_id, 'can_manage_drivers')
         OR public.has_warehouse_permission(OLD.organization_id, OLD.destination_warehouse_id, 'can_manage_drivers')
       ) THEN
      RAISE EXCEPTION 'Permission can_manage_drivers required to reassign shipment driver';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Unauthorized shipment modification';
END;
$$;

DROP TRIGGER IF EXISTS trg_shipments_field_guard ON public.shipments;
CREATE TRIGGER trg_shipments_field_guard
  BEFORE INSERT OR UPDATE ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_shipment_field_updates();

-- Mandatory verified-evidence stage gate for BOTH INSERT and UPDATE on shipments.
-- Production always requires verified R2 evidence; dev override is strictly server-only (service_role).
CREATE OR REPLACE FUNCTION public.enforce_shipment_stage_evidence()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_dev_override TEXT := COALESCE(current_setting('nocap.dev_evidence_override', true), 'false');
  v_old_status TEXT := CASE
    WHEN TG_OP = 'INSERT' THEN 'ORDER_PLACED'
    WHEN OLD.current_status = 'EXCEPTION' THEN COALESCE(OLD.resume_status, 'ORDER_PLACED')
    ELSE OLD.current_status
  END;
  v_gf TEXT := COALESCE(NEW.grandfathered_until_stage, 'NONE');
  v_needed TEXT[];
  v_req TEXT;
  v_is_grandfathered BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.current_status IS NOT DISTINCT FROM OLD.current_status THEN
    RETURN NEW;
  END IF;

  -- Server-only dev/test override: never available to authenticated browser sessions
  IF (auth.uid() IS NULL OR current_setting('role', true) = 'service_role')
     AND v_dev_override = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.current_status = 'PACKED_AT_WAREHOUSE' THEN
    v_needed := ARRAY['PACKING'];
  ELSIF NEW.current_status IN ('IN_TRANSIT', 'OUT_FOR_DELIVERY') THEN
    IF v_old_status = 'ORDER_PLACED' OR TG_OP = 'INSERT' THEN
      v_needed := ARRAY['PACKING', 'PICKUP'];
    ELSIF v_old_status = 'PACKED_AT_WAREHOUSE' THEN
      v_needed := ARRAY['PICKUP'];
    END IF;
  ELSIF NEW.current_status = 'DELIVERED' THEN
    IF v_old_status = 'ORDER_PLACED' OR TG_OP = 'INSERT' THEN
      v_needed := ARRAY['PACKING', 'PICKUP', 'DELIVERY'];
    ELSIF v_old_status = 'PACKED_AT_WAREHOUSE' THEN
      v_needed := ARRAY['PICKUP', 'DELIVERY'];
    ELSE
      v_needed := ARRAY['DELIVERY'];
    END IF;
  END IF;

  IF v_needed IS NOT NULL THEN
    FOREACH v_req IN ARRAY v_needed
    LOOP
      v_is_grandfathered :=
        (v_req = 'PACKING' AND v_gf IN ('PACKING', 'PICKUP', 'DELIVERY'))
        OR (v_req = 'PICKUP' AND v_gf IN ('PICKUP', 'DELIVERY'))
        OR (v_req = 'DELIVERY' AND v_gf = 'DELIVERY');

      IF NOT v_is_grandfathered AND NOT EXISTS (
        SELECT 1
        FROM public.shipment_evidence se
        WHERE se.shipment_id = NEW.id
          AND se.organization_id = NEW.organization_id
          AND se.evidence_type = v_req
          AND se.verified_r2 = true
      ) THEN
        RAISE EXCEPTION 'EVIDENCE_REQUIRED: Verified % R2 photograph must be uploaded before setting shipment status to %', v_req, NEW.current_status;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shipments_require_evidence ON public.shipments;
CREATE TRIGGER trg_shipments_require_evidence
  BEFORE INSERT OR UPDATE OF current_status ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_shipment_stage_evidence();

-- ============================================================================
-- 6. Security Helper Functions & Granular RBAC (SECURITY DEFINER)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_org_admin_or_owner(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.my_role_in_org(p_org_id) IN ('OWNER', 'ADMIN');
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
    WHEN public.my_role_in_org(p_org_id) IN ('OWNER', 'ADMIN') THEN true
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
    WHEN public.my_role_in_org(p_org_id) IN ('OWNER', 'ADMIN') THEN true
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
    WHEN public.my_role_in_org(p_org_id) IN ('OWNER', 'ADMIN') THEN true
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

CREATE OR REPLACE FUNCTION public.has_warehouse_permission(
  p_org_id UUID,
  p_warehouse_id UUID,
  p_perm TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role TEXT := public.my_role_in_org(p_org_id);
  v_wm public.warehouse_managers;
BEGIN
  IF p_org_id IS NULL OR v_role IS NULL THEN
    RETURN false;
  END IF;
  IF v_role IN ('OWNER', 'ADMIN') THEN
    RETURN true;
  END IF;
  IF v_role = 'DRIVER' THEN
    RETURN false;
  END IF;
  IF p_warehouse_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT wm.*
    INTO v_wm
  FROM public.warehouse_managers wm
  JOIN public.warehouses w ON w.id = wm.warehouse_id
  WHERE wm.organization_id = p_org_id
    AND wm.warehouse_id = p_warehouse_id
    AND wm.manager_user_id = auth.uid()
    AND w.status = 'ACTIVE'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_role = 'INVENTORY_STAFF' THEN
    RETURN p_perm IN ('can_manage_inventory', 'can_transfer_stock', 'can_view_packing_evidence');
  END IF;

  RETURN CASE p_perm
    WHEN 'can_manage_inventory' THEN v_wm.can_manage_inventory
    WHEN 'can_dispatch' THEN v_wm.can_dispatch
    WHEN 'can_adjust_stock' THEN v_wm.can_adjust_stock
    WHEN 'can_transfer_stock' THEN v_wm.can_transfer_stock
    WHEN 'can_manage_products' THEN v_wm.can_manage_products
    WHEN 'can_manage_suppliers' THEN v_wm.can_manage_suppliers
    WHEN 'can_create_po' THEN v_wm.can_create_po
    WHEN 'can_approve_po' THEN v_wm.can_approve_po
    WHEN 'can_manage_drivers' THEN v_wm.can_manage_drivers
    WHEN 'can_view_gps' THEN v_wm.can_view_gps
    WHEN 'can_view_evidence' THEN v_wm.can_view_evidence
    WHEN 'can_manage_shipments' THEN v_wm.can_manage_shipments
    WHEN 'can_view_financials' THEN v_wm.can_view_financials
    WHEN 'can_approve_ai' THEN v_wm.can_approve_ai
    WHEN 'can_export_reports' THEN v_wm.can_export_reports
    ELSE false
  END;
END;
$$;

-- ============================================================================
-- 8. Atomic Operational RPCs (Transactions, Transfers, PO Approval, Receiving, R2 Evidence)
-- ============================================================================

-- Internal atomic inventory ledger writer (callable ONLY by trusted SECURITY DEFINER RPCs)
CREATE OR REPLACE FUNCTION public._internal_record_inventory_transaction(
  p_org_id UUID,
  p_warehouse_id UUID,
  p_sku_id UUID,
  p_transaction_type TEXT,
  p_quantity_delta INT,
  p_reason TEXT,
  p_reference_document TEXT DEFAULT NULL,
  p_related_shipment_id UUID DEFAULT NULL,
  p_related_purchase_order_id UUID DEFAULT NULL,
  p_stock_valuation NUMERIC DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS public.inventory_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_existing public.inventory_transactions;
  v_wh public.warehouses;
  v_sku public.skus;
  v_inv public.warehouse_inventory;
  v_allow_neg BOOLEAN := false;
  v_prev_qty INT := 0;
  v_new_qty INT := 0;
  v_tx public.inventory_transactions;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_transaction_type NOT IN (
    'OPENING_STOCK', 'STOCK_RECEIVED', 'STOCK_ISSUED', 'STOCK_TRANSFERRED',
    'STOCK_DAMAGED', 'STOCK_RETURNED', 'STOCK_ADJUSTED', 'STOCK_RESERVED', 'STOCK_RELEASED'
  ) THEN
    RAISE EXCEPTION 'Invalid transaction_type: %', p_transaction_type;
  END IF;

  IF p_transaction_type IN ('OPENING_STOCK', 'STOCK_RECEIVED', 'STOCK_RETURNED', 'STOCK_RELEASED') AND p_quantity_delta <= 0 THEN
    RAISE EXCEPTION '% requires positive quantity delta', p_transaction_type;
  ELSIF p_transaction_type IN ('STOCK_ISSUED', 'STOCK_RESERVED') AND p_quantity_delta >= 0 THEN
    RAISE EXCEPTION '% requires negative quantity delta', p_transaction_type;
  ELSIF p_transaction_type = 'STOCK_DAMAGED' AND p_quantity_delta > 0 THEN
    RAISE EXCEPTION 'STOCK_DAMAGED cannot increase stock';
  ELSIF p_transaction_type IN ('STOCK_ADJUSTED', 'STOCK_TRANSFERRED') AND p_quantity_delta = 0 THEN
    RAISE EXCEPTION '% requires non-zero quantity delta', p_transaction_type;
  END IF;

  -- Strict idempotency check: reject mismatched reuse of an existing key
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.inventory_transactions
    WHERE organization_id = p_org_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF NOT public.can_access_warehouse(p_org_id, v_existing.warehouse_id) THEN
        RAISE EXCEPTION 'Access denied to existing transaction warehouse';
      END IF;
      IF v_existing.warehouse_id IS DISTINCT FROM p_warehouse_id
         OR v_existing.sku_id IS DISTINCT FROM p_sku_id
         OR v_existing.transaction_type IS DISTINCT FROM p_transaction_type
         OR (v_existing.new_quantity - v_existing.previous_quantity) IS DISTINCT FROM p_quantity_delta THEN
        RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Key % already used for a different inventory operation', p_idempotency_key;
      END IF;
      RETURN v_existing;
    END IF;
  END IF;

  SELECT * INTO v_wh FROM public.warehouses WHERE id = p_warehouse_id AND organization_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Warehouse not found in organization';
  END IF;

  SELECT * INTO v_sku FROM public.skus WHERE id = p_sku_id AND organization_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SKU not found in organization';
  END IF;

  SELECT COALESCE(os.allow_negative_stock, false) INTO v_allow_neg
  FROM public.organization_settings os WHERE os.organization_id = p_org_id;

  INSERT INTO public.warehouse_inventory (
    organization_id, warehouse_id, sku_id, quantity, updated_by
  ) VALUES (
    p_org_id, p_warehouse_id, p_sku_id, 0, v_uid
  )
  ON CONFLICT (warehouse_id, sku_id) DO NOTHING;

  SELECT * INTO v_inv
  FROM public.warehouse_inventory
  WHERE warehouse_id = p_warehouse_id AND sku_id = p_sku_id
  FOR UPDATE;

  v_prev_qty := v_inv.quantity;
  v_new_qty := v_prev_qty + p_quantity_delta;

  IF v_new_qty < 0 AND NOT v_allow_neg THEN
    RAISE EXCEPTION 'INSUFFICIENT_STOCK: available %, delta %', v_prev_qty, p_quantity_delta;
  END IF;

  UPDATE public.warehouse_inventory
  SET quantity = v_new_qty,
      updated_by = v_uid,
      updated_at = now()
  WHERE id = v_inv.id;

  IF v_wh.legacy_location_id IS NOT NULL THEN
    INSERT INTO public.inventory_levels (
      organization_id, warehouse_id, sku_id, location_id, source_location_id, product_sku, on_hand_cases
    ) VALUES (
      p_org_id, p_warehouse_id, p_sku_id, v_wh.legacy_location_id, v_wh.legacy_location_id, v_sku.sku_code, v_new_qty
    )
    ON CONFLICT (location_id, product_sku) DO UPDATE SET
      on_hand_cases = EXCLUDED.on_hand_cases,
      updated_at = now();
  END IF;

  INSERT INTO public.inventory_transactions (
    organization_id, warehouse_id, sku_id, transaction_type,
    quantity, previous_quantity, new_quantity, unit,
    stock_valuation, reference_document, related_shipment_id,
    related_purchase_order_id, reason, idempotency_key, performed_by
  ) VALUES (
    p_org_id, p_warehouse_id, p_sku_id, p_transaction_type,
    ABS(p_quantity_delta), v_prev_qty, v_new_qty, COALESCE(v_sku.unit, 'Case'),
    p_stock_valuation, p_reference_document, p_related_shipment_id,
    p_related_purchase_order_id, p_reason, p_idempotency_key, v_uid
  )
  RETURNING * INTO v_tx;

  RETURN v_tx;
END;
$$;

-- Public workflow-gated inventory transaction RPC
CREATE OR REPLACE FUNCTION public.record_inventory_transaction(
  p_org_id UUID,
  p_warehouse_id UUID,
  p_sku_id UUID,
  p_transaction_type TEXT,
  p_quantity_delta INT,
  p_reason TEXT,
  p_reference_document TEXT DEFAULT NULL,
  p_related_shipment_id UUID DEFAULT NULL,
  p_related_purchase_order_id UUID DEFAULT NULL,
  p_stock_valuation NUMERIC DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS public.inventory_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT public.can_access_warehouse(p_org_id, p_warehouse_id) THEN
    RAISE EXCEPTION 'Access denied to warehouse';
  END IF;

  -- Enforce workflow boundaries: STOCK_RECEIVED & STOCK_TRANSFERRED cannot be forged here
  IF p_transaction_type = 'STOCK_RECEIVED' THEN
    RAISE EXCEPTION 'WORKFLOW_VIOLATION: STOCK_RECEIVED can only be recorded via receive_purchase_order_goods()';
  ELSIF p_transaction_type = 'STOCK_TRANSFERRED' THEN
    RAISE EXCEPTION 'WORKFLOW_VIOLATION: STOCK_TRANSFERRED can only be recorded via transfer_warehouse_stock()';
  ELSIF p_transaction_type = 'OPENING_STOCK' THEN
    IF NOT public.is_org_admin_or_owner(p_org_id) THEN
      RAISE EXCEPTION 'OPENING_STOCK requires OWNER or ADMIN role';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.inventory_transactions it
      WHERE it.organization_id = p_org_id
        AND it.warehouse_id = p_warehouse_id
        AND it.sku_id = p_sku_id
    ) THEN
      RAISE EXCEPTION 'OPENING_STOCK already recorded for this warehouse/SKU; use STOCK_ADJUSTED';
    END IF;
  ELSIF p_transaction_type = 'STOCK_ADJUSTED' THEN
    IF NOT public.has_warehouse_permission(p_org_id, p_warehouse_id, 'can_adjust_stock') THEN
      RAISE EXCEPTION 'Permission can_adjust_stock required';
    END IF;
  ELSIF p_transaction_type IN ('STOCK_RESERVED', 'STOCK_RELEASED') THEN
    IF NOT public.has_warehouse_permission(p_org_id, p_warehouse_id, 'can_manage_inventory') THEN
      RAISE EXCEPTION 'Permission can_manage_inventory required';
    END IF;
    IF p_related_shipment_id IS NULL AND COALESCE(TRIM(p_reference_document), '') = '' THEN
      RAISE EXCEPTION '% requires a related shipment or reference document', p_transaction_type;
    END IF;
  ELSE
    IF NOT public.has_warehouse_permission(p_org_id, p_warehouse_id, 'can_manage_inventory') THEN
      RAISE EXCEPTION 'Permission can_manage_inventory required';
    END IF;
  END IF;

  RETURN public._internal_record_inventory_transaction(
    p_org_id, p_warehouse_id, p_sku_id, p_transaction_type,
    p_quantity_delta, p_reason, p_reference_document,
    p_related_shipment_id, p_related_purchase_order_id,
    p_stock_valuation, p_idempotency_key
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_warehouse_stock(
  p_org_id UUID,
  p_source_warehouse_id UUID,
  p_dest_warehouse_id UUID,
  p_sku_id UUID,
  p_quantity INT,
  p_reason TEXT,
  p_reference_document TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_out public.inventory_transactions;
  v_in public.inventory_transactions;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_quantity <= 0 THEN
    RAISE EXCEPTION 'Transfer quantity must be positive';
  END IF;
  IF p_source_warehouse_id = p_dest_warehouse_id THEN
    RAISE EXCEPTION 'Source and destination warehouses must differ';
  END IF;
  IF NOT public.has_warehouse_permission(p_org_id, p_source_warehouse_id, 'can_transfer_stock') THEN
    RAISE EXCEPTION 'Permission can_transfer_stock denied on source warehouse';
  END IF;
  IF NOT public.has_warehouse_permission(p_org_id, p_dest_warehouse_id, 'can_transfer_stock') THEN
    RAISE EXCEPTION 'Permission can_transfer_stock denied on destination warehouse';
  END IF;

  v_out := public._internal_record_inventory_transaction(
    p_org_id, p_source_warehouse_id, p_sku_id, 'STOCK_TRANSFERRED',
    -p_quantity, p_reason, p_reference_document, NULL, NULL, NULL,
    CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || '-out' ELSE NULL END
  );

  v_in := public._internal_record_inventory_transaction(
    p_org_id, p_dest_warehouse_id, p_sku_id, 'STOCK_TRANSFERRED',
    p_quantity, p_reason, p_reference_document, NULL, NULL, NULL,
    CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || '-in' ELSE NULL END
  );

  RETURN jsonb_build_object('source_tx_id', v_out.id, 'dest_tx_id', v_in.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_purchase_order(
  p_org_id UUID,
  p_po_id UUID,
  p_mark_ordered BOOLEAN DEFAULT false
)
RETURNS public.purchase_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_po public.purchase_orders;
  v_updated public.purchase_orders;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id AND organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;

  IF NOT public.has_warehouse_permission(p_org_id, v_po.warehouse_id, 'can_approve_po') THEN
    RAISE EXCEPTION 'Permission can_approve_po required';
  END IF;

  IF v_po.status NOT IN ('DRAFT', 'PENDING_APPROVAL') THEN
    RAISE EXCEPTION 'PO status % cannot be approved', v_po.status;
  END IF;

  UPDATE public.purchase_orders
  SET status = CASE WHEN p_mark_ordered THEN 'ORDERED' ELSE 'APPROVED' END,
      approved_by = v_uid,
      approved_at = now(),
      updated_by = v_uid,
      updated_at = now()
  WHERE id = p_po_id
  RETURNING * INTO v_updated;

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, warehouse_id,
    activity_type, entity_type, entity_id, previous_data, new_data
  ) VALUES (
    p_org_id,
    v_uid,
    COALESCE((SELECT full_name FROM public.user_profiles WHERE id = v_uid), 'User'),
    COALESCE(public.my_role_in_org(p_org_id), 'MANAGER'),
    v_po.warehouse_id,
    'PURCHASE_ORDER_APPROVED',
    'purchase_order',
    p_po_id,
    jsonb_build_object('status', v_po.status),
    jsonb_build_object('status', v_updated.status, 'po_number', v_po.po_number)
  );

  RETURN v_updated;
END;
$$;

-- Prevent post-approval tampering with PO fields & restrict approver-only managers
CREATE OR REPLACE FUNCTION public.guard_purchase_order_mutations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := public.my_role_in_org(OLD.organization_id);

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('RECEIVED', 'CANCELLED') THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Terminal status % cannot transition to %', OLD.status, NEW.status;
    END IF;

    IF NEW.status IN ('PARTIALLY_RECEIVED', 'RECEIVED')
       AND COALESCE(current_setting('nocap.allow_po_receipt_status', true), '0') <> '1' THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Status % can only be set through receive_purchase_order_goods()', NEW.status;
    END IF;

    IF OLD.status = 'DRAFT' AND NEW.status NOT IN ('PENDING_APPROVAL', 'APPROVED', 'ORDERED', 'CANCELLED') THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Invalid transition from DRAFT to %', NEW.status;
    ELSIF OLD.status = 'PENDING_APPROVAL' AND NEW.status NOT IN ('DRAFT', 'APPROVED', 'ORDERED', 'CANCELLED') THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Invalid transition from PENDING_APPROVAL to %', NEW.status;
    ELSIF OLD.status IN ('APPROVED', 'ORDERED') AND NEW.status NOT IN ('ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED') THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Invalid transition from % to %', OLD.status, NEW.status;
    ELSIF OLD.status = 'PARTIALLY_RECEIVED' AND NEW.status NOT IN ('RECEIVED', 'CANCELLED') THEN
      RAISE EXCEPTION 'PO_STATE_MACHINE: Invalid transition from PARTIALLY_RECEIVED to %', NEW.status;
    END IF;
  END IF;

  IF OLD.status NOT IN ('DRAFT', 'PENDING_APPROVAL') AND v_role NOT IN ('OWNER', 'ADMIN') THEN
    IF NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
       OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
       OR NEW.po_number IS DISTINCT FROM OLD.po_number
       OR NEW.order_date IS DISTINCT FROM OLD.order_date
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.total_amount IS DISTINCT FROM OLD.total_amount THEN
      RAISE EXCEPTION 'PO_LOCKED: Approved or received purchase orders cannot have supplier, warehouse, or financial fields altered';
    END IF;
  END IF;

  IF NEW.status IN ('APPROVED', 'ORDERED') AND OLD.status IN ('DRAFT', 'PENDING_APPROVAL') THEN
    IF NOT public.has_warehouse_permission(NEW.organization_id, NEW.warehouse_id, 'can_approve_po') THEN
      RAISE EXCEPTION 'Permission can_approve_po required to approve purchase orders';
    END IF;
    -- Approver-only manager cannot simultaneously alter supplier/warehouse/total_amount during approval
    IF v_role = 'MANAGER' AND NOT public.has_warehouse_permission(NEW.organization_id, NEW.warehouse_id, 'can_create_po') THEN
      IF NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
         OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
         OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
         OR NEW.order_date IS DISTINCT FROM OLD.order_date THEN
        RAISE EXCEPTION 'APPROVER_FORBIDDEN: Approver cannot alter supplier, warehouse, date, or totals during PO approval';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_po_approval_guard ON public.purchase_orders;
CREATE TRIGGER trg_po_approval_guard
  BEFORE UPDATE ON public.purchase_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_purchase_order_mutations();

CREATE OR REPLACE FUNCTION public.receive_purchase_order_goods(
  p_org_id UUID,
  p_po_id UUID,
  p_receipt_number TEXT,
  p_actual_arrival_at TIMESTAMPTZ,
  p_inspection_result TEXT,
  p_notes TEXT,
  p_document_object_keys JSONB,
  p_items JSONB,
  p_idempotency_key TEXT
)
RETURNS public.goods_receipts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_existing public.goods_receipts;
  v_po public.purchase_orders;
  v_receipt public.goods_receipts;
  v_item JSONB;
  v_poi public.purchase_order_items;
  v_qty_rec INT;
  v_qty_dmg INT;
  v_qty_rej INT;
  v_outstanding INT;
  v_all_accounted BOOLEAN;
  v_any_accounted BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  -- Verify PO existence and caller authorization BEFORE idempotency lookup
  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id AND organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;
  IF NOT public.has_warehouse_permission(p_org_id, v_po.warehouse_id, 'can_manage_inventory') THEN
    RAISE EXCEPTION 'Permission can_manage_inventory denied on receiving warehouse';
  END IF;

  SELECT * INTO v_existing
  FROM public.goods_receipts
  WHERE purchase_order_id = p_po_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  IF v_po.status NOT IN ('APPROVED', 'ORDERED', 'PARTIALLY_RECEIVED') THEN
    RAISE EXCEPTION 'Purchase order status % cannot receive goods', v_po.status;
  END IF;

  INSERT INTO public.goods_receipts (
    organization_id, purchase_order_id, warehouse_id, receipt_number,
    actual_arrival_at, inspection_result, notes, document_object_keys,
    received_by, idempotency_key
  ) VALUES (
    p_org_id, p_po_id, v_po.warehouse_id, p_receipt_number,
    COALESCE(p_actual_arrival_at, now()), COALESCE(p_inspection_result, 'PASSED'),
    p_notes, COALESCE(p_document_object_keys, '[]'::jsonb), v_uid, p_idempotency_key
  )
  RETURNING * INTO v_receipt;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT * INTO v_poi
    FROM public.purchase_order_items
    WHERE id = (v_item->>'purchase_order_item_id')::uuid
      AND purchase_order_id = p_po_id
      AND organization_id = p_org_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Purchase order item not found';
    END IF;

    v_qty_rec := COALESCE((v_item->>'quantity_received')::int, 0);
    v_qty_dmg := COALESCE((v_item->>'quantity_damaged')::int, 0);
    v_qty_rej := COALESCE((v_item->>'quantity_rejected')::int, 0);

    IF v_qty_rec < 0 OR v_qty_dmg < 0 OR v_qty_rej < 0 OR (v_qty_rec + v_qty_dmg + v_qty_rej) <= 0 THEN
      RAISE EXCEPTION 'Invalid receipt item quantities (received %, damaged %, rejected %)', v_qty_rec, v_qty_dmg, v_qty_rej;
    END IF;

    v_outstanding := v_poi.quantity_ordered - (v_poi.quantity_received + v_poi.quantity_damaged + v_poi.quantity_rejected);
    IF (v_qty_rec + v_qty_dmg + v_qty_rej) > v_outstanding THEN
      RAISE EXCEPTION 'Receipt quantities (%) exceed outstanding PO item quantity (%)', (v_qty_rec + v_qty_dmg + v_qty_rej), v_outstanding;
    END IF;

    INSERT INTO public.goods_receipt_items (
      organization_id, goods_receipt_id, purchase_order_item_id, sku_id,
      quantity_ordered, quantity_received, quantity_damaged, quantity_rejected
    ) VALUES (
      p_org_id, v_receipt.id, v_poi.id, v_poi.sku_id,
      v_poi.quantity_ordered, v_qty_rec, v_qty_dmg, v_qty_rej
    );

    UPDATE public.purchase_order_items
    SET quantity_received = quantity_received + v_qty_rec,
        quantity_damaged = quantity_damaged + v_qty_dmg,
        quantity_rejected = quantity_rejected + v_qty_rej,
        updated_at = now()
    WHERE id = v_poi.id;

    -- Only accepted usable quantity increases warehouse inventory
    IF v_qty_rec > 0 THEN
      PERFORM public._internal_record_inventory_transaction(
        p_org_id, v_po.warehouse_id, v_poi.sku_id, 'STOCK_RECEIVED',
        v_qty_rec, 'Accepted goods received for PO ' || v_po.po_number,
        p_receipt_number, NULL, p_po_id, v_qty_rec * v_poi.unit_price,
        'gr-' || v_receipt.id::text || '-' || v_poi.id::text
      );
    END IF;

    IF v_qty_dmg > 0 THEN
      PERFORM public._internal_record_inventory_transaction(
        p_org_id, v_po.warehouse_id, v_poi.sku_id, 'STOCK_DAMAGED',
        0, 'Damaged goods logged on PO ' || v_po.po_number || ' (' || v_qty_dmg || ' units)',
        p_receipt_number, NULL, p_po_id, NULL,
        'gr-dmg-' || v_receipt.id::text || '-' || v_poi.id::text
      );
    END IF;
  END LOOP;

  SELECT
    BOOL_AND((quantity_received + quantity_damaged + quantity_rejected) >= quantity_ordered),
    BOOL_OR((quantity_received + quantity_damaged + quantity_rejected) > 0)
  INTO v_all_accounted, v_any_accounted
  FROM public.purchase_order_items
  WHERE purchase_order_id = p_po_id;

  PERFORM set_config('nocap.allow_po_receipt_status', '1', true);
  UPDATE public.purchase_orders
  SET status = CASE
      WHEN COALESCE(v_all_accounted, false) THEN 'RECEIVED'
      WHEN COALESCE(v_any_accounted, false) THEN 'PARTIALLY_RECEIVED'
      ELSE status
    END,
    updated_by = v_uid,
    updated_at = now()
  WHERE id = p_po_id;
  PERFORM set_config('nocap.allow_po_receipt_status', '0', true);

  INSERT INTO public.activity_logs (
    organization_id, user_id, user_name, role, warehouse_id,
    activity_type, entity_type, entity_id, new_data
  ) VALUES (
    p_org_id,
    v_uid,
    COALESCE((SELECT full_name FROM public.user_profiles WHERE id = v_uid), 'User'),
    COALESCE(public.my_role_in_org(p_org_id), 'INVENTORY_STAFF'),
    v_po.warehouse_id,
    'GOODS_RECEIVED',
    'goods_receipt',
    v_receipt.id,
    jsonb_build_object('po_id', p_po_id, 'receipt_number', p_receipt_number, 'inspection_result', v_receipt.inspection_result)
  );

  RETURN v_receipt;
END;
$$;

-- Server-only RPC for registering R2-verified evidence (never callable directly by browser clients)
CREATE OR REPLACE FUNCTION public.register_verified_shipment_evidence(
  p_org_id UUID,
  p_shipment_id UUID,
  p_evidence_type TEXT,
  p_bucket_name TEXT,
  p_object_key TEXT,
  p_mime_type TEXT,
  p_file_size_bytes BIGINT,
  p_uploaded_by UUID,
  p_gps_lat DOUBLE PRECISION,
  p_gps_lng DOUBLE PRECISION,
  p_gps_accuracy_m DOUBLE PRECISION,
  p_captured_at TIMESTAMPTZ,
  p_idempotency_key TEXT
)
RETURNS public.shipment_evidence
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_existing public.shipment_evidence;
  v_ship public.shipments;
  v_role TEXT;
  v_row public.shipment_evidence;
BEGIN
  IF p_evidence_type NOT IN ('PACKING', 'PICKUP', 'DELIVERY') THEN
    RAISE EXCEPTION 'Invalid evidence_type: %', p_evidence_type;
  END IF;
  IF COALESCE(TRIM(p_bucket_name), '') = '' THEN
    RAISE EXCEPTION 'R2 bucket_name is required';
  END IF;
  IF p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif') THEN
    RAISE EXCEPTION 'Unsupported evidence MIME type: %', p_mime_type;
  END IF;
  IF p_file_size_bytes IS NULL OR p_file_size_bytes <= 0 OR p_file_size_bytes > 26214400 THEN
    RAISE EXCEPTION 'Invalid evidence file size: %', p_file_size_bytes;
  END IF;
  IF p_object_key NOT LIKE (p_org_id::text || '/' || p_shipment_id::text || '/%') THEN
    RAISE EXCEPTION 'Invalid R2 object_key namespace for organization/shipment';
  END IF;

  SELECT * INTO v_ship
  FROM public.shipments
  WHERE id = p_shipment_id AND organization_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shipment not found in organization';
  END IF;

  SELECT role INTO v_role
  FROM public.organization_members
  WHERE organization_id = p_org_id AND user_id = p_uploaded_by AND status = 'ACTIVE'
  LIMIT 1;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Uploader is not an active member of organization';
  END IF;

  IF v_role = 'DRIVER' THEN
    IF v_ship.driver_user_id IS DISTINCT FROM p_uploaded_by OR p_evidence_type NOT IN ('PICKUP', 'DELIVERY') THEN
      RAISE EXCEPTION 'Driver not authorized to upload % evidence for this shipment', p_evidence_type;
    END IF;
  ELSIF v_role = 'INVENTORY_STAFF' THEN
    IF p_evidence_type <> 'PACKING' THEN
      RAISE EXCEPTION 'Inventory staff can only upload PACKING evidence';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.warehouse_managers wm
      JOIN public.warehouses w ON w.id = wm.warehouse_id
      WHERE wm.organization_id = p_org_id
        AND wm.manager_user_id = p_uploaded_by
        AND w.status = 'ACTIVE'
        AND wm.warehouse_id IN (v_ship.origin_warehouse_id, v_ship.destination_warehouse_id)
    ) THEN
      RAISE EXCEPTION 'Inventory staff not assigned to shipment warehouse';
    END IF;
  ELSIF v_role = 'MANAGER' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.warehouse_managers wm
      JOIN public.warehouses w ON w.id = wm.warehouse_id
      WHERE wm.organization_id = p_org_id
        AND wm.manager_user_id = p_uploaded_by
        AND w.status = 'ACTIVE'
        AND wm.warehouse_id IN (v_ship.origin_warehouse_id, v_ship.destination_warehouse_id)
        AND (wm.can_manage_shipments = true OR (p_evidence_type = 'PACKING' AND wm.can_manage_inventory = true))
    ) THEN
      RAISE EXCEPTION 'Manager lacks warehouse shipment permission for % evidence', p_evidence_type;
    END IF;
  ELSIF v_role NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'Role % cannot upload shipment evidence', v_role;
  END IF;

  SELECT * INTO v_existing
  FROM public.shipment_evidence
  WHERE shipment_id = p_shipment_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.shipment_evidence (
    organization_id, shipment_id, evidence_type, storage_provider,
    bucket_name, object_key, mime_type, file_size_bytes,
    uploaded_by, verified_r2, verification_checked_at,
    gps_lat, gps_lng, gps_accuracy_m, captured_at, idempotency_key
  ) VALUES (
    p_org_id, p_shipment_id, p_evidence_type, 'CLOUDFLARE_R2',
    p_bucket_name, p_object_key, p_mime_type, p_file_size_bytes,
    p_uploaded_by, true, now(),
    p_gps_lat, p_gps_lng, p_gps_accuracy_m, COALESCE(p_captured_at, now()), p_idempotency_key
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.is_org_admin_or_owner(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_warehouse(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_location_legacy(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_shipment_row(UUID, UUID, UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_warehouse_permission(UUID, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public._internal_record_inventory_transaction(UUID, UUID, UUID, TEXT, INT, TEXT, TEXT, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_inventory_transaction(UUID, UUID, UUID, TEXT, INT, TEXT, TEXT, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_warehouse_stock(UUID, UUID, UUID, UUID, INT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.approve_purchase_order(UUID, UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.receive_purchase_order_goods(UUID, UUID, TEXT, TIMESTAMPTZ, TEXT, TEXT, JSONB, JSONB, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_verified_shipment_evidence(UUID, UUID, TEXT, TEXT, TEXT, TEXT, BIGINT, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.is_org_admin_or_owner(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_warehouse(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_location_legacy(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_shipment_row(UUID, UUID, UUID, TEXT, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_warehouse_permission(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_transaction(UUID, UUID, UUID, TEXT, INT, TEXT, TEXT, UUID, UUID, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_warehouse_stock(UUID, UUID, UUID, UUID, INT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_purchase_order(UUID, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.receive_purchase_order_goods(UUID, UUID, TEXT, TIMESTAMPTZ, TEXT, TEXT, JSONB, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_verified_shipment_evidence(UUID, UUID, TEXT, TEXT, TEXT, TEXT, BIGINT, UUID, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, TIMESTAMPTZ, TEXT) TO service_role;

-- ============================================================================
-- 9. Legacy RLS Audit + Hardened Row-Level Security Policies
-- ============================================================================

-- Remove any lingering open_board_* policies across legacy tables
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

-- Tighten legacy locations, vehicles, shipments, shipment_events, alerts, restock_orders
DROP POLICY IF EXISTS locations_select_auth ON public.locations;
CREATE POLICY locations_select_auth ON public.locations
  FOR SELECT TO authenticated USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS locations_write_staff ON public.locations;
CREATE POLICY locations_write_staff ON public.locations
  FOR ALL TO authenticated
  USING (public.is_org_admin_or_owner(organization_id))
  WITH CHECK (public.is_org_admin_or_owner(organization_id));

DROP POLICY IF EXISTS vehicles_write_staff ON public.vehicles;
CREATE POLICY vehicles_write_staff ON public.vehicles
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.vehicles.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_drivers = true
      )
    )
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.vehicles.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_drivers = true
      )
    )
  );

DROP POLICY IF EXISTS shipments_insert_scoped ON public.shipments;
CREATE POLICY shipments_insert_scoped ON public.shipments
  FOR INSERT TO authenticated WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND (
        public.has_warehouse_permission(organization_id, origin_warehouse_id, 'can_manage_shipments')
        OR public.has_warehouse_permission(organization_id, destination_warehouse_id, 'can_manage_shipments')
        OR public.has_warehouse_permission(organization_id, origin_warehouse_id, 'can_dispatch')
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
    public.is_org_admin_or_owner(organization_id)
    OR (public.my_role_in_org(organization_id) = 'DRIVER' AND driver_user_id = auth.uid())
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND (
        public.has_warehouse_permission(organization_id, origin_warehouse_id, 'can_manage_shipments')
        OR public.has_warehouse_permission(organization_id, destination_warehouse_id, 'can_manage_shipments')
      )
    )
    OR (
      public.my_role_in_org(organization_id) = 'INVENTORY_STAFF'
      AND public.can_access_shipment_row(
        organization_id, origin_warehouse_id, destination_warehouse_id, origin_id, destination_id, driver_user_id
      )
      AND current_status IN ('ORDER_PLACED', 'PACKED_AT_WAREHOUSE')
    )
  );

DROP POLICY IF EXISTS events_insert_scoped ON public.shipment_events;
CREATE POLICY events_insert_scoped ON public.shipment_events
  FOR INSERT TO authenticated WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.shipments s
      WHERE s.id = shipment_id
        AND s.organization_id = public.shipment_events.organization_id
        AND public.can_access_shipment_row(
          s.organization_id, s.origin_warehouse_id, s.destination_warehouse_id, s.origin_id, s.destination_id, s.driver_user_id
        )
    )
  );

DROP POLICY IF EXISTS alerts_scoped ON public.alerts;
CREATE POLICY alerts_scoped ON public.alerts
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
  );

DROP POLICY IF EXISTS restock_scoped ON public.restock_orders;
CREATE POLICY restock_scoped ON public.restock_orders
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (public.my_role_in_org(organization_id) IN ('MANAGER', 'INVENTORY_STAFF') AND warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
  );

-- Enforce ledger-only mutations on warehouse_inventory & inventory_levels (SELECT-only RLS)
DROP POLICY IF EXISTS wh_inv_scoped ON public.warehouse_inventory;
CREATE POLICY wh_inv_select_scoped ON public.warehouse_inventory
  FOR SELECT TO authenticated
  USING (public.can_access_warehouse(organization_id, warehouse_id));

DROP POLICY IF EXISTS inv_levels_scoped ON public.inventory_levels;
CREATE POLICY inv_levels_select_scoped ON public.inventory_levels
  FOR SELECT TO authenticated
  USING (
    public.can_access_warehouse(organization_id, warehouse_id)
    OR public.can_access_location_legacy(organization_id, location_id)
  );

REVOKE INSERT, UPDATE, DELETE ON public.warehouse_inventory FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.inventory_levels FROM anon, authenticated;

-- Enable RLS on all new tables
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goods_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goods_receipt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_evidence ENABLE ROW LEVEL SECURITY;

-- Admin & Owner updates to existing SaaS tables
DROP POLICY IF EXISTS org_members_write_owner ON public.organization_members;
CREATE POLICY org_members_write_owner ON public.organization_members
  FOR ALL TO authenticated
  USING (public.is_org_admin_or_owner(organization_id) AND user_id <> auth.uid() AND role <> 'OWNER')
  WITH CHECK (public.is_org_admin_or_owner(organization_id) AND role <> 'OWNER');

DROP POLICY IF EXISTS warehouses_write_owner ON public.warehouses;
CREATE POLICY warehouses_write_owner ON public.warehouses
  FOR ALL TO authenticated
  USING (public.is_org_admin_or_owner(organization_id))
  WITH CHECK (public.is_org_admin_or_owner(organization_id));

DROP POLICY IF EXISTS wh_managers_select ON public.warehouse_managers;
CREATE POLICY wh_managers_select ON public.warehouse_managers
  FOR SELECT TO authenticated USING (
    public.is_org_admin_or_owner(organization_id) OR manager_user_id = auth.uid()
  );
DROP POLICY IF EXISTS wh_managers_write_owner ON public.warehouse_managers;
CREATE POLICY wh_managers_write_owner ON public.warehouse_managers
  FOR ALL TO authenticated
  USING (public.is_org_admin_or_owner(organization_id))
  WITH CHECK (public.is_org_admin_or_owner(organization_id));

DROP POLICY IF EXISTS skus_select_staff ON public.skus;
CREATE POLICY skus_select_staff ON public.skus
  FOR SELECT TO authenticated USING (
    public.my_role_in_org(organization_id) IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF')
  );
DROP POLICY IF EXISTS skus_write_staff ON public.skus;
CREATE POLICY skus_write_staff ON public.skus
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.skus.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_products = true
      )
    )
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.skus.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_products = true
      )
    )
  );

DROP POLICY IF EXISTS activity_logs_select_scoped ON public.activity_logs;
CREATE POLICY activity_logs_select_scoped ON public.activity_logs
  FOR SELECT TO authenticated USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.is_org_member(organization_id)
      AND (
        user_id = auth.uid()
        OR (warehouse_id IS NOT NULL AND public.can_access_warehouse(organization_id, warehouse_id))
      )
    )
  );

-- suppliers & supplier_products
DROP POLICY IF EXISTS suppliers_select_scoped ON public.suppliers;
CREATE POLICY suppliers_select_scoped ON public.suppliers
  FOR SELECT TO authenticated USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.suppliers.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND (wm.can_manage_suppliers = true OR wm.can_create_po = true OR wm.can_approve_po = true)
      )
    )
  );
DROP POLICY IF EXISTS suppliers_write_scoped ON public.suppliers;
CREATE POLICY suppliers_write_scoped ON public.suppliers
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.suppliers.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_suppliers = true
      )
    )
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.suppliers.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_suppliers = true
      )
    )
  );

DROP POLICY IF EXISTS supplier_products_select_scoped ON public.supplier_products;
CREATE POLICY supplier_products_select_scoped ON public.supplier_products
  FOR SELECT TO authenticated USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.supplier_products.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND (wm.can_manage_suppliers = true OR wm.can_create_po = true OR wm.can_approve_po = true)
      )
    )
  );
DROP POLICY IF EXISTS supplier_products_write_scoped ON public.supplier_products;
CREATE POLICY supplier_products_write_scoped ON public.supplier_products
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.supplier_products.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_suppliers = true
      )
    )
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (
      public.my_role_in_org(organization_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = public.supplier_products.organization_id
          AND wm.manager_user_id = auth.uid()
          AND w.status = 'ACTIVE'
          AND wm.can_manage_suppliers = true
      )
    )
  );

-- purchase_orders & purchase_order_items (restrict post-approval item edits)
DROP POLICY IF EXISTS po_select_scoped ON public.purchase_orders;
CREATE POLICY po_select_scoped ON public.purchase_orders
  FOR SELECT TO authenticated USING (
    public.can_access_warehouse(organization_id, warehouse_id)
  );
DROP POLICY IF EXISTS po_insert_scoped ON public.purchase_orders;
CREATE POLICY po_insert_scoped ON public.purchase_orders
  FOR INSERT TO authenticated WITH CHECK (
    status IN ('DRAFT', 'PENDING_APPROVAL')
    AND public.has_warehouse_permission(organization_id, warehouse_id, 'can_create_po')
  );
DROP POLICY IF EXISTS po_update_scoped ON public.purchase_orders;
CREATE POLICY po_update_scoped ON public.purchase_orders
  FOR UPDATE TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR (status IN ('DRAFT', 'PENDING_APPROVAL') AND public.has_warehouse_permission(organization_id, warehouse_id, 'can_create_po'))
    OR public.has_warehouse_permission(organization_id, warehouse_id, 'can_approve_po')
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR (status IN ('DRAFT', 'PENDING_APPROVAL') AND public.has_warehouse_permission(organization_id, warehouse_id, 'can_create_po'))
    OR public.has_warehouse_permission(organization_id, warehouse_id, 'can_approve_po')
  );

DROP POLICY IF EXISTS po_items_select_scoped ON public.purchase_order_items;
CREATE POLICY po_items_select_scoped ON public.purchase_order_items
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.purchase_orders po
      WHERE po.id = public.purchase_order_items.purchase_order_id
        AND public.can_access_warehouse(po.organization_id, po.warehouse_id)
    )
  );
DROP POLICY IF EXISTS po_items_write_draft ON public.purchase_order_items;
CREATE POLICY po_items_write_draft ON public.purchase_order_items
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.purchase_orders po
      WHERE po.id = public.purchase_order_items.purchase_order_id
        AND po.status IN ('DRAFT', 'PENDING_APPROVAL')
        AND public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_create_po')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.purchase_orders po
      WHERE po.id = public.purchase_order_items.purchase_order_id
        AND po.status IN ('DRAFT', 'PENDING_APPROVAL')
        AND public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_create_po')
    )
  );

-- goods_receipts & goods_receipt_items: SELECT-only RLS (mutations via receive_purchase_order_goods RPC only)
DROP POLICY IF EXISTS gr_select_scoped ON public.goods_receipts;
CREATE POLICY gr_select_scoped ON public.goods_receipts
  FOR SELECT TO authenticated USING (
    public.can_access_warehouse(organization_id, warehouse_id)
  );
DROP POLICY IF EXISTS gr_insert_scoped ON public.goods_receipts;
DROP POLICY IF EXISTS gr_items_select_scoped ON public.goods_receipt_items;
CREATE POLICY gr_items_select_scoped ON public.goods_receipt_items
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.goods_receipts gr
      WHERE gr.id = public.goods_receipt_items.goods_receipt_id
        AND public.can_access_warehouse(gr.organization_id, gr.warehouse_id)
    )
  );
REVOKE INSERT, UPDATE, DELETE ON public.goods_receipts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.goods_receipt_items FROM anon, authenticated;

-- inventory_transactions: strictly SELECT-only RLS (mutations via atomic RPCs only)
DROP POLICY IF EXISTS inv_tx_select_scoped ON public.inventory_transactions;
DROP POLICY IF EXISTS inv_tx_insert_scoped ON public.inventory_transactions;
CREATE POLICY inv_tx_select_scoped ON public.inventory_transactions
  FOR SELECT TO authenticated USING (
    public.can_access_warehouse(organization_id, warehouse_id)
  );
REVOKE INSERT, UPDATE, DELETE ON public.inventory_transactions FROM anon, authenticated;

-- shipment_evidence: SELECT-only RLS for clients (inserts ONLY via service_role R2 verification)
DROP POLICY IF EXISTS shipment_evidence_select_scoped ON public.shipment_evidence;
DROP POLICY IF EXISTS shipment_evidence_insert_scoped ON public.shipment_evidence;
CREATE POLICY shipment_evidence_select_scoped ON public.shipment_evidence
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.shipments s
      WHERE s.id = public.shipment_evidence.shipment_id
        AND s.organization_id = public.shipment_evidence.organization_id
        AND (
          public.is_org_admin_or_owner(s.organization_id)
          OR (
            public.my_role_in_org(s.organization_id) = 'DRIVER'
            AND s.driver_user_id = auth.uid()
            AND public.shipment_evidence.evidence_type IN ('PICKUP', 'DELIVERY')
          )
          OR (
            public.my_role_in_org(s.organization_id) = 'INVENTORY_STAFF'
            AND public.shipment_evidence.evidence_type = 'PACKING'
            AND public.can_access_shipment_row(
              s.organization_id, s.origin_warehouse_id, s.destination_warehouse_id,
              s.origin_id, s.destination_id, s.driver_user_id
            )
          )
          OR (
            public.my_role_in_org(s.organization_id) = 'MANAGER'
            AND (
              public.has_warehouse_permission(s.organization_id, s.origin_warehouse_id, 'can_view_evidence')
              OR public.has_warehouse_permission(s.organization_id, s.destination_warehouse_id, 'can_view_evidence')
            )
          )
        )
    )
  );
REVOKE INSERT, UPDATE, DELETE ON public.shipment_evidence FROM anon, authenticated;

-- ============================================================================
-- 9b. Database-Level Financial Column Protection & Authorized Read Interfaces
-- ============================================================================
-- Pricing Scope:
--   - SKU catalogue & supplier-product pricing (skus.purchase_price/selling_price,
--     supplier_products.agreed_purchase_price) is organization-wide and visible to
--     OWNER, ADMIN, or an active MANAGER with can_view_financials on >= 1 active WH.
--   - Purchase Order financials (purchase_orders.total_amount, purchase_order_items
--     unit_price/agreed_unit_price) are warehouse-scoped per has_warehouse_permission().

REVOKE SELECT ON public.skus FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, organization_id, sku_code, name, category, unit, description,
  case_weight_kg, industry_template, barcode, image_url,
  preferred_supplier_id, reorder_level, max_stock_level, lead_time_days,
  active, created_by, updated_by, created_at, updated_at
) ON public.skus TO authenticated;

REVOKE SELECT ON public.supplier_products FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, organization_id, supplier_id, sku_id, min_order_qty,
  expected_lead_time_days, is_preferred, active,
  created_by, updated_by, created_at, updated_at
) ON public.supplier_products TO authenticated;

REVOKE SELECT ON public.purchase_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, organization_id, supplier_id, warehouse_id, po_number, status,
  order_date, expected_delivery_date, currency, notes,
  approved_by, approved_at, created_by, updated_by, created_at, updated_at
) ON public.purchase_orders TO authenticated;

REVOKE SELECT ON public.purchase_order_items FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id, organization_id, purchase_order_id, sku_id,
  quantity_ordered, quantity_received, quantity_damaged, quantity_rejected,
  created_at, updated_at
) ON public.purchase_order_items TO authenticated;

-- Guarded operational views (explicitly enforce org, role, warehouse & financial permissions)
CREATE OR REPLACE VIEW public.v_skus_scoped AS
SELECT
  s.id, s.organization_id, s.sku_code, s.name, s.category, s.unit,
  s.description, s.case_weight_kg, s.barcode, s.image_url,
  CASE
    WHEN public.is_org_admin_or_owner(s.organization_id)
      OR (
        public.my_role_in_org(s.organization_id) = 'MANAGER'
        AND EXISTS (
          SELECT 1 FROM public.warehouse_managers wm
          JOIN public.warehouses w ON w.id = wm.warehouse_id
          WHERE wm.organization_id = s.organization_id
            AND wm.manager_user_id = auth.uid()
            AND w.status = 'ACTIVE'
            AND wm.can_view_financials = true
        )
      )
    THEN s.purchase_price ELSE NULL
  END AS purchase_price,
  CASE
    WHEN public.is_org_admin_or_owner(s.organization_id)
      OR (
        public.my_role_in_org(s.organization_id) = 'MANAGER'
        AND EXISTS (
          SELECT 1 FROM public.warehouse_managers wm
          JOIN public.warehouses w ON w.id = wm.warehouse_id
          WHERE wm.organization_id = s.organization_id
            AND wm.manager_user_id = auth.uid()
            AND w.status = 'ACTIVE'
            AND wm.can_view_financials = true
        )
      )
    THEN s.selling_price ELSE NULL
  END AS selling_price,
  s.preferred_supplier_id, s.reorder_level, s.max_stock_level,
  s.lead_time_days, s.active, s.created_at, s.updated_at
FROM public.skus s
WHERE public.my_role_in_org(s.organization_id) IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF');

-- Automated Supplier Performance View (defined AFTER security helper functions)
CREATE OR REPLACE VIEW public.supplier_performance_metrics AS
WITH po_stats AS (
  SELECT
    po.organization_id,
    po.supplier_id,
    COUNT(DISTINCT po.id) FILTER (WHERE po.status = 'RECEIVED') AS total_completed_orders,
    COUNT(DISTINCT po.id) FILTER (
      WHERE po.status = 'RECEIVED'
        AND po.expected_delivery_date IS NOT NULL
        AND last_gr.final_arrival_at <= po.expected_delivery_date
    ) AS on_time_orders,
    COUNT(DISTINCT po.id) FILTER (
      WHERE po.status = 'RECEIVED'
        AND po.expected_delivery_date IS NOT NULL
        AND last_gr.final_arrival_at > po.expected_delivery_date
    ) AS late_orders,
    AVG(
      GREATEST(0, EXTRACT(EPOCH FROM (last_gr.final_arrival_at - po.expected_delivery_date)) / 3600.0)
    ) FILTER (
      WHERE po.status = 'RECEIVED'
        AND po.expected_delivery_date IS NOT NULL
    ) AS avg_delay_hours
  FROM public.purchase_orders po
  LEFT JOIN LATERAL (
    SELECT MAX(gr.actual_arrival_at) AS final_arrival_at
    FROM public.goods_receipts gr
    WHERE gr.purchase_order_id = po.id
  ) last_gr ON true
  GROUP BY po.organization_id, po.supplier_id
),
po_item_agg AS (
  SELECT
    po.organization_id,
    po.supplier_id,
    COALESCE(SUM(poi.quantity_ordered), 0) AS sum_ordered,
    COALESCE(SUM(poi.quantity_received), 0) AS sum_received,
    AVG(
      CASE
        WHEN poi.agreed_unit_price > 0
        THEN ABS(poi.unit_price - poi.agreed_unit_price) / poi.agreed_unit_price * 100.0
        ELSE 0
      END
    ) AS avg_price_variance_pct
  FROM public.purchase_orders po
  JOIN public.purchase_order_items poi ON poi.purchase_order_id = po.id
  WHERE po.status = 'RECEIVED'
  GROUP BY po.organization_id, po.supplier_id
),
gr_item_agg AS (
  SELECT
    po.organization_id,
    po.supplier_id,
    COALESCE(SUM(gri.quantity_damaged + gri.quantity_rejected), 0) AS sum_damaged_rejected
  FROM public.purchase_orders po
  JOIN public.goods_receipts gr ON gr.purchase_order_id = po.id
  JOIN public.goods_receipt_items gri ON gri.goods_receipt_id = gr.id
  WHERE po.status = 'RECEIVED'
  GROUP BY po.organization_id, po.supplier_id
)
SELECT
  s.organization_id,
  s.id AS supplier_id,
  s.name AS supplier_name,
  s.code AS supplier_code,
  COALESCE(ps.total_completed_orders, 0)::INT AS total_completed_orders,
  COALESCE(ps.on_time_orders, 0)::INT AS on_time_orders,
  COALESCE(ps.late_orders, 0)::INT AS late_orders,
  CASE
    WHEN COALESCE(ps.on_time_orders, 0) + COALESCE(ps.late_orders, 0) > 0
    THEN ROUND((ps.on_time_orders::NUMERIC / (ps.on_time_orders + ps.late_orders)) * 100.0, 1)
    ELSE NULL
  END AS on_time_delivery_pct,
  ROUND(COALESCE(ps.avg_delay_hours, 0)::NUMERIC, 1) AS avg_delay_hours,
  CASE
    WHEN COALESCE(pia.sum_ordered, 0) > 0
    THEN ROUND((pia.sum_received::NUMERIC / pia.sum_ordered) * 100.0, 1)
    ELSE NULL
  END AS fulfilment_pct,
  CASE
    WHEN COALESCE(pia.sum_received, 0) + COALESCE(gia.sum_damaged_rejected, 0) > 0
    THEN ROUND((gia.sum_damaged_rejected::NUMERIC / (pia.sum_received + gia.sum_damaged_rejected)) * 100.0, 1)
    ELSE NULL
  END AS damaged_rejected_pct,
  CASE
    WHEN public.is_org_admin_or_owner(s.organization_id)
      OR (
        public.my_role_in_org(s.organization_id) = 'MANAGER'
        AND EXISTS (
          SELECT 1 FROM public.warehouse_managers wm
          JOIN public.warehouses w ON w.id = wm.warehouse_id
          WHERE wm.organization_id = s.organization_id
            AND wm.manager_user_id = auth.uid()
            AND w.status = 'ACTIVE'
            AND wm.can_view_financials = true
        )
      )
    THEN ROUND(COALESCE(pia.avg_price_variance_pct, 0)::NUMERIC, 2)
    ELSE NULL
  END AS price_variance_pct,
  (COALESCE(ps.total_completed_orders, 0) < 3) AS insufficient_data
FROM public.suppliers s
LEFT JOIN po_stats ps ON ps.supplier_id = s.id AND ps.organization_id = s.organization_id
LEFT JOIN po_item_agg pia ON pia.supplier_id = s.id AND pia.organization_id = s.organization_id
LEFT JOIN gr_item_agg gia ON gia.supplier_id = s.id AND gia.organization_id = s.organization_id
WHERE public.is_org_admin_or_owner(s.organization_id)
   OR (
     public.my_role_in_org(s.organization_id) = 'MANAGER'
     AND EXISTS (
       SELECT 1 FROM public.warehouse_managers wm
       JOIN public.warehouses w ON w.id = wm.warehouse_id
       WHERE wm.organization_id = s.organization_id
         AND wm.manager_user_id = auth.uid()
         AND w.status = 'ACTIVE'
         AND (wm.can_manage_suppliers = true OR wm.can_create_po = true OR wm.can_approve_po = true)
     )
   );

REVOKE ALL ON public.supplier_performance_metrics FROM PUBLIC, anon;
GRANT SELECT ON public.supplier_performance_metrics TO authenticated;

CREATE OR REPLACE VIEW public.v_supplier_products_scoped AS
SELECT
  sp.id, sp.organization_id, sp.supplier_id, sp.sku_id,
  CASE
    WHEN public.is_org_admin_or_owner(sp.organization_id)
      OR (
        public.my_role_in_org(sp.organization_id) = 'MANAGER'
        AND EXISTS (
          SELECT 1 FROM public.warehouse_managers wm
          JOIN public.warehouses w ON w.id = wm.warehouse_id
          WHERE wm.organization_id = sp.organization_id
            AND wm.manager_user_id = auth.uid()
            AND w.status = 'ACTIVE'
            AND wm.can_view_financials = true
        )
      )
    THEN sp.agreed_purchase_price ELSE NULL
  END AS agreed_purchase_price,
  sp.min_order_qty, sp.expected_lead_time_days, sp.is_preferred, sp.active
FROM public.supplier_products sp
WHERE public.is_org_admin_or_owner(sp.organization_id)
   OR (
     public.my_role_in_org(sp.organization_id) = 'MANAGER'
     AND EXISTS (
       SELECT 1 FROM public.warehouse_managers wm
       JOIN public.warehouses w ON w.id = wm.warehouse_id
       WHERE wm.organization_id = sp.organization_id
         AND wm.manager_user_id = auth.uid()
         AND w.status = 'ACTIVE'
         AND (wm.can_manage_suppliers = true OR wm.can_create_po = true OR wm.can_approve_po = true)
     )
   );

CREATE OR REPLACE VIEW public.v_purchase_orders_scoped AS
SELECT
  po.id, po.organization_id, po.supplier_id, po.warehouse_id, po.po_number,
  po.status, po.order_date, po.expected_delivery_date, po.currency,
  CASE
    WHEN public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_view_financials')
    THEN po.total_amount ELSE NULL
  END AS total_amount,
  po.notes, po.approved_by, po.approved_at, po.created_by, po.created_at, po.updated_at
FROM public.purchase_orders po
WHERE public.can_access_warehouse(po.organization_id, po.warehouse_id);

CREATE OR REPLACE VIEW public.v_purchase_order_items_scoped AS
SELECT
  poi.id, poi.organization_id, poi.purchase_order_id, poi.sku_id,
  poi.quantity_ordered, poi.quantity_received, poi.quantity_damaged, poi.quantity_rejected,
  CASE
    WHEN public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_view_financials')
    THEN poi.unit_price ELSE NULL
  END AS unit_price,
  CASE
    WHEN public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_view_financials')
    THEN poi.agreed_unit_price ELSE NULL
  END AS agreed_unit_price,
  poi.created_at, poi.updated_at
FROM public.purchase_order_items poi
JOIN public.purchase_orders po ON po.id = poi.purchase_order_id
WHERE public.can_access_warehouse(po.organization_id, po.warehouse_id);

REVOKE ALL ON public.v_skus_scoped, public.v_supplier_products_scoped, public.v_purchase_orders_scoped, public.v_purchase_order_items_scoped FROM PUBLIC, anon;
GRANT SELECT ON public.v_skus_scoped, public.v_supplier_products_scoped, public.v_purchase_orders_scoped, public.v_purchase_order_items_scoped TO authenticated;

-- Dedicated SECURITY DEFINER RPCs for financial-aware operational queries
-- Explicitly validate auth.uid(), active membership, org ID, role, warehouse & can_view_financials.
CREATE OR REPLACE FUNCTION public.get_scoped_skus(p_org_id UUID)
RETURNS TABLE (
  id UUID,
  organization_id UUID,
  sku_code TEXT,
  name TEXT,
  category TEXT,
  unit TEXT,
  description TEXT,
  case_weight_kg NUMERIC,
  barcode TEXT,
  image_url TEXT,
  purchase_price NUMERIC,
  selling_price NUMERIC,
  preferred_supplier_id UUID,
  reorder_level INT,
  max_stock_level INT,
  lead_time_days INT,
  active BOOLEAN,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_can_fin BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_org_id IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Active organization membership required';
  END IF;

  v_role := public.my_role_in_org(p_org_id);
  IF v_role NOT IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF') THEN
    RAISE EXCEPTION 'Role % is not authorized to read SKU catalogue', v_role;
  END IF;

  v_can_fin := v_role IN ('OWNER', 'ADMIN') OR EXISTS (
    SELECT 1 FROM public.warehouse_managers wm
    WHERE wm.organization_id = p_org_id
      AND wm.manager_user_id = v_uid
      AND wm.can_view_financials = true
  );

  RETURN QUERY
  SELECT
    s.id, s.organization_id, s.sku_code, s.name, s.category, s.unit,
    s.description, s.case_weight_kg, s.barcode, s.image_url,
    CASE WHEN v_can_fin THEN s.purchase_price ELSE NULL END,
    CASE WHEN v_can_fin THEN s.selling_price ELSE NULL END,
    s.preferred_supplier_id, s.reorder_level, s.max_stock_level,
    s.lead_time_days, s.active, s.created_at, s.updated_at
  FROM public.skus s
  WHERE s.organization_id = p_org_id
  ORDER BY s.sku_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_scoped_supplier_products(p_org_id UUID)
RETURNS TABLE (
  id UUID,
  organization_id UUID,
  supplier_id UUID,
  sku_id UUID,
  agreed_purchase_price NUMERIC,
  min_order_qty INT,
  expected_lead_time_days INT,
  is_preferred BOOLEAN,
  active BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
  v_can_read BOOLEAN := false;
  v_can_fin BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_org_id IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Active organization membership required';
  END IF;

  v_role := public.my_role_in_org(p_org_id);
  v_can_read := v_role IN ('OWNER', 'ADMIN') OR (
    v_role = 'MANAGER' AND EXISTS (
      SELECT 1 FROM public.warehouse_managers wm
      WHERE wm.organization_id = p_org_id
        AND wm.manager_user_id = v_uid
        AND (wm.can_manage_suppliers = true OR wm.can_create_po = true OR wm.can_approve_po = true)
    )
  );
  IF NOT v_can_read THEN
    RAISE EXCEPTION 'Not authorized to read supplier product catalogue';
  END IF;

  v_can_fin := v_role IN ('OWNER', 'ADMIN') OR EXISTS (
    SELECT 1 FROM public.warehouse_managers wm
    WHERE wm.organization_id = p_org_id
      AND wm.manager_user_id = v_uid
      AND wm.can_view_financials = true
  );

  RETURN QUERY
  SELECT
    sp.id, sp.organization_id, sp.supplier_id, sp.sku_id,
    CASE WHEN v_can_fin THEN sp.agreed_purchase_price ELSE NULL END,
    sp.min_order_qty, sp.expected_lead_time_days, sp.is_preferred, sp.active
  FROM public.supplier_products sp
  WHERE sp.organization_id = p_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_scoped_purchase_orders(p_org_id UUID)
RETURNS TABLE (
  id UUID,
  organization_id UUID,
  supplier_id UUID,
  warehouse_id UUID,
  po_number TEXT,
  status TEXT,
  order_date DATE,
  expected_delivery_date TIMESTAMPTZ,
  currency TEXT,
  total_amount NUMERIC,
  notes TEXT,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_org_id IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Active organization membership required';
  END IF;

  v_role := public.my_role_in_org(p_org_id);
  IF v_role NOT IN ('OWNER', 'ADMIN', 'MANAGER', 'INVENTORY_STAFF') THEN
    RAISE EXCEPTION 'Role % is not authorized to read purchase orders', v_role;
  END IF;

  RETURN QUERY
  SELECT
    po.id, po.organization_id, po.supplier_id, po.warehouse_id, po.po_number,
    po.status, po.order_date, po.expected_delivery_date, po.currency,
    CASE
      WHEN public.has_warehouse_permission(po.organization_id, po.warehouse_id, 'can_view_financials')
      THEN po.total_amount ELSE NULL
    END,
    po.notes, po.approved_by, po.approved_at, po.created_by, po.created_at, po.updated_at
  FROM public.purchase_orders po
  WHERE po.organization_id = p_org_id
    AND public.can_access_warehouse(po.organization_id, po.warehouse_id)
  ORDER BY po.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_scoped_purchase_order_items(p_org_id UUID, p_po_id UUID)
RETURNS TABLE (
  id UUID,
  organization_id UUID,
  purchase_order_id UUID,
  sku_id UUID,
  quantity_ordered INT,
  quantity_received INT,
  quantity_damaged INT,
  quantity_rejected INT,
  unit_price NUMERIC,
  agreed_unit_price NUMERIC,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_po public.purchase_orders;
  v_can_fin BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_org_id IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'Active organization membership required';
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE purchase_orders.id = p_po_id AND purchase_orders.organization_id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;

  IF NOT public.can_access_warehouse(p_org_id, v_po.warehouse_id) THEN
    RAISE EXCEPTION 'Access denied to purchase order warehouse';
  END IF;

  v_can_fin := public.has_warehouse_permission(p_org_id, v_po.warehouse_id, 'can_view_financials');

  RETURN QUERY
  SELECT
    poi.id, poi.organization_id, poi.purchase_order_id, poi.sku_id,
    poi.quantity_ordered, poi.quantity_received, poi.quantity_damaged, poi.quantity_rejected,
    CASE WHEN v_can_fin THEN poi.unit_price ELSE NULL END,
    CASE WHEN v_can_fin THEN poi.agreed_unit_price ELSE NULL END,
    poi.created_at, poi.updated_at
  FROM public.purchase_order_items poi
  WHERE poi.purchase_order_id = p_po_id
    AND poi.organization_id = p_org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_scoped_skus(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_scoped_supplier_products(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_scoped_purchase_orders(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_scoped_purchase_order_items(UUID, UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_scoped_skus(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_scoped_supplier_products(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_scoped_purchase_orders(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_scoped_purchase_order_items(UUID, UUID) TO authenticated;

-- ============================================================================
-- 10. Realtime Publication Additions
-- ============================================================================

ALTER TABLE public.suppliers REPLICA IDENTITY FULL;
ALTER TABLE public.supplier_products REPLICA IDENTITY FULL;
ALTER TABLE public.purchase_orders REPLICA IDENTITY FULL;
ALTER TABLE public.goods_receipts REPLICA IDENTITY FULL;
ALTER TABLE public.inventory_transactions REPLICA IDENTITY FULL;
ALTER TABLE public.shipment_evidence REPLICA IDENTITY FULL;

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.suppliers; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.supplier_products; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.purchase_orders; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.goods_receipts; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_transactions; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.shipment_evidence; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
