import { createClient } from "@/lib/supabase/client";
import type {
  GoodsReceipt,
  GoodsReceiptItem,
  InboundDeliveryStage,
  InventoryTransaction,
  InventoryTransactionType,
  ItemDisposition,
  PackagingCondition,
  ProductCondition,
  PurchaseOrder,
  PurchaseOrderItem,
  ShipmentEvidence,
  SkuItem,
  Supplier,
  SupplierPerformanceMetric,
  SupplierProduct,
  SupplierWarehouse,
} from "@/types/domain";

export function isMigration003PendingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  const msg = (e.message ?? "").toLowerCase();
  return (
    e.code === "PGRST205" ||
    e.code === "PGRST202" ||
    e.code === "42P01" ||
    e.code === "42883" ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist")
  );
}

export async function fetchScopedSkus(orgId: string): Promise<{ items: SkuItem[]; migrationPending: boolean }> {
  const sb = createClient();
  const { data, error } = await sb.rpc("get_scoped_skus", { p_org_id: orgId });
  if (error) {
    if (isMigration003PendingError(error)) {
      const fallback = await sb
        .from("skus")
        .select("id, organization_id, sku_code, name, category, unit, description, case_weight_kg, active")
        .eq("organization_id", orgId)
        .order("sku_code");
      return { items: (fallback.data ?? []) as SkuItem[], migrationPending: true };
    }
    throw new Error(error.message);
  }
  return { items: (data ?? []) as SkuItem[], migrationPending: false };
}

export async function fetchSuppliers(orgId: string): Promise<{ items: Supplier[]; migrationPending: boolean }> {
  const sb = createClient();
  const { data, error } = await sb
    .from("suppliers")
    .select("*")
    .eq("organization_id", orgId)
    .order("name");
  if (error) {
    if (isMigration003PendingError(error)) return { items: [], migrationPending: true };
    throw new Error(error.message);
  }
  return { items: (data ?? []) as Supplier[], migrationPending: false };
}

export async function upsertSupplier(
  orgId: string,
  input: {
    id?: string;
    name: string;
    code: string;
    contact_person?: string;
    email?: string;
    phone?: string;
    address?: string;
    payment_terms?: string;
    status?: "ACTIVE" | "INACTIVE";
    notes?: string;
  }
): Promise<Supplier> {
  const sb = createClient();
  const payload = {
    organization_id: orgId,
    name: input.name.trim(),
    code: input.code.trim().toUpperCase(),
    contact_person: input.contact_person?.trim() || null,
    email: input.email?.trim() || null,
    phone: input.phone?.trim() || null,
    address: input.address?.trim() || null,
    payment_terms: input.payment_terms?.trim() || "NET_30",
    status: input.status ?? "ACTIVE",
    notes: input.notes?.trim() || null,
  };
  const query = input.id
    ? sb.from("suppliers").update(payload).eq("id", input.id).eq("organization_id", orgId)
    : sb.from("suppliers").upsert(payload, { onConflict: "organization_id,code" });
  const { data, error } = await query.select("*").single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save supplier");
  return data as Supplier;
}

export async function toggleSupplierStatus(
  orgId: string,
  supplierId: string,
  status: "ACTIVE" | "INACTIVE"
): Promise<Supplier> {
  const sb = createClient();
  const { data, error } = await sb
    .from("suppliers")
    .update({ status })
    .eq("id", supplierId)
    .eq("organization_id", orgId)
    .select("*")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to update supplier status");
  return data as Supplier;
}

export async function fetchSupplierWarehouses(
  orgId: string
): Promise<{ items: SupplierWarehouse[]; migration004Pending: boolean }> {
  const sb = createClient();
  const { data, error } = await sb
    .from("supplier_warehouses")
    .select("*")
    .eq("organization_id", orgId);
  if (error) {
    if (isMigration003PendingError(error)) return { items: [], migration004Pending: true };
    throw new Error(error.message);
  }
  return { items: (data ?? []) as SupplierWarehouse[], migration004Pending: false };
}

