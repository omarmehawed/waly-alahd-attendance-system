"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/security/auth-client";
import { useEnumTranslator } from "@/i18n/enums";
import type {
  NavGroupDef,
  NavIconKey,
  NavItemDef,
} from "@/components/navigation/sidebar-catalog";
import {
  Activity,
  AlertTriangle,
  ArchiveRestore,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarClock,
  CalendarOff,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Cpu,
  Database,
  Fingerprint,
  Globe,
  HardDriveDownload,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Scale,
  Settings,
  ShieldCheck,
  Users,
  Workflow,
  X,
} from "lucide-react";

const ICON_MAP: Record<NavIconKey, ReactNode> = {
  dashboard: <LayoutDashboard className="w-4 h-4 shrink-0" />,
  guide: <BookOpen className="w-4 h-4 shrink-0" />,
  setup: <Compass className="w-4 h-4 shrink-0" />,
  employees: <Users className="w-4 h-4 shrink-0" />,
  organization: <Building2 className="w-4 h-4 shrink-0" />,
  devices: <Fingerprint className="w-4 h-4 shrink-0" />,
  sources: <Database className="w-4 h-4 shrink-0" />,
  coverage: <ShieldCheck className="w-4 h-4 shrink-0" />,
  migration: <ArchiveRestore className="w-4 h-4 shrink-0" />,
  transactions: <Activity className="w-4 h-4 shrink-0" />,
  attendance: <Clock className="w-4 h-4 shrink-0" />,
  shifts: <CalendarClock className="w-4 h-4 shrink-0" />,
  policies: <Scale className="w-4 h-4 shrink-0" />,
  leaves: <CalendarOff className="w-4 h-4 shrink-0" />,
  exceptions: <AlertTriangle className="w-4 h-4 shrink-0" />,
  processing: <Workflow className="w-4 h-4 shrink-0" />,
  periods: <ClipboardCheck className="w-4 h-4 shrink-0" />,
  reports: <BarChart3 className="w-4 h-4 shrink-0" />,
  integrations: <Network className="w-4 h-4 shrink-0" />,
  settings: <Settings className="w-4 h-4 shrink-0" />,
  resources: <Cpu className="w-4 h-4 shrink-0" />,
  audit: <History className="w-4 h-4 shrink-0" />,
  backups: <HardDriveDownload className="w-4 h-4 shrink-0" />,
};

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

