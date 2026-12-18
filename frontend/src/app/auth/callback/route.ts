import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getRoleLandingPath } from "@/lib/saasServer";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const oauthError = searchParams.get("error_description") ?? searchParams.get("error");
  const nextParam = searchParams.get("next");

  if (oauthError) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", oauthError);
    return NextResponse.redirect(loginUrl);
  }

  if (!code) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", "Missing OAuth authorization code.");
    return NextResponse.redirect(loginUrl);
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("error", error.message);
      return NextResponse.redirect(loginUrl);
    }

    let targetPath = "/overview";

    if (
      nextParam &&
      nextParam.startsWith("/") &&
      !nextParam.startsWith("//") &&
      nextParam !== "/login"
    ) {
      targetPath = nextParam;
    } else {
      const { data: ctxData, error: ctxError } = await supabase.rpc("get_my_saas_context");
      if (ctxError) {
        targetPath = "/onboarding";
      } else {
        const ctx = ctxData as {
          has_organization?: boolean;
          onboarding_completed?: boolean;
          membership?: { role?: string };
        } | null;

        if (!ctx?.has_organization || !ctx?.onboarding_completed) {
          targetPath = "/onboarding";
        } else {
          targetPath = getRoleLandingPath(ctx.membership?.role);
        }
      }
    }

    const forwardedHost = request.headers.get("x-forwarded-host");
    const isLocalEnv = process.env.NODE_ENV === "development";
    if (!isLocalEnv && forwardedHost) {
      return NextResponse.redirect(`https://${forwardedHost}${targetPath}`);
    }
    return NextResponse.redirect(`${origin}${targetPath}`);
  } catch (err) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set(
      "error",
      err instanceof Error ? err.message : "Authentication callback failed."
    );
    return NextResponse.redirect(loginUrl);
  }
}
