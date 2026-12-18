import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  generateInviteToken,
  hashInviteToken,
  sendInviteEmailIfConfigured,
} from "@/lib/saasServer";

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
      invited_name?: string;
      invited_email?: string;
      assigned_role?: "ADMIN" | "MANAGER" | "INVENTORY_STAFF" | "DRIVER";
      assigned_warehouse_ids?: string[];
      expires_hours?: number;
      organization_name?: string;
    };

    const name = (body.invited_name ?? "").trim();
    if (name.length < 2) {
      return NextResponse.json(
        { error: "Employee name must be at least 2 characters" },
        { status: 400 }
      );
    }

    const email = (body.invited_email ?? "").trim().toLowerCase() || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
    }

    const role = body.assigned_role ?? "MANAGER";
    if (!["ADMIN", "MANAGER", "INVENTORY_STAFF", "DRIVER"].includes(role)) {
      return NextResponse.json({ error: "Invalid invitation role" }, { status: 400 });
    }

    const token = generateInviteToken();
    const tokenHash = hashInviteToken(token);

    const { data, error } = await supabase.rpc("create_org_invitation", {
      p_invited_name: name,
      p_invited_email: email,
      p_assigned_role: role,
      p_warehouse_ids: Array.isArray(body.assigned_warehouse_ids)
        ? body.assigned_warehouse_ids
        : [],
      p_token_hash: tokenHash,
      p_expires_hours: body.expires_hours ?? 168,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const origin = new URL(request.url).origin;
    const inviteUrl = `${origin}/invite?token=${encodeURIComponent(token)}`;
    const emailSent = email
      ? await sendInviteEmailIfConfigured({
          to: email,
          invitedName: name,
          orgName: body.organization_name ?? "No Cap Delivery",
          role,
          inviteUrl,
        })
      : false;

    return NextResponse.json({
      ok: true,
      invitation: data,
      inviteUrl,
      emailSent,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create invitation" },
      { status: 500 }
    );
  }
}
