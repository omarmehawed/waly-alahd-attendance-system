"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  PageHeader,
  StatCard,
  DataCard,
  ActionButton,
  StatusBadge,
  formatSecondsHm,
} from "@/components/ui/enterprise";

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

export default function MainDashboardPage() {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [computedAt, setComputedAt] = useState<string>("");
  const [severityDist, setSeverityDist] = useState<
    Array<{ severity: string; count: number }>
  >([]);
  const [notifications, setNotifications] = useState<
    Array<Record<string, unknown>>
  >([]);

  async function loadDashboard(forceRefresh = false) {
    // §11 Visibility-aware: never fetch if browser tab is hidden!
    if (typeof document !== "undefined" && document.hidden && !forceRefresh) {
      return;
    }
    const qs = forceRefresh ? "?refresh=true" : "";
    const res = await fetch(`/api/v1/dashboard${qs}`).then((r) => r.json());
    if (res.ok) {
      setMetrics(res.data.summary.metrics);
      setComputedAt(res.data.summary.computedAtIso);
      setSeverityDist(res.data.summary.exceptionSeverity ?? []);
      setNotifications(res.data.notifications ?? []);
    }
  }

  useEffect(() => {
    void loadDashboard(false);
  }, []);

  if (!metrics) {
    return (
      <div className="p-6 text-xs text-slate-500">
        جاري تحميل المؤشرات المحسوبة... / Loading calculated metrics...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="لوحة القيادة التنفيذية والتشغيلية / Enterprise Workforce & Biometric Dashboard"
        subtitle={`Snapshot computed at ${computedAt.slice(0, 19)} UTC · Zero background polling (§11, §28)`}
        actions={
          <>
            <Link
              href="/setup"
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:bg-slate-50"
            >
              معالج الإعداد (17 خطوة) / Setup Wizard
            </Link>
            <ActionButton
              variant="secondary"
              onClick={() => void loadDashboard(true)}
            >
              تحديث المؤشرات الآن / Refresh Snapshot
            </ActionButton>
          </>
        }
      />

      {/* 20 Real Calculated Operational Metrics (§27 — Zero Fake Stats!) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
        <StatCard label="إجمالي الموظفين / Total Staff" value={metrics.totalEmployees} />
        <StatCard label="النشطون / Active Staff" value={metrics.activeEmployees} tone="emerald" />
        <StatCard label="المجدولون اليوم / Scheduled" value={metrics.scheduledToday} tone="sky" />
        <StatCard label="الحاضرون اليوم / Present" value={metrics.presentToday} tone="emerald" />
        <StatCard label="الغياب المؤكد / Verified Absent" value={metrics.absentToday} tone="rose" />

        <StatCard label="المتأخرون / Late Today" value={metrics.lateToday} tone="amber" />
        <StatCard label="متواجد حالياً (مستنتج) / Inferred IN" value={metrics.inferredInside} tone="emerald" />
        <StatCard label="منصرف (مستنتج) / Inferred OUT" value={metrics.inferredOutside} />
        <StatCard label="في إجازة / On Leave" value={metrics.onLeaveToday} tone="sky" />
        <StatCard label="حضور غير مكتمل / Incomplete" value={metrics.incompleteToday} tone="amber" />

        <StatCard label="أجهزة نشطة / Active Devices" value={metrics.activeDevices} tone="emerald" />
        <StatCard label="غير متصلة (مؤكد) / Offline" value={metrics.offlineDevices} tone="rose" />
        <StatCard label="صحة غير معروفة / Unknown Health" value={metrics.unknownHealthDevices} tone="amber" />
        <StatCard label="المصدر النشط / Active Source" value={metrics.activeDataSource} tone="sky" />
        <StatCard label="حركات اليوم / Punches Today" value={metrics.transactionsReceivedToday} />

        <StatCard label="أحداث قيد المعالجة / Pending Events" value={metrics.pendingEvents} />
        <StatCard label="اعتمادات معلقة / Pending Approvals" value={metrics.pendingApprovals} tone="amber" />
        <StatCard label="استثناءات مفتوحة / Exceptions" value={metrics.unresolvedExceptions} tone="rose" />
        <StatCard
          label="الإضافي المعتمد / Approved OT"
          value={formatSecondsHm(metrics.totalApprovedOvertimeSeconds)}
          tone="emerald"
        />
        <StatCard
          label="آخر مزامنة / Latest Sync"
          value={metrics.latestSyncAt ? metrics.latestSyncAt.slice(11, 19) : "None"}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="توزيع خطورة الاستثناءات المفتوحة / Open Exception Severity Distribution">
          {severityDist.length === 0 ? (
            <p className="text-xs text-slate-500">No open attendance exceptions.</p>
          ) : (
            <div className="space-y-2 text-xs">
              {severityDist.map((s) => (
                <div key={s.severity} className="flex items-center justify-between p-2 border border-slate-200 rounded">
                  <StatusBadge value={s.severity} />
                  <span className="font-mono font-bold">{s.count}</span>
                </div>
              ))}
            </div>
          )}
        </DataCard>

        <DataCard
          title={`التنبيهات والإشعارات المجمعة / Alerts & Notifications (${notifications.length})`}
          actions={
            <Link href="/admin/resources" className="text-xs font-semibold text-emerald-700 hover:underline">
              System Resources & Cost Control →
            </Link>
          }
        >
          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500">No operational alerts.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {notifications.map((n) => (
                <li key={String(n.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                  <span>
                    <strong>{String(n.title)}</strong>
                    {Number(n.occurrences) > 1 ? ` (×${String(n.occurrences)})` : ""}
                  </span>
                  <StatusBadge value={String(n.severity)} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      </div>
    </div>
  );
}
