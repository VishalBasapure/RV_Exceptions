import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hashInviteToken } from "@/lib/saasServer";

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Google sign-in required first" }, { status: 401 });
    }

    const body = (await request.json()) as { token?: string };
    if (!body.token) {
      return NextResponse.json({ error: "Invitation token is required" }, { status: 400 });
    }

    const { data, error } = await supabase.rpc("accept_org_invitation", {
      p_token_hash: hashInviteToken(body.token),
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to accept invitation" },
      { status: 500 }
    );
  }
}
