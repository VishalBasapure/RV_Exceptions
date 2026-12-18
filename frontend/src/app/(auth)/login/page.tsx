"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function LoginCard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackError = searchParams.get("error");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(callbackError);

  useEffect(() => {
    if (callbackError) setError(callbackError);
  }, [callbackError]);

  useEffect(() => {
    const supabase = createClient();
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        router.replace("/overview");
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) {
        router.replace("/overview");
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router]);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (oauthError) {
        setError(oauthError.message);
        setLoading(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start Google authentication.");
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#EEE5D4] p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] p-7 shadow-lg sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#15392D]">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#EEE5D4" />
              <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
              <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#15392D" strokeWidth="1.6" />
            </svg>
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-[#15392D]">No Cap Delivery</div>
            <div className="text-[11px] font-medium text-[#5C7065]">Supply Chain Control Tower</div>
          </div>
        </div>

        <div className="mt-7 border-t border-[#E6DEC8] pt-6">
          <h1 className="text-2xl font-bold tracking-tight text-[#15392D]">
            Welcome to No Cap Delivery
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-[#5C7065]">
            Your supply chain operations, connected and in control.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-[#F3C0B8] bg-[#FBEAE6] px-3.5 py-2.5 text-xs font-medium text-[#C9331E]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F2462E]" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="mt-6">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="flex w-full items-center justify-center gap-3 rounded-xl bg-[#1D4A35] px-4 py-3 text-sm font-semibold text-[#FAF7F0] shadow-xs transition-colors hover:bg-[#15392D] focus:ring-2 focus:ring-[#1D4A35] focus:ring-offset-2 focus:ring-offset-[#FAF7F0] focus:outline-none disabled:cursor-not-allowed disabled:opacity-65"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin text-[#EEE5D4]" />
            ) : (
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-white">
                <GoogleLogo />
              </span>
            )}
            <span>{loading ? "Redirecting to Google..." : "Continue with Google"}</span>
          </button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-[#E6DEC8] pt-5 text-[11px] font-medium text-[#5C7065]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#1D4A35]" />
          <span>Secure authentication powered by Google.</span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] p-4">
          <div className="h-72 w-full max-w-md animate-pulse rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0]" />
        </div>
      }
    >
      <LoginCard />
    </Suspense>
  );
}
