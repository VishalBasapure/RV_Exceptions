"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, clearSession, saveSession } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import { useRealtimeStream } from "@/lib/sse";
import { useSupplyChain } from "@/components/Providers";
import { PageSkeleton } from "@/components/PageSkeleton";
import type { SaaSContext, User } from "@/types/domain";
import {
  Bell,
  BrainCircuit,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Home,
  Leaf,
  LogOut,
  MapPin,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Sliders,
  Truck,
  Warehouse as WarehouseIcon,
} from "lucide-react";

const LottiePulse = dynamic(() => import("@/components/LottiePulse").then((m) => m.LottiePulse), { ssr: false });

interface NavItem {
  href: string;
  label: string;
  icon: typeof Home;
  matchPath?: string;
  roles: ("OWNER" | "ADMIN" | "MANAGER" | "INVENTORY_STAFF")[];
}

const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "MAIN",
    items: [
      {
        href: "/overview",
        label: "Control Tower",
        icon: Home,
        roles: ["OWNER", "ADMIN", "MANAGER"],
      },
    ],
  },
  {
    group: "PLAN & INVENTORY",
    items: [
      {
        href: "/inventory",
        label: "SKUs & Inventory",
        icon: Package,
        roles: ["OWNER", "ADMIN", "MANAGER", "INVENTORY_STAFF"],
      },
      {
        href: "/procurement",
        label: "Procurement",
        icon: ShoppingCart,
        roles: ["OWNER", "ADMIN", "MANAGER", "INVENTORY_STAFF"],
      },
      {
        href: "/optimizer",
        label: "Smart Optimizer",
        icon: BrainCircuit,
        roles: ["OWNER", "ADMIN", "MANAGER", "INVENTORY_STAFF"],
      },
    ],
  },
  {
    group: "OPERATIONS",
    items: [
      {
        href: "/shipments",
        label: "Shipments",
        icon: Truck,
        roles: ["OWNER", "ADMIN", "MANAGER"],
      },
      {
        href: "/alerts",
        label: "Alerts & Quality",
        icon: Bell,
        roles: ["OWNER", "ADMIN", "MANAGER", "INVENTORY_STAFF"],
      },
      {
        href: "/ops",
        label: "Activity & Ops",
        icon: Sliders,
        roles: ["OWNER", "ADMIN", "MANAGER", "INVENTORY_STAFF"],
      },
    ],
  },
  {
    group: "INTELLIGENCE & ADMIN",
    items: [
      {
        href: "/sustainability",
        label: "Sustainability",
        icon: Leaf,
        roles: ["OWNER", "ADMIN", "MANAGER"],
      },
      {
        href: "/driver",
        label: "Driver View",
        icon: MapPin,
        matchPath: "/driver",
        roles: ["OWNER", "ADMIN"],
      },
      {
        href: "/settings",
        label: "Org Settings",
        icon: Settings,
        roles: ["OWNER", "ADMIN"],
      },
    ],
  },
];

function mapSupabaseUser(authUser: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}, role: User["role"]): User {
  const meta = authUser.user_metadata ?? {};
  return {
    id: authUser.id,
    email: authUser.email ?? "",
    full_name:
      (typeof meta.full_name === "string" && meta.full_name) ||
      (typeof meta.name === "string" && meta.name) ||
      authUser.email?.split("@")[0] ||
      "Operations User",
    role,
    avatar_url:
      (typeof meta.avatar_url === "string" && meta.avatar_url) ||
      (typeof meta.picture === "string" && meta.picture) ||
      null,
  };
}

