import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hashInviteToken } from "@/lib/saasServer";

export async function GET(request: NextRequest) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token) {
    return NextResponse.json({ valid: false, reason: "Missing invitation token" }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("preview_invitation", {
      p_token_hash: hashInviteToken(token),
    });

    if (error) {
      return NextResponse.json({ valid: false, reason: error.message }, { status: 400 });
    }

    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { valid: false, reason: err instanceof Error ? err.message : "Unable to inspect invitation" },
      { status: 500 }
    );
  }
}
