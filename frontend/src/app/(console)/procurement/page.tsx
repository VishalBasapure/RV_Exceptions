"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSupplyChain } from "@/components/Providers";
import { BulkImportPanel } from "@/components/BulkImportPanel";
import { PageSkeleton } from "@/components/PageSkeleton";
import { SupplierQualityReportCharts } from "@/components/SupplierQualityReportCharts";
import { useToast } from "@/components/Toast";
import {
  approvePurchaseOrder,
  cancelPurchaseOrder,
  createPurchaseOrder,
  fetchGoodsReceipts,
  fetchPurchaseOrderItems,
  fetchPurchaseOrders,
  fetchScopedSkus,
  fetchSupplierMetrics,
  fetchSupplierProducts,
  fetchSuppliers,
  fetchSupplierWarehouses,
  receivePurchaseOrderGoods,
  saveSupplierWarehouses,
  toggleSupplierStatus,
  updatePoInboundStage,
  upsertSupplier,
  upsertSupplierProduct,
} from "@/lib/procurementService";
import type {
  GoodsReceipt,
  InboundDeliveryStage,
  ItemDisposition,
  PackagingCondition,
  ProductCondition,
  PurchaseOrder,
  PurchaseOrderItem,
  SkuItem,
  Supplier,
  SupplierPerformanceMetric,
  SupplierProduct,
  SupplierWarehouse,
} from "@/types/domain";
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  Plus,
  ShoppingCart,
  Trash2,
  Truck,
  Users,
  X,
} from "lucide-react";

type ProcurementTab = "suppliers" | "orders" | "incoming" | "receiving" | "import";

interface PoDraftLine {
  key: string;
  sku_id: string;
  quantity_ordered: number;
  unit_price: number;
}

const INBOUND_STAGE_LABEL: Record<InboundDeliveryStage, string> = {
  AWAITING_SUPPLIER: "Awaiting Supplier",
  SUPPLIER_DISPATCHED: "Supplier Dispatched",
  ARRIVED_AT_WAREHOUSE: "Arrived at Warehouse",
  RECEIVING_IN_PROGRESS: "Receiving in Progress",
  RECEIVED: "Received",
  CANCELLED: "Cancelled",
};

