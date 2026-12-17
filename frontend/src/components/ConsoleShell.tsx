"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, clearSession, getStoredUser } from "@/lib/api";
import { useRealtimeStream } from "@/lib/sse";
import { formatUtcTime } from "@/lib/format";
import { DispatchModal } from "./DispatchModal";
import type { User } from "@/types/domain";
import {
  Bell,
  Clock,
  FileText,
  Leaf,
  LogOut,
  Map as MapIcon,
  Package,
  Pause,
  Play,
  Plus,
  Sliders,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/overview", label: "Overview", icon: MapIcon },
  { href: "/shipments", label: "Shipments", icon: Package },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/sustainability", label: "Sustainability", icon: Leaf },
  { href: "/ops", label: "Ops", icon: Sliders },
];

export function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  useRealtimeStream();
  const [user, setUser] = useState<User | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);

  useEffect(() => {
    const stored = getStoredUser();
    if (!stored) {
      setUser({
        id: "usr-op",
        email: "pam@dundermifflin.com",
        full_name: "Pam Beesly",
        role: "ADMIN",
      });
    } else {
      setUser(stored);
    }
  }, []);

  const { data: overviewStats } = useQuery({
    queryKey: ["stats", "overview", true],
    queryFn: () => api.getOverviewStats(true),
  });

  const { data: simStatus } = useQuery({
    queryKey: ["sim", "status"],
    queryFn: () => api.getSimStatus(),
  });

  const openAlerts = overviewStats?.open_alerts ?? 0;

  const handleToggleSim = async () => {
    await api.controlSim(simStatus?.running ? "pause" : "play");
    queryClient.invalidateQueries();
  };

  const handleLogout = () => {
    clearSession();
    router.push("/login");
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0F172A] text-[#F1F5F9]">
      <header className="sticky top-0 z-40 border-b border-[#283548] bg-[#0F172A]/95 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <Link href="/overview" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#E6DCC6] text-[#0F172A]">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-wide text-[#F1F5F9]">Paper Trail</div>
              <div className="text-[11px] text-[#94A3B8]">Dunder Mifflin Logistics · Bengaluru</div>
            </div>
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {simStatus ? (
              <div className="hidden items-center gap-2 rounded-md border border-[#283548] bg-[#172033] px-2.5 py-1 text-xs md:flex">
                <Clock className="h-3.5 w-3.5 text-[#94A3B8]" />
                <span className="font-mono-num text-[#F1F5F9]">{formatUtcTime(simStatus.sim_now)}</span>
                <span className="font-mono-num text-[11px] text-[#94A3B8]">{simStatus.speed}x</span>
                <button
                  type="button"
                  onClick={handleToggleSim}
                  className="rounded bg-[#1E293B] p-1 text-[#CBD5E1] hover:text-[#F1F5F9]"
                  title={simStatus.running ? "Pause simulation" : "Play simulation"}
                >
                  {simStatus.running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                </button>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setDispatchOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#E6DCC6] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#dad0b8]"
            >
              <Plus className="h-3.5 w-3.5" />
              Dispatch
            </button>

            {user ? (
              <div className="flex items-center gap-2 rounded-md border border-[#283548] bg-[#172033] px-2.5 py-1 text-xs">
                <span className="hidden font-medium text-[#F1F5F9] sm:inline">{user.full_name}</span>
                <span className="text-[11px] text-[#94A3B8]">{user.role}</span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-[#94A3B8] hover:text-[#F1F5F9]"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="hidden w-52 shrink-0 flex-col justify-between border-r border-[#283548] bg-[#0F172A] p-3 md:flex">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[#172033] text-[#F1F5F9] ring-1 ring-[#283548]"
                      : "text-[#94A3B8] hover:bg-[#172033]/60 hover:text-[#F1F5F9]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.href === "/alerts" && openAlerts > 0 ? (
                    <span className="font-mono-num rounded bg-[#283548] px-1.5 py-0.5 text-[10px] font-semibold text-[#F1F5F9]">
                      {openAlerts}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="rounded-lg border border-[#283548] bg-[#172033] p-3 text-[11px] text-[#94A3B8]">
            <div className="font-medium text-[#F1F5F9]">Driver Phone GPS</div>
            <p className="mt-1">Scan shipment QR or open mobile GPS mode.</p>
            <Link
              href="/driver?code=DM-2026-000101"
              className="mt-2 inline-block font-medium text-[#E6DCC6] hover:underline"
            >
              Open /driver →
            </Link>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 pb-20 md:p-5 md:pb-6">{children}</main>
      </div>

      <nav className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-[#283548] bg-[#0F172A]/95 py-2 backdrop-blur md:hidden">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 text-[10px] ${
                active ? "text-[#F1F5F9]" : "text-[#94A3B8]"
              }`}
            >
              <item.icon className="h-4 w-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <DispatchModal
        open={dispatchOpen}
        onClose={() => setDispatchOpen(false)}
        onCreated={(id) => router.push(`/shipments/${id}`)}
      />
    </div>
  );
}
