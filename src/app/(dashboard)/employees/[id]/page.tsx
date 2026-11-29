import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { getPrisma } from "@/infrastructure/db/prisma";
import {
  PageHeader,
  Breadcrumb,
  DataCard,
  StatCard,
  StatusBadge,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";

const PROFILE_TAB_KEYS = [
  "info",
  "org",
  "mapping",
  "policies",
  "schedule",
  "timeline",
  "daily",
  "monthly",
  "punches",
  "sessions",
  "leaves",
  "exceptions",
  "overtime",
  "adjustments",
  "audit",
] as const;

export default async function EmployeeProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab = "info" } = await searchParams;
  const locale = await getLocale();
  const t = await getTranslations("employees");
  const tc = await getTranslations("common");
  const ta = await getTranslations("attendance");
  const ts = await getTranslations("statuses");

  const prisma = getPrisma();
  const emp = await prisma.employee.findUnique({
    where: { id },
    include: {
      deviceMappings: { orderBy: { validFrom: "desc" } },
      groups: { include: { group: true } },
      statusHistory: { orderBy: { effectiveAt: "desc" }, take: 20 },
    },
  });
  if (!emp) notFound();

  const [
    branch,
    dept,
    jobTitle,
    policies,
    rosters,
    results,
    rawPunches,
    sessions,
    leaves,
    exceptions,
    adjustments,
    audits,
  ] = await Promise.all([
    emp.branchId
      ? prisma.branch.findUnique({ where: { id: emp.branchId } })
      : null,
    emp.departmentId
      ? prisma.department.findUnique({ where: { id: emp.departmentId } })
      : null,
    emp.jobTitleId
      ? prisma.jobTitle.findUnique({ where: { id: emp.jobTitleId } })
      : null,
    prisma.policyAssignment.findMany({
      where: {
        organizationId: emp.organizationId,
        OR: [
          { scopeType: "EMPLOYEE", scopeId: emp.id },
          { scopeType: "ORGANIZATION", scopeId: emp.organizationId },
        ],
      },
      include: { policy: true },
    }),
    prisma.rosterAssignment.findMany({
      where: { employeeId: emp.id },
      orderBy: { businessDate: "desc" },
      take: 30,
    }),
    prisma.attendanceResult.findMany({
      where: { employeeId: emp.id },
      orderBy: { businessDate: "desc" },
      take: 31,
    }),
    prisma.rawPunchEvent.findMany({
      where: { resolvedEmployeeId: emp.id },
      orderBy: { occurredAt: "desc" },
      take: 50,
    }),
    prisma.workSession.findMany({
      where: { employeeId: emp.id },
      orderBy: { businessDate: "desc" },
      take: 40,
    }),
    prisma.employeeLeave.findMany({
      where: { employeeId: emp.id },
      orderBy: { dateFrom: "desc" },
      take: 25,
    }),
    prisma.attendanceException.findMany({
      where: { employeeId: emp.id },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.attendanceAdjustment.findMany({
      where: { employeeId: emp.id },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.auditLog.findMany({
      where: { entityId: emp.id },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);

  const locName = (ar?: string | null, en?: string | null) =>
    locale === "ar" ? ar || en || "—" : en || ar || "—";

  const fmtDate = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
          dateStyle: "medium",
          timeZone: "Africa/Cairo",
        }).format(d)
      : "—";

  const fmtDateTime = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
          dateStyle: "short",
          timeStyle: "short",
          timeZone: "Africa/Cairo",
        }).format(d)
      : "—";

  const totalWorkedSec = results.reduce((a, r) => a + r.workedSeconds, 0);
  const totalOtSec = results.reduce((a, r) => a + r.overtimeSeconds, 0);
  const totalLateSec = results.reduce((a, r) => a + r.lateSeconds, 0);
  const absentDays = results.filter(
    (r) => r.attendanceStatus === "ABSENT",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={
          <Breadcrumb
            items={[
              { label: t("title"), href: "/employees" },
              { label: `${locName(emp.fullNameAr, emp.fullName)} (${emp.employeeCode})` },
            ]}
          />
        }
        title={`${locName(emp.fullNameAr, emp.fullName)} (${emp.employeeCode})`}
        subtitle={
          emp.hospitalStaffId
            ? `${t("hospitalStaffId")}: ${emp.hospitalStaffId}`
            : ts(emp.origin)
        }
        actions={
          <>
            <StatusBadge value={emp.origin} />
            <StatusBadge value={emp.isActive ? "ACTIVE" : "INACTIVE"} />
            <StatusBadge value={emp.employmentStatus} />
          </>
        }
      />

      {/* 15 Employee Profile Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
        {PROFILE_TAB_KEYS.map((key) => (
          <Link
            key={key}
            href={`/employees/${emp.id}?tab=${key}`}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === key
                ? "bg-emerald-700 text-white"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {t(`profileTabs.${key}`)}
          </Link>
        ))}
      </div>

      {tab === "info" && (
        <DataCard title={t("profileTabs.info")}>
          {emp.origin === "HOSPITAL_HR" && (
            <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
              {t("hrLockedNotice")}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("employeeCode")}</div>
              <div className="mt-1 font-mono font-bold text-slate-900">
                {emp.employeeCode}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{tc("nameAr")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {emp.fullNameAr ?? "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{tc("nameEn")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {emp.fullName}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("jobTitle")}</div>
              <div className="mt-1 font-medium text-slate-900">
                {jobTitle ? locName(jobTitle.nameAr, jobTitle.nameEn) : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("hireDate")}</div>
              <div className="mt-1 font-mono">{fmtDate(emp.hireDate)}</div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("terminationDate")}</div>
              <div className="mt-1 font-mono">
                {fmtDate(emp.terminationDate)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("tabs.groups")}</div>
              <div className="mt-1 font-medium">
                {emp.groups
                  .map((g) => locName(g.group.nameAr, g.group.nameEn))
                  .join("، ") || tc("none")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
              <div className="text-slate-500">{t("attendanceNotes")}</div>
              <div className="mt-1">{emp.attendanceNotes ?? "—"}</div>
            </div>
          </div>
        </DataCard>
      )}

      {tab === "org" && (
        <DataCard title={t("profileTabs.org")}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="text-slate-500">{t("branch")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {branch
                  ? `${branch.code} — ${locName(branch.nameAr, branch.nameEn)}`
                  : tc("none")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="text-slate-500">{t("department")}</div>
              <div className="mt-1 font-semibold text-slate-900">
                {dept
                  ? `${dept.code} — ${locName(dept.nameAr, dept.nameEn)}`
                  : tc("none")}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="text-slate-500">{tc("status")}</div>
              <div className="mt-1">
                <StatusBadge value={emp.employmentStatus} />
              </div>
            </div>
          </div>
        </DataCard>
      )}

      {tab === "mapping" && (
        <DataCard
          title={t("profileTabs.mapping")}
          actions={
            <Link
              href="/employees?tab=biometricMapping"
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              {t("mapPin")}
            </Link>
          }
        >
          {emp.deviceMappings.length === 0 ? (
            <EmptyState title={t("unmapped")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{t("devicePin")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {t("mappingScope")}
                    </th>
                    <th className="py-2.5 px-3 text-start">
                      {tc("effectiveFrom")}
                    </th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {emp.deviceMappings.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-3 font-mono font-bold">
                        {m.pin}
                      </td>
                      <td className="py-2.5 px-3 font-mono">{m.scopeKey}</td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtDateTime(m.validFrom)}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={m.validTo ? "INACTIVE" : "ACTIVE"} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      )}

      {tab === "policies" && (
        <DataCard title={t("profileTabs.policies")}>
          {policies.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <ul className="space-y-2 text-xs">
              {policies.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5"
                >
                  <span>
                    <strong className="font-mono">{p.policy.code}</strong> —{" "}
                    {p.policy.name}
                  </span>
                  <StatusBadge value={p.scopeType} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}

      {tab === "schedule" && (
        <DataCard title={t("profileTabs.schedule")}>
          {rosters.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{tc("date")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {ta("scheduledShift")}
                    </th>
                    <th className="py-2.5 px-3 text-start">{tc("time")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rosters.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-3 font-mono">
                        {r.businessDate.toISOString().slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">
                        {r.shiftCode ?? "—"}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtDateTime(r.startAt)} → {fmtDateTime(r.endAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      )}

      {(tab === "daily" || tab === "timeline" || tab === "overtime") && (
        <DataCard title={t(`profileTabs.${tab}`)}>
          {results.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{tc("date")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {ta("actualInOut")}
                    </th>
                    <th className="py-2.5 px-3 text-start">
                      {ta("workedHours")} / {ta("requiredHours")}
                    </th>
                    <th className="py-2.5 px-3 text-start">
                      {ta("lateness")}
                    </th>
                    <th className="py-2.5 px-3 text-start">{ta("overtime")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {ta("completeness")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {results.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-3 font-mono">
                        {r.businessDate.toISOString().slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtDateTime(r.actualFirstIn)} →{" "}
                        {fmtDateTime(r.actualLastOut)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {formatSecondsHm(r.workedSeconds)} /{" "}
                        {formatSecondsHm(r.requiredSeconds)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {formatSecondsHm(r.lateSeconds)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {formatSecondsHm(r.overtimeSeconds)}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={r.attendanceStatus} />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          <StatusBadge value={r.calculationStatus} />
                          <StatusBadge value={r.completeness} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      )}

      {tab === "monthly" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard
            label={ta("workedHours")}
            value={formatSecondsHm(totalWorkedSec)}
            tone="emerald"
          />
          <StatCard
            label={ta("overtime")}
            value={formatSecondsHm(totalOtSec)}
            tone="sky"
          />
          <StatCard
            label={ta("lateness")}
            value={formatSecondsHm(totalLateSec)}
            tone="amber"
          />
          <StatCard
            label={ts("ABSENT")}
            value={absentDays}
            tone={absentDays > 0 ? "rose" : "emerald"}
          />
        </div>
      )}

      {tab === "punches" && (
        <DataCard title={t("profileTabs.punches")}>
          {rawPunches.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{tc("time")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {t("devicePin")}
                    </th>
                    <th className="py-2.5 px-3 text-start">{t("origin")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rawPunches.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtDateTime(p.occurredAt)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold">
                        {p.devicePin}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={p.sourceKind} />
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={p.processingStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      )}

      {tab === "sessions" && (
        <DataCard title={t("profileTabs.sessions")}>
          {sessions.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{tc("date")}</th>
                    <th className="py-2.5 px-3 text-start">
                      {tc("name")}
                    </th>
                    <th className="py-2.5 px-3 text-start">{tc("time")}</th>
                    <th className="py-2.5 px-3 text-start">{ta("workedHours")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-3 font-mono">
                        {s.businessDate.toISOString().slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={s.kind} />
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {fmtDateTime(s.startAt)} → {fmtDateTime(s.endAt)}
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        {formatSecondsHm(s.durationSeconds)}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge value={s.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataCard>
      )}

      {tab === "leaves" && (
        <DataCard title={t("profileTabs.leaves")}>
          {leaves.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <ul className="space-y-2 text-xs">
              {leaves.map((l) => (
                <li
                  key={l.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5"
                >
                  <span>
                    <strong className="font-mono">
                      {l.dateFrom.toISOString().slice(0, 10)} →{" "}
                      {l.dateTo.toISOString().slice(0, 10)}
                    </strong>{" "}
                    {l.reason ? `— ${l.reason}` : ""}
                  </span>
                  <StatusBadge value={l.status} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}

      {tab === "exceptions" && (
        <DataCard title={t("profileTabs.exceptions")}>
          {exceptions.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <ul className="space-y-2 text-xs">
              {exceptions.map((ex) => (
                <li
                  key={ex.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3.5 py-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <StatusBadge value={ex.type} />
                      <span className="font-mono text-slate-500">
                        {ex.businessDate
                          ? ex.businessDate.toISOString().slice(0, 10)
                          : "—"}
                      </span>
                    </div>
                    <div className="text-slate-700">{ex.explanation}</div>
                  </div>
                  <StatusBadge value={ex.status} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}

      {tab === "adjustments" && (
        <DataCard title={t("profileTabs.adjustments")}>
          {adjustments.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <ul className="space-y-2 text-xs">
              {adjustments.map((ad) => (
                <li
                  key={ad.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5"
                >
                  <span>
                    <StatusBadge value={ad.kind} />{" "}
                    <span className="ms-2 font-mono">
                      {ad.businessDate.toISOString().slice(0, 10)}
                    </span>{" "}
                    — {ad.reason}
                  </span>
                  <StatusBadge value={ad.status} />
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}

      {tab === "audit" && (
        <DataCard title={t("profileTabs.audit")}>
          {audits.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <ul className="space-y-2 text-xs">
              {audits.map((au) => (
                <li
                  key={au.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5"
                >
                  <span className="font-medium text-slate-900">
                    {au.action}
                  </span>
                  <span className="font-mono text-slate-500">
                    {fmtDateTime(au.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DataCard>
      )}
    </div>
  );
}
