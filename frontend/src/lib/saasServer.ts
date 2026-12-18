import crypto from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import type { SaaSContext } from "@/types/domain";

export function generateInviteToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function getRoleLandingPath(role?: string | null): string {
  switch (role) {
    case "DRIVER":
      return "/driver";
    case "INVENTORY_STAFF":
      return "/inventory";
    default:
      return "/overview";
  }
}

export async function sendInviteEmailIfConfigured(params: {
  to: string;
  invitedName: string;
  orgName: string;
  role: string;
  inviteUrl: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.INVITE_FROM_EMAIL;
  if (!apiKey || !fromEmail) {
    return false;
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.to],
        subject: `No Cap Delivery — You are invited to ${params.orgName}`,
        html: `
          <div style="font-family: sans-serif; color: #15392D; background: #EEE5D4; padding: 24px; border-radius: 12px;">
            <h2 style="margin-top: 0;">Welcome to No Cap Delivery</h2>
            <p>Hello ${params.invitedName || params.to},</p>
            <p>You have been invited to join <strong>${params.orgName}</strong> as <strong>${params.role}</strong>.</p>
            <p style="margin: 24px 0;">
              <a href="${params.inviteUrl}" style="background: #1D4A35; color: #FAF7F0; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                Accept Invitation &amp; Sign In with Google
              </a>
            </p>
            <p style="font-size: 12px; color: #5C7065;">This invitation link is single-use and tied strictly to ${params.to}.</p>
          </div>
        `,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getServerSaaSContext(): Promise<SaaSContext> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return {
        authenticated: false,
        has_organization: false,
        onboarding_completed: false,
      };
    }

    const { data, error } = await supabase.rpc("get_my_saas_context");
    if (error) {
      const msg = error.message ?? "";
      const migrationMissing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        msg.toLowerCase().includes("get_my_saas_context") ||
        msg.toLowerCase().includes("does not exist");
      return {
        authenticated: true,
        has_organization: false,
        onboarding_completed: false,
        migration_required: migrationMissing,
        migration_error: msg,
        profile: {
          id: user.id,
          email: user.email ?? "",
          full_name:
            (user.user_metadata?.full_name as string) ||
            (user.user_metadata?.name as string) ||
            user.email?.split("@")[0] ||
            "Operations User",
          avatar_url:
            (user.user_metadata?.avatar_url as string) ||
            (user.user_metadata?.picture as string) ||
            null,
        },
      };
    }

    return (data ?? {
      authenticated: true,
      has_organization: false,
      onboarding_completed: false,
    }) as SaaSContext;
  } catch (err) {
    return {
      authenticated: false,
      has_organization: false,
      onboarding_completed: false,
      migration_error: err instanceof Error ? err.message : "Failed to load SaaS context",
    };
  }
}
