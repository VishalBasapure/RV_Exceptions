"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, IS_MOCK_MODE } from "@/lib/api";
import { firebaseSignInEmail, firebaseSignInGoogle, isFirebaseConfigured } from "@/lib/firebase";
import { DEMO_USERS } from "@/lib/mockData";
import { FileText, LogIn } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("pam@dundermifflin.com");
  const [password, setPassword] = useState("papertrail");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const useFirebase = isFirebaseConfigured() && !IS_MOCK_MODE;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (useFirebase) {
        const idToken = await firebaseSignInEmail(email, password);
        await api.loginFirebaseToken(idToken);
      } else {
        await api.loginLocal(email, password);
      }
      router.push("/overview");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setLoading(true);
    try {
      const idToken = await firebaseSignInGoogle();
      await api.loginFirebaseToken(idToken);
      router.push("/overview");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B1220] p-4">
      <div className="w-full max-w-md rounded-xl border border-[#24304A] bg-[#121A2B] p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#F3EAD7] text-[#0B1220]">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold tracking-wider text-[#F3EAD7] uppercase">Paper Trail</h1>
            <p className="text-xs text-[#8A97B0]">Dunder Mifflin Logistics · Control Tower Sign In</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4 text-xs">
          {error ? (
            <div className="rounded border border-[#F0595A]/50 bg-[#F0595A]/15 px-3 py-2 text-[#F0595A]">{error}</div>
          ) : null}

          <label className="block space-y-1">
            <span className="text-[#8A97B0]">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[#8A97B0]">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded border border-[#24304A] bg-[#0B1220] px-3 py-2 text-[#E8ECF4]"
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded bg-[#F3EAD7] py-2.5 text-xs font-semibold text-[#0B1220] hover:bg-[#e7dac1] disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {loading ? "Signing in..." : useFirebase ? "Sign in with Firebase" : "Sign in (Local Mode)"}
          </button>

          {useFirebase ? (
            <button
              type="button"
              onClick={handleGoogle}
              disabled={loading}
              className="w-full rounded border border-[#24304A] bg-[#0B1220] py-2 text-xs font-medium text-[#E8ECF4] hover:border-[#F3EAD7]"
            >
              Continue with Google
            </button>
          ) : null}
        </form>

        <div className="mt-6 border-t border-[#24304A] pt-4">
          <div className="text-[11px] font-medium text-[#8A97B0]">Quick-fill seeded accounts (password: papertrail):</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DEMO_USERS.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  setEmail(u.email);
                  setPassword(u.password);
                }}
                className="rounded border border-[#24304A] bg-[#0B1220] px-2 py-1 text-[11px] text-[#E8ECF4] hover:border-[#F5B94A]"
              >
                {u.full_name.split(" ")[0]} ({u.role})
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
