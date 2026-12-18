"use client";

import { useEffect, useState } from "react";
import type { IndustryType, Priority, SaaSContext } from "@/types/domain";
import {
  CITY_GEO_PRESETS,
  INDUSTRIES,
  INDUSTRY_SKU_TEMPLATES,
} from "@/lib/industryTemplates";
import { createClient } from "@/lib/supabase/client";
import { InfoEye } from "@/components/InfoEye";
import { PhoneInputField } from "@/components/PhoneInputField";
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
  CheckCircle2,
  Database,
  Loader2,
  LogOut,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Trash2,
  Warehouse,
} from "lucide-react";

interface WarehouseDraft {
  id: string;
  name: string;
  code: string;
  warehouse_type: "WAREHOUSE" | "HUB" | "BRANCH" | "FULFILLMENT_CENTER";
  city: string;
  state: string;
  country: string;
  address: string;
  lat: number;
  lng: number;
  contact_person: string;
  contact_number: string;
  capacity_cases: number;
  status: "ACTIVE" | "INACTIVE";
}

interface SkuDraft {
  id: string;
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  case_weight_kg: number;
  description: string;
  industry_template?: string;
}

interface AllocationDraft {
  warehouse_code: string;
  sku_code: string;
  enabled: boolean;
  quantity: number;
  daily_demand_cases: number;
  lead_time_hours: number;
  target_capacity: number;
}

const STEPS = [
  { title: "Company Profile", sub: "Brand, industry & HQ" },
  { title: "Hubs & Warehouses", sub: "Click cities or customize" },
  { title: "Products & Stock", sub: "SKUs & shelf openings" },
  { title: "Dispatch Rules", sub: "SLA, drivers & GPS" },
  { title: "Launch Tower", sub: "Review & go live" },
];

const HQ_PRESETS = [
  { city: "Bengaluru", state: "Karnataka", country: "India", tz: "Asia/Kolkata" },
  { city: "Mumbai", state: "Maharashtra", country: "India", tz: "Asia/Kolkata" },
  { city: "Delhi", state: "Delhi NCR", country: "India", tz: "Asia/Kolkata" },
  { city: "Chennai", state: "Tamil Nadu", country: "India", tz: "Asia/Kolkata" },
  { city: "Hyderabad", state: "Telangana", country: "India", tz: "Asia/Kolkata" },
];

const TEAM_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"];

const WH_TYPES: { id: WarehouseDraft["warehouse_type"]; label: string }[] = [
  { id: "WAREHOUSE", label: "Warehouse" },
  { id: "HUB", label: "Hub" },
  { id: "BRANCH", label: "Branch" },
  { id: "FULFILLMENT_CENTER", label: "Fulfillment" },
];

const CAPACITY_PRESETS = [2000, 5000, 8000, 15000];
const GPS_PRESETS = [10, 30, 60, 120];

