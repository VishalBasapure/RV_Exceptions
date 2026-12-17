"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, IS_MOCK_MODE } from "@/lib/api";
import { firebaseSignInEmail, firebaseSignInGoogle, isFirebaseConfigured } from "@/lib/firebase";
import { DEMO_USERS } from "@/lib/mockData";
import { LogIn } from "lucide-react";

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
    <div className="flex min-h-screen items-center justify-center bg-[#EEE5D4] p-4">
      <div className="w-full max-w-md rounded-2xl border border-[#DCD0BA] bg-[#FAF7F0] p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#15392D]">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
              <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#EEE5D4" />
              <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
              <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#15392D" strokeWidth="1.6" />
            </svg>
          </div>
          <div>
            <h1 className="text-base font-bold tracking-tight text-[#15392D]">SuppyKodi</h1>
            <p className="text-xs text-[#5C7065]">Control Tower · Sign In</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4 text-xs">
          {error ? (
            <div className="rounded-lg border border-[#F3C0B8] bg-[#FBEAE6] px-3 py-2 font-medium text-[#C9331E]">{error}</div>
          ) : null}

          <label className="block space-y-1">
            <span className="font-medium text-[#5C7065]">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 text-[#15392D]"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-[#5C7065]">Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-3 py-2 text-[#15392D]"
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4A35] py-2.5 text-xs font-semibold text-[#EEE5D4] hover:bg-[#15392D] disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {loading ? "Signing in..." : useFirebase ? "Sign in with Firebase" : "Sign in (Local Mode)"}
          </button>

          {useFirebase ? (
            <button
              type="button"
              onClick={handleGoogle}
              disabled={loading}
              className="w-full rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] py-2 text-xs font-medium text-[#15392D] hover:border-[#1D4A35]"
            >
              Continue with Google
            </button>
          ) : null}
        </form>

        <div className="mt-6 border-t border-[#DCD0BA] pt-4">
          <div className="text-[11px] font-medium text-[#5C7065]">Quick-fill seeded accounts (password: papertrail):</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DEMO_USERS.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => {
                  setEmail(u.email);
                  setPassword(u.password);
                }}
                className="rounded-lg border border-[#DCD0BA] bg-[#EEE5D4] px-2.5 py-1 text-[11px] font-medium text-[#15392D] hover:border-[#1D4A35]"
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
