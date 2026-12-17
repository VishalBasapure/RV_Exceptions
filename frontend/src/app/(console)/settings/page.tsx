"use client";

import Link from "next/link";
import { HUB_LOCATIONS } from "@/lib/mockData";
import { PRIMARY_WAREHOUSE_CODE, useEnabledWarehouses } from "@/lib/warehousePrefs";
import { ArrowRight, CheckCircle2, Settings as SettingsIcon, Warehouse } from "lucide-react";

export default function SettingsPage() {
  const { enabledCodes, multiWarehouseEnabled, toggleWarehouse, enableSingleOnly, enableAll } = useEnabledWarehouses();
  const allCodes = HUB_LOCATIONS.map((h) => h.code);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-semibold tracking-widest text-[#5C7065] uppercase">
            <span>WORKSPACE SETTINGS</span>
            <span className="h-px w-10 bg-[#C9BCA5]" />
          </div>
          <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#15392D]">Warehouses & Scope</h1>
          <p className="text-xs text-[#5C7065]">
            Keep one primary warehouse for a clean overview, or enable regional branches when you want network-wide stock predictions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/inventory"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 text-xs font-semibold text-[#15392D] hover:border-[#1D4A35]"
          >
            Go to Inventory <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/overview"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D]"
          >
            Back to Control Tower
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <button
          type="button"
          onClick={enableSingleOnly}
          className={`rounded-xl border p-4 text-left transition-colors ${
            !multiWarehouseEnabled
              ? "border-[#1D4A35] bg-[#DFE8D3] ring-1 ring-[#1D4A35]"
              : "border-[#DCD0BA] bg-[#F7F2E8] hover:border-[#1D4A35]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-[#15392D]">1. Single Warehouse (Recommended)</span>
            {!multiWarehouseEnabled ? <CheckCircle2 className="h-4 w-4 text-[#1D4A35]" /> : null}
          </div>
          <p className="mt-1 text-xs text-[#5C7065]">
            Focus only on <strong>Peenya Warehouse (BLR)</strong>. Keeps stock, shortages, and restocking simple and easy to read.
          </p>
        </button>

        <button
          type="button"
          onClick={() => enableAll(allCodes)}
          className={`rounded-xl border p-4 text-left transition-colors ${
            multiWarehouseEnabled
              ? "border-[#1D4A35] bg-[#DFE8D3] ring-1 ring-[#1D4A35]"
              : "border-[#DCD0BA] bg-[#F7F2E8] hover:border-[#1D4A35]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-[#15392D]">2. Include More Warehouses ({enabledCodes.length}/9 active)</span>
            {multiWarehouseEnabled ? <CheckCircle2 className="h-4 w-4 text-[#1D4A35]" /> : null}
          </div>
          <p className="mt-1 text-xs text-[#5C7065]">
            Expand stock predictions and warehouse utilization across regional hubs & branches in Bengaluru and Karnataka.
          </p>
        </button>
      </div>

      <section className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DCD0BA] pb-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#15392D]">
            <SettingsIcon className="h-4 w-4 text-[#1D4A35]" />
            <span>Select Active Warehouses & Branches</span>
          </div>
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={enableSingleOnly}
              className="rounded-lg border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1 font-medium text-[#5C7065] hover:text-[#15392D]"
            >
              Primary Only
            </button>
            <button
              type="button"
              onClick={() => enableAll(allCodes)}
              className="rounded-lg bg-[#1D4A35] px-2.5 py-1 font-medium text-[#EEE5D4] hover:bg-[#15392D]"
            >
              Include All 9
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {HUB_LOCATIONS.map((hub) => {
            const isPrimary = hub.code === PRIMARY_WAREHOUSE_CODE;
            const checked = enabledCodes.includes(hub.code);
            return (
              <label
                key={hub.id}
                className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-xs transition-colors ${
                  checked ? "border-[#1D4A35] bg-[#FAF7F0]" : "border-[#DCD0BA] bg-[#EEE5D4]/60 opacity-80"
                } ${isPrimary ? "cursor-default" : "cursor-pointer hover:border-[#1D4A35]"}`}
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#DFE8D3] text-[#1D4A35]">
                    <Warehouse className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-[#15392D]">
                      {hub.name} <span className="font-mono-num text-[11px] text-[#5C7065]">({hub.code})</span>
                    </div>
                    <div className="text-[11px] text-[#5C7065]">
                      {isPrimary ? "Primary Warehouse (always included)" : hub.kind}
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isPrimary}
                  onChange={() => toggleWarehouse(hub.code)}
                  className="h-4 w-4 accent-[#1D4A35]"
                />
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