export async function saveSupplierWarehouses(
  orgId: string,
  supplierId: string,
  warehouseIds: string[]
): Promise<void> {
  const sb = createClient();
  const { error: delErr } = await sb
    .from("supplier_warehouses")
    .delete()
    .eq("organization_id", orgId)
    .eq("supplier_id", supplierId);
  if (delErr) {
    if (isMigration003PendingError(delErr)) {
      throw new Error("Apply migration 004 (supplier_warehouses) in Supabase SQL Editor first.");
    }
    throw new Error(delErr.message);
  }
  if (warehouseIds.length === 0) return;
  const rows = warehouseIds.map((wid, idx) => ({
    organization_id: orgId,
    supplier_id: supplierId,
    warehouse_id: wid,
    is_primary: idx === 0,
  }));
  const { error: insErr } = await sb.from("supplier_warehouses").insert(rows);
  if (insErr) throw new Error(insErr.message);
}

export async function fetchSupplierProducts(orgId: string): Promise<SupplierProduct[]> {
  const sb = createClient();
  const { data, error } = await sb.rpc("get_scoped_supplier_products", { p_org_id: orgId });
  if (error) {
    if (isMigration003PendingError(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as SupplierProduct[];
}

export async function upsertSupplierProduct(
  orgId: string,
  input: {
    supplier_id: string;
    sku_id: string;
    agreed_purchase_price: number;
    min_order_qty: number;
    expected_lead_time_days: number;
    is_preferred?: boolean;
  }
): Promise<SupplierProduct> {
  const sb = createClient();
  const { data, error } = await sb
    .from("supplier_products")
    .upsert(
      {
        organization_id: orgId,
        supplier_id: input.supplier_id,
        sku_id: input.sku_id,
        agreed_purchase_price: Math.max(0, input.agreed_purchase_price),
        min_order_qty: Math.max(1, Math.round(input.min_order_qty)),
        expected_lead_time_days: Math.max(0, Math.round(input.expected_lead_time_days)),
        is_preferred: input.is_preferred ?? false,
        active: true,
      },
      { onConflict: "organization_id,supplier_id,sku_id" }
    )
    .select("id, organization_id, supplier_id, sku_id, min_order_qty, expected_lead_time_days, is_preferred, active")
    .single();
  if (error || !data) throw new Error(error?.message ?? "Failed to link supplier product");
  return data as SupplierProduct;
}

export async function fetchSupplierMetrics(orgId: string): Promise<SupplierPerformanceMetric[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("supplier_performance_metrics")
    .select("*")
    .eq("organization_id", orgId)
    .order("supplier_name");
  if (error) {
    if (isMigration003PendingError(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as SupplierPerformanceMetric[];
}

export async function fetchPurchaseOrders(orgId: string): Promise<{ items: PurchaseOrder[]; migrationPending: boolean }> {
  const sb = createClient();
  const { data, error } = await sb.rpc("get_scoped_purchase_orders", { p_org_id: orgId });
  if (error) {
    if (isMigration003PendingError(error)) return { items: [], migrationPending: true };
    throw new Error(error.message);
  }
  const orders = (data ?? []) as PurchaseOrder[];
  if (orders.length === 0) return { items: orders, migrationPending: false };

  // Enrich with migration 004 inbound delivery stage columns if present
  const { data: stageRows, error: stageErr } = await sb
    .from("purchase_orders")
    .select("id, inbound_stage, supplier_dispatched_at, arrived_at_warehouse_at, external_tracking_ref")
    .eq("organization_id", orgId);
  if (!stageErr && stageRows) {
    const byId = new Map(stageRows.map((r) => [r.id as string, r]));
    return {
      items: orders.map((po) => {
        const extra = byId.get(po.id);
        return extra ? { ...po, ...extra } : po;
      }),
      migrationPending: false,
    };
  }
  return { items: orders, migrationPending: false };
}

export async function updatePoInboundStage(
  orgId: string,
  poId: string,
  inboundStage: Exclude<InboundDeliveryStage, "RECEIVED" | "CANCELLED">,
  externalTrackingRef?: string
): Promise<void> {
  const sb = createClient();
  const { error } = await sb.rpc("update_purchase_order_inbound_stage", {
    p_org_id: orgId,
    p_po_id: poId,
    p_inbound_stage: inboundStage,
    p_external_tracking_ref: externalTrackingRef?.trim() || null,
  });
  if (error) throw new Error(error.message);
}

export async function cancelPurchaseOrder(orgId: string, poId: string): Promise<void> {
  const sb = createClient();
  const { error } = await sb
    .from("purchase_orders")
    .update({ status: "CANCELLED" })
    .eq("id", poId)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
}

export async function fetchPurchaseOrderItems(orgId: string, poId: string): Promise<PurchaseOrderItem[]> {
  const sb = createClient();
  const { data, error } = await sb.rpc("get_scoped_purchase_order_items", {
    p_org_id: orgId,
    p_po_id: poId,
  });
  if (error) {
    if (isMigration003PendingError(error)) return [];
    throw new Error(error.message);
  }
  return (data ?? []) as PurchaseOrderItem[];
}

export async function createPurchaseOrder(
  orgId: string,
  input: {
    supplier_id: string;
    warehouse_id: string;
    po_number: string;
    expected_delivery_date?: string;
    currency?: string;
    notes?: string;
    submit_for_approval?: boolean;
    items: { sku_id: string; quantity_ordered: number; unit_price: number }[];
  }
): Promise<PurchaseOrder> {
  const sb = createClient();
  const totalAmount = input.items.reduce(
    (sum, item) => sum + Math.max(1, item.quantity_ordered) * Math.max(0, item.unit_price),
    0
  );
  const { data: poData, error: poErr } = await sb
    .from("purchase_orders")
    .insert({
      organization_id: orgId,
      supplier_id: input.supplier_id,
      warehouse_id: input.warehouse_id,
      po_number: input.po_number.trim().toUpperCase(),
      status: input.submit_for_approval ? "PENDING_APPROVAL" : "DRAFT",
      expected_delivery_date: input.expected_delivery_date || null,
      currency: input.currency || "INR",
      total_amount: Number(totalAmount.toFixed(2)),
      notes: input.notes?.trim() || null,
    })
    .select(
      "id, organization_id, supplier_id, warehouse_id, po_number, status, order_date, expected_delivery_date, currency, notes, approved_by, approved_at, created_by, created_at, updated_at"
    )
    .single();
  if (poErr || !poData) throw new Error(poErr?.message ?? "Failed to create purchase order");

  const po = poData as PurchaseOrder;
  const rows = input.items.map((it) => ({
    organization_id: orgId,
    purchase_order_id: po.id,
    sku_id: it.sku_id,
    quantity_ordered: Math.max(1, Math.round(it.quantity_ordered)),
    unit_price: Math.max(0, it.unit_price),
    agreed_unit_price: Math.max(0, it.unit_price),
  }));
  const { error: itemErr } = await sb.from("purchase_order_items").insert(rows);
  if (itemErr) throw new Error(itemErr.message);

  return { ...po, total_amount: Number(totalAmount.toFixed(2)) };
}

export async function approvePurchaseOrder(
  orgId: string,
  poId: string,
  markOrdered = true
): Promise<void> {
  const sb = createClient();
  const { error } = await sb.rpc("approve_purchase_order", {
    p_org_id: orgId,
    p_po_id: poId,
    p_mark_ordered: markOrdered,
  });
  if (error) throw new Error(error.message);
}

export async function receivePurchaseOrderGoods(
  orgId: string,
  input: {
    po_id: string;
    receipt_number: string;
    inspection_result: "PASSED" | "PARTIAL_ISSUE" | "REJECTED";
    notes?: string;
    product_condition?: ProductCondition;
    packaging_condition?: PackagingCondition;
    meets_standard?: boolean;
    damage_observations?: string;
    rejection_reason?: string;
    discard_reason?: string;
    document_object_keys?: string[];
    items: {
      purchase_order_item_id: string;
      quantity_received: number;
      quantity_damaged: number;
      quantity_rejected: number;
      disposition?: ItemDisposition;
      missing_quantity?: number;
      item_notes?: string;
    }[];
  }
): Promise<GoodsReceipt> {
  const sb = createClient();
  const idempKey = `gr-${input.po_id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const { data, error } = await sb.rpc("receive_purchase_order_goods", {
    p_org_id: orgId,
    p_po_id: input.po_id,
    p_receipt_number: input.receipt_number.trim().toUpperCase(),
    p_actual_arrival_at: new Date().toISOString(),
    p_inspection_result: input.inspection_result,
    p_notes: input.notes?.trim() || null,
    p_document_object_keys: input.document_object_keys ?? [],
    p_items: input.items.map((it) => ({
      purchase_order_item_id: it.purchase_order_item_id,
      quantity_received: it.quantity_received,
      quantity_damaged: it.quantity_damaged,
      quantity_rejected: it.quantity_rejected,
    })),
    p_idempotency_key: idempKey,
  });
  if (error || !data) throw new Error(error?.message ?? "Failed to receive goods");

  let receipt = data as GoodsReceipt;
  // Persist structured quality inspection details if migration 004 RPC is applied
  const { data: inspData, error: inspErr } = await sb.rpc("save_goods_receipt_inspection", {
    p_org_id: orgId,
    p_receipt_id: receipt.id,
    p_product_condition: input.product_condition ?? "GOOD",
    p_packaging_condition: input.packaging_condition ?? "INTACT",
    p_meets_standard: input.meets_standard ?? true,
    p_damage_observations: input.damage_observations?.trim() || null,
    p_rejection_reason: input.rejection_reason?.trim() || null,
    p_discard_reason: input.discard_reason?.trim() || null,
    p_item_details: input.items.map((it) => ({
      purchase_order_item_id: it.purchase_order_item_id,
      disposition: it.disposition ?? "ACCEPTED",
      missing_quantity: it.missing_quantity ?? 0,
      item_notes: it.item_notes?.trim() || null,
    })),
  });
  if (!inspErr && inspData) {
    receipt = inspData as GoodsReceipt;
  }
  return receipt;
}

export async function fetchGoodsReceipts(orgId: string): Promise<GoodsReceipt[]> {
  const sb = createClient();
  const { data, error } = await sb
    .from("goods_receipts")
    .select("*")
    .eq("organization_id", orgId)
    .order("actual_arrival_at", { ascending: false })
    .limit(100);
  if (error || !data) return [];
  const receipts = data as GoodsReceipt[];
  if (receipts.length === 0) return [];
  const ids = receipts.map((r) => r.id);
  const { data: itemRows } = await sb
    .from("goods_receipt_items")
    .select("*")
    .eq("organization_id", orgId)
    .in("goods_receipt_id", ids);
  const byReceipt = new Map<string, GoodsReceiptItem[]>();
  for (const row of (itemRows ?? []) as GoodsReceiptItem[]) {
    const arr = byReceipt.get(row.goods_receipt_id) ?? [];
    arr.push(row);
    byReceipt.set(row.goods_receipt_id, arr);
  }
  return receipts.map((r) => ({ ...r, items: byReceipt.get(r.id) ?? [] }));
}

export async function fetchInventoryTransactions(
  orgId: string,
  warehouseId?: string
): Promise<{ items: InventoryTransaction[]; migrationPending: boolean }> {
  const sb = createClient();
  let query = sb
    .from("inventory_transactions")
    .select("*")
    .eq("organization_id", orgId)
    .order("occurred_at", { ascending: false })
    .limit(120);
  if (warehouseId && warehouseId !== "ALL") {
    query = query.eq("warehouse_id", warehouseId);
  }
  const { data, error } = await query;
  if (error) {
    if (isMigration003PendingError(error)) return { items: [], migrationPending: true };
    throw new Error(error.message);
  }
  return { items: (data ?? []) as InventoryTransaction[], migrationPending: false };
}

export async function recordInventoryTransaction(
  orgId: string,
  input: {
    warehouse_id: string;
    sku_id: string;
    transaction_type: InventoryTransactionType;
    quantity_delta: number;
    reason: string;
    reference_document?: string;
    related_shipment_id?: string;
  }
): Promise<InventoryTransaction> {
  const sb = createClient();
  const idempKey = `tx-${input.warehouse_id}-${input.sku_id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const { data, error } = await sb.rpc("record_inventory_transaction", {
    p_org_id: orgId,
    p_warehouse_id: input.warehouse_id,
    p_sku_id: input.sku_id,
    p_transaction_type: input.transaction_type,
    p_quantity_delta: Math.round(input.quantity_delta),
    p_reason: input.reason.trim(),
    p_reference_document: input.reference_document?.trim() || null,
    p_related_shipment_id: input.related_shipment_id || null,
    p_related_purchase_order_id: null,
    p_stock_valuation: null,
    p_idempotency_key: idempKey,
  });
  if (error || !data) throw new Error(error?.message ?? "Failed to record inventory transaction");
  return data as InventoryTransaction;
}

export async function transferWarehouseStock(
  orgId: string,
  input: {
    source_warehouse_id: string;
    dest_warehouse_id: string;
    sku_id: string;
    quantity: number;
    reason: string;
    reference_document?: string;
  }
): Promise<void> {
  const sb = createClient();
  const idempKey = `tr-${input.source_warehouse_id}-${input.dest_warehouse_id}-${Date.now()}`;
  const { error } = await sb.rpc("transfer_warehouse_stock", {
    p_org_id: orgId,
    p_source_warehouse_id: input.source_warehouse_id,
    p_dest_warehouse_id: input.dest_warehouse_id,
    p_sku_id: input.sku_id,
    p_quantity: Math.max(1, Math.round(input.quantity)),
    p_reason: input.reason.trim(),
    p_reference_document: input.reference_document?.trim() || null,
    p_idempotency_key: idempKey,
  });
  if (error) throw new Error(error.message);
}

export async function fetchShipmentEvidence(shipmentId: string): Promise<{
  items: ShipmentEvidence[];
  migrationPending: boolean;
}> {
  const sb = createClient();
  const { data, error } = await sb
    .from("shipment_evidence")
    .select("*")
    .eq("shipment_id", shipmentId)
    .order("uploaded_at", { ascending: false });
  if (error) {
    if (isMigration003PendingError(error)) return { items: [], migrationPending: true };
    throw new Error(error.message);
  }
  return { items: (data ?? []) as ShipmentEvidence[], migrationPending: false };
}

export async function createRestockPurchaseOrderFromInventory(input: {
  orgId: string;
  warehouseId: string;
  skuId?: string;
  skuCode: string;
  quantity: number;
  canAutoApprove: boolean;
  fallbackUnitPrice?: number;
}): Promise<{ created: true; po: PurchaseOrder } | { created: false; reason: "NO_SUPPLIERS" | "SKU_NOT_FOUND" | "MIGRATION_PENDING" }> {
  const [supRes, swRes] = await Promise.all([
    fetchSuppliers(input.orgId),
    fetchSupplierWarehouses(input.orgId),
  ]);
  if (supRes.migrationPending) {
    return { created: false, reason: "MIGRATION_PENDING" };
  }

  let resolvedSkuId = input.skuId;
  let resolvedPrice = input.fallbackUnitPrice ?? 0;
  if (!resolvedSkuId) {
    const skuRes = await fetchScopedSkus(input.orgId);
    const matchedSku = skuRes.items.find(
      (s) => s.sku_code.toUpperCase() === input.skuCode.toUpperCase()
    );
    if (!matchedSku) {
      return { created: false, reason: "SKU_NOT_FOUND" };
    }
    resolvedSkuId = matchedSku.id;
    resolvedPrice = matchedSku.purchase_price ?? resolvedPrice;
  }

  const activeSuppliers = supRes.items.filter((s) => s.status === "ACTIVE");
  if (activeSuppliers.length === 0) {
    return { created: false, reason: "NO_SUPPLIERS" };
  }

  let eligibleSuppliers = activeSuppliers;
  if (!swRes.migration004Pending && swRes.items.length > 0) {
    const assignedIds = new Set(
      swRes.items.filter((sw) => sw.warehouse_id === input.warehouseId).map((sw) => sw.supplier_id)
    );
    const warehouseMatched = activeSuppliers.filter((s) => assignedIds.has(s.id));
    if (warehouseMatched.length > 0) {
      eligibleSuppliers = warehouseMatched;
    }
  }

  const spList = await fetchSupplierProducts(input.orgId).catch(() => []);
  const eligibleIds = new Set(eligibleSuppliers.map((s) => s.id));
  const preferredLink = spList.find(
    (sp) => sp.sku_id === resolvedSkuId && eligibleIds.has(sp.supplier_id) && sp.is_preferred
  );
  const anyLink =
    preferredLink ?? spList.find((sp) => sp.sku_id === resolvedSkuId && eligibleIds.has(sp.supplier_id));
  const chosenSupplierId = anyLink?.supplier_id ?? eligibleSuppliers[0].id;
  const unitPrice = anyLink?.agreed_purchase_price ?? resolvedPrice;

  const poNumber = `PO-${Date.now().toString().slice(-6)}`;
  const po = await createPurchaseOrder(input.orgId, {
    supplier_id: chosenSupplierId,
    warehouse_id: input.warehouseId,
    po_number: poNumber,
    notes: `Restock from Inventory (${input.skuCode} · ${input.quantity} cases)`,
    submit_for_approval: true,
    items: [
      {
        sku_id: resolvedSkuId,
        quantity_ordered: Math.max(1, Math.round(input.quantity)),
        unit_price: unitPrice,
      },
    ],
  });

  if (input.canAutoApprove) {
    try {
      await approvePurchaseOrder(input.orgId, po.id, true);
      po.status = "ORDERED";
    } catch {
      // Leave as PENDING_APPROVAL if caller lacks can_approve_po
    }
  }

  return { created: true, po };
}
