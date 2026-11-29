"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  Breadcrumb,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Select,
  Textarea,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { Modal, TechnicalDetails } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function EmployeeProfileWorkspace() {
  const params = useParams<{ id: string }>();
  const employeeId = String(params.id);
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab") ?? "overview";

  const t = useTranslations("employees");
  const tc = useTranslations("common");
  const ta = useTranslations("attendance");
  const { localizedName, formatDateTime, formatNumber } = useEnumTranslator();
  const { toast } = useToast();

  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/employees/${employeeId}?${p.toString()}`, {
      scroll: false,
    });
  };

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null);

  const todayYmd = new Date().toISOString().slice(0, 10);

  // Direct Profile Action Modals (§03)
  const [arrangementModal, setArrangementModal] = useState<{
    workMode: "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN";
    policyId: string;
    rosterGroupId: string;
    calendarId: string;
    requiredDailyHours: string;
    requiredWeeklyHours: string;
    requiredMonthlyHours: string;
    effectiveFrom: string;
    reason: string;
  } | null>(null);

  const [assignShiftModal, setAssignShiftModal] = useState<{
    shiftTemplateId: string;
    businessDate: string;
    publishImmediately: boolean;
  } | null>(null);

  const [pinModal, setPinModal] = useState<{
    scopeType: "DEVICE" | "SOURCE_NAMESPACE";
    deviceId: string;
    namespace: string;
    pin: string;
  } | null>(null);

  const [notesModal, setNotesModal] = useState<{
    attendanceNotes: string;
    calendarId: string;
  } | null>(null);

  const loadProfile = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/employees/${employeeId}`).then((r) =>
        r.json(),
      );
      if (res.ok) {
        setProfile(res.data);
      } else {
        toast("error", res.error?.message ?? tc("operationFailed"));
      }
    } finally {
      setLoading(false);
    }
  }, [employeeId, tc, toast]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  if (loading) {
    return <Skeleton className="h-96 w-full" />;
  }

  if (!profile) {
    return <EmptyState title={tc("noResultsTitle")} />;
  }

  const catalogs = (profile.catalogs ?? {}) as {
    policies?: Array<{ id: string; code: string; name: string; nameAr: string | null }>;
    rosterGroups?: Array<{ id: string; code: string; nameEn: string; nameAr: string }>;
    calendars?: Array<{ id: string; code: string; name: string }>;
    shiftTemplates?: Array<{ id: string; code: string; name: string; nameAr: string | null }>;
    devices?: Array<{ id: string; code: string; name: string }>;
  };

  const branch = profile.branch as Record<string, unknown> | null;
  const department = profile.department as Record<string, unknown> | null;
  const jobTitle = profile.jobTitle as Record<string, unknown> | null;
  const rosterGroup = profile.rosterGroup as Record<string, unknown> | null;
  const calendar = profile.calendar as Record<string, unknown> | null;
  const policyAssignments = (profile.policyAssignments ?? []) as Array<
    Record<string, unknown>
  >;
  const workArrangements = (profile.workArrangements ?? []) as Array<
    Record<string, unknown>
  >;
  const deviceMappings = (profile.deviceMappings ?? []) as Array<
    Record<string, unknown>
  >;
  const rosters = (profile.rosters ?? []) as Array<Record<string, unknown>>;
  const dailyResults = (profile.dailyResults ?? []) as Array<
    Record<string, unknown>
  >;
  const legacySnapshots = (profile.legacySnapshots ?? []) as Array<
    Record<string, unknown>
  >;
  const leaves = (profile.leaves ?? []) as Array<Record<string, unknown>>;
  const exceptions = (profile.exceptions ?? []) as Array<
    Record<string, unknown>
  >;
  const adjustments = (profile.adjustments ?? []) as Array<
    Record<string, unknown>
  >;
  const audits = (profile.audits ?? []) as Array<Record<string, unknown>>;

  const activePolicyObj = (policyAssignments[0]?.policy ?? null) as Record<
    string,
    unknown
  > | null;

  function openArrangementPreset(
    presetMode?: "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN",
  ) {
    const curMode =
      presetMode ??
      ((profile?.workMode as "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN") ??
        "SCHEDULED_ROSTER");
    setArrangementModal({
      workMode: curMode,
      policyId: activePolicyObj ? String(activePolicyObj.id) : "",
      rosterGroupId: profile?.rosterGroupId
        ? String(profile.rosterGroupId)
        : "",
      calendarId: profile?.calendarId ? String(profile.calendarId) : "",
      requiredDailyHours: profile?.requiredDailySeconds
        ? String(Number(profile.requiredDailySeconds) / 3600)
        : "8",
      requiredWeeklyHours: profile?.requiredWeeklySeconds
        ? String(Number(profile.requiredWeeklySeconds) / 3600)
        : "",
      requiredMonthlyHours: profile?.requiredMonthlySeconds
        ? String(Number(profile.requiredMonthlySeconds) / 3600)
        : "",
      effectiveFrom: todayYmd,
      reason: "",
    });
  }

  async function submitArrangement(e: FormEvent) {
    e.preventDefault();
    if (!arrangementModal) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/employees/${employeeId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CHANGE_ARRANGEMENT",
          data: {
            workMode: arrangementModal.workMode,
            policyId: arrangementModal.policyId || null,
            rosterGroupId: arrangementModal.rosterGroupId || null,
            calendarId: arrangementModal.calendarId || null,
            requiredDailySeconds: arrangementModal.requiredDailyHours
              ? Math.round(Number(arrangementModal.requiredDailyHours) * 3600)
              : null,
            requiredWeeklySeconds: arrangementModal.requiredWeeklyHours
              ? Math.round(Number(arrangementModal.requiredWeeklyHours) * 3600)
              : null,
            requiredMonthlySeconds: arrangementModal.requiredMonthlyHours
              ? Math.round(Number(arrangementModal.requiredMonthlyHours) * 3600)
              : null,
            effectiveFrom: arrangementModal.effectiveFrom,
            reason: arrangementModal.reason || undefined,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", t("savedSuccess"));
      setArrangementModal(null);
      await loadProfile();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitAssignShift(e: FormEvent) {
    e.preventDefault();
    if (!assignShiftModal || !assignShiftModal.shiftTemplateId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "ASSIGN_ROSTER",
          data: {
            organizationId: String(profile?.organizationId),
            employeeIds: [employeeId],
            dates: [assignShiftModal.businessDate],
            shiftTemplateId: assignShiftModal.shiftTemplateId,
            publishImmediately: assignShiftModal.publishImmediately,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setAssignShiftModal(null);
      await loadProfile();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitMapPin(e: FormEvent) {
    e.preventDefault();
    if (!pinModal) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: String(profile?.organizationId),
          employeeId,
          scopeType: pinModal.scopeType,
          deviceId:
            pinModal.scopeType === "DEVICE" ? pinModal.deviceId : null,
          namespace:
            pinModal.scopeType === "SOURCE_NAMESPACE"
              ? pinModal.namespace
              : null,
          pin: pinModal.pin,
          recoverQuarantinedEvents: true,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setPinModal(null);
      await loadProfile();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitNotes(e: FormEvent) {
    e.preventDefault();
    if (!notesModal) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/employees/${employeeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendanceNotes: notesModal.attendanceNotes || null,
          calendarId: notesModal.calendarId || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", t("savedSuccess"));
      setNotesModal(null);
      await loadProfile();
    } finally {
      setSubmitting(false);
    }
  }

  async function downloadCsvExport(
    op: "EXPORT_STATEMENT_CSV" | "EXPORT_SCHEDULE_CSV",
  ) {
    const resp = await fetch(`/api/v1/employees/${employeeId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op }),
    });
    if (!resp.ok) {
      toast("error", tc("operationFailed"));
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download =
      op === "EXPORT_STATEMENT_CSV"
        ? `statement-${String(profile?.employeeCode)}.csv`
        : `schedule-${String(profile?.employeeCode)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Monthly grouping from dailyResults
  const monthlyMap = new Map<
    string,
    {
      month: string;
      days: number;
      workedSec: number;
      requiredSec: number;
      otSec: number;
      lateSec: number;
      absentDays: number;
    }
  >();
  for (const r of dailyResults) {
    const ym = String(r.businessDate).slice(0, 7);
    const cur = monthlyMap.get(ym) ?? {
      month: ym,
      days: 0,
      workedSec: 0,
      requiredSec: 0,
      otSec: 0,
      lateSec: 0,
      absentDays: 0,
    };
    cur.days += 1;
    cur.workedSec += Number(r.workedSeconds ?? 0);
    cur.requiredSec += Number(r.requiredSeconds ?? 0);
    cur.otSec += Number(r.overtimeSeconds ?? 0);
    cur.lateSec += Number(r.lateSeconds ?? 0);
    if (r.attendanceStatus === "ABSENT") cur.absentDays += 1;
    monthlyMap.set(ym, cur);
  }
  const monthlyRows = [...monthlyMap.values()];

  const totalWorkedSec = dailyResults.reduce(
    (a, r) => a + Number(r.workedSeconds ?? 0),
    0,
  );
  const totalOtSec = dailyResults.reduce(
    (a, r) => a + Number(r.overtimeSeconds ?? 0),
    0,
  );

  const empDisplayName = localizedName(
    profile.fullNameAr as string | null,
    String(profile.fullName),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={
          <Breadcrumb
            items={[
              { label: t("title"), href: "/employees" },
              { label: `${empDisplayName} (${String(profile.employeeCode)})` },
            ]}
          />
        }
        title={`${empDisplayName} (${String(profile.employeeCode)})`}
        subtitle={
          profile.hospitalStaffId
            ? `${t("hospitalStaffId")}: ${String(profile.hospitalStaffId)}`
            : undefined
        }
        actions={
          <>
            <StatusBadge value={String(profile.origin)} />
            <StatusBadge value={String(profile.workMode ?? "SCHEDULED_ROSTER")} />
            <StatusBadge
              value={profile.isActive ? "ACTIVE" : "INACTIVE"}
            />
          </>
        }
      />

      {/* Direct Employee Profile Action Bar (§03) */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs">
        <Button size="sm" onClick={() => openArrangementPreset()}>
          {t("changeWorkModeAndPolicy")}
        </Button>
        {profile.workMode !== "SCHEDULED_ROSTER" ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => openArrangementPreset("SCHEDULED_ROSTER")}
          >
            {t("moveToScheduledRoster")}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => openArrangementPreset("FLEXIBLE")}
          >
            {t("moveToFlexibleAttendance")}
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            setAssignShiftModal({
              shiftTemplateId: catalogs.shiftTemplates?.[0]?.id ?? "",
              businessDate: todayYmd,
              publishImmediately: false,
            })
          }
        >
          {t("assignShiftDirect")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setPinModal({
              scopeType:
                (catalogs.devices?.length ?? 0) > 0
                  ? "DEVICE"
                  : "SOURCE_NAMESPACE",
              deviceId: catalogs.devices?.[0]?.id ?? "",
              namespace: "ZKBIO_TIME",
              pin: "",
            })
          }
        >
          {t("mapPin")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setNotesModal({
              attendanceNotes: String(profile.attendanceNotes ?? ""),
              calendarId: profile.calendarId ? String(profile.calendarId) : "",
            })
          }
        >
          {t("editAttendanceSettings")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void downloadCsvExport("EXPORT_STATEMENT_CSV")}
        >
          {t("exportStatement")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void downloadCsvExport("EXPORT_SCHEDULE_CSV")}
        >
          {t("exportSchedule")}
        </Button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={t("workModeLabel")}
          value={<StatusBadge value={String(profile.workMode ?? "SCHEDULED_ROSTER")} />}
          subValue={
            rosterGroup
              ? `${String(rosterGroup.code)} — ${localizedName(rosterGroup.nameAr as string, rosterGroup.nameEn as string)}`
              : t("noRosterGroup")
          }
          tone="emerald"
        />
        <StatCard
          label={t("assignedPolicy")}
          value={
            activePolicyObj
              ? localizedName(
                  activePolicyObj.nameAr as string | null,
                  String(activePolicyObj.name),
                )
              : tc("default")
          }
          subValue={
            profile.scheduleEffectiveFrom
              ? `${tc("effectiveFrom")}: ${String(profile.scheduleEffectiveFrom).slice(0, 10)}`
              : undefined
          }
          tone="sky"
        />
        <StatCard
          label={ta("workedHours")}
          value={formatSecondsHm(totalWorkedSec)}
          subValue={`${ta("overtime")}: ${formatSecondsHm(totalOtSec)}`}
          tone="emerald"
        />
        <StatCard
          label={t("activePins")}
          value={formatNumber(
            deviceMappings.filter((m) => !m.validTo).length,
          )}
          subValue={`${t("legacyArchiveCount")}: ${formatNumber(legacySnapshots.length)}`}
          tone="slate"
        />
      </div>

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "overview", label: t("profileTabs.info") },
          {
            key: "arrangements",
            label: t("profileTabs.policies"),
            badge: workArrangements.length,
          },
          {
            key: "mapping",
            label: t("profileTabs.mapping"),
            badge: deviceMappings.length,
          },
          {
            key: "schedule",
            label: t("profileTabs.schedule"),
            badge: rosters.length,
          },
          {
            key: "daily",
            label: t("profileTabs.daily"),
            badge: dailyResults.length,
          },
          {
            key: "monthly",
            label: t("profileTabs.monthly"),
            badge: monthlyRows.length,
          },
          {
            key: "historical",
            label: t("historicalArchiveTab"),
            badge: legacySnapshots.length,
          },
          {
            key: "leaves",
            label: t("profileTabs.leaves"),
            badge: leaves.length,
          },
          {
            key: "exceptions",
            label: t("profileTabs.exceptions"),
            badge: exceptions.length + adjustments.length,
          },
          { key: "audit", label: t("profileTabs.audit"), badge: audits.length },
        ]}
      />

      {activeTab === "overview" && (
        <DataCard title={t("profileTabs.info")}>
          {profile.origin === "HOSPITAL_HR" && (
            <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
              {t("hrLockedNotice")}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("hospitalStaffId")}</div>
              <div className="mt-1 font-mono font-bold text-slate-900">
                {String(profile.hospitalStaffId ?? "—")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("employeeCode")}</div>
              <div className="mt-1 font-mono font-bold text-slate-900">
                {String(profile.employeeCode)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{tc("nameAr")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {String(profile.fullNameAr ?? "—")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{tc("nameEn")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {String(profile.fullName)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("branch")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {branch
                  ? `${String(branch.code)} — ${localizedName(branch.nameAr as string, branch.nameEn as string)}`
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("department")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {department
                  ? `${String(department.code)} — ${localizedName(department.nameAr as string, department.nameEn as string)}`
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("jobTitle")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {jobTitle
                  ? localizedName(
                      jobTitle.nameAr as string,
                      jobTitle.nameEn as string,
                    )
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{tc("status")}</div>
              <div className="mt-1">
                <StatusBadge value={String(profile.employmentStatus)} />
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("requiredWorkingHours")}</div>
              <div className="mt-1 font-mono text-slate-900">
                D:{" "}
                {profile.requiredDailySeconds
                  ? formatSecondsHm(Number(profile.requiredDailySeconds))
                  : "—"}{" "}
                · W:{" "}
                {profile.requiredWeeklySeconds
                  ? formatSecondsHm(Number(profile.requiredWeeklySeconds))
                  : "—"}{" "}
                · M:{" "}
                {profile.requiredMonthlySeconds
                  ? formatSecondsHm(Number(profile.requiredMonthlySeconds))
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("assignedCalendar")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {calendar ? String(calendar.name) : tc("default")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("hireDate")}</div>
              <div className="mt-1 font-mono">
                {profile.hireDate
                  ? String(profile.hireDate).slice(0, 10)
                  : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("attendanceNotes")}</div>
              <div className="mt-1">{String(profile.attendanceNotes ?? "—")}</div>
            </div>
          </div>
        </DataCard>
      )}

      {activeTab === "arrangements" && (
        <div className="space-y-6">
          <DataCard title={t("workArrangementsHistory")}>
            <DataTable
              data={workArrangements}
              rowKey={(w) => String(w.id)}
              columns={[
                {
                  key: "mode",
                  header: t("workModeLabel"),
                  render: (w) => <StatusBadge value={String(w.workMode)} />,
                },
                {
                  key: "from",
                  header: tc("effectiveFrom"),
                  render: (w) => (
                    <span className="font-mono text-xs">
                      {String(w.effectiveFrom).slice(0, 10)}
                    </span>
                  ),
                },
                {
                  key: "to",
                  header: tc("effectiveTo"),
                  render: (w) => (
                    <span className="font-mono text-xs">
                      {w.effectiveTo
                        ? String(w.effectiveTo).slice(0, 10)
                        : tc("active")}
                    </span>
                  ),
                },
                {
                  key: "source",
                  header: t("origin"),
                  render: (w) => (
                    <span className="text-xs">{String(w.source)}</span>
                  ),
                },
                {
                  key: "reason",
                  header: tc("reason"),
                  render: (w) => (
                    <span className="text-xs text-slate-600">
                      {String(w.reason ?? "—")}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>

          <DataCard title={t("assignedPoliciesHistory")}>
            <DataTable
              data={policyAssignments}
              rowKey={(p) => String(p.id)}
              columns={[
                {
                  key: "pol",
                  header: t("assignedPolicy"),
                  render: (p) => {
                    const pol = p.policy as Record<string, unknown> | null;
                    return (
                      <span className="font-semibold">
                        {pol
                          ? `${String(pol.code)} — ${localizedName(pol.nameAr as string, pol.name as string)}`
                          : "—"}
                      </span>
                    );
                  },
                },
                {
                  key: "scope",
                  header: tc("scope"),
                  render: (p) => <StatusBadge value={String(p.scopeType)} />,
                },
                {
                  key: "from",
                  header: tc("effectiveFrom"),
                  render: (p) => (
                    <span className="font-mono text-xs">
                      {String(p.effectiveFrom).slice(0, 10)}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {activeTab === "mapping" && (
        <DataCard title={t("profileTabs.mapping")}>
          <DataTable
            data={deviceMappings}
            rowKey={(m) => String(m.id)}
            columns={[
              {
                key: "pin",
                header: t("devicePin"),
                render: (m) => (
                  <span className="font-mono font-bold">{String(m.pin)}</span>
                ),
              },
              {
                key: "scope",
                header: t("mappingScope"),
                render: (m) => (
                  <span className="font-mono text-xs">{String(m.scopeKey)}</span>
                ),
              },
              {
                key: "from",
                header: tc("effectiveFrom"),
                render: (m) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(m.validFrom))}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (m) => (
                  <StatusBadge value={m.validTo ? "INACTIVE" : "ACTIVE"} />
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "schedule" && (
        <DataCard title={t("profileTabs.schedule")}>
          <DataTable
            data={rosters}
            rowKey={(r) => String(r.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (r) => (
                  <span className="font-mono font-semibold">
                    {String(r.businessDate).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "cellType",
                header: tc("type"),
                render: (r) => (
                  <StatusBadge
                    value={String(r.cellType ?? "SCHEDULED_SHIFT")}
                  />
                ),
              },
              {
                key: "code",
                header: tc("code"),
                render: (r) => (
                  <span className="font-mono">{String(r.shiftCode ?? "—")}</span>
                ),
              },
              {
                key: "req",
                header: ta("requiredHours"),
                render: (r) => (
                  <span className="font-mono">
                    {formatSecondsHm(Number(r.requiredSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => <StatusBadge value={String(r.status)} />,
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "daily" && (
        <DataCard title={t("profileTabs.daily")}>
          <DataTable
            data={dailyResults}
            rowKey={(r) => String(r.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (r) => (
                  <span className="font-mono font-semibold">
                    {String(r.businessDate).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => (
                  <StatusBadge value={String(r.attendanceStatus)} />
                ),
              },
              {
                key: "worked",
                header: ta("workedHours"),
                render: (r) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(Number(r.workedSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "late",
                header: ta("lateness"),
                render: (r) => (
                  <span className="font-mono">
                    {formatSecondsHm(Number(r.lateSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "ot",
                header: ta("overtime"),
                render: (r) => (
                  <span className="font-mono">
                    {formatSecondsHm(Number(r.overtimeSeconds ?? 0))}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "monthly" && (
        <DataCard title={t("profileTabs.monthly")}>
          <DataTable
            data={monthlyRows}
            rowKey={(m) => m.month}
            columns={[
              {
                key: "month",
                header: tc("date"),
                render: (m) => (
                  <span className="font-mono font-bold">{m.month}</span>
                ),
              },
              {
                key: "days",
                header: ta("daysCount"),
                render: (m) => (
                  <span className="font-mono">{formatNumber(m.days)}</span>
                ),
              },
              {
                key: "worked",
                header: ta("workedHours"),
                render: (m) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(m.workedSec)}
                  </span>
                ),
              },
              {
                key: "req",
                header: ta("requiredHours"),
                render: (m) => (
                  <span className="font-mono">
                    {formatSecondsHm(m.requiredSec)}
                  </span>
                ),
              },
              {
                key: "ot",
                header: ta("overtime"),
                render: (m) => (
                  <span className="font-mono">{formatSecondsHm(m.otSec)}</span>
                ),
              },
              {
                key: "abs",
                header: ta("absentDays"),
                render: (m) => (
                  <span className="font-mono">
                    {formatNumber(m.absentDays)}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "historical" && (
        <DataCard title={t("historicalArchiveTab")}>
          <DataTable
            data={legacySnapshots}
            rowKey={(s) => String(s.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (s) => (
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">
                      {String(s.businessDate).slice(0, 10)}
                    </span>
                    <StatusBadge value="LEGACY_MIGRATION" />
                  </div>
                ),
              },
              {
                key: "origStatus",
                header: tc("status"),
                render: (s) => (
                  <StatusBadge
                    value={String(s.mappedStatus ?? s.originalStatus)}
                  />
                ),
              },
              {
                key: "worked",
                header: ta("workedHours"),
                render: (s) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(Number(s.originalWorkedSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "ot",
                header: ta("overtime"),
                render: (s) => (
                  <span className="font-mono">
                    {formatSecondsHm(Number(s.originalOvertimeSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "protection",
                header: tc("approval"),
                render: (s) => (
                  <StatusBadge value={String(s.approvalProtectionState)} />
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "leaves" && (
        <DataCard title={t("profileTabs.leaves")}>
          <DataTable
            data={leaves}
            rowKey={(l) => String(l.id)}
            columns={[
              {
                key: "from",
                header: tc("dateFrom"),
                render: (l) => (
                  <span className="font-mono">
                    {String(l.dateFrom).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "to",
                header: tc("dateTo"),
                render: (l) => (
                  <span className="font-mono">
                    {String(l.dateTo).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (l) => <StatusBadge value={String(l.status)} />,
              },
              {
                key: "reason",
                header: tc("reason"),
                render: (l) => (
                  <span className="text-xs">{String(l.reason ?? "—")}</span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {activeTab === "exceptions" && (
        <div className="space-y-6">
          <DataCard title={t("profileTabs.exceptions")}>
            <DataTable
              data={exceptions}
              rowKey={(ex) => String(ex.id)}
              columns={[
                {
                  key: "date",
                  header: tc("date"),
                  render: (ex) => (
                    <span className="font-mono">
                      {ex.businessDate
                        ? String(ex.businessDate).slice(0, 10)
                        : "—"}
                    </span>
                  ),
                },
                {
                  key: "type",
                  header: tc("type"),
                  render: (ex) => <StatusBadge value={String(ex.type)} />,
                },
                {
                  key: "sev",
                  header: tc("severity"),
                  render: (ex) => <StatusBadge value={String(ex.severity)} />,
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (ex) => <StatusBadge value={String(ex.status)} />,
                },
              ]}
            />
          </DataCard>

          <DataCard title={t("profileTabs.adjustments")}>
            <DataTable
              data={adjustments}
              rowKey={(ad) => String(ad.id)}
              columns={[
                {
                  key: "date",
                  header: tc("date"),
                  render: (ad) => (
                    <span className="font-mono">
                      {String(ad.businessDate).slice(0, 10)}
                    </span>
                  ),
                },
                {
                  key: "kind",
                  header: tc("type"),
                  render: (ad) => <StatusBadge value={String(ad.kind)} />,
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (ad) => <StatusBadge value={String(ad.status)} />,
                },
                {
                  key: "reason",
                  header: tc("reason"),
                  render: (ad) => (
                    <span className="text-xs">{String(ad.reason)}</span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {activeTab === "audit" && (
        <DataCard title={t("profileTabs.audit")}>
          <DataTable
            data={audits}
            rowKey={(a) => String(a.id)}
            columns={[
              {
                key: "time",
                header: tc("createdAt"),
                render: (a) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(a.createdAt))}
                  </span>
                ),
              },
              {
                key: "action",
                header: tc("actions"),
                render: (a) => (
                  <span className="font-mono text-xs font-semibold">
                    {String(a.action)}
                  </span>
                ),
              },
              {
                key: "tech",
                header: tc("viewDetails"),
                render: (a) => <TechnicalDetails data={a.after ?? a.before} />,
              },
            ]}
          />
        </DataCard>
      )}

      {/* Effective-Dated Work Mode, Policy & Roster Group Modal */}
      <Modal
        open={Boolean(arrangementModal)}
        onClose={() => setArrangementModal(null)}
        title={t("changeWorkModeAndPolicy")}
        size="lg"
        loading={submitting}
        onSubmit={submitArrangement}
      >
        {arrangementModal && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
              {t("effectiveDateProtectionHint")}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("workModeLabel")} required>
                <Select
                  value={arrangementModal.workMode}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      workMode: e.target.value as
                        | "SCHEDULED_ROSTER"
                        | "FLEXIBLE"
                        | "OPEN",
                    })
                  }
                >
                  <option value="SCHEDULED_ROSTER">
                    {t("modeScheduledRoster")}
                  </option>
                  <option value="FLEXIBLE">{t("modeFlexible")}</option>
                  <option value="OPEN">{t("modeOpen")}</option>
                </Select>
              </FormField>
              <FormField label={tc("effectiveFrom")} required>
                <Input
                  type="date"
                  required
                  value={arrangementModal.effectiveFrom}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      effectiveFrom: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={t("assignedPolicy")}>
                <Select
                  value={arrangementModal.policyId}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      policyId: e.target.value,
                    })
                  }
                >
                  <option value="">{tc("default")}</option>
                  {(catalogs.policies ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {localizedName(p.nameAr, p.name)}
                    </option>
                  ))}
                </Select>
              </FormField>
              {arrangementModal.workMode === "SCHEDULED_ROSTER" && (
                <FormField label={t("rosterGroup")}>
                  <Select
                    value={arrangementModal.rosterGroupId}
                    onChange={(e) =>
                      setArrangementModal({
                        ...arrangementModal,
                        rosterGroupId: e.target.value,
                      })
                    }
                  >
                    <option value="">{tc("none")}</option>
                    {(catalogs.rosterGroups ?? []).map((rg) => (
                      <option key={rg.id} value={rg.id}>
                        {rg.code} — {localizedName(rg.nameAr, rg.nameEn)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}
              <FormField label={t("assignedCalendar")}>
                <Select
                  value={arrangementModal.calendarId}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      calendarId: e.target.value,
                    })
                  }
                >
                  <option value="">{tc("default")}</option>
                  {(catalogs.calendars ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={t("dailyHoursTarget")}>
                <Input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  value={arrangementModal.requiredDailyHours}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      requiredDailyHours: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={t("weeklyHoursTarget")}>
                <Input
                  type="number"
                  min={0}
                  max={168}
                  step={0.5}
                  value={arrangementModal.requiredWeeklyHours}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      requiredWeeklyHours: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={t("monthlyHoursTarget")}>
                <Input
                  type="number"
                  min={0}
                  max={744}
                  step={1}
                  value={arrangementModal.requiredMonthlyHours}
                  onChange={(e) =>
                    setArrangementModal({
                      ...arrangementModal,
                      requiredMonthlyHours: e.target.value,
                    })
                  }
                />
              </FormField>
            </div>
            <FormField label={tc("reason")}>
              <Input
                value={arrangementModal.reason}
                onChange={(e) =>
                  setArrangementModal({
                    ...arrangementModal,
                    reason: e.target.value,
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Direct Shift Assignment Modal */}
      <Modal
        open={Boolean(assignShiftModal)}
        onClose={() => setAssignShiftModal(null)}
        title={t("assignShiftDirect")}
        loading={submitting}
        onSubmit={submitAssignShift}
      >
        {assignShiftModal && (
          <div className="space-y-4">
            <FormField label={tc("date")} required>
              <Input
                type="date"
                required
                value={assignShiftModal.businessDate}
                onChange={(e) =>
                  setAssignShiftModal({
                    ...assignShiftModal,
                    businessDate: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tc("template")} required>
              <Select
                required
                value={assignShiftModal.shiftTemplateId}
                onChange={(e) =>
                  setAssignShiftModal({
                    ...assignShiftModal,
                    shiftTemplateId: e.target.value,
                  })
                }
              >
                <option value="">{tc("select")}</option>
                {(catalogs.shiftTemplates ?? []).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.code} — {localizedName(st.nameAr, st.name)}
                  </option>
                ))}
              </Select>
            </FormField>
          </div>
        )}
      </Modal>

      {/* Direct Map PIN Modal */}
      <Modal
        open={Boolean(pinModal)}
        onClose={() => setPinModal(null)}
        title={t("mapPin")}
        loading={submitting}
        onSubmit={submitMapPin}
      >
        {pinModal && (
          <div className="space-y-4">
            <FormField label={t("mappingScope")}>
              <Select
                value={pinModal.scopeType}
                onChange={(e) =>
                  setPinModal({
                    ...pinModal,
                    scopeType: e.target.value as "DEVICE" | "SOURCE_NAMESPACE",
                  })
                }
              >
                <option value="DEVICE">DEVICE</option>
                <option value="SOURCE_NAMESPACE">SOURCE_NAMESPACE</option>
              </Select>
            </FormField>
            {pinModal.scopeType === "DEVICE" ? (
              <FormField label={t("targetDevice")} required>
                <Select
                  required
                  value={pinModal.deviceId}
                  onChange={(e) =>
                    setPinModal({ ...pinModal, deviceId: e.target.value })
                  }
                >
                  {(catalogs.devices ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {d.name}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : (
              <FormField label="Namespace" required>
                <Input
                  required
                  value={pinModal.namespace}
                  onChange={(e) =>
                    setPinModal({ ...pinModal, namespace: e.target.value })
                  }
                />
              </FormField>
            )}
            <FormField label={t("devicePin")} required>
              <Input
                required
                value={pinModal.pin}
                onChange={(e) =>
                  setPinModal({ ...pinModal, pin: e.target.value })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Edit Attendance Settings Modal */}
      <Modal
        open={Boolean(notesModal)}
        onClose={() => setNotesModal(null)}
        title={t("editAttendanceSettings")}
        loading={submitting}
        onSubmit={submitNotes}
      >
        {notesModal && (
          <div className="space-y-4">
            <FormField label={t("assignedCalendar")}>
              <Select
                value={notesModal.calendarId}
                onChange={(e) =>
                  setNotesModal({ ...notesModal, calendarId: e.target.value })
                }
              >
                <option value="">{tc("default")}</option>
                {(catalogs.calendars ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("attendanceNotes")}>
              <Textarea
                rows={3}
                value={notesModal.attendanceNotes}
                onChange={(e) =>
                  setNotesModal({
                    ...notesModal,
                    attendanceNotes: e.target.value,
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function EmployeeProfilePage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <EmployeeProfileWorkspace />
    </Suspense>
  );
}
