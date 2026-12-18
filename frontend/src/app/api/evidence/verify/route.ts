import { NextResponse, type NextRequest } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getR2Config, verifyR2ObjectExists } from "@/lib/r2Server";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const config = getR2Config();
    if (!config) {
      return NextResponse.json({ error: "R2 storage is not configured on server" }, { status: 503 });
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    if (!serviceRoleKey || !supabaseUrl) {
      return NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY is required on server to register verified R2 evidence" },
        { status: 503 }
      );
    }

    const body = (await request.json()) as {
      shipment_id?: string;
      evidence_type?: string;
      object_key?: string;
      mime_type?: string;
      file_size_bytes?: number;
      gps_lat?: number | null;
      gps_lng?: number | null;
      gps_accuracy_m?: number | null;
      captured_at?: string;
      idempotency_key?: string;
    };

    const shipmentId = body.shipment_id?.trim() ?? "";
    const evidenceType = body.evidence_type?.trim() ?? "";
    const objectKey = body.object_key?.trim() ?? "";
    const mimeType = body.mime_type?.trim() ?? "";
    const fileSize = Number(body.file_size_bytes ?? 0);
    const idempotencyKey = body.idempotency_key?.trim() || `${shipmentId}-${evidenceType}-${objectKey}`;

    const { data: ctxData } = await supabase.rpc("get_my_saas_context");
    const ctx = ctxData as { organization?: { id: string } } | null;
    const orgId = ctx?.organization?.id;
    if (!orgId) {
      return NextResponse.json({ error: "Active organization required" }, { status: 403 });
    }

    if (!objectKey.startsWith(`${orgId}/${shipmentId}/`)) {
      return NextResponse.json({ error: "Invalid object key namespace" }, { status: 400 });
    }

    const head = await verifyR2ObjectExists({ config, objectKey });
    if (!head.exists) {
      return NextResponse.json(
        { error: "Uploaded object was not found in Cloudflare R2. Please retry upload." },
        { status: 400 }
      );
    }

    const admin = createAdminClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data, error } = await admin.rpc("register_verified_shipment_evidence", {
      p_org_id: orgId,
      p_shipment_id: shipmentId,
      p_evidence_type: evidenceType,
      p_bucket_name: config.bucketName,
      p_object_key: objectKey,
      p_mime_type: mimeType,
      p_file_size_bytes: head.contentLength ?? fileSize,
      p_uploaded_by: user.id,
      p_gps_lat: body.gps_lat ?? null,
      p_gps_lng: body.gps_lng ?? null,
      p_gps_accuracy_m: body.gps_accuracy_m ?? null,
      p_captured_at: body.captured_at ?? new Date().toISOString(),
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ ok: true, evidence: data });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to verify R2 evidence" },
      { status: 500 }
    );
  }
}
