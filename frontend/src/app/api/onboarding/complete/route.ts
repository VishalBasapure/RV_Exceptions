import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  generateInviteToken,
  hashInviteToken,
  sendInviteEmailIfConfigured,
} from "@/lib/saasServer";

interface OnboardingManagerInput {
  name: string;
  email: string;
  warehouse_codes: string[];
}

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
      org: Record<string, unknown>;
      warehouses: Record<string, unknown>[];
      skus: Record<string, unknown>[];
      inventory: Record<string, unknown>[];
      managers?: OnboardingManagerInput[];
      deliverySettings?: Record<string, unknown>;
    };

    const rawManagers = Array.isArray(body.managers) ? body.managers : [];
    const managerTokenMap: {
      name: string;
      email: string;
      token: string;
      token_hash: string;
      warehouse_codes: string[];
    }[] = [];

    for (const m of rawManagers) {
      const email = (m.email ?? "").trim().toLowerCase();
      if (!email) continue;
      const token = generateInviteToken();
      managerTokenMap.push({
        name: (m.name ?? "").trim() || email.split("@")[0],
        email,
        token,
        token_hash: hashInviteToken(token),
        warehouse_codes: Array.isArray(m.warehouse_codes) ? m.warehouse_codes : [],
      });
    }

    const { data, error } = await supabase.rpc("complete_organization_onboarding", {
      p_org: body.org ?? {},
      p_warehouses: body.warehouses ?? [],
      p_skus: body.skus ?? [],
      p_inventory: body.inventory ?? [],
      p_managers: managerTokenMap.map((m) => ({
        name: m.name,
        email: m.email,
        token_hash: m.token_hash,
        warehouse_codes: m.warehouse_codes,
      })),
      p_delivery_settings: body.deliverySettings ?? {},
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    // Best-effort update of migration-003 org fields (no-op if migration 003 is still pending)
    const orgResult = data as { organization_id?: string } | null;
    if (orgResult?.organization_id && (body.org?.postal_code || body.org?.default_currency)) {
      await supabase
        .from("organizations")
        .update({
          ...(body.org.postal_code ? { postal_code: body.org.postal_code } : {}),
          ...(body.org.default_currency ? { default_currency: body.org.default_currency } : {}),
        })
        .eq("id", orgResult.organization_id);
    }

    const origin = new URL(request.url).origin;
    const orgName = String(body.org?.name ?? "No Cap Delivery Organization");
    const managerInviteLinks = await Promise.all(
      managerTokenMap.map(async (m) => {
        const inviteUrl = `${origin}/invite?token=${encodeURIComponent(m.token)}`;
        const emailSent = await sendInviteEmailIfConfigured({
          to: m.email,
          invitedName: m.name,
          orgName,
          role: "MANAGER",
          inviteUrl,
        });
        return {
          name: m.name,
          email: m.email,
          warehouse_codes: m.warehouse_codes,
          inviteUrl,
          emailSent,
        };
      })
    );

    return NextResponse.json({
      ok: true,
      result: data,
      managerInviteLinks,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to complete onboarding" },
      { status: 500 }
    );
  }
}
