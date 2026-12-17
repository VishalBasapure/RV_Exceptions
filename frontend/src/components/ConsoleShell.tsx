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
  BarChart3,
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Home,
  Leaf,
  LogOut,
  MapPin,
  Package,
  Pause,
  Play,
  Plus,
  Search,
  Settings,
  Sliders,
  Truck,
} from "lucide-react";

const NAV_GROUPS = [
  {
    group: "MAIN",
    items: [{ href: "/overview", label: "Control Tower", icon: Home }],
  },
  {
    group: "PLAN & INVENTORY",
    items: [{ href: "/inventory", label: "SKUs & Inventory", icon: Package }],
  },
  {
    group: "OPERATIONS",
    items: [
      { href: "/shipments", label: "Shipments", icon: Truck },
      { href: "/alerts", label: "Alerts & Quality", icon: Bell },
      { href: "/ops", label: "Sim & Operations", icon: Sliders },
    ],
  },
  {
    group: "INTELLIGENCE",
    items: [
      { href: "/sustainability", label: "Sustainability", icon: Leaf },
      { href: "/driver?code=DM-2026-000101", label: "Driver GPS", icon: MapPin, matchPath: "/driver" },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function ConsoleShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  useRealtimeStream();
  const [user, setUser] = useState<User | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");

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

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    router.push(q ? `/shipments?q=${encodeURIComponent(q)}` : "/shipments");
  };

  const initials = (user?.full_name ?? "PB")
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="flex min-h-screen bg-[#EEE5D4] text-[#15392D]">
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col justify-between bg-[#15392D] text-[#EEE5D4] transition-all duration-200 md:flex ${
          collapsed ? "w-[72px]" : "w-[236px]"
        }`}
      >
        <div className="flex flex-col overflow-y-auto">
          <div className="flex items-center justify-between px-4 py-4">
            <Link href="/overview" className="flex items-center gap-2.5 overflow-hidden">
              <svg width="28" height="28" viewBox="0 0 32 32" fill="none" className="shrink-0">
                <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#EEE5D4" />
                <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
                <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#15392D" strokeWidth="1.6" />
              </svg>
              {!collapsed ? (
                <span className="truncate text-lg font-bold tracking-tight text-[#FFF8ED]">SuppyKodi</span>
              ) : null}
            </Link>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="rounded border border-[#EEE5D4]/20 p-1 text-[#C1CDBC] hover:bg-[#1D4A35] hover:text-[#FFF8ED]"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
            </button>
          </div>

          <nav className="mt-1 space-y-5 px-3">
            {NAV_GROUPS.map((section) => (
              <div key={section.group}>
                {!collapsed ? (
                  <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-[#9EB39C] uppercase">
                    {section.group}
                  </div>
                ) : null}
                <div className="space-y-1">
                  {section.items.map((item) => {
                    const matchHref = item.matchPath ?? item.href;
                    const active = pathname === matchHref || pathname.startsWith(`${matchHref}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={collapsed ? item.label : undefined}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                          active
                            ? "bg-[#DFE8D3] text-[#15392D] font-semibold shadow-xs"
                            : "text-[#DFEAD8] hover:bg-[#1D4A35] hover:text-[#FFF8ED]"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <item.icon className="h-4 w-4 shrink-0" />
                          {!collapsed ? <span className="truncate">{item.label}</span> : null}
                        </span>
                        {!collapsed && item.href === "/alerts" && openAlerts > 0 ? (
                          <span className="font-mono-num rounded-full bg-[#F2462E] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            {openAlerts}
                          </span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        <div className="border-t border-[#EEE5D4]/15 p-3">
          {user ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#1D4A35]/70 px-2.5 py-2">
              <div className="flex items-center gap-2.5 overflow-hidden">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EEE5D4] text-xs font-bold text-[#15392D]">
                  {initials}
                </div>
                {!collapsed ? (
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#FFF8ED]">{user.full_name}</div>
                    <div className="truncate text-[10px] text-[#C1CDBC]">{user.role} · Operations</div>
                  </div>
                ) : null}
              </div>
              {!collapsed ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded p-1 text-[#C1CDBC] hover:bg-[#15392D] hover:text-[#FFF8ED]"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-[#DCD0BA] bg-[#EEE5D4]/95 px-4 py-2.5 backdrop-blur md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <Link href="/overview" className="font-bold text-[#15392D] md:hidden">
                SuppyKodi
              </Link>
              <span className="hidden items-center gap-1.5 font-medium text-[#1D4A35] sm:inline-flex">
                <span className="h-2 w-2 rounded-full bg-[#1D4A35]" />
                Operations workspace
              </span>
              <span className="hidden items-center gap-1.5 rounded-md border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-1 text-[11px] font-medium text-[#15392D] lg:inline-flex">
                <Building2 className="h-3.5 w-3.5 text-[#5C7065]" />
                Dunder Mifflin Bengaluru
              </span>
            </div>

            <div className="flex flex-1 items-center justify-end gap-2.5">
              <form onSubmit={handleSearchSubmit} className="relative hidden w-full max-w-xs sm:block">
                <Search className="absolute top-2 left-2.5 h-3.5 w-3.5 text-[#5C7065]" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search SKU, Order, Shipment..."
                  className="w-full rounded-lg border border-[#DCD0BA] bg-[#F8F4EC] py-1.5 pr-10 pl-8 text-xs text-[#15392D] placeholder:text-[#7E8D83] focus:border-[#1D4A35] focus:outline-none"
                />
                <span className="font-mono-num pointer-events-none absolute top-1.5 right-2 rounded border border-[#DCD0BA] bg-[#EEE5D4] px-1 text-[10px] text-[#5C7065]">
                  ↵
                </span>
              </form>

              {simStatus ? (
                <div className="hidden items-center gap-1.5 rounded-lg border border-[#DCD0BA] bg-[#F8F4EC] px-2.5 py-1 text-xs lg:flex">
                  <Clock className="h-3.5 w-3.5 text-[#5C7065]" />
                  <span className="font-mono-num font-medium text-[#15392D]">{formatUtcTime(simStatus.sim_now)}</span>
                  <span className="font-mono-num text-[11px] text-[#5C7065]">{simStatus.speed}x</span>
                  <button
                    type="button"
                    onClick={handleToggleSim}
                    className="rounded border border-[#DCD0BA] bg-[#EEE5D4] p-1 text-[#1D4A35] hover:bg-[#DFE8D3]"
                    title={simStatus.running ? "Pause simulation" : "Play simulation"}
                  >
                    {simStatus.running ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  </button>
                </div>
              ) : null}

              <Link
                href="/alerts"
                className="relative rounded-lg border border-[#DCD0BA] bg-[#F8F4EC] p-2 text-[#15392D] hover:bg-[#FAF7F0]"
                title="View alerts"
              >
                <Bell className="h-4 w-4" />
                {openAlerts > 0 ? (
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#F2462E]" />
                ) : null}
              </Link>

              <button
                type="button"
                onClick={() => setDispatchOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4A35] px-3 py-1.5 text-xs font-semibold text-[#EEE5D4] shadow-xs hover:bg-[#15392D]"
              >
                <Plus className="h-3.5 w-3.5" />
                Dispatch
              </button>

              <button
                type="button"
                onClick={handleLogout}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#1D4A35] text-xs font-semibold text-[#EEE5D4] md:hidden"
                title="Sign out"
              >
                {initials}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 pb-20 md:p-6 md:pb-8">{children}</main>
      </div>

      <nav className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-[#DCD0BA] bg-[#F8F4EC]/95 py-2 backdrop-blur md:hidden">
        {[
          { href: "/overview", label: "Overview", icon: Home },
          { href: "/inventory", label: "Inventory", icon: Package },
          { href: "/shipments", label: "Shipments", icon: Truck },
          { href: "/alerts", label: "Alerts", icon: Bell },
          { href: "/ops", label: "Ops", icon: Sliders },
        ].map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 text-[10px] font-medium ${
                active ? "text-[#1D4A35]" : "text-[#6E7E74]"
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
