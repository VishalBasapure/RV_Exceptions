"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { createClient } from "@/lib/supabase/client";
import {
  ArrowRight,
  Award,
  BarChart3,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  MapPin,
  Package,
  ShieldCheck,
  Truck,
} from "lucide-react";

const LottiePulse = dynamic(() => import("@/components/LottiePulse").then((m) => m.LottiePulse), { ssr: false });

export function LandingHome() {
  const [signingIn, setSigningIn] = useState(false);
  const [err, setErr] = useState<string | null>(null);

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
      title: "Live Fleet & Driver GPS",
      desc: "Real device GPS tracking for outbound deliveries with stale-signal detection, corridor progress, and verified delivery proof.",
    },
    {
      icon: Package,
      title: "Predictive SKU Inventory",
      desc: "Tracks shelf stock, reorder points, and 7-day demand vs forecast across warehouses with one-click procurement restocking.",
    },
    {
      icon: ClipboardCheck,
      title: "Inbound Procurement & Inspection",
      desc: "Supplier-to-warehouse assignments, Purchase Orders, incoming delivery tracking, and accepted vs damaged goods receiving.",
    },
    {
      icon: BarChart3,
      title: "Supplier Quality & Linear Regression",
      desc: "Automated supplier reliability scorecards plus OLS linear regression quality trend forecasting and operational suggestions.",
    },
    {
      icon: ShieldCheck,
      title: "Multi-Tenant RBAC & Audit Trail",
      desc: "Strict organization isolation with Owner, Admin, Manager, Inventory Staff, and Driver roles plus immutable activity logs.",
    },
    {
      icon: Bot,
      title: "Gemini AI Operations Copilot",
      desc: "Ask natural-language questions about delays, stockouts, or purchase orders grounded in your live Supabase workspace data.",
    },
  ];

  const workflow = [
    {
      step: "01",
      title: "Create Your Workspace",
      desc: "Sign in with Google, register your organization, add warehouses, and invite Managers, Staff, and Drivers.",
    },
    {
      step: "02",
      title: "Import SKUs & Suppliers",
      desc: "Upload your product catalogue and supplier roster via CSV Bulk Import and map suppliers to warehouses.",
    },
    {
      step: "03",
      title: "Restock & Inspect Inbound",
      desc: "Low-stock items generate Purchase Orders in Procurement; managers inspect incoming goods and update usable stock.",
    },
    {
      step: "04",
      title: "Dispatch & Track Outbound",
      desc: "Assign drivers to outbound deliveries, capture packing/pickup/delivery photos, and monitor live device GPS.",
    },
  ];

  return (
    <div className="min-h-screen bg-[#EEE5D4] text-[#15392D]">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-[#DCD0BA] bg-[#EEE5D4]/95 px-6 py-3.5 backdrop-blur">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <svg width="32" height="32" viewBox="0 0 32 32" fill="none" className="shrink-0">
              <rect width="32" height="32" rx="7" fill="#15392D" />
              <path d="M16 4.5L26 10.2V21.8L16 27.5L6 21.8V10.2L16 4.5Z" fill="#EEE5D4" />
              <path d="M16 8.3L22.2 11.9V20.1L16 23.7L9.8 20.1V11.9L16 8.3Z" fill="#B68A52" />
              <path d="M6 10.2L16 15.9M16 15.9L21.4 12.8M16 15.9V27.5" stroke="#15392D" strokeWidth="1.6" />
            </svg>
            <div>
              <div className="text-base font-bold tracking-tight text-[#15392D]">No Cap Delivery</div>
              <div className="text-[11px] font-medium text-[#5C7065]">Supply Chain Control Tower</div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/login"
              className="hidden rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-4 py-2 text-xs font-semibold text-[#15392D] hover:bg-[#F7F2E8] sm:inline-flex"
            >
              Sign In
            </Link>
            <button
              type="button"
              disabled={signingIn}
              onClick={() => void handleGoogleSignIn()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#F2462E] px-4 py-2 text-xs font-semibold text-[#FAF7F0] shadow-xs hover:bg-[#D93B25] disabled:opacity-60"
            >
              {signingIn ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>Continue with Google · Create Workspace</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl space-y-10 px-6 py-10">
        {err ? (
          <div className="rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] px-4 py-3 text-xs text-[#C9331E]">
            {err}
          </div>
        ) : null}

        {/* Hero Section */}
        <section className="animate-pop-in grid grid-cols-1 items-center gap-8 rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] p-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1 text-[11px] font-semibold text-[#1D4A35]">
              <Truck className="h-3.5 w-3.5 text-[#F2462E]" />
              <span>MULTI-TENANT SUPPLY CHAIN &amp; LOGISTICS PLATFORM</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-[#15392D] sm:text-4xl">
              Your Supply Chain Operations, Connected and In Control.
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-[#5C7065]">
              No Cap Delivery separates <strong>Inbound Supplier Procurement</strong> from{" "}
              <strong>Outbound Driver Delivery Tracking</strong> — giving Owners, Managers, Inventory Staff, and
              Drivers one real-time workspace backed by Supabase RLS, Cloudflare R2 photo evidence, and Gemini AI.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1D4A35] px-5 py-3 text-xs font-semibold text-[#FAF7F0] shadow-xs hover:bg-[#15392D] disabled:opacity-60"
              >
                {signingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>Sign in with Google to Create Your Workspace</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#capabilities"
                className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] px-5 py-3 text-xs font-semibold text-[#15392D] hover:bg-[#EEE5D4]"
              >
                Explore Capabilities
              </a>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-6 text-center lg:col-span-4">
            <div className="h-28 w-28">
              <LottiePulse className="h-full w-full" />
            </div>
            <div className="mt-2 text-xs font-bold text-[#15392D]">Real-Time Operations Engine</div>
            <div className="mt-1 text-[11px] text-[#5C7065]">
              Live device GPS · Atomic Inventory Ledger · Automated Supplier Quality Scoring
            </div>
          </div>
        </section>

        {/* What We Offer */}
        <section id="capabilities" className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">PLATFORM CAPABILITIES</div>
              <h2 className="mt-0.5 text-xl font-bold text-[#15392D]">What We Offer &amp; Have Built</h2>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {capabilities.map((c) => (
              <div
                key={c.title}
                className="animate-pop-in flex flex-col justify-between rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-5"
              >
                <div>
                  <div className="inline-flex rounded-lg bg-[#E2EFE6] p-2 text-[#1D4A35]">
                    <c.icon className="h-4 w-4" />
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[#15392D]">{c.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#5C7065]">{c.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* End-to-End Operational Flow */}
        <section className="rounded-2xl border border-[#DCD0BA] bg-[#15392D] p-6 text-[#EEE5D4]">
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#C1CDBC] uppercase">
            <Award className="h-3.5 w-3.5 text-[#F2462E]" />
            <span>END-TO-END WORKFLOW</span>
          </div>
          <h2 className="mt-1 text-xl font-bold text-[#FFF8ED]">How No Cap Delivery Works</h2>
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {workflow.map((w) => (
              <div key={w.step} className="rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/60 p-4">
                <div className="font-mono-num text-xs font-bold text-[#F57C3A]">STEP {w.step}</div>
                <div className="mt-1 text-sm font-bold text-[#FFF8ED]">{w.title}</div>
                <p className="mt-1 text-xs leading-relaxed text-[#DFE8D3]">{w.desc}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEE5D4]/15 pt-4 text-xs text-[#C1CDBC]">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#8FC1A3]" />
              Google-only SSO authentication · Zero mock data in production
            </span>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              className="rounded-lg bg-[#F2462E] px-4 py-2 font-semibold text-[#FAF7F0] hover:bg-[#D93B25]"
            >
              Get Started →
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
