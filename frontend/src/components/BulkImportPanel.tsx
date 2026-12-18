"use client";

import { useState } from "react";
import { useSupplyChain } from "@/components/Providers";
import { useToast } from "@/components/Toast";
import {
  recordInventoryTransaction,
  upsertSupplier,
  upsertSupplierProduct,
} from "@/lib/procurementService";
import type { SkuItem, Supplier } from "@/types/domain";
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";

type ImportCategory = "skus" | "suppliers" | "warehouses" | "opening_inventory" | "supplier_products";

const CATEGORY_SCHEMAS: Record<
  ImportCategory,
  { label: string; required: string[]; optional: string[] }
> = {
  skus: {
    label: "Products & SKUs",
    required: ["sku_code", "name"],
    optional: ["category", "unit", "case_weight_kg", "barcode", "purchase_price", "selling_price", "reorder_level"],
  },
  suppliers: {
    label: "Suppliers",
    required: ["code", "name"],
    optional: ["contact_person", "email", "phone", "address", "payment_terms"],
  },
  warehouses: {
    label: "Warehouses & Branches",
    required: ["code", "name"],
    optional: ["warehouse_type", "city", "state", "country", "address", "lat", "lng", "capacity_cases"],
  },
  opening_inventory: {
    label: "Opening Inventory",
    required: ["warehouse_code", "sku_code", "quantity"],
    optional: ["reason"],
  },
  supplier_products: {
    label: "Supplier-Product Links",
    required: ["supplier_code", "sku_code", "agreed_purchase_price"],
    optional: ["min_order_qty", "expected_lead_time_days"],
  },
};

function parseCsvRows(text: string): { headers: string[]; rows: string[][] } {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === "," || ch === "\t") {
      currentRow.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || (ch === "\r" && next === "\n")) {
      if (ch === "\r") i++;
      currentRow.push(cell.trim());
      if (currentRow.some((c) => c.length > 0)) lines.push(currentRow);
      currentRow = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  currentRow.push(cell.trim());
  if (currentRow.some((c) => c.length > 0)) lines.push(currentRow);

  if (lines.length === 0) return { headers: [], rows: [] };
  return { headers: lines[0], rows: lines.slice(1) };
}

