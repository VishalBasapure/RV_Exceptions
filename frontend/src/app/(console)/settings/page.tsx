"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSupplyChain } from "@/components/Providers";
import { CITY_GEO_PRESETS, INDUSTRIES, INDUSTRY_SKU_TEMPLATES } from "@/lib/industryTemplates";
import type { IndustryType, Priority, SaaSRole, Warehouse } from "@/types/domain";
import { InfoEye } from "@/components/InfoEye";
import { PhoneInputField } from "@/components/PhoneInputField";
import { SuppliersSettingsPanel } from "@/components/SuppliersSettingsPanel";
import { useToast } from "@/components/Toast";
import {
  validateCodeIdentifier,
  validateEmail,
  validateNumberBounds,
  validatePhoneWithCountry,
} from "@/lib/validation";
import {
  Building2,
  Check,
  Copy,
  Link2,
  Package,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  Truck,
  UserCheck,
  Users,
  Warehouse as WarehouseIcon,
  X,
} from "lucide-react";

type SettingsSection =
  | "org"
  | "warehouses"
  | "suppliers"
  | "assignments"
  | "employees"
  | "skus"
  | "inventory"
  | "delivery";

const SECTIONS: { id: SettingsSection; label: string; icon: typeof Building2 }[] = [
  { id: "org", label: "1. Organization Profile", icon: Building2 },
  { id: "warehouses", label: "2. Warehouses", icon: WarehouseIcon },
  { id: "suppliers", label: "3. Suppliers & Warehouses", icon: Truck },
  { id: "assignments", label: "4. Manager Assignments", icon: UserCheck },
  { id: "employees", label: "5. Employee Invitations", icon: Users },
  { id: "skus", label: "6. SKU Catalogue", icon: Package },
  { id: "inventory", label: "7. Inventory Config", icon: ShieldCheck },
  { id: "delivery", label: "8. Delivery Config", icon: Truck },
];

