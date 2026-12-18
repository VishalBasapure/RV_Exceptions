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
