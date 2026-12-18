"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/client";
import {
  Award,
  BarChart3,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  MapPin,
  Package,
  Route,
  ShieldCheck,
  Truck,
  Users,
} from "lucide-react";

const LottiePulse = dynamic(
  () => import("@/components/LottiePulse").then((m) => m.LottiePulse),
  { ssr: false }
);

export function LandingHome({ initialError = null }: { initialError?: string | null }) {
  const [signingIn, setSigningIn] = useState(false);
  const [err, setErr] = useState<string | null>(initialError);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setErr(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      });
      if (error) {
        setErr(error.message);
        setSigningIn(false);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Unable to start Google Sign-In");
      setSigningIn(false);
    }
  };

  const capabilities = [
    {
      icon: MapPin,
      title: "Live Fleet & Device GPS Tracking",
      desc: "Real mobile driver GPS fixes with stale-signal detection, corridor progress, and verified delivery proof — never simulated.",
    },
    {
      icon: Package,
      title: "Predictive SKU Inventory",
      desc: "Tracks warehouse stock, reorder points, and 7-day demand vs forecast with one-click Purchase Order restocking.",
    },
    {
      icon: ClipboardCheck,
      title: "Inbound Procurement & Quality Inspection",
      desc: "Supplier-to-warehouse assignments, PO approvals, incoming delivery stages, and accepted vs damaged goods receiving.",
    },
    {
      icon: BarChart3,
      title: "Supplier Quality & Linear Regression",
      desc: "Automated reliability scorecards plus OLS linear regression quality trend forecasting and actionable supplier suggestions.",
    },
    {
      icon: Route,
      title: "Route Optimizer & ML Risk Scoring",
      desc: "Dual-XGBoost ETA & route risk scoring with NetworkX multi-stop corridor optimization.",
    },
    {
      icon: Bot,
      title: "Gemini AI Operations Copilot",
      desc: "Ask natural-language questions about delays, stockouts, or purchase orders grounded in your live Supabase workspace.",
    },
  ];

  const workflow = [
    {
      step: "01",
      title: "Onboard Your Workspace",
      desc: "Sign in with Google, configure your company profile, add warehouses, and invite Managers, Staff, and Drivers.",
    },
    {
      step: "02",
      title: "Import SKUs & Suppliers",
      desc: "Upload your product catalogue and supplier roster via CSV Bulk Import and assign suppliers to each warehouse.",
    },
    {
      step: "03",
      title: "Restock & Inspect Inbound",
      desc: "Low-stock SKUs trigger Purchase Orders in Procurement; managers inspect incoming goods and update usable stock.",
    },
    {
      step: "04",
      title: "Dispatch & Track Outbound",
      desc: "Assign drivers to outbound deliveries, capture packing/pickup/delivery photos, and monitor live device GPS.",
    },
  ];

  const roles = [
    { role: "Owner & Admin", desc: "Full organization configuration, warehouses, suppliers, team permissions, and analytics." },
    { role: "Warehouse Manager", desc: "Assigned warehouse inventory, restock POs, incoming deliveries, quality inspection, and dispatch." },
    { role: "Inventory Staff", desc: "Shelf stock updates, packing evidence capture, and authorized goods receiving." },
    { role: "Driver", desc: "Mobile-first /driver console for assigned outbound deliveries, live GPS sharing, and delivery proof." },
  ];

  return (
    <div className="min-h-screen w-full bg-[#EEE5D4] text-[#15392D]">
      {/* Full-Width Split Hero: Left Sign-In Sidebar + Right Brand Story */}
      <div className="grid min-h-[84vh] w-full grid-cols-1 border-b border-[#DCD0BA] lg:grid-cols-12">
        {/* Left: Full-Height Sign-In Panel */}
        <section className="flex flex-col justify-between border-b border-[#DCD0BA] bg-[#FAF7F0] p-8 lg:col-span-4 lg:border-r lg:border-b-0 lg:p-10">
          <div className="flex items-center gap-3">
            <svg width="36" height="36" viewBox="0 0 32 32" fill="none" className="shrink-0">
              <rect width="32" height="32" rx="7" fill="#15392D" />
              <path d="M16 4.5L26 10.2V21.8L16 27.5L6 21.8V10.2L16 4.5Z" fill="#EEE5D4" />
              <path d="M16 8.3L22.2 11.9V20.1L16 23.7L9.8 20.1V11.9L16 8.3Z" fill="#B68A52" />
              <path d="M6 10.2L16 15.9M16 15.9L21.4 12.8M16 16.5V27.5" stroke="#15392D" strokeWidth="1.6" />
            </svg>
            <div>
              <div className="text-lg font-bold tracking-tight text-[#15392D]">No Cap Delivery</div>
              <div className="text-[11px] font-medium text-[#5C7065]">Supply Chain Control Tower</div>
            </div>
          </div>

          <div className="my-auto space-y-5 py-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1 text-[10px] font-bold tracking-wider text-[#1D4A35] uppercase">
              <Truck className="h-3.5 w-3.5 text-[#F2462E]" />
              <span>Workspace Access</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-[#15392D]">
              Sign in to your supply chain workspace
            </h1>
            <p className="text-xs leading-relaxed text-[#5C7065]">
              Continue with your Google account to launch your Control Tower, create a new organization, or join an
              invited team as a Manager, Inventory Staff, or Driver.
            </p>

            {err ? (
              <div className="rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] px-3.5 py-2.5 text-xs text-[#C9331E]">
                {err}
              </div>
            ) : null}

            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleGoogleSignIn()}
              className="flex w-full items-center justify-center gap-3 rounded-xl bg-[#15392D] px-5 py-3.5 text-xs font-semibold text-[#FAF7F0] shadow-xs transition-colors hover:bg-[#1D4A35] disabled:opacity-60"
            >
              {signingIn ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.31-2.04 3.02l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.41-.19-2.08H12z"
                  />
                  <path
                    fill="#4285F4"
                    d="M12 22c2.7 0 4.97-.9 6.63-2.43l-3.3-2.56c-.91.61-2.08.97-3.33.97-2.56 0-4.73-1.73-5.5-4.06H3.09v2.64A9.99 9.99 0 0 0 12 22z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M6.5 13.92A5.99 5.99 0 0 1 6.18 12c0-.66.11-1.31.32-1.92V7.44H3.09A9.99 9.99 0 0 0 2 12c0 1.61.39 3.14 1.09 4.56l3.41-2.64z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 6.02c1.47 0 2.79.51 3.83 1.5l2.87-2.87C16.96 3.04 14.7 2 12 2a9.99 9.99 0 0 0-8.91 5.44l3.41 2.64c.77-2.33 2.94-4.06 5.5-4.06z"
                  />
                </svg>
              )}
              <span>{signingIn ? "Connecting to Google…" : "Continue with Google"}</span>
            </button>

            <a
              href="#story"
              className="inline-flex w-full items-center justify-center rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] px-5 py-3 text-xs font-semibold text-[#15392D] hover:bg-[#EEE5D4]"
            >
              Read Platform Documentation ↓
            </a>
          </div>

          <div className="flex items-center gap-2 border-t border-[#E6DEC8] pt-4 text-[11px] text-[#5C7065]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#1D4A35]" />
            <span>Google SSO · Multi-Tenant RLS · Cloudflare R2 Evidence</span>
          </div>
        </section>

        {/* Right: Full-Bleed Brand Story & Visual Showcase */}
        <section className="flex flex-col justify-between bg-[#15392D] text-[#EEE5D4] lg:col-span-8">
          <div className="relative h-64 w-full overflow-hidden sm:h-72">
            <img
              src="/images/warehouse-blr.jpg"
              alt="Warehouse logistics operations"
              className="h-full w-full object-cover opacity-55"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#15392D] via-[#15392D]/35 to-transparent" />
            <div className="absolute right-8 bottom-6 left-8 flex items-end justify-between gap-4">
              <div>
                <span className="inline-block rounded-full bg-[#F2462E] px-3 py-1 text-[10px] font-bold tracking-wider text-[#FAF7F0] uppercase">
                  Brand Story · Built For Real Operations
                </span>
                <h2 className="mt-2 text-2xl font-bold text-[#FFF8ED] sm:text-4xl">
                  From supplier dock to customer doorstep — without blind spots.
                </h2>
              </div>
              <div className="hidden h-16 w-16 shrink-0 sm:block">
                <LottiePulse className="h-full w-full" />
              </div>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-6 p-8 lg:p-10">
            <div className="space-y-3">
              <p className="text-sm leading-relaxed text-[#DFE8D3]">
                Supply chains break when incoming vendor restocks get mixed up with outgoing customer deliveries.{" "}
                <strong className="text-[#FFF8ED]">No Cap Delivery</strong> separates them cleanly: external suppliers
                deliver into your warehouses through structured Purchase Orders and quality inspections, while your
                own fleet shares real mobile GPS, R2 photo proof, and live ETAs on outbound routes.
              </p>
              <p className="text-xs leading-relaxed text-[#C1CDBC]">
                Every stock movement, goods receipt, delivery checkpoint, and supplier quality score is recorded in an
                isolated multi-tenant PostgreSQL ledger with role-based permissions for Owners, Admins, Managers,
                Inventory Staff, and Drivers.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/60 p-4">
                <Package className="h-5 w-5 text-[#F57C3A]" />
                <div className="mt-2.5 text-sm font-bold text-[#FFF8ED]">Inbound Procurement</div>
                <div className="mt-1 text-xs text-[#C1CDBC]">
                  Supplier-warehouse assignments, POs, incoming deliveries, and accepted vs damaged inspection.
                </div>
              </div>
              <div className="rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/60 p-4">
                <MapPin className="h-5 w-5 text-[#F57C3A]" />
                <div className="mt-2.5 text-sm font-bold text-[#FFF8ED]">Outbound Live GPS</div>
                <div className="mt-1 text-xs text-[#C1CDBC]">
                  Real device GPS tracking, stale-signal alerts, route optimization, and R2 photo proof.
                </div>
              </div>
              <div className="rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/60 p-4">
                <Bot className="h-5 w-5 text-[#F57C3A]" />
                <div className="mt-2.5 text-sm font-bold text-[#FFF8ED]">ML &amp; Gemini Copilot</div>
                <div className="mt-1 text-xs text-[#C1CDBC]">
                  OLS quality trend regression, XGBoost risk prediction, and live Gemini 2.5 Q&amp;A.
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Full-Width Below-the-Fold Documentation */}
      <div id="story" className="w-full space-y-10 px-6 py-10 md:px-10">
        {/* Capabilities */}
        <section className="space-y-4">
          <div>
            <div className="text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
              WHAT WE HAVE BUILT &amp; OFFER
            </div>
            <h2 className="mt-0.5 text-2xl font-bold text-[#15392D]">Complete Operational Capabilities</h2>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {capabilities.map((c) => (
              <div
                key={c.title}
                className="flex flex-col justify-between rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-5"
              >
                <div>
                  <div className="inline-flex rounded-lg bg-[#E2EFE6] p-2.5 text-[#1D4A35]">
                    <c.icon className="h-4 w-4" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[#15392D]">{c.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#5C7065]">{c.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Workflow + Roles */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-[#DCD0BA] bg-[#15392D] p-6 text-[#EEE5D4] lg:col-span-7">
            <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#C1CDBC] uppercase">
              <Award className="h-3.5 w-3.5 text-[#F2462E]" />
              <span>END-TO-END WORKFLOW</span>
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#FFF8ED]">How It Works</h2>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {workflow.map((w) => (
                <div key={w.step} className="rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/60 p-4">
                  <div className="font-mono-num text-xs font-bold text-[#F57C3A]">STEP {w.step}</div>
                  <div className="mt-1 text-sm font-bold text-[#FFF8ED]">{w.title}</div>
                  <p className="mt-1 text-xs leading-relaxed text-[#DFE8D3]">{w.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] p-6 lg:col-span-5">
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
                <Users className="h-3.5 w-3.5 text-[#1D4A35]" />
                <span>ROLE-BASED ACCESS</span>
              </div>
              <h2 className="text-xl font-bold text-[#15392D]">Built For Every Team Role</h2>
              <div className="space-y-2.5">
                {roles.map((r) => (
                  <div key={r.role} className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-3">
                    <div className="text-xs font-bold text-[#15392D]">{r.role}</div>
                    <div className="mt-0.5 text-[11px] text-[#5C7065]">{r.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6DEC8] pt-4 text-xs text-[#5C7065]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-[#1D4A35]" />
                Zero mock data · Real-time Supabase sync
              </span>
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                className="rounded-lg bg-[#F2462E] px-4 py-2 font-semibold text-[#FAF7F0] hover:bg-[#D93B25]"
              >
                Get Started →
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
