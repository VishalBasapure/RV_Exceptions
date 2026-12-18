-- ============================================================================
-- Migration 004: Supplier-to-Warehouse Assignments, Inbound Delivery Stages &
--                Structured Quality Inspection
-- Additive, backward-compatible extension on top of 001, 002, and 003.
-- Do NOT execute automatically against production; apply in Supabase SQL Editor.
-- ============================================================================

-- 1. Supplier ↔ Warehouse Assignments (Many-to-Many, Org-Isolated)
CREATE TABLE IF NOT EXISTS public.supplier_warehouses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, supplier_id, warehouse_id),
  FOREIGN KEY (organization_id, supplier_id)
    REFERENCES public.suppliers(organization_id, id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, warehouse_id)
    REFERENCES public.warehouses(organization_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_supplier_warehouses_org_wh
  ON public.supplier_warehouses (organization_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_supplier_warehouses_org_sup
  ON public.supplier_warehouses (organization_id, supplier_id);

ALTER TABLE public.supplier_warehouses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sw_select_scoped ON public.supplier_warehouses;
CREATE POLICY sw_select_scoped ON public.supplier_warehouses
  FOR SELECT TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR public.can_access_warehouse(organization_id, warehouse_id)
  );

DROP POLICY IF EXISTS sw_write_scoped ON public.supplier_warehouses;
CREATE POLICY sw_write_scoped ON public.supplier_warehouses
  FOR ALL TO authenticated
  USING (
    public.is_org_admin_or_owner(organization_id)
    OR public.has_warehouse_permission(organization_id, warehouse_id, 'can_manage_suppliers')
  )
  WITH CHECK (
    public.is_org_admin_or_owner(organization_id)
    OR public.has_warehouse_permission(organization_id, warehouse_id, 'can_manage_suppliers')
  );

-- 2. Inbound Supplier Delivery Tracking on Purchase Orders
--    (Strictly for external supplier → warehouse arrival, never internal driver GPS)
ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS inbound_stage TEXT NOT NULL DEFAULT 'AWAITING_SUPPLIER'
    CHECK (inbound_stage IN (
      'AWAITING_SUPPLIER',
      'SUPPLIER_DISPATCHED',
      'ARRIVED_AT_WAREHOUSE',
      'RECEIVING_IN_PROGRESS',
      'RECEIVED',
      'CANCELLED'
    )),
  ADD COLUMN IF NOT EXISTS supplier_dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS arrived_at_warehouse_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS external_tracking_ref TEXT;

CREATE OR REPLACE FUNCTION public.update_purchase_order_inbound_stage(
  p_org_id UUID,
  p_po_id UUID,
  p_inbound_stage TEXT,
  p_external_tracking_ref TEXT DEFAULT NULL
)
RETURNS public.purchase_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := auth.uid();
  v_po public.purchase_orders;
  v_updated public.purchase_orders;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_inbound_stage NOT IN (
    'AWAITING_SUPPLIER',
    'SUPPLIER_DISPATCHED',
    'ARRIVED_AT_WAREHOUSE',
    'RECEIVING_IN_PROGRESS'
  ) THEN
    RAISE EXCEPTION 'Invalid inbound_stage: %', p_inbound_stage;
  END IF;

  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id AND organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;

  IF NOT (
    public.is_org_admin_or_owner(p_org_id)
    OR public.has_warehouse_permission(p_org_id, v_po.warehouse_id, 'can_receive_goods')
    OR public.has_warehouse_permission(p_org_id, v_po.warehouse_id, 'can_create_po')
  ) THEN
    RAISE EXCEPTION 'Permission denied to update inbound delivery stage for this warehouse';
  END IF;

  IF v_po.status IN ('CANCELLED', 'RECEIVED') THEN
    RAISE EXCEPTION 'Cannot update inbound stage for a % purchase order', v_po.status;
  END IF;

  UPDATE public.purchase_orders
  SET inbound_stage = p_inbound_stage,
      supplier_dispatched_at = CASE
        WHEN p_inbound_stage = 'SUPPLIER_DISPATCHED' AND supplier_dispatched_at IS NULL THEN now()
        ELSE supplier_dispatched_at
      END,
      arrived_at_warehouse_at = CASE
        WHEN p_inbound_stage = 'ARRIVED_AT_WAREHOUSE' AND arrived_at_warehouse_at IS NULL THEN now()
        ELSE arrived_at_warehouse_at
      END,
      external_tracking_ref = COALESCE(NULLIF(TRIM(p_external_tracking_ref), ''), external_tracking_ref),
      updated_by = v_uid,
      updated_at = now()
  WHERE id = p_po_id
  RETURNING * INTO v_updated;

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.update_purchase_order_inbound_stage(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_purchase_order_inbound_stage(UUID, UUID, TEXT, TEXT) TO authenticated;

-- 3. Structured Quality Inspection Columns on Goods Receipts & Line Items
ALTER TABLE public.goods_receipts
  ADD COLUMN IF NOT EXISTS product_condition TEXT NOT NULL DEFAULT 'GOOD'
    CHECK (product_condition IN ('GOOD', 'MINOR_DAMAGE', 'DAMAGED', 'SPOILED', 'MIXED')),
  ADD COLUMN IF NOT EXISTS packaging_condition TEXT NOT NULL DEFAULT 'INTACT'
    CHECK (packaging_condition IN ('INTACT', 'TORN', 'CRUSHED', 'WET', 'UNSEALED')),
  ADD COLUMN IF NOT EXISTS meets_standard BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS damage_observations TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS discard_reason TEXT;

ALTER TABLE public.goods_receipt_items
  ADD COLUMN IF NOT EXISTS disposition TEXT NOT NULL DEFAULT 'ACCEPTED'
    CHECK (disposition IN ('ACCEPTED', 'PARTIALLY_ACCEPTED', 'DAMAGED', 'REJECTED', 'DISCARDED')),
  ADD COLUMN IF NOT EXISTS missing_quantity INT NOT NULL DEFAULT 0 CHECK (missing_quantity >= 0),
  ADD COLUMN IF NOT EXISTS item_notes TEXT;

CREATE OR REPLACE FUNCTION public.save_goods_receipt_inspection(
  p_org_id UUID,
  p_receipt_id UUID,
  p_product_condition TEXT DEFAULT 'GOOD',
  p_packaging_condition TEXT DEFAULT 'INTACT',
  p_meets_standard BOOLEAN DEFAULT true,
  p_damage_observations TEXT DEFAULT NULL,
  p_rejection_reason TEXT DEFAULT NULL,
  p_discard_reason TEXT DEFAULT NULL,
  p_item_details JSONB DEFAULT '[]'::jsonb
)
RETURNS public.goods_receipts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := auth.uid();
  v_gr public.goods_receipts;
  v_item JSONB;
  v_poi_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_gr
  FROM public.goods_receipts
  WHERE id = p_receipt_id AND organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Goods receipt not found';
  END IF;

  IF NOT (
    public.is_org_admin_or_owner(p_org_id)
    OR public.has_warehouse_permission(p_org_id, v_gr.warehouse_id, 'can_receive_goods')
  ) THEN
    RAISE EXCEPTION 'Permission can_receive_goods required';
  END IF;

  UPDATE public.goods_receipts
  SET product_condition = COALESCE(NULLIF(TRIM(p_product_condition), ''), 'GOOD'),
      packaging_condition = COALESCE(NULLIF(TRIM(p_packaging_condition), ''), 'INTACT'),
      meets_standard = COALESCE(p_meets_standard, true),
      damage_observations = NULLIF(TRIM(p_damage_observations), ''),
      rejection_reason = NULLIF(TRIM(p_rejection_reason), ''),
      discard_reason = NULLIF(TRIM(p_discard_reason), '')
  WHERE id = p_receipt_id
  RETURNING * INTO v_gr;

  IF jsonb_typeof(p_item_details) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_item_details)
    LOOP
      v_poi_id := NULLIF(v_item->>'purchase_order_item_id', '')::UUID;
      IF v_poi_id IS NOT NULL THEN
        UPDATE public.goods_receipt_items
        SET disposition = COALESCE(NULLIF(TRIM(v_item->>'disposition'), ''), disposition),
            missing_quantity = GREATEST(0, COALESCE((v_item->>'missing_quantity')::INT, 0)),
            item_notes = NULLIF(TRIM(v_item->>'item_notes'), '')
        WHERE goods_receipt_id = p_receipt_id
          AND purchase_order_item_id = v_poi_id
          AND organization_id = p_org_id;
      END IF;
    END LOOP;
  END IF;

  -- Keep purchase_orders.inbound_stage aligned with PO status
  UPDATE public.purchase_orders
  SET inbound_stage = CASE
        WHEN status = 'RECEIVED' THEN 'RECEIVED'
        ELSE 'RECEIVING_IN_PROGRESS'
      END,
      arrived_at_warehouse_at = COALESCE(arrived_at_warehouse_at, v_gr.actual_arrival_at),
      updated_by = v_uid,
      updated_at = now()
  WHERE id = v_gr.purchase_order_id AND organization_id = p_org_id;

  RETURN v_gr;
END;
$$;

REVOKE ALL ON FUNCTION public.save_goods_receipt_inspection(UUID, UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_goods_receipt_inspection(UUID, UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, TEXT, JSONB) TO authenticated;

-- 4. Safe SKU Upsert RPC (works with column-level financial REVOKE on public.skus)
CREATE OR REPLACE FUNCTION public.upsert_sku_safe(
  p_org_id UUID,
  p_sku_code TEXT,
  p_name TEXT,
  p_category TEXT DEFAULT 'General',
  p_unit TEXT DEFAULT 'Case',
  p_case_weight_kg NUMERIC DEFAULT 10,
  p_description TEXT DEFAULT NULL,
  p_barcode TEXT DEFAULT NULL,
  p_purchase_price NUMERIC DEFAULT NULL,
  p_selling_price NUMERIC DEFAULT NULL,
  p_reorder_level INT DEFAULT NULL,
  p_active BOOLEAN DEFAULT true
)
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
  reorder_level INT,
  active BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
#variable_conflict use_column
DECLARE
  v_uid UUID := auth.uid();
  v_allowed BOOLEAN := false;
  v_code TEXT := UPPER(TRIM(p_sku_code));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT (
    public.is_org_admin_or_owner(p_org_id)
    OR (
      public.my_role_in_org(p_org_id) = 'MANAGER'
      AND EXISTS (
        SELECT 1 FROM public.warehouse_managers wm
        JOIN public.warehouses w ON w.id = wm.warehouse_id
        WHERE wm.organization_id = p_org_id
          AND wm.manager_user_id = v_uid
          AND w.status = 'ACTIVE'
          AND wm.can_manage_products = true
      )
    )
  ) INTO v_allowed;

  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'Permission denied to manage SKUs in this organization';
  END IF;

  RETURN QUERY
  INSERT INTO public.skus AS s (
    organization_id,
    sku_code,
    name,
    category,
    unit,
    case_weight_kg,
    description,
    barcode,
    purchase_price,
    selling_price,
    reorder_level,
    active,
    created_by,
    updated_by
  ) VALUES (
    p_org_id,
    v_code,
    TRIM(p_name),
    COALESCE(NULLIF(TRIM(p_category), ''), 'General'),
    COALESCE(NULLIF(TRIM(p_unit), ''), 'Case'),
    COALESCE(p_case_weight_kg, 10),
    NULLIF(TRIM(p_description), ''),
    NULLIF(TRIM(p_barcode), ''),
    p_purchase_price,
    p_selling_price,
    COALESCE(p_reorder_level, 30),
    COALESCE(p_active, true),
    v_uid,
    v_uid
  )
  ON CONFLICT (organization_id, sku_code) DO UPDATE SET
    name = EXCLUDED.name,
    category = EXCLUDED.category,
    unit = EXCLUDED.unit,
    case_weight_kg = EXCLUDED.case_weight_kg,
    description = COALESCE(EXCLUDED.description, s.description),
    barcode = COALESCE(EXCLUDED.barcode, s.barcode),
    purchase_price = COALESCE(EXCLUDED.purchase_price, s.purchase_price),
    selling_price = COALESCE(EXCLUDED.selling_price, s.selling_price),
    reorder_level = COALESCE(p_reorder_level, s.reorder_level),
    active = EXCLUDED.active,
    updated_by = v_uid,
    updated_at = now()
  RETURNING
    s.id,
    s.organization_id,
    s.sku_code,
    s.name,
    s.category,
    s.unit,
    s.description,
    s.case_weight_kg,
    s.barcode,
    s.reorder_level,
    s.active;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_sku_safe(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, NUMERIC, NUMERIC, INT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_sku_safe(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, NUMERIC, NUMERIC, INT, BOOLEAN) TO authenticated;

-- 5. Guard accept_org_invitation so an existing active member (e.g. OWNER/ADMIN)
--    opening a Manager/Staff/Driver invite link is NOT downgraded.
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

  IF EXISTS (
    SELECT 1 FROM public.organization_members
    WHERE user_id = v_uid AND organization_id = v_inv.organization_id AND status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'ALREADY_MEMBER: You are already an active member of this organization. Open the invite link in a private/incognito window or sign in with the employee''s Google account.';
  END IF;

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
