import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createR2PresignedUrl, getR2Config, isR2PhotosRequired } from "@/lib/r2Server";

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const body = (await request.json()) as {
      shipment_id?: string;
      evidence_type?: string;
      mime_type?: string;
      file_size_bytes?: number;
    };

    const shipmentId = body.shipment_id?.trim() ?? "";
    const evidenceType = body.evidence_type?.trim() ?? "";
    const mimeType = body.mime_type?.trim() ?? "";
    const fileSize = Number(body.file_size_bytes ?? 0);

    if (!shipmentId || !["PACKING", "PICKUP", "DELIVERY"].includes(evidenceType)) {
      return NextResponse.json({ error: "Invalid shipment_id or evidence_type" }, { status: 400 });
    }
    if (!ALLOWED_MIME.has(mimeType)) {
      return NextResponse.json({ error: "Unsupported image format" }, { status: 400 });
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > 26_214_400) {
      return NextResponse.json({ error: "File size must be between 1 byte and 25 MB" }, { status: 400 });
    }

    const { data: ctxData } = await supabase.rpc("get_my_saas_context");
    const ctx = ctxData as {
      has_organization?: boolean;
      organization?: { id: string };
      membership?: { role?: string; status?: string };
    } | null;

    const orgId = ctx?.organization?.id;
    const role = ctx?.membership?.role;
    if (!ctx?.has_organization || !orgId || ctx?.membership?.status !== "ACTIVE") {
      return NextResponse.json({ error: "Active organization membership required" }, { status: 403 });
    }

    if (role === "DRIVER" && !["PICKUP", "DELIVERY"].includes(evidenceType)) {
      return NextResponse.json({ error: "Drivers can only upload PICKUP or DELIVERY evidence" }, { status: 403 });
    }
    if (role === "INVENTORY_STAFF" && evidenceType !== "PACKING") {
      return NextResponse.json({ error: "Inventory staff can only upload PACKING evidence" }, { status: 403 });
    }

    // RLS-scoped shipment lookup verifies user actually has access to this shipment
    const { data: ship, error: shipErr } = await supabase
      .from("shipments")
      .select("id, organization_id, driver_user_id")
      .eq("id", shipmentId)
      .eq("organization_id", orgId)
      .maybeSingle();

    if (shipErr || !ship) {
      return NextResponse.json({ error: "Shipment not found or access denied" }, { status: 403 });
    }
    if (role === "DRIVER" && ship.driver_user_id !== user.id) {
      return NextResponse.json({ error: "Driver not assigned to this shipment" }, { status: 403 });
    }

    const config = getR2Config();
    if (!config) {
      return NextResponse.json(
        {
          r2Configured: false,
          required: isR2PhotosRequired(),
          error: isR2PhotosRequired()
            ? "R2 credentials are missing on the server."
            : "Cloudflare R2 credentials not finalized yet; photo evidence is optional.",
        },
        { status: isR2PhotosRequired() ? 503 : 200 }
      );
    }

    const ext = mimeType.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
    const uniqueId = crypto.randomUUID();
    const objectKey = `${orgId}/${shipmentId}/${evidenceType.toLowerCase()}-${uniqueId}.${ext}`;
    const uploadUrl = createR2PresignedUrl({
      config,
      method: "PUT",
      objectKey,
      expiresInSeconds: 300,
      contentType: mimeType,
    });

    return NextResponse.json({
      r2Configured: true,
      required: isR2PhotosRequired(),
      bucketName: config.bucketName,
      objectKey,
      uploadUrl,
      expiresInSeconds: 300,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to prepare R2 upload" },
      { status: 500 }
    );
  }
}
