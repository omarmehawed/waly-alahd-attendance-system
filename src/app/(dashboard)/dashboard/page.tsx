"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  StatCard,
  DataCard,
  Button,
  StatusBadge,
  Tabs,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface DashboardMetrics {
  totalEmployees: number;
  activeEmployees: number;
  scheduledToday: number;
  presentToday: number;
  absentToday: number;
  lateToday: number;
  inferredInside: number;
  inferredOutside: number;
  onLeaveToday: number;
  incompleteToday: number;
  activeDevices: number;
  offlineDevices: number;
  unknownHealthDevices: number;
  activeDataSource: string;
  transactionsReceivedToday: number;
  pendingEvents: number;
  pendingApprovals: number;
  unresolvedExceptions: number;
  latestSyncAt: string | null;
  totalApprovedOvertimeSeconds: number;
}

interface LiveAttendanceRow {
  id: string;
  attendanceStatus: string;
  presenceState: string;
  calculationStatus: string;
  completeness: string;
  actualFirstIn: string | null;
  actualLastOut: string | null;
  workedSeconds: number;
  lateSeconds: number;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  };
}

interface AlertRow {
  id: string;
  title: string;
  body: string | null;
  severity: string;
  occurrences: number;
  readAt: string | null;
  lastOccurredAt: string;
}

