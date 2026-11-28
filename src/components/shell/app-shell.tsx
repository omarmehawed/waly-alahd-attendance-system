"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { authClient } from "@/security/auth-client";
import type { NavGroupDef } from "@/components/navigation/sidebar-catalog";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Globe,
  LogOut,
  Menu,
  Radio,
  Cpu,
  Bell,
} from "lucide-react";

export interface ShellHeaderInfo {
  userName: string;
  userEmail: string;
  roles: string[];
  locale: string;
  organizationName: string;
  branches: Array<{ id: string; code: string; name: string }>;
  activeSourceMode: string;
  activeProfile: string;
  unresolvedExceptions: number;
  pendingApprovals: number;
  unreadNotifications: number;
}

export function AppShell({
  navGroups,
  header,
  children,
}: {
  navGroups: NavGroupDef[];
  header: ShellHeaderInfo;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const isAr = header.locale === "ar";
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [mobileOpen, setMobileOpen] = useState(false);

  async function toggleLocale() {
    const next = isAr ? "en" : "ar";
    document.cookie = `waly_locale=${next}; path=/; max-age=31536000; SameSite=Lax`;
    router.refresh();
  }

  async function signOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  const sourceBadgeColor =
    header.activeSourceMode === "DISABLED"
      ? "bg-amber-100 text-amber-800 border-amber-200"
      : "bg-emerald-100 text-emerald-800 border-emerald-200";

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside
        className={`${
          mobileOpen ? "fixed inset-y-0 start-0 z-50 flex" : "hidden lg:flex"
        } w-72 shrink-0 flex-col bg-emerald-950 text-emerald-50 border-e border-emerald-900`}
      >
        <div className="px-5 py-4 border-b border-emerald-900 flex items-center justify-between">
          <div>
            <div className="text-sm font-bold tracking-tight text-white">
              {isAr ? "مستشفى ولي العهد" : "Waly Al Ahd Hospital"}
            </div>
            <div className="text-xs text-emerald-300">
              {isAr ? "القوى العاملة والحضور والبصمة" : "Workforce & Biometrics"}
            </div>
          </div>
          <Building2 className="w-5 h-5 text-emerald-400 shrink-0" />
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
          {navGroups.map((group) => {
            const isGroupCollapsed = collapsed[group.id] ?? false;
            return (
              <div key={group.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsed((prev) => ({
                      ...prev,
                      [group.id]: !isGroupCollapsed,
                    }))
                  }
                  className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300/90 hover:text-white cursor-pointer"
                >
                  <span>{isAr ? group.labelAr : group.labelEn}</span>
                  {isGroupCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
                {!isGroupCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const baseHref = item.href.split("?")[0]!;
                      const active =
                        pathname === baseHref ||
                        (baseHref !== "/dashboard" &&
                          baseHref !== "/employees" &&
                          baseHref !== "/sources" &&
                          baseHref !== "/reports" &&
                          pathname.startsWith(baseHref));
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setMobileOpen(false)}
                          className={`block px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            active
                              ? "bg-emerald-700 text-white shadow-xs"
                              : "text-emerald-100/85 hover:bg-emerald-900/70 hover:text-white"
                          }`}
                        >
                          {isAr ? item.labelAr : item.labelEn}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-emerald-900 text-xs text-emerald-200/90 space-y-1">
          <div className="font-medium truncate">{header.userName}</div>
          <div className="text-[11px] text-emerald-300/80 truncate">
            {header.roles.join(", ") || "USER"}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 rounded-md border border-slate-200 text-slate-600"
              aria-label="Toggle Menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold text-slate-800 truncate">
              {header.organizationName}
            </span>
            <Link
              href="/sources"
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${sourceBadgeColor}`}
              title="Exclusive Active Attendance Acquisition Source"
            >
              <Radio className="w-3 h-3" />
              <span>{header.activeSourceMode}</span>
            </Link>
            <Link
              href="/admin/performance-profiles"
              className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200"
              title="Active Performance Profile"
            >
              <Cpu className="w-3 h-3" />
              <span>{header.activeProfile}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            {header.unresolvedExceptions > 0 && (
              <Link
                href="/processing/exceptions"
                className="px-2.5 py-1 rounded-md text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200"
              >
                {isAr
                  ? `${header.unresolvedExceptions} استثناء`
                  : `${header.unresolvedExceptions} Exceptions`}
              </Link>
            )}
            <Link
              href="/alerts"
              className="relative p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
              title={isAr ? "التنبيهات والإشعارات" : "Alerts & Notifications"}
            >
              <Bell className="w-4 h-4" />
              {header.unreadNotifications > 0 && (
                <span className="absolute -top-1 -end-1 px-1 min-w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center">
                  {header.unreadNotifications}
                </span>
              )}
            </Link>
            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{isAr ? "EN" : "عربي"}</span>
            </button>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {isAr ? "خروج" : "Sign Out"}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
