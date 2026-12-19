"use client";

import { useCallback, useEffect, useState } from "react";
import {
  fetchSuppliers,
  fetchSupplierWarehouses,
  saveSupplierWarehouses,
  toggleSupplierStatus,
  upsertSupplier,
} from "@/lib/procurementService";
import type { Supplier, SupplierWarehouse, Warehouse } from "@/types/domain";
import { useToast } from "@/components/Toast";
import {
  AlertTriangle,
  CheckCircle2,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Truck,
  X,
} from "lucide-react";

interface Props {
  orgId: string;
  warehouses: Warehouse[];
}

export function SuppliersSettingsPanel({ orgId, warehouses }: Props) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [migration003Pending, setMigration003Pending] = useState(false);
  const [migration004Pending, setMigration004Pending] = useState(false);

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supWarehouses, setSupWarehouses] = useState<SupplierWarehouse[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [terms, setTerms] = useState("NET_30");
  const [notes, setNotes] = useState("");
  const [selectedWhIds, setSelectedWhIds] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const [sRes, swRes] = await Promise.all([
        fetchSuppliers(orgId),
        fetchSupplierWarehouses(orgId),
      ]);
      setMigration003Pending(sRes.migrationPending);
      setMigration004Pending(swRes.migration004Pending);
      setSuppliers(sRes.items);
      setSupWarehouses(swRes.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load suppliers");
    } finally {
      setLoading(false);
    }
  }, [orgId, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onSync = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadData();
      }, 250);
    };
    window.addEventListener("nocap:procurement-sync", onSync);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("nocap:procurement-sync", onSync);
    };
  }, [loadData]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setCode("");
    setContact("");
    setPhone("");
    setEmail("");
    setAddress("");
    setTerms("NET_30");
    setNotes("");
    setSelectedWhIds([]);
  };

  const startEdit = (sup: Supplier) => {
    setEditingId(sup.id);
    setName(sup.name);
    setCode(sup.code);
    setContact(sup.contact_person ?? "");
    setPhone(sup.phone ?? "");
    setEmail(sup.email ?? "");
    setAddress(sup.address ?? "");
    setTerms(sup.payment_terms ?? "NET_30");
    setNotes(sup.notes ?? "");
    const assigned = supWarehouses
      .filter((sw) => sw.supplier_id === sup.id)
      .map((sw) => sw.warehouse_id);
    setSelectedWhIds(assigned);
  };

  const toggleWarehouse = (whId: string) => {
    setSelectedWhIds((prev) =>
      prev.includes(whId) ? prev.filter((id) => id !== whId) : [...prev, whId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !code.trim()) {
      toast.error("Supplier name and code are required.");
      return;
    }
    setBusy(true);
    try {
      const saved = await upsertSupplier(orgId, {
        id: editingId ?? undefined,
        name,
        code,
        contact_person: contact,
        phone,
        email,
        address,
        payment_terms: terms,
        notes,
      });
      if (!migration004Pending) {
        await saveSupplierWarehouses(orgId, saved.id, selectedWhIds);
      }
      resetForm();
      await loadData();
      toast.success(
        editingId
          ? `Updated supplier ${saved.code} & warehouse assignments.`
          : `Added supplier ${saved.code} (${selectedWhIds.length} warehouse(s) assigned).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save supplier");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (sup: Supplier) => {
    const nextStatus = sup.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    setBusy(true);
    try {
      await toggleSupplierStatus(orgId, sup.id, nextStatus);
      await loadData();
      toast.success(`Supplier ${sup.code} is now ${nextStatus}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update supplier status");
    } finally {
      setBusy(false);
    }
  };

  const whMap = new Map(warehouses.map((w) => [w.id, w]));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2 border-b border-[#E6DEC8] pb-2.5">
        <div className="flex items-center gap-2 text-sm font-bold text-[#15392D]">
          <Truck className="h-4 w-4 text-[#1D4A35]" />
          <span>Suppliers &amp; Warehouse Assignments</span>
        </div>
        {editingId ? (
          <button
            type="button"
            onClick={resetForm}
            className="inline-flex items-center gap-1 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-1 text-[11px] font-medium text-[#5C7065]"
          >
            <X className="h-3 w-3" /> Cancel Edit
          </button>
        ) : null}
      </div>

      {migration003Pending || migration004Pending ? (
        <div className="flex items-start gap-2 rounded-xl border border-[#DFC99B] bg-[#F5E9CE] p-3 text-xs text-[#6B4A10]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            {migration003Pending
              ? "Apply migration 003 and 004 in Supabase SQL Editor to manage suppliers."
              : "Apply migration 004 (supabase/migrations/004_supplier_warehouses_and_inspection.sql) in Supabase SQL Editor to enable supplier-to-warehouse assignments."}
          </div>
        </div>
      ) : null}

      <form onSubmit={handleSave} className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
        <div className="font-bold text-[#15392D]">
          {editingId ? "Edit Supplier & Supplied Warehouses" : "Add Supplier & Assign Supplied Warehouses"}
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Supplier Name *"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Supplier Code (e.g. SUP-ABC) *"
            className="font-mono-num rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 uppercase"
          />
          <input
            type="text"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="Contact Person"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
          <input
            type="text"
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            placeholder="Payment Terms (NET_30)"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Address"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 sm:col-span-2"
          />
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes"
            className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[#15392D]">
            Supplied Warehouses (Managers only see suppliers assigned to their warehouse):
          </div>
          <div className="flex flex-wrap gap-2">
            {warehouses.map((w) => {
              const checked = selectedWhIds.includes(w.id);
              return (
                <label
                  key={w.id}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                    checked
                      ? "border-[#1D4A35] bg-[#E2EFE6] text-[#15392D]"
                      : "border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065]"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleWarehouse(w.id)}
                    className="h-3.5 w-3.5 accent-[#1D4A35]"
                  />
                  <span>
                    {w.code} — {w.name}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || migration003Pending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0] disabled:opacity-50"
        >
          {editingId ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {editingId ? "Update Supplier" : "Save Supplier"}
        </button>
      </form>

      {loading ? (
        <div className="h-28 animate-pulse rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]" />
      ) : suppliers.length === 0 ? (
        <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4 text-[#5C7065]">
          No suppliers configured yet.
        </div>
      ) : (
        <div className="space-y-2">
          {suppliers.map((sup) => {
            const assignedWhs = supWarehouses
              .filter((sw) => sw.supplier_id === sup.id)
              .map((sw) => whMap.get(sw.warehouse_id))
              .filter(Boolean) as Warehouse[];
            const isActive = sup.status === "ACTIVE";
            return (
              <div
                key={sup.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-bold text-[#15392D]">
                      {sup.code} — {sup.name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isActive ? "bg-[#E2EFE6] text-[#1D4A35]" : "bg-[#E6DEC8] text-[#5C7065]"
                      }`}
                    >
                      {sup.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#5C7065]">
                    {[sup.contact_person, sup.phone, sup.email, sup.payment_terms]
                      .filter(Boolean)
                      .join(" · ") || "No contact details"}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {assignedWhs.length === 0 ? (
                      <span className="text-[10px] text-[#8F611E]">
                        No warehouses assigned yet
                      </span>
                    ) : (
                      assignedWhs.map((w) => (
                        <span
                          key={w.id}
                          className="rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-0.5 text-[10px] font-medium text-[#15392D]"
                        >
                          {w.code} — {w.name}
                        </span>
                      ))
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => startEdit(sup)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 text-[11px] font-medium text-[#15392D] hover:bg-[#EEE5D4]"
                  >
                    <Pencil className="h-3 w-3" /> Edit
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleStatus(sup)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5 text-[11px] font-medium text-[#15392D] hover:bg-[#EEE5D4]"
                  >
                    {isActive ? (
                      <>
                        <PauseCircle className="h-3 w-3 text-[#C9331E]" /> Deactivate
                      </>
                    ) : (
                      <>
                        <PlayCircle className="h-3 w-3 text-[#1D4A35]" /> Activate
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