function DashboardContent() {
  const t = useTranslations("dashboard");
  const tc = useTranslations("common");
  const tn = useTranslations("navigation");
  const { translateStatus, localizedName, formatDateTime, formatNumber } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "overview";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/dashboard?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [computedAt, setComputedAt] = useState<string>("");
  const [severityDist, setSeverityDist] = useState<
    Array<{ severity: string; count: number }>
  >([]);
  const [notifications, setNotifications] = useState<AlertRow[]>([]);
  const [liveRows, setLiveRows] = useState<LiveAttendanceRow[]>([]);

  const loadDashboard = useCallback(async (forceRefresh = false) => {
    if (typeof document !== "undefined" && document.hidden && !forceRefresh) {
      return;
    }
    if (forceRefresh) setRefreshing(true);
    try {
      const qs = forceRefresh ? "?refresh=true" : "";
      const res = await fetch(`/api/v1/dashboard${qs}`).then((r) => r.json());
      if (res.ok) {
        setMetrics(res.data.summary.metrics);
        setComputedAt(res.data.summary.computedAtIso);
        setSeverityDist(res.data.summary.exceptionSeverity ?? []);
        setNotifications(res.data.notifications ?? []);
        setLiveRows(res.data.currentAttendance ?? []);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  async function markAllAlertsRead() {
    const res = await fetch("/api/v1/dashboard", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAllNotificationsRead: true }),
    }).then((r) => r.json());
    if (res.ok) {
      toast("success", tc("operationSucceeded"));
      await loadDashboard(false);
    }
  }

  const liveColumns: DataColumn<LiveAttendanceRow>[] = [
    {
      key: "code",
      header: tc("code"),
      sortable: true,
      sortValue: (r) => r.employee.employeeCode,
      render: (r) => (
        <Link
          href={`/employees/${r.employee.id}`}
          className="font-mono font-semibold text-emerald-800 hover:underline"
        >
          {r.employee.employeeCode}
        </Link>
      ),
    },
    {
      key: "name",
      header: tc("name"),
      sortable: true,
      sortValue: (r) =>
        localizedName(r.employee.fullNameAr, r.employee.fullName),
      render: (r) => (
        <span className="font-medium text-slate-900">
          {localizedName(r.employee.fullNameAr, r.employee.fullName)}
        </span>
      ),
    },
    {
      key: "presence",
      header: t("metrics.inferredInside"),
      render: (r) => <StatusBadge value={r.presenceState} />,
    },
    {
      key: "status",
      header: tc("status"),
      render: (r) => <StatusBadge value={r.attendanceStatus} />,
    },
    {
      key: "firstIn",
      header: tc("time"),
      render: (r) => (
        <span className="font-mono text-xs text-slate-700">
          {r.actualFirstIn
            ? formatDateTime(r.actualFirstIn, { dateStyle: undefined })
            : "—"}{" "}
          →{" "}
          {r.actualLastOut
            ? formatDateTime(r.actualLastOut, { dateStyle: undefined })
            : "—"}
        </span>
      ),
    },
    {
      key: "worked",
      header: t("metrics.approvedOvertime"),
      align: "end",
      render: (r) => (
        <span className="font-mono text-xs font-medium">
          {formatSecondsHm(r.workedSeconds)}
        </span>
      ),
    },
  ];

  const unreadCount = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={
          computedAt
            ? t("snapshotComputedAt", {
                time: formatDateTime(computedAt),
              })
            : t("subtitle")
        }
        actions={
          <>
            <Link
              href="/setup"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
            >
              {t("openSetupWizard")}
            </Link>
            <Button
              variant="secondary"
              loading={refreshing}
              onClick={() => void loadDashboard(true)}
            >
              {t("refreshSnapshot")}
            </Button>
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "overview", label: t("tabs.overview") },
          {
            key: "currentAttendance",
            label: t("tabs.currentAttendance"),
            badge: liveRows.length,
          },
          {
            key: "operationalAlerts",
            label: t("tabs.operationalAlerts"),
            badge: unreadCount > 0 ? unreadCount : notifications.length,
          },
        ]}
      />

      {loading || !metrics ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : activeTab === "overview" ? (
        <div className="space-y-6">
          {/* Primary Executive KPIs (8 clean cards — no overcrowding) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={t("metrics.activeEmployees")}
              value={formatNumber(metrics.activeEmployees)}
              hint={`${tc("all")}: ${formatNumber(metrics.totalEmployees)}`}
              tone="emerald"
            />
            <StatCard
              label={t("metrics.presentToday")}
              value={formatNumber(metrics.presentToday)}
              hint={`${t("metrics.scheduledToday")}: ${formatNumber(metrics.scheduledToday)}`}
              tone="emerald"
            />
            <StatCard
              label={t("metrics.absentToday")}
              value={formatNumber(metrics.absentToday)}
              hint={`${t("metrics.onLeaveToday")}: ${formatNumber(metrics.onLeaveToday)}`}
              tone={metrics.absentToday > 0 ? "rose" : "slate"}
            />
            <StatCard
              label={t("metrics.lateToday")}
              value={formatNumber(metrics.lateToday)}
              hint={`${t("metrics.incompleteToday")}: ${formatNumber(metrics.incompleteToday)}`}
              tone={metrics.lateToday > 0 ? "amber" : "slate"}
            />
            <StatCard
              label={t("metrics.inferredInside")}
              value={formatNumber(metrics.inferredInside)}
              hint={`${t("metrics.inferredOutside")}: ${formatNumber(metrics.inferredOutside)}`}
              tone="sky"
            />
            <StatCard
              label={t("metrics.activeDevices")}
              value={formatNumber(metrics.activeDevices)}
              hint={`${t("metrics.offlineDevices")}: ${formatNumber(metrics.offlineDevices)} · ${t("metrics.unknownHealthDevices")}: ${formatNumber(metrics.unknownHealthDevices)}`}
              tone={metrics.offlineDevices > 0 ? "amber" : "emerald"}
            />
            <StatCard
              label={t("metrics.activeDataSource")}
              value={translateStatus(metrics.activeDataSource)}
              hint={`${t("metrics.transactionsToday")}: ${formatNumber(metrics.transactionsReceivedToday)}`}
              tone="sky"
            />
            <StatCard
              label={t("metrics.unresolvedExceptions")}
              value={formatNumber(metrics.unresolvedExceptions)}
              hint={`${t("metrics.pendingApprovals")}: ${formatNumber(metrics.pendingApprovals)} · ${t("metrics.approvedOvertime")}: ${formatSecondsHm(metrics.totalApprovedOvertimeSeconds)}`}
              tone={metrics.unresolvedExceptions > 0 ? "rose" : "emerald"}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard
              title={t("sections.exceptionSeverity")}
              actions={
                <Link
                  href="/processing/exceptions"
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  {tn("items.exceptionsCorrections")}
                </Link>
              }
            >
              {severityDist.length === 0 ? (
                <EmptyState title={t("sections.noExceptions")} />
              ) : (
                <div className="space-y-2.5">
                  {severityDist.map((s) => (
                    <div
                      key={s.severity}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-xs"
                    >
                      <StatusBadge value={s.severity} />
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {formatNumber(s.count)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </DataCard>

            <DataCard
              title={t("sections.recentAlerts")}
              actions={
                <div className="flex items-center gap-3">
                  {unreadCount > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void markAllAlertsRead()}
                    >
                      {t("sections.markAllRead")}
                    </Button>
                  )}
                  <Link
                    href="/admin/resources"
                    className="text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    {tn("items.systemResources")}
                  </Link>
                </div>
              }
            >
              {notifications.length === 0 ? (
                <EmptyState title={t("sections.noAlerts")} />
              ) : (
                <ul className="space-y-2 text-xs">
                  {notifications.slice(0, 6).map((n) => (
                    <li
                      key={n.id}
                      className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900">
                          {n.title}
                          {n.occurrences > 1 ? ` (×${n.occurrences})` : ""}
                        </div>
                        {n.body && (
                          <div className="mt-0.5 text-slate-600 line-clamp-2">
                            {n.body}
                          </div>
                        )}
                      </div>
                      <StatusBadge value={n.severity} />
                    </li>
                  ))}
                </ul>
              )}
            </DataCard>
          </div>
        </div>
      ) : activeTab === "currentAttendance" ? (
        <DataCard title={t("sections.livePresenceTitle")}>
          <DataTable
            data={liveRows}
            columns={liveColumns}
            rowKey={(r) => r.id}
            searchFn={(r, q) =>
              r.employee.employeeCode.toLowerCase().includes(q) ||
              r.employee.fullName.toLowerCase().includes(q) ||
              (r.employee.fullNameAr ?? "").toLowerCase().includes(q)
            }
          />
        </DataCard>
      ) : (
        <DataCard
          title={t("sections.recentAlerts")}
          actions={
            notifications.length > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void markAllAlertsRead()}
              >
                {t("sections.markAllRead")}
              </Button>
            ) : undefined
          }
        >
          {notifications.length === 0 ? (
            <EmptyState title={t("sections.noAlerts")} />
          ) : (
            <ul className="space-y-2.5 text-xs">
              {notifications.map((n) => (
                <li
                  key={n.id}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 ${
                    n.readAt
                      ? "border-slate-200 bg-white"
                      : "border-amber-200 bg-amber-50/40"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-900">
                      {n.title}
                      {n.occurrences > 1 ? ` (×${n.occurrences})` : ""}
                    </div>
                    {n.body && <div className="text-slate-600">{n.body}</div>}
                    <div className="font-mono text-[11px] text-slate-400">
                      {formatDateTime(n.lastOccurredAt)}
                    </div>
                  </div>
                  <StatusBadge value={n.severity} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}
    </div>
  );
}

export default function MainDashboardPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <DashboardContent />
    </Suspense>
  );
}
