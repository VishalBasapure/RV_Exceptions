"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, clearSession, getStoredUser } from "@/lib/api";
import { useRealtimeStream } from "@/lib/sse";
import { formatUtcTime } from "@/lib/format";
import { ConnectionPill } from "./ConnectionPill";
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
  Sparkles,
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
  const streamHealth = useRealtimeStream();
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

  const handleJudgeMode = async () => {
    await api.triggerScenario("judge_showcase");
    queryClient.invalidateQueries();
    if (pathname !== "/overview") router.push("/overview");
  };

  const handleLogout = () => {
    clearSession();
    router.push("/login");
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#0B1220] text-[#E8ECF4]">
      <header className="sticky top-0 z-40 border-b border-[#24304A] bg-[#0B1220]/95 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3">
            <Link href="/overview" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[#F3EAD7] text-[#0B1220]">
                <FileText className="h-4 w-4" />
              </div>
              <div>
                <div className="text-sm font-bold tracking-wider text-[#F3EAD7] uppercase">Paper Trail</div>
                <div className="text-[10px] tracking-wider text-[#8A97B0] uppercase">
                  Dunder Mifflin · Control Tower
                </div>
              </div>
            </Link>
            <div className="hidden lg:block">
              <ConnectionPill health={streamHealth} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {simStatus ? (
              <div className="hidden items-center gap-2 rounded-md border border-[#24304A] bg-[#121A2B] px-2.5 py-1 text-xs md:flex">
                <Clock className="h-3.5 w-3.5 text-[#F5B94A]" />
                <span className="font-mono-num text-[#F3EAD7]">{formatUtcTime(simStatus.sim_now)}</span>
                <span className="font-mono-num text-[11px] text-[#8A97B0]">{simStatus.speed}x</span>
                <button
                  type="button"
                  onClick={handleToggleSim}
                  className="rounded bg-[#172136] p-1 text-[#E8ECF4] hover:text-[#F3EAD7]"
                  title={simStatus.running ? "Pause simulation" : "Play simulation"}
                >
                  {simStatus.running ? <Pause className="h-3 w-3 text-[#F5B94A]" /> : <Play className="h-3 w-3 text-[#2DD4A7]" />}
                </button>
              </div>
            ) : null}

            <button
              type="button"
              onClick={handleJudgeMode}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#9B8CFF]/50 bg-[#9B8CFF]/15 px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] hover:bg-[#9B8CFF]/25"
              title="Run 90s scripted Judge Showcase scenario"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#9B8CFF]" />
              <span className="hidden sm:inline">Judge Mode</span>
            </button>

            <button
              type="button"
              onClick={() => setDispatchOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#F3EAD7] px-3 py-1.5 text-xs font-semibold text-[#0B1220] hover:bg-[#e7dac1]"
            >
              <Plus className="h-3.5 w-3.5" />
              Dispatch
            </button>

            {user ? (
              <div className="flex items-center gap-2 rounded-md border border-[#24304A] bg-[#121A2B] px-2.5 py-1 text-xs">
                <span className="hidden font-medium text-[#E8ECF4] sm:inline">{user.full_name}</span>
                <span className="rounded bg-[#172136] px-1.5 py-0.5 text-[10px] font-semibold text-[#F5B94A]">
                  {user.role}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-[#8A97B0] hover:text-[#F0595A]"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {simStatus?.judge_hud_step ? (
          <div className="border-t border-[#9B8CFF]/30 bg-[#9B8CFF]/15 px-4 py-1.5 text-xs text-[#E8ECF4]">
            <span className="mr-2 font-semibold text-[#9B8CFF]">JUDGE SHOWCASE:</span>
            <span>{simStatus.judge_hud_step}</span>
          </div>
        ) : null}
      </header>

      <div className="flex flex-1">
        <aside className="hidden w-52 shrink-0 flex-col justify-between border-r border-[#24304A] bg-[#0B1220] p-3 md:flex">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[#121A2B] text-[#F3EAD7] ring-1 ring-[#24304A]"
                      : "text-[#8A97B0] hover:bg-[#121A2B]/60 hover:text-[#E8ECF4]"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.href === "/alerts" && openAlerts > 0 ? (
                    <span className="font-mono-num rounded-full bg-[#F0595A]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#F0595A]">
                      {openAlerts}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          <div className="rounded-lg border border-[#24304A] bg-[#121A2B] p-3 text-[11px] text-[#8A97B0]">
            <div className="font-semibold text-[#F3EAD7]">Driver Phone GPS</div>
            <p className="mt-1">Scan shipment QR or open mobile GPS mode.</p>
            <Link
              href="/driver?code=DM-2026-000101"
              className="mt-2 inline-block font-medium text-[#2DD4A7] hover:underline"
            >
              Open /driver →
            </Link>
          </div>
        </aside>

        <main className="min-w-0 flex-1 p-4 pb-20 md:p-5 md:pb-6">{children}</main>
      </div>

      <nav className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-[#24304A] bg-[#0B1220]/95 py-2 backdrop-blur md:hidden">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 text-[10px] ${
                active ? "text-[#F3EAD7]" : "text-[#8A97B0]"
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
