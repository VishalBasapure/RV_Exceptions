"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { AlertTriangle, Building2, CheckCircle2, Loader2, LogOut, ShieldCheck } from "lucide-react";

interface InvitePreview {
  valid: boolean;
  reason?: string;
  status?: string;
  organization_name?: string;
  industry?: string;
  invited_name?: string;
  invited_email?: string;
  assigned_role?: string;
  warehouses?: { id: string; code: string; name: string }[];
  expires_at?: string;
}

function InviteAcceptInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const sb = createClient();
        const [{ data: userData }, res] = await Promise.all([
          sb.auth.getUser(),
          fetch(`/api/invitations/preview?token=${encodeURIComponent(token)}`),
        ]);
        setAuthEmail(userData.user?.email ?? null);
        const data = (await res.json()) as InvitePreview;
        setPreview(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load invitation.");
      } finally {
        setLoading(false);
      }
    };
    if (token) {
      void load();
    } else {
      setPreview({ valid: false, reason: "Missing invitation token in link." });
      setLoading(false);
    }
  }, [token]);

  const handleGoogleAuth = async () => {
    setBusy(true);
    setError(null);
    const sb = createClient();
    const { error: oauthErr } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(`/invite?token=${token}`)}`,
      },
    });
    if (oauthErr) {
      setError(oauthErr.message);
      setBusy(false);
    }
  };

  const handleSwitchAccount = async () => {
    setBusy(true);
    const sb = createClient();
    await sb.auth.signOut();
    await handleGoogleAuth();
  };

  const handleAccept = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const payload = (await res.json()) as {
        error?: string;
        redirect_path?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error ?? "Unable to accept invitation");
      }
      window.location.replace(payload.redirect_path ?? "/overview");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to accept invitation");
      setBusy(false);
    }
  };

  const emailMatches =
    Boolean(authEmail) &&
    (!preview?.invited_email ||
      authEmail!.toLowerCase() === preview.invited_email.toLowerCase());

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] p-7 shadow-lg">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#15392D]">
            <Building2 className="h-5 w-5 text-[#EEE5D4]" />
          </div>
          <div>
            <div className="text-sm font-bold text-[#15392D]">No Cap Delivery</div>
            <div className="text-[11px] text-[#5C7065]">Organization Team Invitation</div>
          </div>
        </div>

        {loading ? (
          <div className="mt-8 flex items-center justify-center py-8 text-xs text-[#5C7065]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Validating invitation token...
          </div>
        ) : !preview?.valid ? (
          <div className="mt-6 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] p-4 text-xs text-[#C9331E]">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="h-4 w-4" />
              Invitation Unavailable ({preview?.status ?? "INVALID"})
            </div>
            <p className="mt-1">{preview?.reason ?? "This invitation link is invalid, expired, or already used."}</p>
          </div>
        ) : (
          <div className="mt-6 space-y-4 text-xs">
            <div className="rounded-xl border border-[#DCD0BA] bg-[#F7F2E8] p-4">
              <div className="text-[11px] font-semibold tracking-wider text-[#5C7065] uppercase">
                You Are Invited To Join
              </div>
              <div className="mt-1 text-lg font-bold text-[#15392D]">{preview.organization_name}</div>
              <div className="text-[#5C7065]">{preview.industry}</div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#E6DEC8] pt-3">
                <div>
                  <span className="text-[#5C7065]">Employee Name:</span>
                  <div className="font-semibold text-[#15392D]">
                    {preview.invited_name || preview.invited_email || "Team Member"}
                  </div>
                  {preview.invited_email ? (
                    <div className="font-mono-num text-[11px] text-[#5C7065]">{preview.invited_email}</div>
                  ) : null}
                </div>
                <div>
                  <span className="text-[#5C7065]">Pre-Assigned Role:</span>
                  <div>
                    <span className="inline-block rounded-full bg-[#DFE8D3] px-2.5 py-0.5 font-semibold text-[#1D4A35]">
                      {preview.assigned_role}
                    </span>
                  </div>
                </div>
              </div>

              {preview.warehouses && preview.warehouses.length > 0 ? (
                <div className="mt-3 border-t border-[#E6DEC8] pt-3">
                  <span className="text-[#5C7065]">Assigned Warehouses:</span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {preview.warehouses.map((w) => (
                      <span
                        key={w.id}
                        className="rounded-md border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-0.5 font-medium text-[#15392D]"
                      >
                        {w.code} — {w.name}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {error ? (
              <div className="rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] px-3.5 py-2.5 font-medium text-[#C9331E]">
                {error}
              </div>
            ) : null}

            {!authEmail ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleAuth}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D4A35] px-4 py-3 text-sm font-semibold text-[#FAF7F0] hover:bg-[#15392D] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Continue with Google to Accept Invitation
              </button>
            ) : !emailMatches ? (
              <div className="space-y-3 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] p-4 text-[#C9331E]">
                <div>
                  Currently signed in as <strong>{authEmail}</strong>, but this invitation is restricted to{" "}
                  <strong>{preview.invited_email}</strong>.
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSwitchAccount}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1D4A35] px-4 py-2 font-semibold text-[#FAF7F0]"
                >
                  <LogOut className="h-3.5 w-3.5" /> Switch Google Account
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleAccept}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1D4A35] px-4 py-3 text-sm font-semibold text-[#FAF7F0] hover:bg-[#15392D] disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Accept Invitation & Join as {preview.assigned_role}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4]">
          <div className="h-64 w-full max-w-lg animate-pulse rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0]" />
        </div>
      }
    >
      <InviteAcceptInner />
    </Suspense>
  );
}
