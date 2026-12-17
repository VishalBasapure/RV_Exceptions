"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "suppykodi_enabled_warehouses";
const CHANGE_EVENT = "suppykodi:warehouses-changed";

export const PRIMARY_WAREHOUSE_CODE = "BLR";

export function getEnabledWarehouses(): string[] {
  if (typeof window === "undefined") return [PRIMARY_WAREHOUSE_CODE];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [PRIMARY_WAREHOUSE_CODE];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.includes(PRIMARY_WAREHOUSE_CODE) ? parsed : [PRIMARY_WAREHOUSE_CODE, ...parsed];
    }
  } catch {
    // ignore storage errors
  }
  return [PRIMARY_WAREHOUSE_CODE];
}

export function setEnabledWarehouses(codes: string[]): void {
  if (typeof window === "undefined") return;
  const unique = Array.from(new Set([PRIMARY_WAREHOUSE_CODE, ...codes]));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(unique));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useEnabledWarehouses(): {
  enabledCodes: string[];
  multiWarehouseEnabled: boolean;
  setWarehouses: (codes: string[]) => void;
  toggleWarehouse: (code: string) => void;
  enableSingleOnly: () => void;
  enableAll: (allCodes: string[]) => void;
} {
  const [enabledCodes, setEnabledCodes] = useState<string[]>([PRIMARY_WAREHOUSE_CODE]);

  useEffect(() => {
    const sync = () => setEnabledCodes(getEnabledWarehouses());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setWarehouses = (codes: string[]) => {
    setEnabledWarehouses(codes);
    setEnabledCodes(getEnabledWarehouses());
  };

  const toggleWarehouse = (code: string) => {
    if (code === PRIMARY_WAREHOUSE_CODE) return;
    const current = getEnabledWarehouses();
    const next = current.includes(code) ? current.filter((c) => c !== code) : [...current, code];
    setWarehouses(next);
  };

  const enableSingleOnly = () => setWarehouses([PRIMARY_WAREHOUSE_CODE]);
  const enableAll = (allCodes: string[]) => setWarehouses(allCodes);

  return {
    enabledCodes,
    multiWarehouseEnabled: enabledCodes.length > 1,
    setWarehouses,
    toggleWarehouse,
    enableSingleOnly,
    enableAll,
  };
}