export function BulkImportPanel({
  suppliers,
  skus,
  onImported,
}: {
  suppliers: Supplier[];
  skus: SkuItem[];
  onImported: () => Promise<void>;
}) {
  const { state, upsertSku, upsertWarehouse, refreshFromDb } = useSupplyChain();
  const toast = useToast();
  const orgId = state.saasContext?.organization?.id ?? "";

  const [category, setCategory] = useState<ImportCategory>("skus");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<{ row: number; reason: string }[]>([]);
  const [importing, setImporting] = useState(false);
  const [summary, setSummary] = useState<{ imported: number; skipped: number } | null>(null);

  const schema = CATEGORY_SCHEMAS[category];
  const allFields = [...schema.required, ...schema.optional];

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setSummary(null);
    setErrors([]);
    const text = await file.text();
    const parsed = parseCsvRows(text);
    setHeaders(parsed.headers);
    setRows(parsed.rows);

    const autoMap: Record<string, string> = {};
    for (const f of allFields) {
      const match = parsed.headers.find(
        (h) => h.toLowerCase().replace(/[^a-z0-9]/g, "") === f.toLowerCase().replace(/[^a-z0-9]/g, "")
      );
      if (match) autoMap[f] = match;
    }
    setMapping(autoMap);
    validateRows(parsed.headers, parsed.rows, autoMap, category);
  };

  const getVal = (row: string[], hdrs: string[], field: string, mapObj: Record<string, string>) => {
    const col = mapObj[field];
    if (!col) return "";
    const idx = hdrs.indexOf(col);
    return idx >= 0 ? (row[idx] ?? "").trim() : "";
  };

  const validateRows = (
    hdrs: string[],
    dataRows: string[][],
    mapObj: Record<string, string>,
    cat: ImportCategory
  ) => {
    const errs: { row: number; reason: string }[] = [];
    const seenKeys = new Set<string>();
    const existingSkuCodes = new Set(skus.map((s) => s.sku_code.toUpperCase()));
    const existingSupCodes = new Set(suppliers.map((s) => s.code.toUpperCase()));
    const sch = CATEGORY_SCHEMAS[cat];

    dataRows.forEach((r, idx) => {
      const rowNum = idx + 2;
      for (const req of sch.required) {
        if (!getVal(r, hdrs, req, mapObj)) {
          errs.push({ row: rowNum, reason: `Missing required field "${req}"` });
          return;
        }
      }
      if (cat === "skus") {
        const code = getVal(r, hdrs, "sku_code", mapObj).toUpperCase();
        if (seenKeys.has(code)) errs.push({ row: rowNum, reason: `Duplicate SKU "${code}" in file` });
        seenKeys.add(code);
      } else if (cat === "suppliers") {
        const code = getVal(r, hdrs, "code", mapObj).toUpperCase();
        if (seenKeys.has(code)) errs.push({ row: rowNum, reason: `Duplicate Supplier "${code}" in file` });
        seenKeys.add(code);
      } else if (cat === "opening_inventory") {
        const qty = Number(getVal(r, hdrs, "quantity", mapObj));
        if (!Number.isFinite(qty) || qty <= 0) {
          errs.push({ row: rowNum, reason: "Opening quantity must be > 0" });
        }
      }
    });

    setErrors(errs);
    return errs;
  };

  const downloadErrorReport = () => {
    const csv = ["Row,Error", ...errors.map((e) => `${e.row},"${e.reason.replace(/"/g, '""')}"`)].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `import-errors-${category}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (!orgId || rows.length === 0) return;
    const freshErrors = validateRows(headers, rows, mapping, category);
    const errorRowNums = new Set(freshErrors.map((e) => e.row));
    setImporting(true);
    let imported = 0;
    let skipped = 0;
    const runtimeErrors: { row: number; reason: string }[] = [...freshErrors];

    try {
      const whByCode = new Map(state.warehouses.map((w) => [w.code.toUpperCase(), w]));
      const skuByCode = new Map(
        [...state.skus, ...skus].map((s) => [s.sku_code.toUpperCase(), s])
      );
      const supByCode = new Map(suppliers.map((s) => [s.code.toUpperCase(), s]));

      for (let i = 0; i < rows.length; i++) {
        const rowNum = i + 2;
        if (errorRowNums.has(rowNum)) {
          skipped++;
          continue;
        }
        const r = rows[i];
        try {
          if (category === "skus") {
            const barcodeVal = getVal(r, headers, "barcode", mapping);
            const pPrice = getVal(r, headers, "purchase_price", mapping);
            const sPrice = getVal(r, headers, "selling_price", mapping);
            const reord = getVal(r, headers, "reorder_level", mapping);
            await upsertSku({
              sku_code: getVal(r, headers, "sku_code", mapping).toUpperCase(),
              name: getVal(r, headers, "name", mapping),
              category: getVal(r, headers, "category", mapping) || "General",
              unit: getVal(r, headers, "unit", mapping) || "Case",
              case_weight_kg: Number(getVal(r, headers, "case_weight_kg", mapping) || 10),
              barcode: barcodeVal || undefined,
              purchase_price: pPrice !== "" ? Number(pPrice) : undefined,
              selling_price: sPrice !== "" ? Number(sPrice) : undefined,
              reorder_level: reord !== "" ? Number(reord) : undefined,
            });
          } else if (category === "suppliers") {
            await upsertSupplier(orgId, {
              code: getVal(r, headers, "code", mapping).toUpperCase(),
              name: getVal(r, headers, "name", mapping),
              contact_person: getVal(r, headers, "contact_person", mapping),
              email: getVal(r, headers, "email", mapping),
              phone: getVal(r, headers, "phone", mapping),
              address: getVal(r, headers, "address", mapping),
              payment_terms: getVal(r, headers, "payment_terms", mapping) || "NET_30",
            });
          } else if (category === "warehouses") {
            await upsertWarehouse({
              code: getVal(r, headers, "code", mapping).toUpperCase(),
              name: getVal(r, headers, "name", mapping),
              warehouse_type: (getVal(r, headers, "warehouse_type", mapping) as "WAREHOUSE" | "BRANCH" | "HUB") || "WAREHOUSE",
              city: getVal(r, headers, "city", mapping) || undefined,
              state: getVal(r, headers, "state", mapping) || undefined,
              country: getVal(r, headers, "country", mapping) || "India",
              address: getVal(r, headers, "address", mapping) || undefined,
              lat: Number(getVal(r, headers, "lat", mapping) || 13.0285),
              lng: Number(getVal(r, headers, "lng", mapping) || 77.5197),
              capacity_cases: Number(getVal(r, headers, "capacity_cases", mapping) || 5000),
              status: "ACTIVE",
            });
          } else if (category === "opening_inventory") {
            const wh = whByCode.get(getVal(r, headers, "warehouse_code", mapping).toUpperCase());
            const sku = skuByCode.get(getVal(r, headers, "sku_code", mapping).toUpperCase());
            if (!wh || !sku) throw new Error("Unknown warehouse_code or sku_code");
            await recordInventoryTransaction(orgId, {
              warehouse_id: wh.id,
              sku_id: sku.id,
              transaction_type: "OPENING_STOCK",
              quantity_delta: Number(getVal(r, headers, "quantity", mapping)),
              reason: getVal(r, headers, "reason", mapping) || "Bulk CSV opening stock import",
            });
          } else if (category === "supplier_products") {
            const sup = supByCode.get(getVal(r, headers, "supplier_code", mapping).toUpperCase());
            const sku = skuByCode.get(getVal(r, headers, "sku_code", mapping).toUpperCase());
            if (!sup || !sku) throw new Error("Unknown supplier_code or sku_code");
            await upsertSupplierProduct(orgId, {
              supplier_id: sup.id,
              sku_id: sku.id,
              agreed_purchase_price: Number(getVal(r, headers, "agreed_purchase_price", mapping) || 0),
              min_order_qty: Number(getVal(r, headers, "min_order_qty", mapping) || 1),
              expected_lead_time_days: Number(getVal(r, headers, "expected_lead_time_days", mapping) || 3),
            });
          }
          imported++;
        } catch (err) {
          skipped++;
          runtimeErrors.push({
            row: rowNum,
            reason: err instanceof Error ? err.message : "Row import failed",
          });
        }
      }
      setErrors(runtimeErrors);
      setSummary({ imported, skipped });
      await Promise.all([onImported(), refreshFromDb()]);
      if (imported === 0 && skipped > 0) {
        toast.error(
          `Import failed (0 imported, ${skipped} skipped): ${runtimeErrors[0]?.reason ?? "Check error list below."}`
        );
      } else {
        toast.success(`Imported ${imported} records (${skipped} skipped).`);
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DEC8] pb-3">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-[#1D4A35]" />
          <div>
            <div className="font-bold text-[#15392D]">Bulk Data Import (CSV / Spreadsheet)</div>
            <div className="text-[11px] text-[#5C7065]">
              Upload CSV, map columns, inspect duplicates/validation errors, and import valid rows safely.
            </div>
          </div>
        </div>
        <select
          value={category}
          onChange={(e) => {
            const nextCat = e.target.value as ImportCategory;
            setCategory(nextCat);
            setHeaders([]);
            setRows([]);
            setErrors([]);
            setSummary(null);
          }}
          className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-1.5 font-semibold text-[#15392D]"
        >
          {Object.entries(CATEGORY_SCHEMAS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[#C9BCA5] bg-[#F7F2E8] p-3">
        <div className="text-[11px] text-[#5C7065]">
          Required columns:{" "}
          <span className="font-mono-num font-semibold text-[#15392D]">{schema.required.join(", ")}</span>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0] hover:bg-[#15392D]">
          <Upload className="h-3.5 w-3.5" />
          <span>Choose CSV File</span>
          <input
            type="file"
            accept=".csv,.tsv,.txt"
            onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
            className="hidden"
          />
        </label>
      </div>

      {headers.length > 0 ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {allFields.map((field) => (
              <label key={field} className="block space-y-1">
                <span className="text-[10px] font-semibold text-[#5C7065]">
                  {field} {schema.required.includes(field) ? "*" : ""}
                </span>
                <select
                  value={mapping[field] ?? ""}
                  onChange={(e) => {
                    const nextMap = { ...mapping, [field]: e.target.value };
                    setMapping(nextMap);
                    validateRows(headers, rows, nextMap, category);
                  }}
                  className="w-full rounded border border-[#DCD0BA] bg-[#F7F2E8] px-2 py-1 text-[11px]"
                >
                  <option value="">-- Unmapped --</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2">
            <div>
              Preview: <strong>{rows.length}</strong> rows ·{" "}
              <span className="text-[#1D4A35]">{Math.max(0, rows.length - errors.length)} valid</span> ·{" "}
              <span className={errors.length > 0 ? "font-semibold text-[#C9331E]" : "text-[#5C7065]"}>
                {errors.length} flagged
              </span>
            </div>
            <div className="flex items-center gap-2">
              {errors.length > 0 ? (
                <button
                  type="button"
                  onClick={downloadErrorReport}
                  className="inline-flex items-center gap-1 rounded border border-[#F3C0B8] bg-[#FBEAE6] px-2.5 py-1 text-[11px] font-semibold text-[#C9331E]"
                >
                  <Download className="h-3 w-3" /> Error CSV
                </button>
              ) : null}
              <button
                type="button"
                disabled={importing || rows.length === 0}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1D4A35] px-3 py-1.5 font-semibold text-[#FAF7F0] disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {importing ? "Importing..." : "Import Valid Rows"}
              </button>
            </div>
          </div>

          {errors.length > 0 ? (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] p-2.5 text-[11px] text-[#C9331E]">
              {errors.slice(0, 15).map((e, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>
                    Row {e.row}: {e.reason}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {summary ? (
            <div className="rounded-lg border border-[#C5D4B4] bg-[#DFE8D3] px-3 py-2 text-[11px] font-semibold text-[#15392D]">
              Import complete: {summary.imported} rows saved, {summary.skipped} skipped.
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