export function ConsoleShell({
  children,
  initialUser = null,
  initialSaaS = null,
}: {
  children: ReactNode;
  initialUser?: User | null;
  initialSaaS?: SaaSContext | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  useRealtimeStream();
  const {
    state,
    hydrated,
    scopedOverviewStats,
    scopedWarehouses,
    selectedWarehouseId,
    setSelectedWarehouseId,
    setTenantContext,
    clearTenantSession,
    flushSyncNow,
  } = useSupplyChain();
  const [showSplash, setShowSplash] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!sessionStorage.getItem("nocap_intro_seen")) {
      setShowSplash(true);
      const t = setTimeout(() => {
        sessionStorage.setItem("nocap_intro_seen", "1");
        setShowSplash(false);
      }, 700);
      return () => clearTimeout(t);
    }
  }, []);

  const [user, setUser] = useState<User | null>(initialUser);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");

  const effectiveRole = (state.saasContext?.membership?.role ??
    initialSaaS?.membership?.role ??
    "MANAGER") as "OWNER" | "ADMIN" | "MANAGER" | "INVENTORY_STAFF";

  const liveMember = state.members.find((m) => m.user_id === (user?.id ?? state.saasContext?.profile?.id));
  const accountDisplayName =
    effectiveRole === "OWNER"
      ? user?.full_name || state.saasContext?.profile?.full_name || "Owner"
      : liveMember?.display_name ||
        state.saasContext?.profile?.full_name ||
        liveMember?.profile?.full_name ||
        user?.full_name ||
        "Account";

  const orgName =
    state.saasContext?.organization?.name ??
    initialSaaS?.organization?.name ??
    "Organization";

  useEffect(() => {
    if (initialSaaS) {
      setTenantContext(initialSaaS);
    }
    if (initialUser) {
      saveSession("supabase", initialUser);
    }

    const supabase = createClient();
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        const mapped = mapSupabaseUser(data.user, effectiveRole);
        setUser(mapped);
        setAvatarFailed(false);
        saveSession("supabase", mapped);
      } else {
        clearSession();
        clearTenantSession();
        setUser(null);
        router.replace("/login");
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session?.user) {
        clearSession();
        clearTenantSession();
        setUser(null);
        window.location.replace("/login");
        return;
      }
      const mapped = mapSupabaseUser(session.user, effectiveRole);
      setUser(mapped);
      setAvatarFailed(false);
      saveSession("supabase", mapped);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [initialSaaS, initialUser, effectiveRole, router, setTenantContext, clearTenantSession]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const visibleNavGroups = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles.includes(effectiveRole)),
    })).filter((group) => group.items.length > 0);
  }, [effectiveRole]);

  const simStatus = state.simStatus;
  const syncHealth = state.syncHealth;
  const openAlerts = scopedOverviewStats.open_alerts;
  const canDispatch = effectiveRole === "OWNER" || effectiveRole === "ADMIN" || effectiveRole === "MANAGER";

  const handleToggleSim = async () => {
    await api.controlSim(simStatus.running ? "pause" : "play");
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setProfileMenuOpen(false);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
    } finally {
      clearSession();
      clearTenantSession();
      window.location.replace("/login");
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    const target = effectiveRole === "INVENTORY_STAFF" ? "/inventory" : "/shipments";
    router.push(q ? `${target}?q=${encodeURIComponent(q)}` : target);
  };

  const initials = (accountDisplayName || user?.email || "NC")
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const showAvatarImg = Boolean(user?.avatar_url && !avatarFailed);

  return (
    <div className="flex min-h-screen bg-[#EEE5D4] text-[#15392D] md:h-screen md:overflow-hidden">
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col justify-between bg-[#15392D] text-[#EEE5D4] transition-all duration-200 md:flex ${
          collapsed ? "w-[72px]" : "w-[236px]"
        }`}
      >
        <div className="flex flex-col overflow-y-auto">
          <div className="flex items-center justify-between px-4 py-4">
            <Link
              href={effectiveRole === "INVENTORY_STAFF" ? "/inventory" : "/overview"}
              className="flex items-center gap-2.5 overflow-hidden"
            >
              <svg width="28" height="28" viewBox="0 0 32 32" fill="none" className="shrink-0">
                <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#EEE5D4" />
                <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
                <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#15392D" strokeWidth="1.6" />
              </svg>
              {!collapsed ? (
                <span className="truncate text-base font-bold tracking-tight text-[#FFF8ED]">
                  No Cap Delivery
                </span>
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
            {visibleNavGroups.map((section) => (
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

        <div className="mt-auto">
          {!collapsed ? (
            <div className="px-3 pb-2.5">
              <div className="relative h-14 w-full overflow-hidden rounded-xl border border-[#EEE5D4]/15 bg-[#1D4A35]/50">
                {/* Roadside Pine Trees */}
                <svg
                  viewBox="0 0 212 56"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                  preserveAspectRatio="none"
                >
                  <polygon points="18,44 24,24 30,44" fill="#3C6B50" />
                  <rect x="23" y="44" width="2" height="5" fill="#7D5A3C" />
                  <polygon points="56,44 63,20 70,44" fill="#4D7F62" />
                  <rect x="62" y="44" width="2" height="5" fill="#7D5A3C" />
                  <polygon points="118,44 124,26 130,44" fill="#3C6B50" />
                  <rect x="123" y="44" width="2" height="5" fill="#7D5A3C" />
                  <polygon points="164,44 172,18 180,44" fill="#4D7F62" />
                  <rect x="171" y="44" width="2" height="5" fill="#7D5A3C" />
                  <polygon points="194,44 199,28 204,44" fill="#3C6B50" />
                  <rect x="198" y="44" width="2" height="5" fill="#7D5A3C" />
                </svg>
                <div className="absolute right-0 bottom-2 left-0 border-b-2 border-dashed border-[#EEE5D4]/30" />
                <div className="animate-truck-drive absolute bottom-2 left-0 flex items-center text-[#F57C3A]">
                  <Truck className="h-6 w-6 fill-[#F2462E]/25 stroke-[#F57C3A]" />
                </div>
              </div>
            </div>
          ) : null}

          <div className="border-t border-[#EEE5D4]/15 p-3">
          {user ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#1D4A35]/70 px-2.5 py-2">
              <div className="flex items-center gap-2.5 overflow-hidden">
                {showAvatarImg ? (
                  <img
                    src={user.avatar_url ?? undefined}
                    alt={user.full_name}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="h-8 w-8 shrink-0 rounded-full border border-[#EEE5D4]/30 object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EEE5D4] text-xs font-bold text-[#15392D]">
                    {initials}
                  </div>
                )}
                {!collapsed ? (
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#FFF8ED]">{user.full_name}</div>
                    <div className="truncate text-[10px] text-[#C1CDBC]">{effectiveRole.replace("_", " ")}</div>
                  </div>
                ) : null}
              </div>
              {!collapsed ? (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="rounded p-1 text-[#C1CDBC] hover:bg-[#15392D] hover:text-[#FFF8ED] disabled:opacity-50"
                  title="Logout"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:h-screen md:overflow-hidden">
        <header className="sticky top-0 z-40 border-b border-[#DCD0BA] bg-[#EEE5D4]/95 px-4 py-2.5 backdrop-blur md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <Link href="/overview" className="font-bold text-[#15392D] md:hidden">
                No Cap Delivery
              </Link>
              <span className="hidden items-center gap-1.5 rounded-md border border-[#DCD0BA] bg-[#F7F2E8] px-2.5 py-1 text-[11px] font-semibold text-[#15392D] sm:inline-flex">
                <Building2 className="h-3.5 w-3.5 text-[#1D4A35]" />
                {orgName}
              </span>

              {scopedWarehouses.length > 0 ? (
                <div className="inline-flex items-center gap-1.5 rounded-md border border-[#DCD0BA] bg-[#FAF7F0] px-2 py-1 text-[11px] font-medium text-[#15392D]">
                  <WarehouseIcon className="h-3.5 w-3.5 text-[#1D4A35]" />
                  <select
                    value={selectedWarehouseId}
                    onChange={(e) => setSelectedWarehouseId(e.target.value)}
                    aria-label="Select warehouse scope"
                    className="bg-transparent pr-1 font-semibold text-[#15392D] focus:outline-none"
                  >
                    <option value="ALL">
                      {effectiveRole === "OWNER"
                        ? `All Organization Warehouses (${scopedWarehouses.length})`
                        : `All Assigned Warehouses (${scopedWarehouses.length})`}
                    </option>
                    {scopedWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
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
            </div>
          </div>
        </header>

        <main className="flex w-full flex-1 flex-col overflow-y-auto p-4 pb-20 md:p-5 md:pb-6">
          {showSplash ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3">
              <div className="relative flex h-28 w-28 items-center justify-center">
                <LottiePulse className="absolute inset-0" />
                <svg width="42" height="42" viewBox="0 0 32 32" fill="none" className="relative z-10">
                  <path d="M16 3L28 9.8V22.2L16 29L4 22.2V9.8L16 3Z" fill="#15392D" />
                  <path d="M16 7.5L23.5 11.8V20.2L16 24.5L8.5 20.2V11.8L16 7.5Z" fill="#B68A52" />
                  <path d="M4 9.8L16 16.5M16 16.5L22.5 12.8M16 16.5V29" stroke="#EEE5D4" strokeWidth="1.6" />
                </svg>
              </div>
              <div className="text-sm font-bold tracking-tight text-[#15392D]">No Cap Delivery</div>
              <div className="text-xs text-[#5C7065]">Loading your supply chain workspace…</div>
            </div>
          ) : !hydrated ? (
            <PageSkeleton rows={2} />
          ) : (
            <div className="animate-pop-in flex w-full flex-1 flex-col">{children}</div>
          )}
        </main>
      </div>

      <nav className="fixed right-0 bottom-0 left-0 z-40 flex items-center justify-around border-t border-[#DCD0BA] bg-[#F8F4EC]/95 py-2 backdrop-blur md:hidden">
        {visibleNavGroups
          .flatMap((g) => g.items)
          .slice(0, 5)
          .map((item) => {
            const matchHref = item.matchPath ?? item.href;
            const active = pathname === matchHref || pathname.startsWith(`${matchHref}/`);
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
    </div>
  );
}
