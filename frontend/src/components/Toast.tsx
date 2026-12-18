"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type ToastKind = "success" | "error" | "info";

export interface ToastPayload {
  kind: ToastKind;
  title?: string;
  message: string;
  href?: string;
  hrefLabel?: string;
}

interface ToastItem extends ToastPayload {
  id: string;
}

interface ToastContextValue {
  pushToast: (toast: ToastPayload) => void;
  success: (message: string, opts?: { title?: string; href?: string; hrefLabel?: string }) => void;
  error: (message: string, opts?: { title?: string }) => void;
  info: (message: string, opts?: { title?: string }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (payload: ToastPayload) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...payload, id }]);
      const ttl = payload.kind === "error" ? 6000 : 4200;
      setTimeout(() => {
        dismiss(id);
      }, ttl);
    },
    [dismiss]
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      pushToast,
      success: (message, opts) => pushToast({ kind: "success", message, ...opts }),
      error: (message, opts) => pushToast({ kind: "error", message, ...opts }),
      info: (message, opts) => pushToast({ kind: "info", message, ...opts }),
    }),
    [pushToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      {/* Bottom-right Toast Notification Viewport */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-5 bottom-5 z-[3000] flex w-[calc(100vw-2.5rem)] max-w-sm flex-col gap-2.5"
      >
        {toasts.map((t) => {
          const isErr = t.kind === "error";
          const isOk = t.kind === "success";
          const shell = isErr
            ? "border-[#F3C0B8] bg-[#FAF7F0] text-[#15392D]"
            : isOk
              ? "border-[#B9CEAF] bg-[#FAF7F0] text-[#15392D]"
              : "border-[#DCD0BA] bg-[#FAF7F0] text-[#15392D]";
          const badge = isErr
            ? "bg-[#FBEAE6] text-[#F2462E]"
            : isOk
              ? "bg-[#DFE8D3] text-[#1D4A35]"
              : "bg-[#EEE5D4] text-[#15392D]";

          return (
            <div
              key={t.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 shadow-xl transition-all ${shell}`}
            >
              <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${badge}`}>
                {isErr ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : isOk ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <Info className="h-4 w-4" />
                )}
              </div>

              <div className="min-w-0 flex-1 text-xs">
                <div className={`font-semibold ${isErr ? "text-[#C9331E]" : "text-[#15392D]"}`}>
                  {t.title ?? (isErr ? "Action Needed" : isOk ? "Saved" : "Notice")}
                </div>
                <p className="mt-0.5 leading-snug text-[#5C7065]">{t.message}</p>
                {t.href ? (
                  <Link
                    href={t.href}
                    onClick={() => dismiss(t.id)}
                    className="mt-1.5 inline-block font-semibold text-[#1D4A35] underline"
                  >
                    {t.hrefLabel ?? "View →"}
                  </Link>
                ) : null}
              </div>

              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(t.id)}
                className="rounded p-1 text-[#5C7065] hover:bg-[#EEE5D4] hover:text-[#15392D]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return ctx;
}
