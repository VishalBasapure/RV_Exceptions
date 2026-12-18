import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createR2PresignedUrl, getR2Config } from "@/lib/r2Server";

export async function GET(request: NextRequest) {
  try {
    const evidenceId = request.nextUrl.searchParams.get("id")?.trim();
    if (!evidenceId) {
      return NextResponse.json({ error: "Evidence id is required" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    // RLS on shipment_evidence enforces org, warehouse, and can_view_evidence permissions
    const { data: ev, error } = await supabase
      .from("shipment_evidence")
      .select("id, object_key, bucket_name")
      .eq("id", evidenceId)
      .maybeSingle();

    if (error || !ev) {
      return NextResponse.json({ error: "Evidence not found or access denied" }, { status: 403 });
    }

    const config = getR2Config();
    if (!config) {
      return NextResponse.json({ error: "R2 storage is not configured" }, { status: 503 });
    }

    const signedUrl = createR2PresignedUrl({
      config: { ...config, bucketName: ev.bucket_name || config.bucketName },
      method: "GET",
      objectKey: ev.object_key,
      expiresInSeconds: 180,
    });

    return NextResponse.json({ url: signedUrl, expiresInSeconds: 180 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to sign evidence URL" },
      { status: 500 }
    );
  }
}