export default function ProcurementPage() {
  const { state, scopedWarehouses, refreshFromDb } = useSupplyChain();
  const searchParams = useSearchParams();
  const toast = useToast();
  const orgId = state.saasContext?.organization?.id ?? "";
  const role = state.saasContext?.membership?.role;
  const isAdminOrOwner = role === "OWNER" || role === "ADMIN";
  const isInventoryStaff = role === "INVENTORY_STAFF";

  const initialTab = (searchParams.get("tab") as ProcurementTab | null) ?? (isInventoryStaff ? "incoming" : "orders");
  const [tab, setTab] = useState<ProcurementTab>(initialTab);
  const [migrationPending, setMigrationPending] = useState(false);
  const [migration004Pending, setMigration004Pending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supWarehouses, setSupWarehouses] = useState<SupplierWarehouse[]>([]);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [metrics, setMetrics] = useState<SupplierPerformanceMetric[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [receipts, setReceipts] = useState<GoodsReceipt[]>([]);
  const [scopedSkus, setScopedSkus] = useState<SkuItem[]>([]);

  // Supplier registration / edit form
  const [supName, setSupName] = useState("");
  const [supCode, setSupCode] = useState("");
  const [supContact, setSupContact] = useState("");
  const [supEmail, setSupEmail] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supTerms, setSupTerms] = useState("NET_30");
  const [supWhIds, setSupWhIds] = useState<string[]>([]);
  const [selectedSupplierHistoryId, setSelectedSupplierHistoryId] = useState<string | null>(null);

  // Supplier-product link form
  const [linkSupId, setLinkSupId] = useState("");
  const [linkSkuId, setLinkSkuId] = useState("");
  const [linkPrice, setLinkPrice] = useState(120);
  const [linkMoq, setLinkMoq] = useState(10);
  const [linkLeadDays, setLinkLeadDays] = useState(3);

  const [showManualPoForm, setShowManualPoForm] = useState(
    () => Boolean(searchParams.get("warehouse_id") || searchParams.get("sku_id"))
  );
  // Multi-line PO creation form
  const [poNumber, setPoNumber] = useState(() => `PO-${Date.now().toString().slice(-6)}`);
  const [poWarehouseId, setPoWarehouseId] = useState("");
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poExpectedDate, setPoExpectedDate] = useState("");
  const [poNotes, setPoNotes] = useState("");
  const [poLines, setPoLines] = useState<PoDraftLine[]>([
    { key: "line-1", sku_id: "", quantity_ordered: 50, unit_price: 100 },
  ]);

  // Incoming delivery tracking input
  const [extRefByPo, setExtRefByPo] = useState<Record<string, string>>({});

  // Goods Receiving & Quality Inspection state
  const [selectedPoId, setSelectedPoId] = useState("");
  const [poItems, setPoItems] = useState<PurchaseOrderItem[]>([]);
  const [receiptNo, setReceiptNo] = useState(() => `GR-${Date.now().toString().slice(-6)}`);
  const [inspectionResult, setInspectionResult] = useState<"PASSED" | "PARTIAL_ISSUE" | "REJECTED">("PASSED");
  const [productCondition, setProductCondition] = useState<ProductCondition>("GOOD");
  const [packagingCondition, setPackagingCondition] = useState<PackagingCondition>("INTACT");
  const [meetsStandard, setMeetsStandard] = useState(true);
  const [damageObs, setDamageObs] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [discardReason, setDiscardReason] = useState("");
  const [grNotes, setGrNotes] = useState("");
  const [grInputs, setGrInputs] = useState<
    Record<string, { rec: number; dmg: number; rej: number; disposition: ItemDisposition; itemNotes: string }>
  >({});

  const loadAll = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const [supRes, poRes, skuRes, swRes] = await Promise.all([
        fetchSuppliers(orgId),
        fetchPurchaseOrders(orgId),
        fetchScopedSkus(orgId),
        fetchSupplierWarehouses(orgId),
      ]);
      setMigrationPending(supRes.migrationPending || poRes.migrationPending || skuRes.migrationPending);
      setMigration004Pending(swRes.migration004Pending);
      setSuppliers(supRes.items);
      setOrders(poRes.items);
      setScopedSkus(skuRes.items);
      setSupWarehouses(swRes.items);

      if (!supRes.migrationPending) {
        const [spList, metricList, grList] = await Promise.all([
          fetchSupplierProducts(orgId).catch(() => []),
          fetchSupplierMetrics(orgId).catch(() => []),
          fetchGoodsReceipts(orgId).catch(() => []),
        ]);
        setSupplierProducts(spList);
        setMetrics(metricList);
        setReceipts(grList);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load procurement data");
    } finally {
      setLoading(false);
    }
  }, [orgId, toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadAll();
      }, 250);
    };
    window.addEventListener("nocap:procurement-sync", onSync);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("nocap:procurement-sync", onSync);
    };
  }, [loadAll]);

  useEffect(() => {
    const qWh = searchParams.get("warehouse_id");
    const qSku = searchParams.get("sku_id");
    const qQty = Number(searchParams.get("qty"));
    if (qWh && scopedWarehouses.some((w) => w.id === qWh)) {
      setPoWarehouseId(qWh);
    } else if (scopedWarehouses.length > 0 && !poWarehouseId) {
      setPoWarehouseId(scopedWarehouses[0].id);
    }
    if (qSku) {
      setPoLines((prev) => [
        {
          key: prev[0]?.key ?? "line-1",
          sku_id: qSku,
          quantity_ordered: Number.isFinite(qQty) && qQty > 0 ? qQty : prev[0]?.quantity_ordered ?? 50,
          unit_price: prev[0]?.unit_price ?? 100,
        },
        ...prev.slice(1),
      ]);
    }
  }, [scopedWarehouses, poWarehouseId, searchParams]);

  useEffect(() => {
    if (!selectedPoId || !orgId) {
      setPoItems([]);
      return;
    }
    void fetchPurchaseOrderItems(orgId, selectedPoId).then((items) => {
      setPoItems(items);
      const next: Record<
        string,
        { rec: number; dmg: number; rej: number; disposition: ItemDisposition; itemNotes: string }
      > = {};
      for (const it of items) {
        const outstanding = Math.max(
          0,
          it.quantity_ordered - it.quantity_received - it.quantity_damaged - it.quantity_rejected
        );
        next[it.id] = {
          rec: outstanding,
          dmg: 0,
          rej: 0,
          disposition: "ACCEPTED",
          itemNotes: "",
        };
      }
      setGrInputs(next);
    });
  }, [selectedPoId, orgId]);

  // Filter ACTIVE suppliers assigned to the selected warehouse for PO creation
  const suppliersForSelectedWarehouse = useMemo(() => {
    const active = suppliers.filter((s) => s.status === "ACTIVE");
    if (!poWarehouseId) return [];
    if (migration004Pending || supWarehouses.length === 0) {
      return active;
    }
    const assignedIds = new Set(
      supWarehouses.filter((sw) => sw.warehouse_id === poWarehouseId).map((sw) => sw.supplier_id)
    );
    return active.filter((s) => assignedIds.has(s.id));
  }, [suppliers, poWarehouseId, supWarehouses, migration004Pending]);

  useEffect(() => {
    if (poSupplierId && !suppliersForSelectedWarehouse.some((s) => s.id === poSupplierId)) {
      setPoSupplierId("");
    }
  }, [poSupplierId, suppliersForSelectedWarehouse]);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !supName.trim() || !supCode.trim()) {
      toast.error("Supplier name and code are required.");
      return;
    }
    setBusy(true);
    try {
      const saved = await upsertSupplier(orgId, {
        name: supName,
        code: supCode,
        contact_person: supContact,
        email: supEmail,
        phone: supPhone,
        payment_terms: supTerms,
      });
      if (!migration004Pending && supWhIds.length > 0) {
        await saveSupplierWarehouses(orgId, saved.id, supWhIds);
      }
      setSupName("");
      setSupCode("");
      setSupContact("");
      setSupEmail("");
      setSupPhone("");
      setSupWhIds([]);
      await loadAll();
      toast.success("Supplier saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save supplier");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSupStatus = async (sup: Supplier) => {
    if (!orgId) return;
    setBusy(true);
    try {
      await toggleSupplierStatus(orgId, sup.id, sup.status === "ACTIVE" ? "INACTIVE" : "ACTIVE");
      await loadAll();
      toast.success(`Supplier ${sup.code} updated.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update supplier");
    } finally {
      setBusy(false);
    }
  };

  const handleLinkProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !linkSupId || !linkSkuId) {
      toast.error("Select both a supplier and SKU.");
      return;
    }
    setBusy(true);
    try {
      await upsertSupplierProduct(orgId, {
        supplier_id: linkSupId,
        sku_id: linkSkuId,
        agreed_purchase_price: linkPrice,
        min_order_qty: linkMoq,
        expected_lead_time_days: linkLeadDays,
      });
      await loadAll();
      toast.success("Supplier-SKU pricing & lead time saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to link SKU");
    } finally {
      setBusy(false);
    }
  };

  const handlePoSkuChange = (lineKey: string, skuId: string) => {
    const linked = supplierProducts.find(
      (sp) => sp.supplier_id === poSupplierId && sp.sku_id === skuId
    );
    setPoLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              sku_id: skuId,
              unit_price: linked?.agreed_purchase_price ?? l.unit_price,
              quantity_ordered: linked?.min_order_qty ? Math.max(l.quantity_ordered, linked.min_order_qty) : l.quantity_ordered,
            }
          : l
      )
    );
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = poLines.filter((l) => l.sku_id && l.quantity_ordered > 0);
    if (!orgId || !poSupplierId || !poWarehouseId || validLines.length === 0) {
      toast.error("Select destination warehouse, assigned supplier, and at least one product.");
      return;
    }
    const seenSkus = new Set<string>();
    for (const l of validLines) {
      if (seenSkus.has(l.sku_id)) {
        toast.error("Duplicate SKU in the same Purchase Order. Combine quantities into one line.");
        return;
      }
      seenSkus.add(l.sku_id);
    }
    setBusy(true);
    try {
      await createPurchaseOrder(orgId, {
        supplier_id: poSupplierId,
        warehouse_id: poWarehouseId,
        po_number: poNumber,
        expected_delivery_date: poExpectedDate ? new Date(poExpectedDate).toISOString() : undefined,
        notes: poNotes,
        submit_for_approval: true,
        items: validLines.map((l) => ({
          sku_id: l.sku_id,
          quantity_ordered: l.quantity_ordered,
          unit_price: l.unit_price,
        })),
      });
      setPoNumber(`PO-${Date.now().toString().slice(-6)}`);
      setPoNotes("");
      setPoLines([{ key: `line-${Date.now()}`, sku_id: "", quantity_ordered: 50, unit_price: 100 }]);
      await loadAll();
      toast.success("Purchase Order created. Waiting for supplier delivery.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create PO");
    } finally {
      setBusy(false);
    }
  };

  const handleApprovePo = async (poId: string) => {
    if (!orgId) return;
    setBusy(true);
    try {
      await approvePurchaseOrder(orgId, poId, true);
      await loadAll();
      toast.success("Purchase Order approved & marked ORDERED. Waiting for supplier delivery.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Approval denied");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPo = async (poId: string) => {
    if (!orgId) return;
    setBusy(true);
    try {
      await cancelPurchaseOrder(orgId, poId);
      await loadAll();
      toast.info("Purchase Order cancelled.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel PO");
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateInbound = async (
    poId: string,
    stage: "SUPPLIER_DISPATCHED" | "ARRIVED_AT_WAREHOUSE"
  ) => {
    if (!orgId) return;
    setBusy(true);
    try {
      await updatePoInboundStage(orgId, poId, stage, extRefByPo[poId]);
      await loadAll();
      toast.success(
        stage === "SUPPLIER_DISPATCHED"
          ? "Recorded supplier dispatch."
          : "Marked supplier delivery arrived at warehouse."
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update inbound delivery status");
    } finally {
      setBusy(false);
    }
  };

  const handleReceiveGoods = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !selectedPoId) return;
    const lineItems = poItems
      .map((it) => {
        const vals = grInputs[it.id] ?? { rec: 0, dmg: 0, rej: 0, disposition: "ACCEPTED" as ItemDisposition, itemNotes: "" };
        const outstanding = Math.max(
          0,
          it.quantity_ordered - it.quantity_received - it.quantity_damaged - it.quantity_rejected
        );
        const accounted = vals.rec + vals.dmg + vals.rej;
        return {
          purchase_order_item_id: it.id,
          quantity_received: vals.rec,
          quantity_damaged: vals.dmg,
          quantity_rejected: vals.rej,
          disposition: vals.disposition,
          missing_quantity: Math.max(0, outstanding - accounted),
          item_notes: vals.itemNotes,
          outstanding,
        };
      })
      .filter((x) => x.quantity_received + x.quantity_damaged + x.quantity_rejected > 0);

    if (lineItems.length === 0) {
      toast.error("Enter at least one accepted, damaged, or rejected quantity.");
      return;
    }

    for (const li of lineItems) {
      if (li.quantity_received < 0 || li.quantity_damaged < 0 || li.quantity_rejected < 0) {
        toast.error("Quantities cannot be negative.");
        return;
      }
      if (li.quantity_received + li.quantity_damaged + li.quantity_rejected > li.outstanding) {
        toast.error("Total received + damaged + rejected cannot exceed outstanding quantity.");
        return;
      }
    }

    setBusy(true);
    try {
      await receivePurchaseOrderGoods(orgId, {
        po_id: selectedPoId,
        receipt_number: receiptNo,
        inspection_result: inspectionResult,
        notes: grNotes,
        product_condition: productCondition,
        packaging_condition: packagingCondition,
        meets_standard: meetsStandard,
        damage_observations: damageObs,
        rejection_reason: rejectionReason,
        discard_reason: discardReason,
        items: lineItems.map(({ outstanding: _omit, ...rest }) => rest),
      });
      setReceiptNo(`GR-${Date.now().toString().slice(-6)}`);
      setGrNotes("");
      setDamageObs("");
      setRejectionReason("");
      setDiscardReason("");
      await Promise.all([loadAll(), refreshFromDb()]);
      toast.success(
        "Goods receipt & quality inspection recorded. Only accepted units increased warehouse stock."
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Goods receiving failed");
    } finally {
      setBusy(false);
    }
  };

  const scopedWhIdSet = useMemo(() => new Set(scopedWarehouses.map((w) => w.id)), [scopedWarehouses]);
  const visibleOrders = useMemo(
    () => (isAdminOrOwner ? orders : orders.filter((o) => scopedWhIdSet.has(o.warehouse_id))),
    [orders, isAdminOrOwner, scopedWhIdSet]
  );
  const visibleReceipts = useMemo(
    () => (isAdminOrOwner ? receipts : receipts.filter((r) => scopedWhIdSet.has(r.warehouse_id))),
    [receipts, isAdminOrOwner, scopedWhIdSet]
  );

  const receivableOrders = visibleOrders.filter((o) =>
    ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"].includes(o.status)
  );
  const incomingOrders = visibleOrders.filter((o) => o.status !== "CANCELLED");
  const supNameById = new Map(suppliers.map((s) => [s.id, `${s.code} — ${s.name}`]));
  const whNameById = new Map(state.warehouses.map((w) => [w.id, `${w.code} — ${w.name}`]));
  const skuNameById = new Map(scopedSkus.map((s) => [s.id, `${s.sku_code} — ${s.name}`]));
  const poById = new Map(orders.map((o) => [o.id, o]));

  // Supplier history breakdown for selected supplier
  const selectedSupplier = suppliers.find((s) => s.id === selectedSupplierHistoryId) ?? null;
  const selectedSupplierPos = useMemo(
    () => (selectedSupplierHistoryId ? visibleOrders.filter((o) => o.supplier_id === selectedSupplierHistoryId) : []),
    [visibleOrders, selectedSupplierHistoryId]
  );
  const selectedSupplierReceipts = useMemo(() => {
    const poIds = new Set(selectedSupplierPos.map((p) => p.id));
    return visibleReceipts.filter((r) => poIds.has(r.purchase_order_id));
  }, [visibleReceipts, selectedSupplierPos]);
  const selectedSupplierQualityTotals = useMemo(() => {
    let accepted = 0;
    let damaged = 0;
    let rejected = 0;
    for (const r of selectedSupplierReceipts) {
      for (const it of r.items ?? []) {
        accepted += it.quantity_received;
        damaged += it.quantity_damaged;
        rejected += it.quantity_rejected;
      }
    }
    const total = accepted + damaged + rejected;
    return {
      accepted,
      damaged,
      rejected,
      total,
      acceptancePct: total > 0 ? Math.round((accepted / total) * 1000) / 10 : null,
      damagePct: total > 0 ? Math.round((damaged / total) * 1000) / 10 : null,
      rejectionPct: total > 0 ? Math.round((rejected / total) * 1000) / 10 : null,
    };
  }, [selectedSupplierReceipts]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
            <span>INBOUND PROCUREMENT &amp; RECEIVING</span>
            <span className="h-px w-10 bg-[#C9BCA5]" />
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">
            Suppliers, Purchase Orders &amp; Quality Inspection
          </h1>
          <p className="text-xs text-[#5C7065]">
            Inbound supplier restocking into your warehouses (separate from outbound driver GPS deliveries).
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-1 text-xs">
          {!isInventoryStaff ? (
            <>
              <button
                type="button"
                onClick={() => setTab("orders")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
                  tab === "orders" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
                }`}
              >
                <ShoppingCart className="h-3.5 w-3.5" /> Restock / POs ({visibleOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("suppliers")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
                  tab === "suppliers" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
                }`}
              >
                <Users className="h-3.5 w-3.5" /> Suppliers &amp; Quality
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => setTab("incoming")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              tab === "incoming" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
            }`}
          >
            <Truck className="h-3.5 w-3.5" /> Incoming Deliveries ({receivableOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("receiving")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
              tab === "receiving" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
            }`}
          >
            <PackageCheck className="h-3.5 w-3.5" /> Receive &amp; Inspect ({receivableOrders.length})
          </button>
          {isAdminOrOwner ? (
            <button
              type="button"
              onClick={() => setTab("import")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
                tab === "import" ? "bg-[#1D4A35] text-[#FAF7F0]" : "text-[#5C7065]"
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Bulk Import
            </button>
          ) : null}
        </div>
      </div>

      {migrationPending || migration004Pending ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#DFC99B] bg-[#F5E9CE] p-3.5 text-xs text-[#6B4A10]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            {migrationPending ? (
              <>
                <strong>Database Migration 003 Pending:</strong> Apply{" "}
                <code className="rounded bg-[#FAF7F0] px-1.5 py-0.5 font-mono text-[11px]">
                  supabase/migrations/003_procurement_inventory_rbac.sql
                </code>{" "}
                in Supabase SQL Editor.
              </>
            ) : (
              <>
                <strong>Database Migration 004 Pending:</strong> Apply{" "}
                <code className="rounded bg-[#FAF7F0] px-1.5 py-0.5 font-mono text-[11px]">
                  supabase/migrations/004_supplier_warehouses_and_inspection.sql
                </code>{" "}
                in Supabase SQL Editor to enable supplier-to-warehouse assignments, inbound delivery stages, and structured quality inspection fields.
              </>
            )}
          </div>
        </div>
      ) : null}

      {loading ? <PageSkeleton rows={2} /> : null}

      {/* TAB 1: SUPPLIERS & QUALITY REPORT (VISUALIZED) */}
      {!loading && tab === "suppliers" && !isInventoryStaff ? (
        <div className="space-y-5">
          {(() => {
            const activeCount = suppliers.filter((s) => s.status === "ACTIVE").length;
            const totalCompleted = metrics.reduce((sum, m) => sum + (m.total_completed_orders ?? 0), 0);
            const ratedOnTime = metrics.filter((m) => !m.insufficient_data && m.on_time_delivery_pct !== null);
            const avgOnTime =
              ratedOnTime.length > 0
                ? Math.round(
                    (ratedOnTime.reduce((s, m) => s + (m.on_time_delivery_pct ?? 0), 0) / ratedOnTime.length) * 10
                  ) / 10
                : null;
            const ratedQuality = metrics.filter((m) => m.damaged_rejected_pct !== null);
            const avgAcceptance =
              ratedQuality.length > 0
                ? Math.round(
                    (100 -
                      ratedQuality.reduce((s, m) => s + (m.damaged_rejected_pct ?? 0), 0) / ratedQuality.length) *
                      10
                  ) / 10
                : null;
            return (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5 text-xs">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                      Active Suppliers
                    </div>
                    <div className="font-mono-num mt-1 text-2xl font-bold text-[#15392D]">{activeCount}</div>
                    <div className="mt-0.5 text-[11px] text-[#5C7065]">{suppliers.length} total registered</div>
                  </div>
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5 text-xs">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                      Completed POs
                    </div>
                    <div className="font-mono-num mt-1 text-2xl font-bold text-[#15392D]">{totalCompleted}</div>
                    <div className="mt-0.5 text-[11px] text-[#5C7065]">{visibleReceipts.length} goods receipts</div>
                  </div>
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5 text-xs">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                      Quality Acceptance
                    </div>
                    <div className="font-mono-num mt-1 text-2xl font-bold text-[#1D4A35]">
                      {avgAcceptance !== null ? `${avgAcceptance}%` : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5C7065]">From inspected receipts</div>
                  </div>
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-3.5 text-xs">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                      Avg On-Time Delivery
                    </div>
                    <div className="font-mono-num mt-1 text-2xl font-bold text-[#15392D]">
                      {avgOnTime !== null ? `${avgOnTime}%` : "—"}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5C7065]">Suppliers with ≥3 POs</div>
                  </div>
                </div>

                <SupplierQualityReportCharts
                  suppliers={suppliers}
                  metrics={metrics}
                  receipts={visibleReceipts}
                  selectedSupplierId={selectedSupplierHistoryId}
                  onSelectSupplier={(sid) =>
                    setSelectedSupplierHistoryId((prev) => (prev === sid ? null : sid))
                  }
                />

                {metrics.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <div className="font-bold text-[#15392D]">Supplier Scorecards (Click a supplier for full history)</div>
                      <span className="text-[11px] text-[#5C7065]">Updated automatically from Goods Receipts</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      {metrics.map((m) => {
                        const sup = suppliers.find((s) => s.id === m.supplier_id);
                        const isSelected = selectedSupplierHistoryId === m.supplier_id;
                        return (
                          <div
                            key={m.supplier_id}
                            onClick={() => setSelectedSupplierHistoryId(isSelected ? null : m.supplier_id)}
                            className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                              isSelected
                                ? "border-[#1D4A35] bg-[#EEE5D4]"
                                : "border-[#DCD0BA] bg-[#F7F2E8] hover:border-[#1D4A35]/50"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="font-bold text-[#15392D]">
                                  {m.supplier_code} — {m.supplier_name}
                                </div>
                                <div className="text-[10px] text-[#5C7065]">
                                  {m.total_completed_orders} completed POs ·{" "}
                                  {m.insufficient_data ? "Insufficient data (<3 POs)" : `${m.on_time_delivery_pct ?? 0}% on-time`}
                                </div>
                              </div>
                              {isAdminOrOwner && sup ? (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleToggleSupStatus(sup);
                                  }}
                                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[10px] font-medium text-[#15392D]"
                                >
                                  {sup.status === "ACTIVE" ? (
                                    <>
                                      <PauseCircle className="h-3 w-3 text-[#C9331E]" /> Deactivate
                                    </>
                                  ) : (
                                    <>
                                      <PlayCircle className="h-3 w-3 text-[#1D4A35]" /> Activate
                                    </>
                                  )}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </>
            );
          })()}

          {selectedSupplier ? (
            <div className="space-y-3 rounded-xl border border-[#1D4A35]/30 bg-[#FAF7F0] p-4 text-xs">
              <div className="flex items-center justify-between">
                <div className="font-bold text-[#15392D]">
                  Supplier History &amp; Quality Breakdown — {selectedSupplier.code} ({selectedSupplier.name})
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSupplierHistoryId(null)}
                  className="rounded border border-[#DCD0BA] px-2 py-1 text-[11px] text-[#5C7065]"
                >
                  <X className="inline h-3 w-3" /> Close
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-2.5">
                  <div className="text-[10px] text-[#5C7065] uppercase">Total Qty Inspected</div>
                  <div className="font-mono-num mt-0.5 text-base font-bold text-[#15392D]">
                    {selectedSupplierQualityTotals.total}
                  </div>
                </div>
                <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-2.5">
                  <div className="text-[10px] text-[#5C7065] uppercase">Quality Acceptance</div>
                  <div className="font-mono-num mt-0.5 text-base font-bold text-[#1D4A35]">
                    {selectedSupplierQualityTotals.acceptancePct !== null
                      ? `${selectedSupplierQualityTotals.acceptancePct}% (${selectedSupplierQualityTotals.accepted})`
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-2.5">
                  <div className="text-[10px] text-[#5C7065] uppercase">Damage Rate</div>
                  <div className="font-mono-num mt-0.5 text-base font-bold text-[#8F611E]">
                    {selectedSupplierQualityTotals.damagePct !== null
                      ? `${selectedSupplierQualityTotals.damagePct}% (${selectedSupplierQualityTotals.damaged})`
                      : "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-2.5">
                  <div className="text-[10px] text-[#5C7065] uppercase">Rejection Rate</div>
                  <div className="font-mono-num mt-0.5 text-base font-bold text-[#C9331E]">
                    {selectedSupplierQualityTotals.rejectionPct !== null
                      ? `${selectedSupplierQualityTotals.rejectionPct}% (${selectedSupplierQualityTotals.rejected})`
                      : "—"}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="font-semibold text-[#15392D]">Purchase Orders ({selectedSupplierPos.length})</div>
                  {selectedSupplierPos.length === 0 ? (
                    <div className="text-[#5C7065]">No POs recorded for this supplier.</div>
                  ) : (
                    selectedSupplierPos.slice(0, 8).map((po) => (
                      <div key={po.id} className="flex items-center justify-between rounded border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-1.5">
                        <span className="font-mono-num font-semibold text-[#15392D]">{po.po_number}</span>
                        <span className="text-[11px] text-[#5C7065]">
                          {whNameById.get(po.warehouse_id) ?? "Warehouse"} · {po.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="font-semibold text-[#15392D]">Quality Inspection History ({selectedSupplierReceipts.length})</div>
                  {selectedSupplierReceipts.length === 0 ? (
                    <div className="text-[#5C7065]">No goods receipts recorded yet.</div>
                  ) : (
                    selectedSupplierReceipts.slice(0, 8).map((gr) => (
                      <div key={gr.id} className="rounded border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono-num font-semibold text-[#15392D]">
                            {gr.receipt_number} ({poById.get(gr.purchase_order_id)?.po_number ?? "PO"})
                          </span>
                          <span className="text-[11px] font-semibold text-[#1D4A35]">{gr.inspection_result}</span>
                        </div>
                        <div className="text-[10px] text-[#5C7065]">
                          Product: {gr.product_condition ?? "GOOD"} · Packaging: {gr.packaging_condition ?? "INTACT"}
                          {gr.damage_observations ? ` · ${gr.damage_observations}` : ""}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: RESTOCK / PURCHASE ORDERS */}
      {!loading && tab === "orders" && !isInventoryStaff ? (
        <div className="space-y-4">
          <div className="space-y-2 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-[#15392D]">
                  Restock &amp; Purchase Orders ({visibleOrders.length})
                </div>
                <div className="text-[11px] text-[#5C7065]">
                  Every item restocked from SKUs &amp; Inventory or Control Tower appears here automatically.
                </div>
              </div>
            </div>

            {visibleOrders.length === 0 ? (
              <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-[#5C7065]">
                No restock orders yet. Click <strong>Restock</strong> on any product in <strong>SKUs &amp; Inventory</strong> or <strong>Control Tower → Needs Attention</strong>.
              </div>
            ) : (
              visibleOrders.map((po) => (
                <div
                  key={po.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-3"
                >
                  <div>
                    <div className="font-semibold text-[#15392D]">
                      <span className="font-mono-num">{po.po_number}</span> · {supNameById.get(po.supplier_id) ?? "Supplier"} →{" "}
                      {whNameById.get(po.warehouse_id) ?? "Warehouse"}
                    </div>
                    <div className="text-[11px] text-[#5C7065]">
                      Status: <strong>{po.status}</strong>
                      {po.inbound_stage ? ` · Arrival: ${INBOUND_STAGE_LABEL[po.inbound_stage]}` : ""} ·{" "}
                      {po.total_amount != null ? `${po.currency} ${po.total_amount}` : "Amount hidden"}
                      {po.notes ? ` · ${po.notes}` : ""}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {po.status === "DRAFT" || po.status === "PENDING_APPROVAL" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprovePo(po.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Order
                      </button>
                    ) : null}
                    {["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"].includes(po.status) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPoId(po.id);
                          setTab("receiving");
                        }}
                        className="rounded-lg border border-[#1D4A35] bg-[#DFE8D3] px-3 py-1.5 font-semibold text-[#1D4A35]"
                      >
                        Receive &amp; Inspect →
                      </button>
                    ) : null}
                    {["DRAFT", "PENDING_APPROVAL", "APPROVED", "ORDERED"].includes(po.status) ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCancelPo(po.id)}
                        className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 text-[11px] text-[#C9331E]"
                      >
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 3: INCOMING SUPPLIER DELIVERIES */}
      {!loading && tab === "incoming" ? (
        <div className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-[#15392D]">
              Incoming Supplier Deliveries ({incomingOrders.length})
            </div>
            <span className="text-[11px] text-[#5C7065]">
              External supplier deliveries to your warehouse. Internal driver GPS is never used here.
            </span>
          </div>
          {incomingOrders.length === 0 ? (
            <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-[#5C7065]">
              No incoming supplier deliveries yet. Create a Restock / Purchase Order first.
            </div>
          ) : (
            <div className="space-y-2.5">
              {incomingOrders.map((po) => {
                const isDelayed =
                  po.expected_delivery_date &&
                  po.status !== "RECEIVED" &&
                  new Date(po.expected_delivery_date).getTime() < Date.now();
                const stage: InboundDeliveryStage =
                  po.status === "RECEIVED"
                    ? "RECEIVED"
                    : po.inbound_stage ?? "AWAITING_SUPPLIER";
                const canReceive = ["APPROVED", "ORDERED", "PARTIALLY_RECEIVED"].includes(po.status);
                return (
                  <div
                    key={po.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold text-[#15392D]">{po.po_number}</span>
                        <span className="font-medium text-[#15392D]">
                          {supNameById.get(po.supplier_id) ?? "Supplier"} → {whNameById.get(po.warehouse_id) ?? "Warehouse"}
                        </span>
                        <span className="rounded-full bg-[#E2EFE6] px-2 py-0.5 text-[10px] font-semibold text-[#1D4A35]">
                          {INBOUND_STAGE_LABEL[stage]}
                        </span>
                        {isDelayed ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FCE4DE] px-2 py-0.5 text-[10px] font-semibold text-[#C9331E]">
                            <Clock className="h-3 w-3" /> Delayed
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-[#5C7065]">
                        PO Status: <strong>{po.status}</strong> · Expected Arrival:{" "}
                        <strong>
                          {po.expected_delivery_date
                            ? new Date(po.expected_delivery_date).toLocaleDateString()
                            : "Not specified"}
                        </strong>
                        {po.external_tracking_ref ? ` · Supplier Ref: ${po.external_tracking_ref}` : ""}
                        {po.notes ? ` · ${po.notes}` : ""}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {po.status === "DRAFT" || po.status === "PENDING_APPROVAL" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApprovePo(po.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-1.5 text-[11px] font-semibold text-[#FAF7F0]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Order
                        </button>
                      ) : null}
                      {!migration004Pending && canReceive && stage === "AWAITING_SUPPLIER" ? (
                        <>
                          <input
                            type="text"
                            value={extRefByPo[po.id] ?? ""}
                            onChange={(e) => setExtRefByPo((p) => ({ ...p, [po.id]: e.target.value }))}
                            placeholder="Supplier ref (opt)"
                            className="w-32 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[11px]"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateInbound(po.id, "SUPPLIER_DISPATCHED")}
                            className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 text-[11px] font-medium text-[#15392D]"
                          >
                            Mark Supplier Dispatched
                          </button>
                        </>
                      ) : null}
                      {!migration004Pending &&
                      canReceive &&
                      (stage === "AWAITING_SUPPLIER" || stage === "SUPPLIER_DISPATCHED") ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateInbound(po.id, "ARRIVED_AT_WAREHOUSE")}
                          className="rounded-lg border border-[#1D4A35] bg-[#E2EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#15392D]"
                        >
                          Mark Arrived at Warehouse
                        </button>
                      ) : null}
                      {canReceive ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPoId(po.id);
                            setTab("receiving");
                          }}
                          className="rounded-lg bg-[#1D4A35] px-3 py-1.5 text-[11px] font-semibold text-[#FAF7F0]"
                        >
                          Receive Goods →
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 4: GOODS RECEIVING & QUALITY INSPECTION */}
      {!loading && tab === "receiving" ? (
        <form onSubmit={handleReceiveGoods} className="space-y-4 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-[#15392D]">
              <ClipboardCheck className="h-4 w-4 text-[#1D4A35]" />
              <span>Goods Receiving &amp; Quality Inspection</span>
            </div>
            <span className="text-[11px] text-[#5C7065]">
              Only Accepted units increase usable stock. Damaged &amp; Rejected units are recorded separately.
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              value={selectedPoId}
              onChange={(e) => setSelectedPoId(e.target.value)}
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            >
              <option value="">Select Receivable Purchase Order *</option>
              {receivableOrders.map((po) => (
                <option key={po.id} value={po.id}>
                  {po.po_number} · {whNameById.get(po.warehouse_id) ?? "WH"} · {po.status}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={receiptNo}
              onChange={(e) => setReceiptNo(e.target.value.toUpperCase())}
              placeholder="Receipt Reference *"
              className="font-mono-num rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            />
            <select
              value={inspectionResult}
              onChange={(e) => setInspectionResult(e.target.value as "PASSED" | "PARTIAL_ISSUE" | "REJECTED")}
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            >
              <option value="PASSED">Inspection PASSED</option>
              <option value="PARTIAL_ISSUE">PARTIAL_ISSUE (Damaged / Short)</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>

          {/* Quality Inspection Controls */}
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] p-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="text-[10px] font-semibold text-[#5C7065] uppercase">Product Condition</span>
              <select
                value={productCondition}
                onChange={(e) => setProductCondition(e.target.value as ProductCondition)}
                className="w-full rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5"
              >
                <option value="GOOD">Good</option>
                <option value="MINOR_DAMAGE">Minor Damage</option>
                <option value="DAMAGED">Damaged</option>
                <option value="SPOILED">Spoiled</option>
                <option value="MIXED">Mixed</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-semibold text-[#5C7065] uppercase">Packaging Condition</span>
              <select
                value={packagingCondition}
                onChange={(e) => setPackagingCondition(e.target.value as PackagingCondition)}
                className="w-full rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5"
              >
                <option value="INTACT">Intact</option>
                <option value="TORN">Torn</option>
                <option value="CRUSHED">Crushed</option>
                <option value="WET">Wet</option>
                <option value="UNSEALED">Unsealed</option>
              </select>
            </label>
            <label className="flex items-center gap-2 self-end rounded border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-1.5 font-medium sm:col-span-2">
              <input
                type="checkbox"
                checked={meetsStandard}
                onChange={(e) => setMeetsStandard(e.target.checked)}
                className="h-4 w-4 accent-[#1D4A35]"
              />
              <span>Product meets expected quality standard</span>
            </label>
          </div>

          {poItems.length > 0 ? (
            <div className="space-y-2">
              {poItems.map((it) => {
                const outstanding = Math.max(
                  0,
                  it.quantity_ordered - it.quantity_received - it.quantity_damaged - it.quantity_rejected
                );
                const val = grInputs[it.id] ?? {
                  rec: 0,
                  dmg: 0,
                  rej: 0,
                  disposition: "ACCEPTED" as ItemDisposition,
                  itemNotes: "",
                };
                const accounted = val.rec + val.dmg;
                const missing = Math.max(0, outstanding - accounted);
                const cellError =
                  val.rec < 0 || val.dmg < 0
                    ? "Quantities cannot be negative."
                    : accounted > outstanding
                      ? `Accepted + Damaged (${accounted}) exceeds outstanding (${outstanding}).`
                      : null;
                return (
                  <div
                    key={it.id}
                    className={`space-y-2 rounded-lg border p-3 ${
                      cellError ? "border-[#F2462E] bg-[#FDF1EE]" : "border-[#DCD0BA] bg-[#F7F2E8]"
                    }`}
                  >
                    <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-5">
                      <div className="sm:col-span-2">
                        <div className="font-semibold text-[#15392D]">{skuNameById.get(it.sku_id) ?? it.sku_id}</div>
                        <div className="text-[11px] text-[#5C7065]">
                          Ordered: {it.quantity_ordered} · Outstanding: <strong>{outstanding}</strong> · Missing:{" "}
                          <strong>{missing}</strong>
                        </div>
                      </div>
                      <label className="block">
                        <span className="font-semibold text-[10px] text-[#1D4A35]">Accepted</span>
                        <input
                          type="number"
                          min={0}
                          max={outstanding}
                          value={val.rec}
                          onChange={(e) =>
                            setGrInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, rec: Number(e.target.value), rej: 0 },
                            }))
                          }
                          className={`font-mono-num w-full rounded border bg-[#FAF7F0] px-2 py-1 ${
                            cellError ? "border-[#F2462E]" : "border-[#DCD0BA]"
                          }`}
                        />
                      </label>
                      <label className="block">
                        <span className="font-semibold text-[10px] text-[#8F611E]">Damaged</span>
                        <input
                          type="number"
                          min={0}
                          max={outstanding}
                          value={val.dmg}
                          onChange={(e) =>
                            setGrInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, dmg: Number(e.target.value), rej: 0 },
                            }))
                          }
                          className={`font-mono-num w-full rounded border bg-[#FAF7F0] px-2 py-1 ${
                            cellError ? "border-[#F2462E]" : "border-[#DCD0BA]"
                          }`}
                        />
                      </label>
                      <label className="block">
                        <span className="text-[10px] text-[#5C7065]">Disposition</span>
                        <select
                          value={val.disposition}
                          onChange={(e) =>
                            setGrInputs((p) => ({
                              ...p,
                              [it.id]: { ...val, disposition: e.target.value as ItemDisposition },
                            }))
                          }
                          className="w-full rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[11px]"
                        >
                          <option value="ACCEPTED">Accepted</option>
                          <option value="PARTIALLY_ACCEPTED">Partially Accepted</option>
                          <option value="DAMAGED">Damaged</option>
                          <option value="DISCARDED">Discarded</option>
                        </select>
                      </label>
                    </div>
                    {cellError ? (
                      <div className="text-[11px] font-semibold text-[#C9331E]">{cellError}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={damageObs}
              onChange={(e) => setDamageObs(e.target.value)}
              placeholder="Damage observations (optional)"
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            />
            <input
              type="text"
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Rejection / discard reason (if any)"
              className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            />
          </div>

          <input
            type="text"
            value={grNotes}
            onChange={(e) => setGrNotes(e.target.value)}
            placeholder="General inspection notes (optional)"
            className="w-full rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
          />

          <button
            type="submit"
            disabled={
              busy ||
              migrationPending ||
              !selectedPoId ||
              poItems.some((it) => {
                const outstanding = Math.max(
                  0,
                  it.quantity_ordered - it.quantity_received - it.quantity_damaged - it.quantity_rejected
                );
                const val = grInputs[it.id] ?? { rec: 0, dmg: 0 };
                return val.rec < 0 || val.dmg < 0 || val.rec + val.dmg > outstanding;
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0] disabled:opacity-50"
          >
            <PackageCheck className="h-3.5 w-3.5" /> Record Goods Receipt &amp; Inspection
          </button>
        </form>
      ) : null}

      {!loading && tab === "import" && isAdminOrOwner ? (
        <BulkImportPanel
          suppliers={suppliers}
          skus={scopedSkus}
          onImported={async () => {
            await Promise.all([loadAll(), refreshFromDb()]);
          }}
        />
      ) : null}
    </div>
  );
}
