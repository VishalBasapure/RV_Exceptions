"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchShipmentEvidence } from "@/lib/procurementService";
import { useToast } from "@/components/Toast";
import type { EvidenceType, ShipmentEvidence } from "@/types/domain";
import { Camera, CheckCircle2, ExternalLink, Loader2, ShieldAlert, Upload } from "lucide-react";

export function ShipmentEvidencePanel({
  shipmentId,
  allowedUploadTypes,
}: {
  shipmentId: string;
  allowedUploadTypes: EvidenceType[];
}) {
  const toast = useToast();
  const [items, setItems] = useState<ShipmentEvidence[]>([]);
  const [migrationPending, setMigrationPending] = useState(false);
  const [uploadingType, setUploadingType] = useState<EvidenceType | null>(null);
  const [r2Notice, setR2Notice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchShipmentEvidence(shipmentId);
      setItems(res.items);
      setMigrationPending(res.migrationPending);
    } catch {
      // RLS may hide evidence if user lacks can_view_evidence
    }
  }, [shipmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (evidenceType: EvidenceType, file: File | null) => {
    if (!file) return;
    setUploadingType(evidenceType);
    setR2Notice(null);
    try {
      const presignRes = await fetch("/api/evidence/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipment_id: shipmentId,
          evidence_type: evidenceType,
          mime_type: file.type || "image/jpeg",
          file_size_bytes: file.size,
        }),
      });
      const presign = (await presignRes.json()) as {
        r2Configured?: boolean;
        required?: boolean;
        objectKey?: string;
        uploadUrl?: string;
        error?: string;
      };

      if (!presignRes.ok) {
        throw new Error(presign.error ?? "Failed to request upload URL");
      }

      if (!presign.r2Configured || !presign.uploadUrl || !presign.objectKey) {
        setR2Notice(presign.error ?? "R2 credentials not finalized; photo upload is optional for now.");
        toast.info("Cloudflare R2 not finalized yet — photo remains optional.");
        return;
      }

      const putRes = await fetch(presign.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error(`R2 upload failed (${putRes.status})`);
      }

      let gpsLat: number | null = null;
      let gpsLng: number | null = null;
      let gpsAcc: number | null = null;
      if (typeof navigator !== "undefined" && navigator.geolocation) {
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              gpsLat = pos.coords.latitude;
              gpsLng = pos.coords.longitude;
              gpsAcc = pos.coords.accuracy;
              resolve();
            },
            () => resolve(),
            { timeout: 2500, maximumAge: 10_000 }
          );
        });
      }

      const verifyRes = await fetch("/api/evidence/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipment_id: shipmentId,
          evidence_type: evidenceType,
          object_key: presign.objectKey,
          mime_type: file.type || "image/jpeg",
          file_size_bytes: file.size,
          gps_lat: gpsLat,
          gps_lng: gpsLng,
          gps_accuracy_m: gpsAcc,
          captured_at: new Date().toISOString(),
        }),
      });
      const verified = (await verifyRes.json()) as { error?: string };
      if (!verifyRes.ok) {
        throw new Error(verified.error ?? "R2 object verification failed");
      }

      await load();
      toast.success(`${evidenceType} evidence verified & saved to R2.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Evidence upload failed");
    } finally {
      setUploadingType(null);
    }
  };

  const handleView = async (id: string) => {
    try {
      const res = await fetch(`/api/evidence/view?id=${encodeURIComponent(id)}`);
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error ?? "Unable to generate signed view URL");
      }
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to open photo");
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-[#DCD0BA] bg-[#FAF7F0] p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-[#15392D]">
          <Camera className="h-4 w-4 text-[#1D4A35]" />
          <span>Shipment Photo Evidence (Private R2)</span>
        </div>
        <span className="text-[10px] text-[#5C7065]">
          {process.env.NEXT_PUBLIC_REQUIRE_R2_PHOTOS === "true" ? "Required per stage" : "Optional until R2 finalized"}
        </span>
      </div>

      {migrationPending ? (
        <div className="flex items-center gap-2 rounded-lg border border-[#DFC99B] bg-[#F5E9CE] px-3 py-2 text-[11px] text-[#6B4A10]">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>Apply migration 003 to enable verified R2 evidence records.</span>
        </div>
      ) : null}

      {r2Notice ? (
        <div className="rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2 text-[11px] text-[#5C7065]">
          {r2Notice}
        </div>
      ) : null}

      {allowedUploadTypes.length > 0 && !migrationPending ? (
        <div className="flex flex-wrap gap-2">
          {allowedUploadTypes.map((etype) => (
            <label
              key={etype}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1D4A35]/40 bg-[#F7F2E8] px-3 py-1.5 font-semibold text-[#15392D] hover:bg-[#DFE8D3]/60"
            >
              {uploadingType === etype ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              <span>Upload {etype} Photo</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploadingType !== null}
                onChange={(e) => void handleUpload(etype, e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
          ))}
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="space-y-1.5">
          {items.map((ev) => (
            <div
              key={ev.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DCD0BA] bg-[#F7F2E8] px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-[#1D4A35]" />
                <div>
                  <div className="font-semibold text-[#15392D]">
                    {ev.evidence_type} · {Math.round(ev.file_size_bytes / 1024)} KB
                  </div>
                  <div className="text-[10px] text-[#5C7065]">
                    {new Date(ev.captured_at).toLocaleString()}
                    {ev.gps_lat != null && ev.gps_lng != null
                      ? ` · GPS ${ev.gps_lat.toFixed(4)}, ${ev.gps_lng.toFixed(4)}`
                      : ""}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleView(ev.id)}
                className="inline-flex items-center gap-1 rounded border border-[#DCD0BA] bg-[#FAF7F0] px-2.5 py-1 text-[11px] font-semibold text-[#1D4A35]"
              >
                <ExternalLink className="h-3 w-3" /> View
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-[11px] text-[#5C7065]">No verified R2 photographs attached yet.</div>
      )}
    </div>
  );
}