export function OnboardingWizard({ initialContext }: { initialContext: SaaSContext }) {
  const toast = useToast();
  const userId = initialContext.profile?.id ?? "anon";
  const draftKey = `nocap_onboarding_draft_v3_${userId}`;

  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Step 1: Lean Organization Details (no logo/website bloat)
  const [orgName, setOrgName] = useState("");
  const [industry, setIndustry] = useState<IndustryType>("Logistics");
  const [companySize, setCompanySize] = useState("11-50");
  const [officialEmail, setOfficialEmail] = useState(initialContext.profile?.email ?? "");
  const [contactNumber, setContactNumber] = useState("");
  const [country, setCountry] = useState("India");
  const [stateName, setStateName] = useState("Karnataka");
  const [city, setCity] = useState("Bengaluru");
  const [postalCode, setPostalCode] = useState("");
  const [defaultCurrency, setDefaultCurrency] = useState("INR");
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  // Step 2: Warehouses
  const [warehouses, setWarehouses] = useState<WarehouseDraft[]>([
    {
      id: "wh-1",
      name: "Bengaluru Central Warehouse",
      code: "BLR",
      warehouse_type: "WAREHOUSE",
      city: "Bengaluru",
      state: "Karnataka",
      country: "India",
      address: "",
      lat: 13.0285,
      lng: 77.5197,
      contact_person: initialContext.profile?.full_name ?? "",
      contact_number: "",
      capacity_cases: 8000,
      status: "ACTIVE",
    },
  ]);

  // Step 3: SKUs & Warehouse Allocations
  const [skus, setSkus] = useState<SkuDraft[]>(() =>
    INDUSTRY_SKU_TEMPLATES["Logistics"].map((p, idx) => ({
      id: `sku-init-${idx}`,
      ...p,
      industry_template: "Logistics",
    }))
  );
  const [newSkuCode, setNewSkuCode] = useState("");
  const [newSkuName, setNewSkuName] = useState("");
  const [newSkuCategory, setNewSkuCategory] = useState("General");
  const [newSkuUnit, setNewSkuUnit] = useState("Case");
  const [allocations, setAllocations] = useState<AllocationDraft[]>([]);

  // Step 4: Delivery Preferences
  const [defaultPriority, setDefaultPriority] = useState<Priority>("STANDARD");
  const [driverMode, setDriverMode] = useState<"AUTO" | "MANUAL">("AUTO");
  const [trackingInterval, setTrackingInterval] = useState(30);
  const [enablePod, setEnablePod] = useState(true);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // Hydrate saved draft once
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw) as Record<string, unknown>;
      if (typeof d.step === "number") {
        setStep(Math.min(STEPS.length - 1, Math.max(0, d.step)));
      }
      if (typeof d.orgName === "string") setOrgName(d.orgName);
      if (typeof d.industry === "string") setIndustry(d.industry as IndustryType);
      if (typeof d.companySize === "string") setCompanySize(d.companySize);
      if (typeof d.officialEmail === "string") setOfficialEmail(d.officialEmail);
      if (typeof d.contactNumber === "string") setContactNumber(d.contactNumber);
      if (typeof d.country === "string") setCountry(d.country);
      if (typeof d.stateName === "string") setStateName(d.stateName);
      if (typeof d.city === "string") setCity(d.city);
      if (typeof d.timezone === "string") setTimezone(d.timezone);
      if (Array.isArray(d.warehouses) && d.warehouses.length > 0) {
        setWarehouses(d.warehouses as WarehouseDraft[]);
      }
      if (Array.isArray(d.skus) && d.skus.length > 0) setSkus(d.skus as SkuDraft[]);
      if (Array.isArray(d.allocations)) setAllocations(d.allocations as AllocationDraft[]);
    } catch {
      // ignore corrupted draft
    }
  }, [draftKey]);

  // Persist draft across refreshes
  useEffect(() => {
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          step,
          orgName,
          industry,
          companySize,
          officialEmail,
          contactNumber,
          country,
          stateName,
          city,
          timezone,
          warehouses,
          skus,
          allocations,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    draftKey,
    step,
    orgName,
    industry,
    companySize,
    officialEmail,
    contactNumber,
    country,
    stateName,
    city,
    timezone,
    warehouses,
    skus,
    allocations,
  ]);

  // Keep allocations synchronized with warehouses x SKUs
  useEffect(() => {
    setAllocations((prev) => {
      const existingMap = new Map(prev.map((a) => [`${a.warehouse_code}::${a.sku_code}`, a]));
      const next: AllocationDraft[] = [];
      for (const wh of warehouses) {
        const whCode = wh.code.trim().toUpperCase();
        if (!whCode) continue;
        for (const s of skus) {
          const skuCode = s.sku_code.trim().toUpperCase();
          if (!skuCode) continue;
          const key = `${whCode}::${skuCode}`;
          next.push(
            existingMap.get(key) ?? {
              warehouse_code: whCode,
              sku_code: skuCode,
              enabled: true,
              quantity: 120,
              daily_demand_cases: 15,
              lead_time_hours: 18,
              target_capacity: 250,
            }
          );
        }
      }
      return next;
    });
  }, [warehouses, skus]);

  const handleSignOut = async () => {
    const sb = createClient();
    await sb.auth.signOut();
    window.location.replace("/login");
  };

  if (initialContext.migration_required) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] p-4">
        <div className="w-full max-w-xl rounded-2xl border border-[#F3C0B8] bg-[#FAF7F0] p-7 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#FBEAE6] text-[#C9331E]">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#15392D]">
                Multi-Tenant Database Migration Required
              </h1>
              <p className="text-xs text-[#5C7065]">
                No Cap Delivery Phase 2 schema is ready to install in your Supabase project.
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[#DCD0BA] bg-[#EEE5D4] p-4 text-xs leading-relaxed text-[#15392D]">
            <p>
              Run{" "}
              <code className="rounded bg-[#FAF7F0] px-1.5 py-0.5 font-mono font-semibold">
                supabase/migrations/002_multi_tenant_saas.sql
              </code>{" "}
              once in your <strong>Supabase Dashboard → SQL Editor</strong>.
            </p>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 text-xs font-medium text-[#5C7065] hover:text-[#15392D]"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-4 py-2 text-xs font-semibold text-[#FAF7F0] hover:bg-[#15392D]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-check Database
            </button>
          </div>
        </div>
      </div>
    );
  }

  const toggleCityHub = (preset: (typeof CITY_GEO_PRESETS)[number]) => {
    const exists = warehouses.some(
      (w) => w.code.toUpperCase() === preset.suggestedCode || w.city.toLowerCase() === preset.city.toLowerCase()
    );
    if (exists) {
      if (warehouses.length === 1) {
        toast.error("Keep at least one active warehouse for your organization.");
        return;
      }
      setWarehouses((prev) =>
        prev.filter(
          (w) =>
            w.code.toUpperCase() !== preset.suggestedCode &&
            w.city.toLowerCase() !== preset.city.toLowerCase()
        )
      );
      toast.info(`Removed ${preset.city} hub.`);
    } else {
      setWarehouses((prev) => [
        ...prev,
        {
          id: `wh-${preset.suggestedCode}-${Date.now()}`,
          name: `${preset.city} Distribution Hub`,
          code: preset.suggestedCode,
          warehouse_type: "HUB",
          city: preset.city,
          state: preset.state,
          country: preset.country,
          address: "",
          lat: preset.lat,
          lng: preset.lng,
          contact_person: initialContext.profile?.full_name ?? "",
          contact_number: "",
          capacity_cases: 5000,
          status: "ACTIVE",
        },
      ]);
      toast.success(`Added ${preset.city} (${preset.suggestedCode}) hub.`);
    }
  };

  const addCustomWarehouse = () => {
    const idx = warehouses.length + 1;
    setWarehouses([
      ...warehouses,
      {
        id: `wh-${Date.now()}`,
        name: `Custom Hub ${idx}`,
        code: `WH${idx}`,
        warehouse_type: "BRANCH",
        city: city || "Bengaluru",
        state: stateName || "",
        country: country || "India",
        address: "",
        lat: 13.0827,
        lng: 80.2707,
        contact_person: "",
        contact_number: "",
        capacity_cases: 5000,
        status: "ACTIVE",
      },
    ]);
  };

  const selectIndustry = (selectedIndustry: IndustryType) => {
    setIndustry(selectedIndustry);
    const presets = INDUSTRY_SKU_TEMPLATES[selectedIndustry] ?? INDUSTRY_SKU_TEMPLATES.Other;
    setSkus(
      presets.map((p, idx) => ({
        id: `sku-${selectedIndustry}-${idx}-${Date.now()}`,
        ...p,
        industry_template: selectedIndustry,
      }))
    );
    toast.info(`Loaded ${presets.length} ${selectedIndustry} SKU templates for Step 3.`);
  };

  const togglePresetSku = (preset: {
    sku_code: string;
    name: string;
    category: string;
    unit: string;
    case_weight_kg: number;
    description: string;
  }) => {
    const exists = skus.some((s) => s.sku_code.toUpperCase() === preset.sku_code.toUpperCase());
    if (exists) {
      if (skus.length === 1) {
        toast.error("Keep at least one SKU in your catalogue.");
        return;
      }
      setSkus((prev) => prev.filter((s) => s.sku_code.toUpperCase() !== preset.sku_code.toUpperCase()));
    } else {
      setSkus((prev) => [
        ...prev,
        {
          id: `sku-${preset.sku_code}-${Date.now()}`,
          ...preset,
          industry_template: industry,
        },
      ]);
    }
  };

  const addCustomSku = () => {
    const errs: Record<string, string> = {};
    const code = newSkuCode.trim().toUpperCase();
    const name = newSkuName.trim();
    const codeErr = validateCodeIdentifier(code, { required: true, label: "SKU Code", min: 2, max: 20 });
    if (codeErr) errs.newSkuCode = codeErr;
    if (!name || name.length < 2) errs.newSkuName = "Product name must be at least 2 characters.";
    if (skus.some((s) => s.sku_code.toUpperCase() === code)) {
      errs.newSkuCode = `SKU code "${code}" already exists.`;
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors((prev) => ({ ...prev, ...errs }));
      toast.error(Object.values(errs)[0], { title: "Invalid SKU" });
      return;
    }

    clearFieldError("newSkuCode");
    clearFieldError("newSkuName");
    setSkus([
      ...skus,
      {
        id: `sku-custom-${Date.now()}`,
        sku_code: code,
        name,
        category: newSkuCategory.trim() || "General",
        unit: newSkuUnit.trim() || "Case",
        case_weight_kg: 10,
        description: "",
        industry_template: industry,
      },
    ]);
    setNewSkuCode("");
    setNewSkuName("");
    toast.success(`Added custom SKU ${code}.`);
  };

  const validateStep = (targetStep: number): boolean => {
    const errs: Record<string, string> = {};

    if (targetStep === 0) {
      if (!orgName.trim() || orgName.trim().length < 2) {
        errs.orgName = "Organization name must be at least 2 characters.";
      }
      const emailErr = validateEmail(officialEmail, { required: true, label: "Official Email" });
      if (emailErr) errs.officialEmail = emailErr;

      const phoneErr = validatePhoneWithCountry(contactNumber, {
        required: false,
        label: "Contact Phone",
      });
      if (phoneErr) errs.contactNumber = phoneErr;

      if (!city.trim()) errs.city = "HQ city is required.";
      if (!country.trim()) errs.country = "Country is required.";
    }

    if (targetStep === 1) {
      if (warehouses.length === 0) {
        toast.error("Add at least one warehouse to continue.");
        return false;
      }
      const seenCodes = new Set<string>();
      for (const w of warehouses) {
        const code = w.code.trim().toUpperCase();
        if (!w.name.trim() || w.name.trim().length < 2) {
          errs[`wh_${w.id}_name`] = "Warehouse name must be at least 2 characters.";
        }
        const codeErr = validateCodeIdentifier(code, {
          required: true,
          label: "Code",
          min: 2,
          max: 12,
        });
        if (codeErr) {
          errs[`wh_${w.id}_code`] = codeErr;
        } else if (seenCodes.has(code)) {
          errs[`wh_${w.id}_code`] = `Duplicate code "${code}".`;
        } else {
          seenCodes.add(code);
        }

        const capErr = validateNumberBounds(w.capacity_cases, 50, 1000000, "Capacity");
        if (capErr) errs[`wh_${w.id}_capacity`] = capErr;

        const phoneErr = validatePhoneWithCountry(w.contact_number, {
          required: false,
          label: "Warehouse Phone",
        });
        if (phoneErr) errs[`wh_${w.id}_phone`] = phoneErr;

        if (!w.city.trim()) {
          errs[`wh_${w.id}_city`] = "City is required.";
        }
      }
    }

    if (targetStep === 2) {
      if (skus.length === 0) {
        toast.error("Select or add at least one SKU.");
        return false;
      }
      const enabledAllocations = allocations.filter((a) => a.enabled);
      if (enabledAllocations.length === 0) {
        errs.allocations = "Enable at least one warehouse stock allocation.";
      } else {
        for (const a of enabledAllocations) {
          if (a.quantity < 0) {
            errs.allocations = `Opening stock cannot be negative (${a.warehouse_code} / ${a.sku_code}).`;
            break;
          }
          if (a.daily_demand_cases < 1) {
            errs.allocations = `Daily usage must be at least 1 (${a.warehouse_code} / ${a.sku_code}).`;
            break;
          }
          if (a.target_capacity < 10) {
            errs.allocations = `Target capacity must be at least 10 (${a.warehouse_code} / ${a.sku_code}).`;
            break;
          }
        }
      }
    }

    if (targetStep === 3) {
      const trackErr = validateNumberBounds(trackingInterval, 5, 300, "GPS interval");
      if (trackErr) errs.trackingInterval = trackErr;
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) {
      toast.error(Object.values(errs)[0], { title: "Check Required Fields" });
      return false;
    }
    return true;
  };

  const validateAndNext = () => {
    if (!validateStep(step)) return;
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const handleCompleteOnboarding = async (progressiveEarlyLaunch = false) => {
    const maxStepToValidate = progressiveEarlyLaunch ? 2 : STEPS.length - 1;
    for (let s = 0; s < maxStepToValidate; s++) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }

    setSubmitting(true);
    try {
      const enabledInventory = progressiveEarlyLaunch ? [] : allocations.filter((a) => a.enabled);
      const res = await fetch("/api/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org: {
            name: orgName.trim(),
            industry,
            company_size: companySize,
            official_email: officialEmail.trim(),
            contact_number: contactNumber.trim(),
            country: country.trim() || "India",
            state: stateName.trim(),
            city: city.trim(),
            postal_code: postalCode.trim() || null,
            default_currency: defaultCurrency,
            timezone,
          },
          warehouses: warehouses.map((w) => ({
            ...w,
            code: w.code.trim().toUpperCase(),
            name: w.name.trim(),
          })),
          skus: progressiveEarlyLaunch
            ? []
            : skus.map((s) => ({
                ...s,
                sku_code: s.sku_code.trim().toUpperCase(),
                name: s.name.trim(),
              })),
          inventory: enabledInventory,
          managers: [],
          deliverySettings: {
            default_priority: defaultPriority,
            driver_assignment_mode: driverMode,
            tracking_interval_seconds: trackingInterval,
            enable_proof_of_delivery: enablePod,
          },
        }),
      });

      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error ?? "Failed to complete organization setup");
      }

      localStorage.removeItem(draftKey);
      toast.success("Workspace provisioned! Launching Control Tower...");
      window.location.replace("/overview");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to complete onboarding", {
        title: "Setup Failed",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const industryPresets = INDUSTRY_SKU_TEMPLATES[industry] ?? INDUSTRY_SKU_TEMPLATES.Other;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] p-3 text-[#15392D] sm:p-6">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] shadow-2xl lg:grid-cols-12">
        {/* LEFT VERTICAL RAIL — Forest Green Enterprise Navigation */}
        <aside className="flex flex-col justify-between bg-[#15392D] p-6 text-[#FAF7F0] lg:col-span-4 lg:p-7">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEE5D4]">
                  <svg width="20" height="20" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#15392D" />
                    <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
                    <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#EEE5D4" strokeWidth="1.6" />
                  </svg>
                </div>
                <div>
                  <div className="text-sm font-bold tracking-tight">No Cap Delivery</div>
                  <div className="text-[10px] text-[#C1CDBC]">Owner Onboarding</div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                className="rounded-lg border border-[#2C644B] p-1.5 text-[#C1CDBC] hover:bg-[#1D4A35] hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Clean Vertical Timeline (Desktop) */}
            <ol className="mt-8 hidden space-y-1 lg:block">
              {STEPS.map((s, idx) => {
                const isActive = idx === step;
                const isDone = idx < step;
                return (
                  <li key={s.title} className="relative flex gap-3 pb-5 last:pb-0">
                    {idx < STEPS.length - 1 ? (
                      <span
                        className={`absolute top-6 left-[13px] h-[calc(100%-16px)] w-px ${
                          isDone ? "bg-[#7BC4A3]" : "bg-[#2C644B]"
                        }`}
                      />
                    ) : null}
                    <button
                      type="button"
                      disabled={!isDone}
                      onClick={() => isDone && setStep(idx)}
                      className={`group flex w-full items-start gap-3 text-left ${
                        isDone ? "cursor-pointer" : "cursor-default"
                      }`}
                    >
                      <span
                        className={`font-mono-num flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold transition-colors ${
                          isActive
                            ? "border-[#EEE5D4] bg-[#EEE5D4] text-[#15392D]"
                            : isDone
                              ? "border-[#7BC4A3] bg-[#1D4A35] text-[#DFE8D3]"
                              : "border-[#2C644B] bg-[#15392D] text-[#8DA396]"
                        }`}
                      >
                        {isDone ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                      </span>
                      <span className="pt-0.5">
                        <span
                          className={`block text-xs font-semibold ${
                            isActive ? "text-white" : isDone ? "text-[#DFE8D3]" : "text-[#8DA396]"
                          }`}
                        >
                          {s.title}
                        </span>
                        <span className="block text-[11px] text-[#8DA396]">{s.sub}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {/* Compact Progress Bar (Mobile) */}
            <div className="mt-4 lg:hidden">
              <div className="flex items-center justify-between text-[11px] text-[#DFE8D3]">
                <span className="font-semibold">{STEPS[step].title}</span>
                <span className="font-mono-num">
                  {step + 1} / {STEPS.length}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#2C644B]">
                <div
                  className="h-full rounded-full bg-[#EEE5D4] transition-all"
                  style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
                />
              </div>
            </div>
          </div>

          {/* Live Tenant Blueprint Card */}
          <div className="mt-6 hidden rounded-xl border border-[#2C644B] bg-[#1D4A35]/60 p-4 text-xs lg:block">
            <div className="text-[10px] font-semibold tracking-wider text-[#C1CDBC] uppercase">
              Live Tenant Blueprint
            </div>
            <div className="mt-1.5 truncate text-sm font-bold text-white">
              {orgName.trim() || "Your Organization"}
            </div>
            <div className="text-[11px] text-[#DFE8D3]">
              {industry} · {companySize} team
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {warehouses.map((w) => (
                <span
                  key={w.id}
                  className="font-mono-num rounded border border-[#2C644B] bg-[#15392D] px-2 py-0.5 text-[10px] font-semibold text-[#EEE5D4]"
                >
                  {w.code || "WH"}
                </span>
              ))}
              <span className="rounded bg-[#EEE5D4]/15 px-2 py-0.5 text-[10px] font-medium text-[#DFE8D3]">
                {skus.length} SKUs
              </span>
            </div>
            <div className="mt-3 border-t border-[#2C644B] pt-2.5 text-[10px] text-[#C1CDBC]">
              Signed in: {initialContext.profile?.email}
            </div>
          </div>
        </aside>

        {/* RIGHT INTERACTIVE FORM WORKSPACE */}
        <main className="flex flex-col justify-between p-5 sm:p-8 lg:col-span-8">
          <div>
            {/* STEP 1: Company Profile (Interactive Tiles & Chips) */}
            {step === 0 ? (
              <div className="space-y-5 text-xs">
                <div className="flex items-start justify-between gap-2 border-b border-[#E6DEC8] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                      <Building2 className="h-4 w-4" />
                    </div>
                    <div>
                      <h1 className="text-base font-bold text-[#15392D]">Company & Industry Setup</h1>
                      <p className="text-[11px] text-[#5C7065]">
                        Click your industry and city below to pre-configure defaults automatically.
                      </p>
                    </div>
                  </div>
                  <InfoEye
                    title="Tenant Isolation"
                    description="Everything created here belongs strictly to your organization via Postgres Row Level Security."
                  />
                </div>

                {/* Org Name */}
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                    <span>Organization Name *</span>
                    <InfoEye title="Organization Name" description="Your company or operations brand name shown in the dashboard header." />
                  </span>
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => {
                      setOrgName(e.target.value);
                      clearFieldError("orgName");
                    }}
                    placeholder="e.g. No Cap Paper Distributors"
                    className={`w-full rounded-xl border bg-[#EEE5D4]/65 px-3.5 py-2.5 text-sm font-medium text-[#15392D] placeholder:text-[#7E8D83] focus:border-[#1D4A35] focus:outline-none ${
                      fieldErrors.orgName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  {fieldErrors.orgName ? (
                    <span className="block text-[11px] text-[#C9331E]">{fieldErrors.orgName}</span>
                  ) : null}
                </label>

                {/* Interactive Industry Tiles */}
                <div className="space-y-2">
                  <span className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                    <span>Industry Sector *</span>
                    <InfoEye
                      title="Smart Industry Presets"
                      description="Selecting an industry instantly tailors your product catalogue templates in Step 3."
                    />
                  </span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {INDUSTRIES.map((ind) => {
                      const active = industry === ind;
                      return (
                        <button
                          key={ind}
                          type="button"
                          onClick={() => selectIndustry(ind)}
                          className={`rounded-xl border px-3 py-2 text-left text-[11px] font-semibold transition-all ${
                            active
                              ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0] shadow-xs"
                              : "border-[#DCD0BA] bg-[#F7F2E8] text-[#15392D] hover:border-[#1D4A35]/60"
                          }`}
                        >
                          {ind}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Email & Phone */}
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                      <span>Official Contact Email *</span>
                      <InfoEye title="Operations Email" description="Primary contact email linked to your tenant workspace." />
                    </span>
                    <input
                      type="email"
                      value={officialEmail}
                      onChange={(e) => {
                        setOfficialEmail(e.target.value);
                        clearFieldError("officialEmail");
                      }}
                      placeholder="ops@company.com"
                      className={`w-full rounded-lg border bg-[#EEE5D4]/65 px-3 py-2 text-[#15392D] focus:border-[#1D4A35] focus:outline-none ${
                        fieldErrors.officialEmail ? "border-[#F2462E]" : "border-[#DCD0BA]"
                      }`}
                    />
                    {fieldErrors.officialEmail ? (
                      <span className="block text-[11px] text-[#C9331E]">{fieldErrors.officialEmail}</span>
                    ) : null}
                  </label>

                  <PhoneInputField
                    label="Contact Phone (optional)"
                    value={contactNumber}
                    inputClassName="bg-[#EEE5D4]/65"
                    onChange={(val) => {
                      setContactNumber(val);
                      clearFieldError("contactNumber");
                    }}
                    error={fieldErrors.contactNumber}
                    helpText="Tap the dial code badge to switch country, then type local digits."
                  />
                </div>

                {/* Interactive HQ Quick Pills + Team Size Segmented Bar */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="flex items-center gap-1.5 font-medium text-[#5C7065]">
                      <span>HQ City & Region *</span>
                      <InfoEye title="HQ Location" description="Tap a city chip or enter your headquarters city & country." />
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {HQ_PRESETS.map((hq) => (
                        <button
                          key={hq.city}
                          type="button"
                          onClick={() => {
                            setCity(hq.city);
                            setStateName(hq.state);
                            setCountry(hq.country);
                            setTimezone(hq.tz);
                            clearFieldError("city");
                          }}
                          className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                            city === hq.city
                              ? "border-[#1D4A35] bg-[#DFE8D3] text-[#1D4A35]"
                              : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065] hover:border-[#1D4A35]"
                          }`}
                        >
                          {hq.city}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                      <input
                        type="text"
                        value={city}
                        onChange={(e) => {
                          setCity(e.target.value);
                          clearFieldError("city");
                        }}
                        placeholder="City *"
                        className={`rounded-lg border bg-[#EEE5D4]/65 px-2.5 py-1.5 ${
                          fieldErrors.city ? "border-[#F2462E]" : "border-[#DCD0BA]"
                        }`}
                      />
                      <input
                        type="text"
                        value={country}
                        onChange={(e) => {
                          setCountry(e.target.value);
                          clearFieldError("country");
                        }}
                        placeholder="Country *"
                        className={`rounded-lg border bg-[#EEE5D4]/65 px-2.5 py-1.5 ${
                          fieldErrors.country ? "border-[#F2462E]" : "border-[#DCD0BA]"
                        }`}
                      />
                      <input
                        type="text"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.target.value)}
                        placeholder="Postal Code"
                        className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4]/65 px-2.5 py-1.5"
                      />
                      <select
                        value={defaultCurrency}
                        onChange={(e) => setDefaultCurrency(e.target.value)}
                        className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4]/65 px-2.5 py-1.5"
                        title="Default Currency"
                      >
                        <option value="INR">INR (₹)</option>
                        <option value="USD">USD ($)</option>
                        <option value="EUR">EUR (€)</option>
                        <option value="GBP">GBP (£)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="font-medium text-[#5C7065]">Team Size & Timezone</span>
                    <div className="flex flex-wrap gap-1">
                      {TEAM_SIZES.map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setCompanySize(sz)}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                            companySize === sz
                              ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                              : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065]"
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4]/65 px-3 py-1.5 text-[#15392D]"
                    >
                      <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                      <option value="UTC">UTC</option>
                      <option value="America/New_York">America/New_York (EST)</option>
                      <option value="Europe/London">Europe/London (GMT)</option>
                      <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                    </select>
                  </div>
                </div>
              </div>
            ) : null}

            {/* STEP 2: Interactive Hubs & Warehouses */}
            {step === 1 ? (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DEC8] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                      <Warehouse className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-base font-bold text-[#15392D]">Select Hubs & Warehouses</h2>
                        <InfoEye
                          title="Tap Cities to Toggle Hubs"
                          description="Clicking any city pill adds or removes a pre-geolocated warehouse with coordinates and routing code automatically."
                        />
                      </div>
                      <p className="text-[11px] text-[#5C7065]">
                        Tap major logistics hubs to add them instantly, or customize details below.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addCustomWarehouse}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1D4A35] bg-[#FAF7F0] px-3 py-1.5 font-semibold text-[#15392D] hover:bg-[#DFE8D3]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Custom Hub
                  </button>
                </div>

                {/* Clickable City Hub Selector */}
                <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-[#5C7065]">
                    <MapPin className="h-3.5 w-3.5 text-[#1D4A35]" />
                    <span>One-Click Regional Hub Adder</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CITY_GEO_PRESETS.map((preset) => {
                      const active = warehouses.some(
                        (w) =>
                          w.code.toUpperCase() === preset.suggestedCode ||
                          w.city.toLowerCase() === preset.city.toLowerCase()
                      );
                      return (
                        <button
                          key={preset.city}
                          type="button"
                          onClick={() => toggleCityHub(preset)}
                          className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold transition-all ${
                            active
                              ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                              : "border-[#DCD0BA] bg-[#FAF7F0] text-[#15392D] hover:border-[#1D4A35]"
                          }`}
                        >
                          {active ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                          {preset.city} ({preset.suggestedCode})
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Active Warehouse Cards */}
                <div className="max-h-[360px] space-y-3 overflow-y-auto pr-1">
                  {warehouses.map((wh) => (
                    <div
                      key={wh.id}
                      className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num rounded bg-[#15392D] px-2 py-0.5 text-[11px] font-bold text-[#EEE5D4]">
                            {wh.code || "NEW"}
                          </span>
                          <span className="font-semibold text-[#15392D]">{wh.name || "Unnamed Hub"}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {WH_TYPES.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() =>
                                setWarehouses((prev) =>
                                  prev.map((x) => (x.id === wh.id ? { ...x, warehouse_type: t.id } : x))
                                )
                              }
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                wh.warehouse_type === t.id
                                  ? "bg-[#DFE8D3] text-[#1D4A35]"
                                  : "bg-[#FAF7F0] text-[#5C7065]"
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                          {warehouses.length > 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setWarehouses((prev) => prev.filter((item) => item.id !== wh.id))
                              }
                              className="ml-1 rounded p-1 text-[#C9331E] hover:bg-[#FBEAE6]"
                              title="Remove hub"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div className="space-y-1 sm:col-span-2">
                          <input
                            type="text"
                            value={wh.name}
                            onChange={(e) => {
                              setWarehouses((prev) =>
                                prev.map((x) => (x.id === wh.id ? { ...x, name: e.target.value } : x))
                              );
                              clearFieldError(`wh_${wh.id}_name`);
                            }}
                            placeholder="Warehouse Name *"
                            className={`w-full rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                              fieldErrors[`wh_${wh.id}_name`] ? "border-[#F2462E]" : "border-[#DCD0BA]"
                            }`}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={wh.code}
                            onChange={(e) => {
                              setWarehouses((prev) =>
                                prev.map((x) =>
                                  x.id === wh.id
                                    ? { ...x, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") }
                                    : x
                                )
                              );
                              clearFieldError(`wh_${wh.id}_code`);
                            }}
                            placeholder="Code *"
                            className={`font-mono-num rounded-lg border bg-[#FAF7F0] px-2.5 py-2 uppercase ${
                              fieldErrors[`wh_${wh.id}_code`] ? "border-[#F2462E]" : "border-[#DCD0BA]"
                            }`}
                          />
                          <input
                            type="text"
                            value={wh.city}
                            onChange={(e) => {
                              setWarehouses((prev) =>
                                prev.map((x) => (x.id === wh.id ? { ...x, city: e.target.value } : x))
                              );
                              clearFieldError(`wh_${wh.id}_city`);
                            }}
                            placeholder="City *"
                            className={`rounded-lg border bg-[#FAF7F0] px-2.5 py-2 ${
                              fieldErrors[`wh_${wh.id}_city`] ? "border-[#F2462E]" : "border-[#DCD0BA]"
                            }`}
                          />
                        </div>
                      </div>

                      <div className="mt-2.5 grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-[#5C7065]">
                            <span className="flex items-center gap-1">
                              Capacity (cases)
                              <InfoEye title="Warehouse Capacity" description="Total shelf storage ceiling for Utilization % KPI." />
                            </span>
                            <div className="flex gap-1">
                              {CAPACITY_PRESETS.map((cap) => (
                                <button
                                  key={cap}
                                  type="button"
                                  onClick={() =>
                                    setWarehouses((prev) =>
                                      prev.map((x) => (x.id === wh.id ? { ...x, capacity_cases: cap } : x))
                                    )
                                  }
                                  className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                    wh.capacity_cases === cap
                                      ? "bg-[#1D4A35] text-white"
                                      : "bg-[#FAF7F0] text-[#5C7065]"
                                  }`}
                                >
                                  {cap / 1000}k
                                </button>
                              ))}
                            </div>
                          </div>
                          <input
                            type="number"
                            min={50}
                            max={1000000}
                            value={wh.capacity_cases}
                            onChange={(e) => {
                              setWarehouses((prev) =>
                                prev.map((x) =>
                                  x.id === wh.id ? { ...x, capacity_cases: Number(e.target.value) } : x
                                )
                              );
                              clearFieldError(`wh_${wh.id}_capacity`);
                            }}
                            className="font-mono-num w-full rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-2"
                          />
                        </div>

                        <PhoneInputField
                          label="Contact Phone (optional)"
                          value={wh.contact_number}
                          inputClassName="bg-[#FAF7F0]"
                          onChange={(val) => {
                            setWarehouses((prev) =>
                              prev.map((x) => (x.id === wh.id ? { ...x, contact_number: val } : x))
                            );
                            clearFieldError(`wh_${wh.id}_phone`);
                          }}
                          error={fieldErrors[`wh_${wh.id}_phone`]}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* STEP 3: Interactive SKUs & Opening Stock */}
            {step === 2 ? (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DEC8] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                      <Package className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-base font-bold text-[#15392D]">Products & Opening Stock</h2>
                        <InfoEye
                          title="Warehouse-Specific Inventory"
                          description="Each warehouse maintains separate stock counts. Drag sliders to simulate opening levels and watch shelf-cover days recalculate live."
                        />
                      </div>
                      <p className="text-[11px] text-[#5C7065]">
                        Toggle {industry} SKUs with a click or add your own, then tune initial shelf counts.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Clickable Preset Chips */}
                <div className="flex flex-wrap gap-1.5">
                  {industryPresets.map((preset) => {
                    const active = skus.some((s) => s.sku_code.toUpperCase() === preset.sku_code.toUpperCase());
                    return (
                      <button
                        key={preset.sku_code}
                        type="button"
                        onClick={() => togglePresetSku(preset)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition-all ${
                          active
                            ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                            : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065] hover:border-[#1D4A35]"
                        }`}
                      >
                        {active ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                        <span className="font-mono-num">{preset.sku_code}</span> · {preset.name}
                      </button>
                    );
                  })}
                </div>

                {/* Quick Custom SKU Add Bar */}
                <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-2.5 sm:grid-cols-6">
                  <input
                    type="text"
                    value={newSkuCode}
                    onChange={(e) => {
                      setNewSkuCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""));
                      clearFieldError("newSkuCode");
                    }}
                    placeholder="Custom SKU Code"
                    className={`font-mono-num rounded-lg border bg-[#FAF7F0] px-2.5 py-1.5 uppercase ${
                      fieldErrors.newSkuCode ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  <input
                    type="text"
                    value={newSkuName}
                    onChange={(e) => {
                      setNewSkuName(e.target.value);
                      clearFieldError("newSkuName");
                    }}
                    placeholder="Product Name"
                    className={`rounded-lg border bg-[#FAF7F0] px-2.5 py-1.5 sm:col-span-2 ${
                      fieldErrors.newSkuName ? "border-[#F2462E]" : "border-[#DCD0BA]"
                    }`}
                  />
                  <input
                    type="text"
                    value={newSkuCategory}
                    onChange={(e) => setNewSkuCategory(e.target.value)}
                    placeholder="Category"
                    className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    value={newSkuUnit}
                    onChange={(e) => setNewSkuUnit(e.target.value)}
                    placeholder="Unit"
                    className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={addCustomSku}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0] hover:bg-[#15392D]"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>

                {/* Interactive Stock Sliders Matrix */}
                <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                  {allocations.map((row) => {
                    const key = `${row.warehouse_code}::${row.sku_code}`;
                    const daysLeft =
                      row.daily_demand_cases > 0
                        ? (row.quantity / row.daily_demand_cases).toFixed(1)
                        : "—";
                    return (
                      <div
                        key={key}
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition-opacity ${
                          row.enabled
                            ? "border-[#DCD0BA] bg-[#F7F2E8]"
                            : "border-[#E6DEC8] bg-[#FAF7F0] opacity-55"
                        }`}
                      >
                        <label className="flex cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={row.enabled}
                            onChange={(e) =>
                              setAllocations((prev) =>
                                prev.map((a) =>
                                  `${a.warehouse_code}::${a.sku_code}` === key
                                    ? { ...a, enabled: e.target.checked }
                                    : a
                                )
                              )
                            }
                            className="h-4 w-4 accent-[#1D4A35]"
                          />
                          <div>
                            <div className="font-mono-num font-bold text-[#15392D]">
                              {row.warehouse_code} · {row.sku_code}
                            </div>
                            <div className="text-[10px] text-[#5C7065]">
                              {row.enabled ? `${daysLeft} days shelf cover` : "Not stocked here"}
                            </div>
                          </div>
                        </label>

                        {row.enabled ? (
                          <div className="flex flex-1 items-center justify-end gap-3">
                            <input
                              type="range"
                              min={0}
                              max={500}
                              step={10}
                              value={Math.min(500, row.quantity)}
                              onChange={(e) =>
                                setAllocations((prev) =>
                                  prev.map((a) =>
                                    `${a.warehouse_code}::${a.sku_code}` === key
                                      ? { ...a, quantity: Number(e.target.value) }
                                      : a
                                  )
                                )
                              }
                              className="hidden w-28 accent-[#1D4A35] sm:block"
                            />
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-[#5C7065]">Qty</span>
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                value={row.quantity}
                                onChange={(e) =>
                                  setAllocations((prev) =>
                                    prev.map((a) =>
                                      `${a.warehouse_code}::${a.sku_code}` === key
                                        ? { ...a, quantity: Math.max(0, Number(e.target.value)) }
                                        : a
                                    )
                                  )
                                }
                                className="font-mono-num w-16 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-center font-semibold"
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-[#5C7065]">Daily</span>
                              <input
                                type="number"
                                min={1}
                                max={10000}
                                value={row.daily_demand_cases}
                                onChange={(e) =>
                                  setAllocations((prev) =>
                                    prev.map((a) =>
                                      `${a.warehouse_code}::${a.sku_code}` === key
                                        ? { ...a, daily_demand_cases: Math.max(1, Number(e.target.value)) }
                                        : a
                                    )
                                  )
                                }
                                className="font-mono-num w-14 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-center"
                              />
                            </div>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* STEP 4: Interactive Dispatch Rules (Tactile Cards) */}
            {step === 3 ? (
              <div className="space-y-5 text-xs">
                <div className="flex items-center justify-between border-b border-[#E6DEC8] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                      <Sliders className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-[#15392D]">Dispatch & Tracking Rules</h2>
                      <p className="text-[11px] text-[#5C7065]">
                        Invite Managers & Drivers later in Settings → Employee Invitations.
                      </p>
                    </div>
                  </div>
                  <InfoEye
                    title="Editable Anytime"
                    description="All dispatch rules here can be modified later from Organization Settings without repeating setup."
                  />
                </div>

                {/* Default Priority Cards */}
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1.5 font-semibold text-[#15392D]">
                    <span>Default Dispatch Priority</span>
                    <InfoEye title="Priority SLA" description="Sets default urgency level when logging new shipments." />
                  </span>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: "STANDARD", sub: "Regular scheduled corridor" },
                        { id: "RUSH", sub: "Accelerated priority dispatch" },
                        { id: "CRITICAL", sub: "Immediate SLA escalation" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setDefaultPriority(p.id)}
                        className={`rounded-xl border p-3 text-left transition-all ${
                          defaultPriority === p.id
                            ? "border-[#1D4A35] bg-[#1D4A35] text-[#FAF7F0]"
                            : "border-[#DCD0BA] bg-[#F7F2E8] text-[#15392D] hover:border-[#1D4A35]/60"
                        }`}
                      >
                        <div className="font-mono-num font-bold">{p.id}</div>
                        <div className={`mt-0.5 text-[10px] ${defaultPriority === p.id ? "text-[#DFE8D3]" : "text-[#5C7065]"}`}>
                          {p.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Driver Assignment Mode Cards */}
                <div className="space-y-1.5">
                  <span className="font-semibold text-[#15392D]">Driver Assignment Workflow</span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setDriverMode("AUTO")}
                      className={`rounded-xl border p-3.5 text-left ${
                        driverMode === "AUTO"
                          ? "border-[#1D4A35] bg-[#DFE8D3] text-[#15392D]"
                          : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065]"
                      }`}
                    >
                      <div className="font-bold text-[#15392D]">Auto-Assign Fleet Vehicle</div>
                      <div className="mt-0.5 text-[11px]">Automatically pairs the next ready truck on dispatch.</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDriverMode("MANUAL")}
                      className={`rounded-xl border p-3.5 text-left ${
                        driverMode === "MANUAL"
                          ? "border-[#1D4A35] bg-[#DFE8D3] text-[#15392D]"
                          : "border-[#DCD0BA] bg-[#F7F2E8] text-[#5C7065]"
                      }`}
                    >
                      <div className="font-bold text-[#15392D]">Manual Driver Selection</div>
                      <div className="mt-0.5 text-[11px]">Dispatcher picks the exact driver every shipment.</div>
                    </button>
                  </div>
                </div>

                {/* GPS Interval + POD Switch */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1 font-semibold text-[#15392D]">
                        <span>GPS Interval</span>
                        <InfoEye title="GPS Cadence" description="Seconds between live device GPS updates from drivers." />
                      </span>
                      <div className="flex gap-1">
                        {GPS_PRESETS.map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => setTrackingInterval(sec)}
                            className={`font-mono-num rounded px-2 py-0.5 text-[10px] font-semibold ${
                              trackingInterval === sec ? "bg-[#1D4A35] text-white" : "bg-[#FAF7F0] text-[#5C7065]"
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3.5">
                    <div>
                      <div className="flex items-center gap-1 font-semibold text-[#15392D]">
                        <span>Proof of Delivery (POD)</span>
                        <InfoEye title="POD Enforcement" description="Drivers must submit confirmation note before marking delivered." />
                      </div>
                      <div className="text-[10px] text-[#5C7065]">Require sign-off at arrival</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enablePod}
                      onChange={(e) => setEnablePod(e.target.checked)}
                      className="h-4 w-4 accent-[#1D4A35]"
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {/* STEP 5: Review & Launch */}
            {step === 4 ? (
              <div className="space-y-4 text-xs">
                <div className="flex items-center gap-2.5 border-b border-[#E6DEC8] pb-3.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-[#15392D]">Ready to Launch Control Tower</h2>
                    <p className="text-[11px] text-[#5C7065]">
                      Verify your tenant configuration below before provisioning.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">Organization</div>
                    <div className="mt-1 text-sm font-bold text-[#15392D]">{orgName}</div>
                    <div className="text-[#5C7065]">
                      {industry} · {companySize} team · {city}, {country}
                    </div>
                    <div className="mt-1 text-[#5C7065]">{officialEmail}</div>
                  </div>

                  <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">
                      Warehouses ({warehouses.length})
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {warehouses.map((w) => (
                        <span
                          key={w.id}
                          className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1 font-medium text-[#15392D]"
                        >
                          <strong className="font-mono-num">{w.code}</strong> · {w.city}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
                    <div className="text-[10px] font-semibold tracking-wider text-[#5C7065] uppercase">SKUs & Stock</div>
                    <div className="mt-1 text-[#15392D]">
                      <strong>{skus.length}</strong> SKUs ·{" "}
                      <strong>{allocations.filter((a) => a.enabled).length}</strong> warehouse allocations
                    </div>
                    <div className="mt-1 text-[#5C7065]">
                      {defaultPriority} SLA · {driverMode} drivers · {trackingInterval}s GPS
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#C5D4B4] bg-[#DFE8D3]/70 p-4">
                    <div className="text-[10px] font-semibold tracking-wider text-[#1D4A35] uppercase">Team Invitations</div>
                    <div className="mt-1 text-[#15392D]">
                      You launch immediately as <strong>Owner</strong>. Invite Managers, Inventory Staff & Drivers anytime inside{" "}
                      <strong>Settings → Employee Invitations</strong>.
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Sleek Footer Actions */}
          <div className="mt-7 flex items-center justify-between border-t border-[#E6DEC8] pt-4 text-xs">
            <button
              type="button"
              disabled={step === 0 || submitting}
              onClick={() => {
                setFieldErrors({});
                setStep((s) => Math.max(0, s - 1));
              }}
              className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-4 py-2 font-medium text-[#5C7065] hover:text-[#15392D] disabled:opacity-40"
            >
              ← Back
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {step >= 1 && step < STEPS.length - 1 ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCompleteOnboarding(true)}
                  className="rounded-lg border border-[#1D4A35]/40 bg-[#FAF7F0] px-3.5 py-2 font-medium text-[#1D4A35] hover:bg-[#DFE8D3]/60 disabled:opacity-50"
                >
                  Save &amp; Finish Later in Dashboard
                </button>
              ) : null}

              {step === 3 ? (
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-4 py-2 font-medium text-[#5C7065] hover:text-[#15392D]"
                >
                  Skip to Review
                </button>
              ) : null}

              {step < STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={validateAndNext}
                  className="rounded-lg bg-[#1D4A35] px-5 py-2 font-semibold text-[#FAF7F0] shadow-xs hover:bg-[#15392D]"
                >
                  Continue →
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCompleteOnboarding(false)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1D4A35] px-5 py-2.5 font-semibold text-[#FAF7F0] shadow-sm hover:bg-[#15392D] disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  {submitting ? "Launching Workspace..." : "Launch Control Tower"}
                </button>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