function isItemActive(pathname: string, item: NavItemDef): boolean {
  if (
    item.excludePrefixes?.some(
      (ex) => pathname === ex || pathname.startsWith(`${ex}/`),
    )
  ) {
    return false;
  }
  return item.matchPrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const STORAGE_COMPACT_KEY = "waly_sidebar_compact_v2";
const STORAGE_GROUPS_KEY = "waly_sidebar_groups_v2";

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
  const tApp = useTranslations("app");
  const tNav = useTranslations("navigation");
  const { translateStatus } = useEnumTranslator();

  const activeGroupId = useMemo(() => {
    const match = navGroups.find((g) =>
      g.items.some((item) => isItemActive(pathname, item)),
    );
    return match?.id ?? navGroups[0]?.id ?? "overview";
  }, [navGroups, pathname]);

  // §04 Collapse inactive groups by default; automatically expand current active group!
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    () => ({ [activeGroupId]: true }),
  );
  const [compactDesktop, setCompactDesktop] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore saved preferences on mount while ensuring activeGroupId is expanded
  useEffect(() => {
    try {
      const rawCompact = window.localStorage.getItem(STORAGE_COMPACT_KEY);
      if (rawCompact === "true") setCompactDesktop(true);
      const rawGroups = window.localStorage.getItem(STORAGE_GROUPS_KEY);
      if (rawGroups) {
        const parsed = JSON.parse(rawGroups) as Record<string, boolean>;
        setExpandedGroups({ ...parsed, [activeGroupId]: true });
      } else {
        setExpandedGroups({ [activeGroupId]: true });
      }
    } catch {
      setExpandedGroups({ [activeGroupId]: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-expand active group and close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
    setExpandedGroups((prev) => {
      if (prev[activeGroupId]) return prev;
      const next = { ...prev, [activeGroupId]: true };
      try {
        window.localStorage.setItem(STORAGE_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, [pathname, activeGroupId]);

  // Escape dismissal for mobile navigation drawer
  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  function toggleGroup(groupId: string) {
    setExpandedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        window.localStorage.setItem(STORAGE_GROUPS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleCompactMode() {
    setCompactDesktop((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_COMPACT_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleLocale() {
    const next = header.locale === "ar" ? "en" : "ar";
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
      ? "bg-amber-50 text-amber-800 border-amber-200"
      : "bg-emerald-50 text-emerald-800 border-emerald-200";

  const renderSidebarContent = (isCompact: boolean, isMobileDrawer: boolean) => (
    <>
      {/* Non-scrolling Sidebar Brand Header */}
      <div className="h-14 px-4 border-b border-emerald-900/80 flex items-center justify-between gap-2 shrink-0">
        {!isCompact ? (
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 min-w-0"
            onClick={() => isMobileDrawer && setMobileOpen(false)}
          >
            <div className="w-8 h-8 rounded-lg bg-emerald-800/80 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-white truncate">
                {tApp("hospitalName")}
              </div>
              <div className="text-[11px] text-emerald-300 truncate">
                {tApp("systemTagline")}
              </div>
            </div>
          </Link>
        ) : (
          <Link
            href="/dashboard"
            title={tApp("hospitalName")}
            className="mx-auto w-9 h-9 rounded-lg bg-emerald-800/80 flex items-center justify-center"
          >
            <Building2 className="w-4 h-4 text-emerald-200" />
          </Link>
        )}

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label={tNav("closeMenu")}
            className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          !isCompact && (
            <button
              type="button"
              onClick={toggleCompactMode}
              title={tNav("collapseSidebar")}
              aria-label={tNav("collapseSidebar")}
              className="hidden lg:inline-flex p-1.5 rounded-lg text-emerald-300 hover:text-white hover:bg-emerald-900 cursor-pointer"
            >
              <PanelLeftClose className="w-4 h-4 rtl:rotate-180" />
            </button>
          )
        )}
      </div>

      {isCompact && !isMobileDrawer && (
        <div className="px-2 pt-2 shrink-0 flex justify-center">
          <button
            type="button"
            onClick={toggleCompactMode}
            title={tNav("expandSidebar")}
            aria-label={tNav("expandSidebar")}
            className="p-2 rounded-lg text-emerald-300 hover:text-white hover:bg-emerald-900 cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4 rtl:rotate-180" />
          </button>
        </div>
      )}

      {/* Independent Sidebar Scroll Container (§03) */}
      <nav
        data-testid="sidebar-scroll"
        aria-label="Primary Navigation"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain sidebar-scroll px-2.5 py-3 space-y-2"
      >
        {navGroups.map((group) => {
          const isOpen = Boolean(expandedGroups[group.id]);
          const groupLabel = tNav(`groups.${group.labelKey}` as never);

          if (isCompact && !isMobileDrawer) {
            return (
              <div
                key={group.id}
                className="space-y-1 pb-2 border-b border-emerald-900/50 last:border-b-0"
              >
                {group.items.map((item) => {
                  const active = isItemActive(pathname, item);
                  const itemLabel = tNav(`items.${item.labelKey}` as never);
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      title={`${groupLabel} — ${itemLabel}`}
                      aria-label={itemLabel}
                      className={`w-10 h-10 mx-auto rounded-lg flex items-center justify-center transition-colors ${
                        active
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "text-emerald-200/85 hover:bg-emerald-900 hover:text-white"
                      }`}
                    >
                      {ICON_MAP[item.icon]}
                    </Link>
                  );
                })}
              </div>
            );
          }

          // §19 Flat 7-item primary navigation when single primary group is used
          if (navGroups.length === 1) {
            return (
              <div key={group.id} className="space-y-1">
                {group.items.map((item) => {
                  const active = isItemActive(pathname, item);
                  const itemLabel = tNav(`items.${item.labelKey}` as never);
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      onClick={() => isMobileDrawer && setMobileOpen(false)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                        active
                          ? "bg-emerald-700 text-white shadow-xs font-semibold"
                          : "text-emerald-100/90 hover:bg-emerald-900/70 hover:text-white"
                      }`}
                    >
                      {ICON_MAP[item.icon]}
                      <span className="truncate">{itemLabel}</span>
                    </Link>
                  );
                })}
              </div>
            );
          }

          return (
            <div key={group.id} className="space-y-1">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => toggleGroup(group.id)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold text-emerald-300/90 hover:text-white hover:bg-emerald-900/40 transition-colors cursor-pointer"
              >
                <span className="truncate">{groupLabel}</span>
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 rtl:rotate-180" />
                )}
              </button>

              {isOpen && (
                <div className="space-y-0.5 ps-1">
                  {group.items.map((item) => {
                    const active = isItemActive(pathname, item);
                    const itemLabel = tNav(`items.${item.labelKey}` as never);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={() => isMobileDrawer && setMobileOpen(false)}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                          active
                            ? "bg-emerald-700 text-white shadow-xs font-semibold"
                            : "text-emerald-100/90 hover:bg-emerald-900/70 hover:text-white"
                        }`}
                      >
                        {ICON_MAP[item.icon]}
                        <span className="truncate">{itemLabel}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Non-scrolling Sidebar User Profile Footer (§03) */}
      <div className="p-3 border-t border-emerald-900/80 bg-emerald-950 shrink-0">
        {!isCompact || isMobileDrawer ? (
          <div className="space-y-0.5">
            <div className="text-sm font-semibold text-white truncate">
              {header.userName}
            </div>
            <div className="text-xs text-emerald-300/85 truncate">
              {header.roles.map((r) => translateStatus(r)).join(" · ") ||
                translateStatus("USER")}
            </div>
          </div>
        ) : (
          <div
            title={`${header.userName} (${header.userEmail})`}
            className="w-8 h-8 mx-auto rounded-full bg-emerald-800 text-white text-xs font-bold flex items-center justify-center"
          >
            {header.userName.slice(0, 1).toUpperCase()}
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="h-dvh w-full overflow-hidden flex bg-slate-50 text-slate-900">
      {/* Desktop Fixed-in-Layout Sidebar */}
      <aside
        data-testid="desktop-sidebar"
        className={`hidden lg:flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-emerald-950 text-emerald-50 border-e border-emerald-900 transition-[width] duration-150 ${
          compactDesktop ? "w-16" : "w-64"
        }`}
      >
        {renderSidebarContent(compactDesktop, false)}
      </aside>

      {/* Mobile Sidebar Drawer + Backdrop (§04 & §18) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-[65] lg:hidden flex bg-slate-950/55"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <aside
            data-testid="mobile-sidebar"
            className="w-72 max-w-[85vw] h-dvh flex flex-col overflow-hidden bg-emerald-950 text-emerald-50 shadow-2xl"
          >
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}

      {/* Main Column with Fixed Top Header + Independent Content Scroll Container (§03) */}
      <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden">
        <header
          data-testid="topbar"
          className="h-14 shrink-0 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3 z-20"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={tNav("openMenu")}
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <span className="text-sm font-bold text-slate-900 truncate">
              {header.organizationName}
            </span>

            <Link
              href="/sources"
              title={tApp("sourceMode")}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border shrink-0 ${sourceBadgeColor}`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{translateStatus(header.activeSourceMode)}</span>
            </Link>

            <Link
              href="/admin/resources?tab=profiles"
              title={tApp("profile")}
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200 shrink-0"
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>{translateStatus(header.activeProfile)}</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {header.unresolvedExceptions > 0 && (
              <Link
                href="/processing/exceptions"
                className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {tNav("exceptionsBadge", {
                    count: header.unresolvedExceptions,
                  })}
                </span>
              </Link>
            )}

            <Link
              href="/dashboard?tab=operationalAlerts"
              title={tNav("alertsTooltip")}
              aria-label={tNav("alertsTooltip")}
              className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <Bell className="w-4 h-4" />
              {header.unreadNotifications > 0 && (
                <span className="absolute -top-1 -end-1 px-1 min-w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {header.unreadNotifications}
                </span>
              )}
            </Link>

            <button
              type="button"
              data-testid="locale-switcher"
              onClick={toggleLocale}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{tApp("switchLang")}</span>
            </button>

            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 rtl:rotate-180" />
              <span className="hidden sm:inline">{tApp("logout")}</span>
            </button>
          </div>
        </header>

        <main
          data-testid="main-scroll"
          className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain enterprise-scroll"
        >
          <div className="p-4 sm:p-6 max-w-[1600px] w-full mx-auto min-w-0">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