export default function SettingsPage() {
  const router = useRouter();
  const {
    state,
    hydrated,
    updateOrganizationProfile,
    updateOrganizationSettings,
    upsertWarehouse,
    saveManagerAssignments,
    upsertSku,
    ensureTeamLoaded,
    updateOrgMemberName,
    setOrgMemberStatus,
    deleteOrgMember,
    updateInvitationName,
    deleteOrgInvitation,
  } = useSupplyChain();

  const role = state.saasContext?.membership?.role;
  const org = state.saasContext?.organization;
  const settings = state.saasContext?.settings;

  useEffect(() => {
    void ensureTeamLoaded();
  }, [ensureTeamLoaded]);

  useEffect(() => {
    if (hydrated && role && role !== "OWNER" && role !== "ADMIN") {
      router.replace(role === "INVENTORY_STAFF" ? "/inventory" : "/overview");
    }
  }, [hydrated, role, router]);

  const toast = useToast();
  const [section, setSection] = useState<SettingsSection>("org");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const clearErr = (k: string) => {
    setFieldErrors((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  // Section 1: Org Profile
  const [orgName, setOrgName] = useState(org?.name ?? "");
  const [orgIndustry, setOrgIndustry] = useState(org?.industry ?? "Logistics");
  const [orgEmail, setOrgEmail] = useState(org?.official_email ?? "");
  const [orgPhone, setOrgPhone] = useState(org?.contact_number ?? "");
  const [orgCity, setOrgCity] = useState(org?.city ?? "");
  const [orgTimezone, setOrgTimezone] = useState(org?.timezone ?? "Asia/Kolkata");

  useEffect(() => {
    if (org) {
      setOrgName(org.name);
      setOrgIndustry(org.industry);
      setOrgEmail(org.official_email ?? "");
      setOrgPhone(org.contact_number ?? "");
      setOrgCity(org.city ?? "");
      setOrgTimezone(org.timezone);
    }
  }, [org]);

  // Section 2: Add Warehouse
  const [whName, setWhName] = useState("");
  const [whCode, setWhCode] = useState("");
  const [whType, setWhType] = useState<Warehouse["warehouse_type"]>("BRANCH");
  const [whCity, setWhCity] = useState("Chennai");
  const [whLat, setWhLat] = useState(13.0827);
  const [whLng, setWhLng] = useState(80.2707);
  const [whCapacity, setWhCapacity] = useState(5000);
  const [whContactPerson, setWhContactPerson] = useState("");
  const [whContactPhone, setWhContactPhone] = useState("");

  // Section 3: Manager Assignments & granular permission draft map
  const MANAGER_PERM_KEYS: { key: string; label: string }[] = [
    { key: "can_manage_inventory", label: "Manage Inventory" },
    { key: "can_adjust_stock", label: "Adjust Stock" },
    { key: "can_transfer_stock", label: "Transfer Stock" },
    { key: "can_manage_products", label: "Manage Products/SKUs" },
    { key: "can_manage_suppliers", label: "Manage Suppliers" },
    { key: "can_create_po", label: "Create POs" },
    { key: "can_approve_po", label: "Approve POs" },
    { key: "can_manage_drivers", label: "Manage Drivers" },
    { key: "can_view_gps", label: "View GPS" },
    { key: "can_view_evidence", label: "View Photos" },
    { key: "can_manage_shipments", label: "Manage Shipments" },
    { key: "can_view_financials", label: "View Financials" },
    { key: "can_approve_ai", label: "Approve AI" },
    { key: "can_export_reports", label: "Export Reports" },
  ];
  const [assignmentDraft, setAssignmentDraft] = useState<Record<string, string[]>>({});
  const [permDraft, setPermDraft] = useState<Record<string, Record<string, boolean>>>({});
  useEffect(() => {
    const next: Record<string, string[]> = {};
    const nextPerms: Record<string, Record<string, boolean>> = {};
    for (const m of state.members) {
      if (m.role === "MANAGER" || m.role === "INVENTORY_STAFF") {
        const rows = state.warehouseManagers.filter((wm) => wm.manager_user_id === m.user_id);
        next[m.user_id] = rows.map((wm) => wm.warehouse_id);
        const first = rows[0] as unknown as Record<string, unknown> | undefined;
        const pObj: Record<string, boolean> = {};
        for (const k of MANAGER_PERM_KEYS) {
          pObj[k.key] = Boolean(first?.[k.key]);
        }
        nextPerms[m.user_id] = pObj;
      }
    }
    setAssignmentDraft(next);
    setPermDraft(nextPerms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.members, state.warehouseManagers]);

  // Section 4: Employee Invitations (link-only; admin assigns name) & Unified Roster actions
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<"ADMIN" | "MANAGER" | "INVENTORY_STAFF" | "DRIVER">("MANAGER");
  const [invWhIds, setInvWhIds] = useState<string[]>([]);
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editingKind, setEditingKind] = useState<"member" | "invite" | null>(null);
  const [editingNameDraft, setEditingNameDraft] = useState("");

  // Section 5: SKU Catalogue
  const [skuCode, setSkuCode] = useState("");
  const [skuName, setSkuName] = useState("");
  const [skuCategory, setSkuCategory] = useState("General");
  const [skuUnit, setSkuUnit] = useState("Case");
  const [skuWeight, setSkuWeight] = useState(10);

  // Section 7: Delivery Settings
  const [defaultPriority, setDefaultPriority] = useState<Priority>(settings?.default_priority ?? "STANDARD");
  const [driverMode, setDriverMode] = useState<"AUTO" | "MANUAL">(settings?.driver_assignment_mode ?? "AUTO");
  const [trackingSec, setTrackingSec] = useState(settings?.tracking_interval_seconds ?? 30);
  const [enablePod, setEnablePod] = useState(settings?.enable_proof_of_delivery ?? true);

  if (role && role !== "OWNER" && role !== "ADMIN") {
    return null;
  }

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!orgName.trim() || orgName.trim().length < 2) {
      errs.orgName = "Organization name must be at least 2 characters.";
    }
    const emailErr = validateEmail(orgEmail, { required: false, label: "Official Email" });
    if (emailErr) errs.orgEmail = emailErr;
    const phoneErr = validatePhoneWithCountry(orgPhone, { required: false, label: "Contact Phone" });
    if (phoneErr) errs.orgPhone = phoneErr;
    if (!orgTimezone.trim()) errs.orgTimezone = "Timezone is required.";

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    if (!window.confirm("Save changes to your Organization Profile?")) return;
    setBusy(true);
    try {
      await updateOrganizationProfile({
        name: orgName.trim(),
        industry: orgIndustry,
        official_email: orgEmail.trim(),
        contact_number: orgPhone.trim(),
        city: orgCity.trim(),
        timezone: orgTimezone.trim(),
      });
      toast.success("Organization profile updated & audited.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!whName.trim() || whName.trim().length < 2) {
      errs.whName = "Warehouse name must be at least 2 characters.";
    }
    const code = whCode.trim().toUpperCase();
    const codeErr = validateCodeIdentifier(code, { required: true, label: "Warehouse Code", min: 2, max: 12 });
    if (codeErr) {
      errs.whCode = codeErr;
    } else if (state.warehouses.some((w) => w.code.toUpperCase() === code)) {
      errs.whCode = `Warehouse code "${code}" already exists in this organization.`;
    }
    const capErr = validateNumberBounds(whCapacity, 50, 1000000, "Capacity (cases)");
    if (capErr) errs.whCapacity = capErr;
    const phoneErr = validatePhoneWithCountry(whContactPhone, { required: false, label: "Contact Phone" });
    if (phoneErr) errs.whContactPhone = phoneErr;

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setBusy(true);
    try {
      const saved = await upsertWarehouse({
        name: whName.trim(),
        code,
        warehouse_type: whType,
        city: whCity,
        lat: whLat,
        lng: whLng,
        contact_person: whContactPerson.trim() || undefined,
        contact_number: whContactPhone.trim() || undefined,
        capacity_cases: whCapacity,
        status: "ACTIVE",
      });
      setWhName("");
      setWhCode("");
      setWhContactPerson("");
      setWhContactPhone("");
      toast.success(`Warehouse ${saved.code} — ${saved.name} added.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create warehouse");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWarehouseStatus = async (w: Warehouse) => {
    const nextStatus = w.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    const actionLabel = nextStatus === "INACTIVE" ? "deactivate" : "reactivate";
    if (!window.confirm(`Confirm ${actionLabel} warehouse ${w.code} (${w.name})? Historical records stay preserved.`)) {
      return;
    }
    setBusy(true);
    try {
      await upsertWarehouse({
        id: w.id,
        name: w.name,
        code: w.code,
        warehouse_type: w.warehouse_type,
        city: w.city ?? undefined,
        state: w.state ?? undefined,
        country: w.country,
        address: w.address ?? undefined,
        lat: w.lat,
        lng: w.lng,
        capacity_cases: w.capacity_cases,
        status: nextStatus,
      });
      toast.success(`Warehouse ${w.code} marked ${nextStatus}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAssignments = async (managerUserId: string) => {
    const selectedIds = assignmentDraft[managerUserId] ?? [];
    const selectedPerms = permDraft[managerUserId] ?? {};
    if (
      selectedIds.length === 0 &&
      !window.confirm("This member will have access to 0 warehouses until reassigned. Continue?")
    ) {
      return;
    }
    setBusy(true);
    try {
      await saveManagerAssignments(managerUserId, selectedIds, selectedPerms);
      toast.success("Warehouse manager assignments & permissions updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save assignments");
    } finally {
      setBusy(false);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!invName.trim() || invName.trim().length < 2) {
      errs.invName = "Employee full name must be at least 2 characters.";
    }
    if (invRole !== "DRIVER" && invRole !== "ADMIN" && invWhIds.length === 0) {
      errs.invWhIds = `Select at least one assigned warehouse for ${invRole}.`;
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setBusy(true);
    setGeneratedLink(null);
    try {
      const res = await fetch("/api/invitations/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invited_name: invName.trim(),
          assigned_role: invRole,
          assigned_warehouse_ids: invRole === "DRIVER" || invRole === "ADMIN" ? [] : invWhIds,
          organization_name: org?.name ?? "No Cap Delivery",
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        inviteUrl?: string;
      };
      if (!res.ok) throw new Error(payload.error ?? "Failed to create invitation");
      setGeneratedLink(payload.inviteUrl ?? null);
      setInvName("");
      setInvWhIds([]);
      await ensureTeamLoaded(true);
      toast.success("Single-use invitation link generated. Share it directly with the employee.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Invitation failed");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEditedName = async () => {
    if (!editingRowId || !editingKind) return;
    const trimmed = editingNameDraft.trim();
    if (trimmed.length < 2) {
      toast.error("Name must be at least 2 characters.");
      return;
    }
    setBusy(true);
    try {
      if (editingKind === "member") {
        await updateOrgMemberName(editingRowId, trimmed);
      } else {
        await updateInvitationName(editingRowId, trimmed);
      }
      setEditingRowId(null);
      setEditingKind(null);
      setEditingNameDraft("");
      toast.success("Employee name updated.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update name");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleMemberStatus = async (memberId: string, name: string, current: string) => {
    const next = current === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
    const verb = next === "SUSPENDED" ? "suspend" : "reactivate";
    if (!window.confirm(`Confirm ${verb} account for ${name}?`)) return;
    setBusy(true);
    try {
      await setOrgMemberStatus(memberId, next);
      toast.success(`${name} marked ${next}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Status update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMember = async (memberId: string, name: string) => {
    if (
      !window.confirm(
        `Permanently remove ${name}? This clears their membership, warehouse assignments, and activity records from this organization database.`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await deleteOrgMember(memberId);
      toast.success(`${name} and related org records removed.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteInvite = async (invitationId: string, name: string) => {
    if (!window.confirm(`Delete invitation link for ${name}? The link will immediately stop working.`)) {
      return;
    }
    setBusy(true);
    try {
      await deleteOrgInvitation(invitationId);
      toast.success(`Invitation for ${name} deleted.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSku = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const code = skuCode.trim().toUpperCase();
    const codeErr = validateCodeIdentifier(code, { required: true, label: "SKU Code", min: 2, max: 20 });
    if (codeErr) errs.skuCode = codeErr;
    else if (state.skus.some((s) => s.sku_code.toUpperCase() === code)) {
      errs.skuCode = `SKU code "${code}" already exists.`;
    }
    if (!skuName.trim() || skuName.trim().length < 2) {
      errs.skuName = "SKU name must be at least 2 characters.";
    }
    const weightErr = validateNumberBounds(skuWeight, 0.1, 5000, "Case weight (kg)");
    if (weightErr) errs.skuWeight = weightErr;

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0]);
      return;
    }

    setBusy(true);
    try {
      const saved = await upsertSku({
        sku_code: code,
        name: skuName.trim(),
        category: skuCategory.trim() || "General",
        unit: skuUnit.trim() || "Unit",
        case_weight_kg: skuWeight,
      });
      setSkuCode("");
      setSkuName("");
      toast.success(`SKU ${(saved as { sku_code: string }).sku_code} saved.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save SKU");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    const trackErr = validateNumberBounds(trackingSec, 5, 300, "Tracking interval (seconds)");
    if (trackErr) {
      setFieldErrors({ trackingSec: trackErr });
      toast.error(trackErr);
      return;
    }
    setBusy(true);
    try {
      await updateOrganizationSettings({
        default_priority: defaultPriority,
        driver_assignment_mode: driverMode,
        tracking_interval_seconds: trackingSec,
        enable_proof_of_delivery: enablePod,
      });
      toast.success("Delivery configuration saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save delivery settings");
    } finally {
      setBusy(false);
    }
  };

  const managersAndStaff = state.members.filter(
    (m) => m.role === "MANAGER" || m.role === "INVENTORY_STAFF"
  );

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
          <span>ORGANIZATION SETTINGS · OWNER ONLY</span>
          <span className="h-px w-10 bg-[#C9BCA5]" />
        </div>
        <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">
          No Cap Delivery Administration
        </h1>
        <p className="text-xs text-[#5C7065]">
          Manage organization profile, multi-warehouse assignments, team invitations, SKUs, and operational workflows without repeating onboarding.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* Settings Sidebar */}
        <aside className="space-y-1 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-2.5 lg:sticky lg:top-4 lg:col-span-3">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setSection(s.id);
                setFieldErrors({});
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                section === s.id
                  ? "bg-[#1D4A35] font-semibold text-[#FAF7F0]"
                  : "text-[#15392D] hover:bg-[#EEE5D4]"
              }`}
            >
              <s.icon className="h-3.5 w-3.5 shrink-0" />
              <span>{s.label}</span>
            </button>
          ))}
        </aside>

        {/* Section Content */}
        <section className="rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-5 text-xs lg:col-span-9">
          {section === "org" ? (
            <form onSubmit={handleSaveOrg} noValidate className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <SettingsIcon className="h-4 w-4 text-[#1D4A35]" />
                <span>Organization Profile</span>
                <InfoEye
                  title="Organization Profile"
                  description="Tenant metadata used across audit trails and workspace branding. Every change is saved to activity_logs."
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-semibold text-[#15392D]">Organization Name *</span>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => {
                      setOrgName(e.target.value);
                      clearErr("orgName");
                    }}
                    className={`w-full rounded-lg border bg-[#EEE5D4] px-3 py-2 ${
                      fieldErrors.orgName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.orgName ? (
                    <span className="block text-[11px] text-[#C9331E]">{fieldErrors.orgName}</span>
                  ) : null}
                </label>
                <label className="space-y-1">
                  <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                    Industry
                    <InfoEye title="Industry" description="Determines default SKU catalogue presets in section 5." />
                  </span>
                  <select
                    value={orgIndustry}
                    onChange={(e) => setOrgIndustry(e.target.value)}
                    className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
                  >
                    {INDUSTRIES.map((i) => (
                      <option key={i} value={i}>
                        {i}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#5C7065]">Official Email</span>
                  <input
                    type="email"
                    value={orgEmail}
                    onChange={(e) => {
                      setOrgEmail(e.target.value);
                      clearErr("orgEmail");
                    }}
                    className={`w-full rounded-lg border bg-[#EEE5D4] px-3 py-2 ${
                      fieldErrors.orgEmail ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.orgEmail ? (
                    <span className="block text-[11px] text-[#C9331E]">{fieldErrors.orgEmail}</span>
                  ) : null}
                </label>

                <PhoneInputField
                  label="Contact Phone"
                  value={orgPhone}
                  onChange={(val) => {
                    setOrgPhone(val);
                    clearErr("orgPhone");
                  }}
                  error={fieldErrors.orgPhone}
                  helpText="Country dial code + local contact digits."
                />

                <label className="space-y-1">
                  <span className="font-medium text-[#5C7065]">City</span>
                  <input
                    type="text"
                    value={orgCity}
                    onChange={(e) => setOrgCity(e.target.value)}
                    className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
                  />
                </label>
                <label className="space-y-1">
                  <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                    Timezone *
                    <InfoEye title="Timezone" description="Timezone used for SLA alerts and audit timestamps (e.g. Asia/Kolkata)." />
                  </span>
                  <input
                    type="text"
                    value={orgTimezone}
                    onChange={(e) => {
                      setOrgTimezone(e.target.value);
                      clearErr("orgTimezone");
                    }}
                    className={`w-full rounded-lg border bg-[#EEE5D4] px-3 py-2 ${
                      fieldErrors.orgTimezone ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.orgTimezone ? (
                    <span className="block text-[11px] text-[#C9331E]">{fieldErrors.orgTimezone}</span>
                  ) : null}
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0] hover:bg-[#15392D]"
              >
                Save Organization Profile
              </button>
            </form>
          ) : null}

          {section === "warehouses" ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <span>Organization Warehouses ({state.warehouses.length})</span>
                <InfoEye
                  title="Warehouse Lifecycle"
                  description="Deactivating a warehouse hides it from active dispatches while keeping all past shipments and audit logs intact."
                />
              </div>

              <form onSubmit={handleCreateWarehouse} noValidate className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3.5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={whName}
                      onChange={(e) => {
                        setWhName(e.target.value);
                        clearErr("whName");
                      }}
                      placeholder="New Warehouse Name *"
                      className={`w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                        fieldErrors.whName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                      }`}
                    />
                    {fieldErrors.whName ? (
                      <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.whName}</span>
                    ) : null}
                  </div>
                  <div>
                    <input
                      type="text"
                      value={whCode}
                      onChange={(e) => {
                        setWhCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""));
                        clearErr("whCode");
                      }}
                      placeholder="Code (e.g. MAA) *"
                      className={`font-mono-num w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 uppercase ${
                        fieldErrors.whCode ? "border-[#F2462E]" : "border-[#DCD0BA]"
                      }`}
                    />
                    {fieldErrors.whCode ? (
                      <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.whCode}</span>
                    ) : null}
                  </div>
                  <select
                    value={whType}
                    onChange={(e) => setWhType(e.target.value as Warehouse["warehouse_type"])}
                    className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2"
                  >
                    <option value="WAREHOUSE">WAREHOUSE</option>
                    <option value="HUB">HUB</option>
                    <option value="BRANCH">BRANCH</option>
                    <option value="FULFILLMENT_CENTER">FULFILLMENT_CENTER</option>
                  </select>
                  <select
                    value={whCity}
                    onChange={(e) => {
                      const p = CITY_GEO_PRESETS.find((c) => c.city === e.target.value);
                      setWhCity(e.target.value);
                      if (p) {
                        setWhLat(p.lat);
                        setWhLng(p.lng);
                      }
                    }}
                    className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2"
                  >
                    {CITY_GEO_PRESETS.map((c) => (
                      <option key={c.city} value={c.city}>
                        {c.city}
                      </option>
                    ))}
                  </select>
                  <div>
                    <input
                      type="number"
                      min={50}
                      max={1000000}
                      value={whCapacity}
                      onChange={(e) => {
                        setWhCapacity(Number(e.target.value));
                        clearErr("whCapacity");
                      }}
                      placeholder="Capacity *"
                      className={`font-mono-num w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                        fieldErrors.whCapacity ? "border-[#F2462E]" : "border-[#DCD0BA]"
                      }`}
                    />
                    {fieldErrors.whCapacity ? (
                      <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.whCapacity}</span>
                    ) : null}
                  </div>
                  <input
                    type="text"
                    value={whContactPerson}
                    onChange={(e) => setWhContactPerson(e.target.value)}
                    placeholder="Contact Person (optional)"
                    className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2 sm:col-span-2"
                  />
                </div>

                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <PhoneInputField
                      label="Warehouse Phone (optional)"
                      value={whContactPhone}
                      inputClassName="bg-[#FAF7F0]"
                      onChange={(val) => {
                        setWhContactPhone(val);
                        clearErr("whContactPhone");
                      }}
                      error={fieldErrors.whContactPhone}
                      helpText="Warehouse gate / desk contact number with country dial code."
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-[38px] items-center justify-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-2 font-semibold text-[#FAF7F0]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Warehouse
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {state.warehouses.map((w) => (
                  <div
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3"
                  >
                    <div>
                      <div className="font-semibold text-[#15392D]">
                        <span className="font-mono-num">{w.code}</span> — {w.name}
                      </div>
                      <div className="text-[11px] text-[#5C7065]">
                        {w.warehouse_type} · {w.city ?? "Configured"} · Capacity {w.capacity_cases} ·{" "}
                        {w.contact_number ? `${w.contact_number} · ` : ""}
                        <strong>{w.status}</strong>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleWarehouseStatus(w)}
                      className={`rounded-lg border px-3 py-1 font-semibold ${
                        w.status === "ACTIVE"
                          ? "border-[#F3C0B8] bg-[#FBEAE6] text-[#C9331E]"
                          : "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
                      }`}
                    >
                      {w.status === "ACTIVE" ? "Deactivate" : "Reactivate"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {section === "assignments" ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <span>Manager & Inventory Staff Warehouse Assignments</span>
                <InfoEye
                  title="Many-to-Many Access Scope"
                  description="Managers can oversee multiple warehouses and one warehouse can have multiple managers. Unassigned warehouses are blocked by Postgres RLS."
                />
              </div>
              {managersAndStaff.length === 0 ? (
                <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-6 text-center text-[#5C7065]">
                  No managers or inventory staff have joined yet. Open <strong>4. Employee Invitations</strong> to invite them via Google Sign-In.
                </div>
              ) : (
                <div className="space-y-3">
                  {managersAndStaff.map((m) => {
                    const selected = assignmentDraft[m.user_id] ?? [];
                    return (
                      <div
                        key={m.id}
                        className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-[#15392D]">
                              {m.display_name || m.profile?.full_name || m.user_id}{" "}
                              {m.profile?.email ? (
                                <span className="font-mono-num text-[#5C7065]">· {m.profile.email}</span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[#5C7065]">Role: {m.role}</div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveAssignments(m.user_id)}
                            className="rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0] hover:bg-[#15392D]"
                          >
                            Save Assignments
                          </button>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {state.warehouses.map((w) => {
                            const checked = selected.includes(w.id);
                            return (
                              <button
                                key={w.id}
                                type="button"
                                onClick={() =>
                                  setAssignmentDraft((prev) => ({
                                    ...prev,
                                    [m.user_id]: checked
                                      ? selected.filter((id) => id !== w.id)
                                      : [...selected, w.id],
                                  }))
                                }
                                className={`rounded-lg border px-2.5 py-1 font-medium ${
                                  checked
                                    ? "border-[#1D4A35] bg-[#DFE8D3] text-[#1D4A35]"
                                    : "border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065]"
                                }`}
                              >
                                {w.code} — {w.name}
                              </button>
                            );
                          })}
                        </div>
                        {m.role === "MANAGER" ? (
                          <div className="mt-3 border-t border-[#E6DEC8] pt-3">
                            <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                              Granular Manager Permissions (Scoped to Assigned Warehouses)
                            </div>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                              {MANAGER_PERM_KEYS.map((pk) => {
                                const enabled = Boolean(permDraft[m.user_id]?.[pk.key]);
                                return (
                                  <label
                                    key={pk.key}
                                    className="flex cursor-pointer items-center gap-1.5 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[11px] text-[#15392D]"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={enabled}
                                      onChange={(e) =>
                                        setPermDraft((prev) => ({
                                          ...prev,
                                          [m.user_id]: {
                                            ...(prev[m.user_id] ?? {}),
                                            [pk.key]: e.target.checked,
                                          },
                                        }))
                                      }
                                      className="accent-[#1D4A35]"
                                    />
                                    <span>{pk.label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {section === "employees" ? (
            <div className="space-y-5">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <span>Invite Employees & Drivers</span>
                <InfoEye
                  title="Single-Use Link Invitation"
                  description="Admin enters the employee's display name and role, then shares the generated cryptographic link. Their display name stays locked to what you configure here (only Owner uses Google profile name)."
                />
              </div>

              <form onSubmit={handleSendInvite} noValidate className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#5C7065]">
                      Employee Display Name *
                    </label>
                    <input
                      type="text"
                      value={invName}
                      onChange={(e) => {
                        setInvName(e.target.value);
                        clearErr("invName");
                      }}
                      placeholder="e.g. Rahul Sharma"
                      className={`w-full rounded-lg border bg-[#FAF7F0] px-3 py-2 ${
                        fieldErrors.invName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                      }`}
                    />
                    {fieldErrors.invName ? (
                      <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.invName}</span>
                    ) : null}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#5C7065]">
                      Role *
                    </label>
                    <select
                      value={invRole}
                      onChange={(e) => {
                        setInvRole(e.target.value as "ADMIN" | "MANAGER" | "INVENTORY_STAFF" | "DRIVER");
                        clearErr("invWhIds");
                      }}
                      className="w-full rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-3 py-2"
                    >
                      <option value="ADMIN">ADMIN (Org-wide Operations)</option>
                      <option value="MANAGER">MANAGER (Multi-warehouse)</option>
                      <option value="INVENTORY_STAFF">INVENTORY_STAFF (SKU & Stock)</option>
                      <option value="DRIVER">DRIVER (Mobile Delivery App)</option>
                    </select>
                  </div>
                </div>

                {invRole !== "DRIVER" && invRole !== "ADMIN" ? (
                  <div>
                    <div className="mb-1.5 flex items-center gap-1.5 font-medium text-[#5C7065]">
                      <span>Assign Authorized Warehouses *:</span>
                      <InfoEye
                        title="Assigned Warehouses"
                        description="Required for Managers and Inventory Staff so they only access inventory and deliveries in these facilities."
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {state.warehouses.map((w) => {
                        const checked = invWhIds.includes(w.id);
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              setInvWhIds((prev) =>
                                checked ? prev.filter((id) => id !== w.id) : [...prev, w.id]
                              );
                              clearErr("invWhIds");
                            }}
                            className={`rounded-lg border px-2.5 py-1 font-medium ${
                              checked
                                ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                                : "border-[#DCD0BA] bg-[#FAF7F0] text-[#5C7065]"
                            }`}
                          >
                            {w.code} — {w.name}
                          </button>
                        );
                      })}
                    </div>
                    {fieldErrors.invWhIds ? (
                      <span className="mt-1 block text-[11px] text-[#C9331E]">{fieldErrors.invWhIds}</span>
                    ) : null}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0]"
                >
                  <Link2 className="h-3.5 w-3.5" /> Generate Invitation Link
                </button>
              </form>

              {generatedLink ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C5D4B4] bg-[#DFE8D3] p-3">
                  <div className="min-w-0 flex-1 truncate font-mono-num text-[11px] text-[#15392D]">
                    {generatedLink}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedLink);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0]"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? "Copied" : "Copy Link"}
                  </button>
                </div>
              ) : null}

              {(() => {
                const memberUserIds = new Set(state.members.map((m) => m.user_id));
                const pendingOrOtherInvites = state.invitations.filter(
                  (inv) => !(inv.status === "ACCEPTED" && inv.accepted_by && memberUserIds.has(inv.accepted_by))
                );
                const whCodeMap = new Map(state.warehouses.map((w) => [w.id, w.code]));
                const totalEntries = state.members.length + pendingOrOtherInvites.length;

                return (
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="font-semibold text-[#15392D]">
                        Unified Team & Invitations ({totalEntries})
                      </span>
                      <span className="text-[11px] text-[#5C7065]">
                        Live status sync · Single row per employee
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#DCD0BA] bg-[#FAF7F0]">
                      <table className="w-full min-w-[680px] text-left text-xs">
                        <thead className="border-b border-[#DCD0BA] bg-[#F7F2E8] text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                          <tr>
                            <th className="px-3 py-2.5">Employee</th>
                            <th className="px-3 py-2.5">Role</th>
                            <th className="px-3 py-2.5">Warehouses</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6DEC8]">
                          {state.members.map((m) => {
                            const isOwnerRow = m.role === "OWNER";
                            const displayName = isOwnerRow
                              ? m.profile?.full_name || m.display_name || "Owner"
                              : m.display_name || m.profile?.full_name || "Team Member";
                            const assignedCodes =
                              isOwnerRow
                                ? "All Warehouses"
                                : m.role === "DRIVER"
                                  ? "Delivery Routes"
                                  : state.warehouseManagers
                                      .filter((wm) => wm.manager_user_id === m.user_id)
                                      .map((wm) => whCodeMap.get(wm.warehouse_id) ?? "WH")
                                      .join(", ") || "Unassigned";
                            const isEditing = editingRowId === m.id && editingKind === "member";
                            const statusCls =
                              m.status === "ACTIVE"
                                ? "bg-[#DFE8D3] text-[#1D4A35]"
                                : m.status === "SUSPENDED"
                                  ? "bg-[#FBEAE6] text-[#C9331E]"
                                  : "bg-[#EEE5D4] text-[#5C7065]";

                            return (
                              <tr key={`mem-${m.id}`} className="bg-[#FAF7F0]">
                                <td className="px-3 py-2.5">
                                  {isEditing ? (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={editingNameDraft}
                                        onChange={(e) => setEditingNameDraft(e.target.value)}
                                        className="w-44 rounded border border-[#1D4A35] bg-white px-2 py-1 text-xs font-medium text-[#15392D]"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleSaveEditedName()}
                                        className="rounded bg-[#1D4A35] p-1 text-[#FAF7F0]"
                                        title="Save Name"
                                      >
                                        <Check className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingRowId(null);
                                          setEditingKind(null);
                                        }}
                                        className="rounded border border-[#DCD0BA] bg-[#EEE5D4] p-1 text-[#5C7065]"
                                        title="Cancel"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div>
                                      <div className="font-semibold text-[#15392D]">{displayName}</div>
                                      <div className="text-[11px] text-[#5C7065]">
                                        {m.profile?.email || "Signed in via Google"}
                                      </div>
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="rounded-md border border-[#DCD0BA] bg-[#F7F2E8] px-2 py-0.5 text-[10px] font-semibold text-[#15392D]">
                                    {m.role as SaaSRole}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono-num text-[11px] text-[#5C7065]">
                                  {assignedCodes}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${statusCls}`}>
                                    {m.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {isOwnerRow ? (
                                    <span className="text-[10px] text-[#6E7E74]">Org Owner</span>
                                  ) : (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => {
                                          setEditingRowId(m.id);
                                          setEditingKind("member");
                                          setEditingNameDraft(displayName);
                                        }}
                                        className="inline-flex items-center gap-1 rounded border border-[#DCD0BA] bg-[#F7F2E8] px-2 py-1 text-[10px] font-medium text-[#15392D] hover:bg-[#EEE5D4]"
                                        title="Edit Name"
                                      >
                                        <Pencil className="h-3 w-3" /> Edit
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleToggleMemberStatus(m.id, displayName, m.status)}
                                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-medium ${
                                          m.status === "SUSPENDED"
                                            ? "border-[#C5D4B4] bg-[#DFE8D3] text-[#1D4A35]"
                                            : "border-[#E3C08D] bg-[#FBF2E1] text-[#8F611E]"
                                        }`}
                                        title={m.status === "SUSPENDED" ? "Reactivate Account" : "Suspend Account"}
                                      >
                                        {m.status === "SUSPENDED" ? (
                                          <>
                                            <PlayCircle className="h-3 w-3" /> Activate
                                          </>
                                        ) : (
                                          <>
                                            <PauseCircle className="h-3 w-3" /> Suspend
                                          </>
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleDeleteMember(m.id, displayName)}
                                        className="inline-flex items-center gap-1 rounded border border-[#F3C0B8] bg-[#FBEAE6] px-2 py-1 text-[10px] font-semibold text-[#C9331E] hover:bg-[#F5D6D0]"
                                        title="Permanently Delete Employee Data"
                                      >
                                        <Trash2 className="h-3 w-3" /> Delete
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}

                          {pendingOrOtherInvites.map((inv) => {
                            const invDisplayName = inv.invited_name || inv.invited_email || "Invited Employee";
                            const whSummary =
                              inv.assigned_role === "DRIVER"
                                ? "Delivery Routes"
                                : inv.assigned_warehouse_ids
                                    .map((wid) => whCodeMap.get(wid) ?? "WH")
                                    .join(", ") || `${inv.assigned_warehouse_ids.length} assigned`;
                            const isEditing = editingRowId === inv.id && editingKind === "invite";
                            const statusCls =
                              inv.status === "PENDING"
                                ? "bg-[#FBF2E1] text-[#8F611E]"
                                : "bg-[#EEE5D4] text-[#5C7065]";

                            return (
                              <tr key={`inv-${inv.id}`} className="bg-[#FDFBF7]">
                                <td className="px-3 py-2.5">
                                  {isEditing ? (
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        value={editingNameDraft}
                                        onChange={(e) => setEditingNameDraft(e.target.value)}
                                        className="w-44 rounded border border-[#1D4A35] bg-white px-2 py-1 text-xs font-medium text-[#15392D]"
                                      />
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleSaveEditedName()}
                                        className="rounded bg-[#1D4A35] p-1 text-[#FAF7F0]"
                                        title="Save Name"
                                      >
                                        <Check className="h-3.5 w-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingRowId(null);
                                          setEditingKind(null);
                                        }}
                                        className="rounded border border-[#DCD0BA] bg-[#EEE5D4] p-1 text-[#5C7065]"
                                        title="Cancel"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div>
                                      <div className="font-semibold text-[#15392D]">{invDisplayName}</div>
                                      <div className="text-[11px] text-[#5C7065]">
                                        {inv.invited_email ? inv.invited_email : "Invite link sent · awaiting Google login"}
                                      </div>
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="rounded-md border border-[#DCD0BA] bg-[#F7F2E8] px-2 py-0.5 text-[10px] font-semibold text-[#15392D]">
                                    {inv.assigned_role}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono-num text-[11px] text-[#5C7065]">
                                  {whSummary}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${statusCls}`}>
                                    {inv.status}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setEditingRowId(inv.id);
                                        setEditingKind("invite");
                                        setEditingNameDraft(invDisplayName);
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-[#DCD0BA] bg-[#F7F2E8] px-2 py-1 text-[10px] font-medium text-[#15392D] hover:bg-[#EEE5D4]"
                                      title="Edit Name"
                                    >
                                      <Pencil className="h-3 w-3" /> Edit
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleDeleteInvite(inv.id, invDisplayName)}
                                      className="inline-flex items-center gap-1 rounded border border-[#F3C0B8] bg-[#FBEAE6] px-2 py-1 text-[10px] font-semibold text-[#C9331E] hover:bg-[#F5D6D0]"
                                      title="Delete Invitation"
                                    >
                                      <Trash2 className="h-3 w-3" /> Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : null}

          {section === "skus" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DEC8] pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#15392D]">SKU Catalogue ({state.skus.length})</span>
                  <InfoEye
                    title="Organization SKU Master"
                    description="Defines products available for warehouse allocation and shipment dispatch."
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const presets = INDUSTRY_SKU_TEMPLATES[(org?.industry as IndustryType) ?? "Other"] ?? [];
                    for (const p of presets) {
                      await upsertSku({ ...p });
                    }
                    toast.success(`Loaded ${org?.industry} SKU presets.`);
                  }}
                  className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-1.5 font-semibold text-[#15392D]"
                >
                  Load {org?.industry ?? "Industry"} Templates
                </button>
              </div>

              <form onSubmit={handleCreateSku} noValidate className="grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3 sm:grid-cols-6">
                <div>
                  <input
                    type="text"
                    value={skuCode}
                    onChange={(e) => {
                      setSkuCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""));
                      clearErr("skuCode");
                    }}
                    placeholder="SKU Code *"
                    className={`font-mono-num w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 uppercase ${
                      fieldErrors.skuCode ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.skuCode ? (
                    <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.skuCode}</span>
                  ) : null}
                </div>
                <div className="sm:col-span-2">
                  <input
                    type="text"
                    value={skuName}
                    onChange={(e) => {
                      setSkuName(e.target.value);
                      clearErr("skuName");
                    }}
                    placeholder="SKU Name *"
                    className={`w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                      fieldErrors.skuName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.skuName ? (
                    <span className="mt-0.5 block text-[10px] text-[#C9331E]">{fieldErrors.skuName}</span>
                  ) : null}
                </div>
                <input
                  type="text"
                  value={skuCategory}
                  onChange={(e) => setSkuCategory(e.target.value)}
                  placeholder="Category"
                  className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2"
                />
                <input
                  type="number"
                  step="0.5"
                  min={0.1}
                  value={skuWeight}
                  onChange={(e) => {
                    setSkuWeight(Number(e.target.value));
                    clearErr("skuWeight");
                  }}
                  placeholder="kg/unit"
                  className={`font-mono-num rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                    fieldErrors.skuWeight ? "border-[#F2462E]" : "border-[#DCD0BA]"
                  }`}
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-[#1D4A35] px-3 py-2 font-semibold text-[#FAF7F0]"
                >
                  Add SKU
                </button>
              </form>

              <div className="divide-y divide-[#DCD0BA]/70 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]">
                {state.skus.map((s) => (
                  <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                    <div>
                      <span className="font-mono-num font-bold text-[#15392D]">{s.sku_code}</span>
                      <span className="ml-2 font-medium text-[#15392D]">{s.name}</span>
                      <span className="ml-2 text-[#5C7065]">
                        {s.category} · {s.unit} ({s.case_weight_kg} kg)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void upsertSku({
                          id: s.id,
                          sku_code: s.sku_code,
                          name: s.name,
                          category: s.category,
                          unit: s.unit,
                          case_weight_kg: s.case_weight_kg,
                          active: !s.active,
                        })
                      }
                      className="rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1 text-[11px] font-semibold"
                    >
                      {s.active ? "Active" : "Inactive"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {section === "inventory" ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <span>Warehouse-Wise Inventory Allocations ({state.inventory.length})</span>
                <InfoEye
                  title="Per-Warehouse Stock Rules"
                  description="Each SKU maintains isolated shelf stock, Reorder Point (ROP), and Target Capacity per facility."
                />
              </div>
              <p className="text-[#5C7065]">
                Stock levels are tracked per individual warehouse. Add or edit quantities anytime on the Inventory & Shortage Predictor page.
              </p>
              <div className="divide-y divide-[#DCD0BA] rounded-xl border border-[#DCD0BA] bg-[#F7F2E8]">
                {state.inventory.map((item) => (
                  <div key={item.id} className="flex items-center justify-between px-3.5 py-2.5">
                    <div>
                      <strong className="font-mono-num text-[#15392D]">{item.location_code}</strong> ·{" "}
                      <span className="font-mono-num">{item.product_sku}</span>
                    </div>
                    <div className="font-mono-num text-[#5C7065]">
                      {item.on_hand_cases} on hand · ROP {item.reorder_point_cases} · Target {item.target_stock_cases}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {section === "delivery" ? (
            <form onSubmit={handleSaveDelivery} noValidate className="space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E6DEC8] pb-2.5 text-sm font-bold text-[#15392D]">
                <span>Delivery Configuration</span>
                <InfoEye
                  title="Organization Delivery Defaults"
                  description="Controls default dispatch urgency, fleet assignment, driver GPS frequency, and POD requirements."
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-medium text-[#5C7065]">Default Priority</span>
                  <select
                    value={defaultPriority}
                    onChange={(e) => setDefaultPriority(e.target.value as Priority)}
                    className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
                  >
                    <option value="STANDARD">STANDARD</option>
                    <option value="RUSH">RUSH</option>
                    <option value="CRITICAL">CRITICAL</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                    Driver Assignment Mode
                    <InfoEye title="Driver Mode" description="AUTO assigns trucks automatically; MANUAL requires selecting a driver per dispatch." />
                  </span>
                  <select
                    value={driverMode}
                    onChange={(e) => setDriverMode(e.target.value as "AUTO" | "MANUAL")}
                    className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2"
                  >
                    <option value="AUTO">AUTO</option>
                    <option value="MANUAL">MANUAL</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                    Tracking Interval (sec)
                    <InfoEye title="GPS Cadence" description="Seconds between mobile device location uploads (5-300s)." />
                  </span>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={trackingSec}
                    onChange={(e) => {
                      setTrackingSec(Number(e.target.value));
                      clearErr("trackingSec");
                    }}
                    className={`font-mono-num w-full rounded-lg border bg-[#EEE5D4] px-3 py-2 ${
                      fieldErrors.trackingSec ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.trackingSec ? (
                    <span className="block text-[11px] text-[#C9331E]">{fieldErrors.trackingSec}</span>
                  ) : null}
                </label>
                <label className="flex items-center gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3 font-medium">
                  <input
                    type="checkbox"
                    checked={enablePod}
                    onChange={(e) => setEnablePod(e.target.checked)}
                    className="h-4 w-4 accent-[#1D4A35]"
                  />
                  <span>Require Proof of Delivery from Drivers</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0]"
              >
                Save Delivery Configuration
              </button>
            </form>
          ) : null}

          {section === "suppliers" && org?.id ? (
            <SuppliersSettingsPanel orgId={org.id} warehouses={state.warehouses} />
          ) : null}
        </section>
      </div>
    </div>
  );
}
