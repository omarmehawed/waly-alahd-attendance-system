import Link from "next/link";
import { notFound } from "next/navigation";
import { getPrisma } from "@/infrastructure/db/prisma";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  formatSecondsHm,
} from "@/components/ui/enterprise";

const PROFILE_TABS = [
  { key: "info", label: "1. Personal & Employment" },
  { key: "org", label: "2. Organization & Branch" },
  { key: "mapping", label: "3. Device Mapping" },
  { key: "policies", label: "4. Attendance Policies" },
  { key: "schedule", label: "5. Shift Schedule" },
  { key: "timeline", label: "6. Attendance Timeline" },
  { key: "daily", label: "7. Daily Attendance" },
  { key: "monthly", label: "8. Monthly Summary" },
  { key: "punches", label: "9. Raw Punches" },
  { key: "sessions", label: "10. Work Sessions" },
  { key: "leaves", label: "11. Leaves" },
  { key: "exceptions", label: "12. Exceptions" },
  { key: "overtime", label: "13. Overtime" },
  { key: "adjustments", label: "14. Adjustments" },
  { key: "audit", label: "15. Audit History" },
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
    emp.branchId ? prisma.branch.findUnique({ where: { id: emp.branchId } }) : null,
    emp.departmentId
      ? prisma.department.findUnique({ where: { id: emp.departmentId } })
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

  const totalWorkedSec = results.reduce((a, r) => a + r.workedSeconds, 0);
  const totalOtSec = results.reduce((a, r) => a + r.overtimeSeconds, 0);
  const totalLateSec = results.reduce((a, r) => a + r.lateSeconds, 0);
  const absentDays = results.filter((r) => r.attendanceStatus === "ABSENT").length;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${emp.fullNameAr ?? emp.fullName} (${emp.employeeCode})`}
        subtitle={`Origin: ${emp.origin} · Hospital Staff ID: ${emp.hospitalStaffId ?? "Standalone"}`}
        actions={
          <>
            <StatusBadge value={emp.isActive ? "ACTIVE" : "INACTIVE"} />
            <StatusBadge value={emp.employmentStatus} />
          </>
        }
      />

      {/* 15 Employee Profile Tabs (§12) */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-xl border border-slate-200">
        {PROFILE_TABS.map((t) => (
          <Link
            key={t.key}
            href={`/employees/${emp.id}?tab=${t.key}`}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              tab === t.key
                ? "bg-emerald-700 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "info" && (
        <DataCard title="Personal & Employment Information">
          {emp.origin === "HOSPITAL_HR" && (
            <div className="mb-3 p-2.5 rounded-md bg-sky-50 border border-sky-200 text-xs text-sky-900">
              Hospital HR is authoritative for master identity fields ({emp.hrOwnedFields.join(", ") || "identity, status, department"}). Attendance-specific fields remain editable.
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div><span className="text-slate-500">UUID:</span><div className="font-mono break-all">{emp.id}</div></div>
            <div><span className="text-slate-500">Employee Code:</span><div className="font-mono font-semibold">{emp.employeeCode}</div></div>
            <div><span className="text-slate-500">English Name:</span><div>{emp.fullName}</div></div>
            <div><span className="text-slate-500">Arabic Name:</span><div>{emp.fullNameAr ?? "—"}</div></div>
            <div><span className="text-slate-500">Hire Date:</span><div>{emp.hireDate ? emp.hireDate.toISOString().slice(0, 10) : "—"}</div></div>
            <div><span className="text-slate-500">Termination Date:</span><div>{emp.terminationDate ? emp.terminationDate.toISOString().slice(0, 10) : "—"}</div></div>
            <div><span className="text-slate-500">HR Event Version:</span><div>{emp.hrEventVersion?.toString() ?? "—"}</div></div>
            <div><span className="text-slate-500">Groups:</span><div>{emp.groups.map((g) => g.group.code).join(", ") || "None"}</div></div>
          </div>
        </DataCard>
      )}

      {tab === "org" && (
        <DataCard title="Organization, Branch & Department Assignment">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div><span className="text-slate-500">Branch:</span><div className="font-semibold">{branch ? `${branch.code} — ${branch.nameAr}` : "Unassigned"}</div></div>
            <div><span className="text-slate-500">Department:</span><div className="font-semibold">{dept ? `${dept.code} — ${dept.nameAr}` : "Unassigned"}</div></div>
            <div><span className="text-slate-500">Status History Count:</span><div>{emp.statusHistory.length} transitions</div></div>
          </div>
        </DataCard>
      )}

      {tab === "mapping" && (
        <DataCard
          title={`Biometric Device Mappings (${emp.deviceMappings.length})`}
          actions={<Link href="/biometric/employee-mapping" className="text-xs font-semibold text-emerald-700 hover:underline">Manage Mappings →</Link>}
        >
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Scope</th>
                <th className="py-2 px-3 text-start">PIN</th>
                <th className="py-2 px-3 text-start">Valid From</th>
                <th className="py-2 px-3 text-start">Valid To</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {emp.deviceMappings.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 px-3 font-mono">{m.scopeKey}</td>
                  <td className="py-2 px-3 font-mono font-bold">{m.pin}</td>
                  <td className="py-2 px-3">{m.validFrom.toISOString()}</td>
                  <td className="py-2 px-3">{m.validTo ? m.validTo.toISOString() : "ACTIVE"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "policies" && (
        <DataCard title="Applicable Attendance Policies">
          <ul className="space-y-2 text-xs">
            {policies.map((p) => (
              <li key={p.id} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                <span><strong>{p.policy.code}</strong> — {p.policy.name}</span>
                <StatusBadge value={p.scopeType} />
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {tab === "schedule" && (
        <DataCard title={`Shift Schedule (${rosters.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Business Date</th>
                <th className="py-2 px-3 text-start">Shift</th>
                <th className="py-2 px-3 text-start">Start (UTC)</th>
                <th className="py-2 px-3 text-start">End (UTC)</th>
                <th className="py-2 px-3 text-start">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rosters.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 font-mono">{r.businessDate.toISOString().slice(0, 10)}</td>
                  <td className="py-2 px-3 font-semibold">{r.shiftCode ?? "SHIFT"}</td>
                  <td className="py-2 px-3 font-mono">{r.startAt.toISOString()}</td>
                  <td className="py-2 px-3 font-mono">{r.endAt.toISOString()}</td>
                  <td className="py-2 px-3"><StatusBadge value={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {(tab === "daily" || tab === "timeline" || tab === "overtime") && (
        <DataCard title="Calculated Attendance & Explanation Timeline">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2.5 text-start">Date</th>
                <th className="py-2 px-2.5 text-start">First In</th>
                <th className="py-2 px-2.5 text-start">Last Out</th>
                <th className="py-2 px-2.5 text-start">Worked</th>
                <th className="py-2 px-2.5 text-start">Late</th>
                <th className="py-2 px-2.5 text-start">Overtime</th>
                <th className="py-2 px-2.5 text-start">Attendance</th>
                <th className="py-2 px-2.5 text-start">Calc / Coverage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {results.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-2.5 font-mono">{r.businessDate.toISOString().slice(0, 10)}</td>
                  <td className="py-2 px-2.5 font-mono">{r.actualFirstIn ? r.actualFirstIn.toISOString().slice(11, 19) : "—"}</td>
                  <td className="py-2 px-2.5 font-mono">{r.actualLastOut ? r.actualLastOut.toISOString().slice(11, 19) : "—"}</td>
                  <td className="py-2 px-2.5 font-mono">{formatSecondsHm(r.workedSeconds)}</td>
                  <td className="py-2 px-2.5 font-mono">{formatSecondsHm(r.lateSeconds)}</td>
                  <td className="py-2 px-2.5 font-mono">{formatSecondsHm(r.overtimeSeconds)}</td>
                  <td className="py-2 px-2.5"><StatusBadge value={r.attendanceStatus} /></td>
                  <td className="py-2 px-2.5 space-x-1">
                    <StatusBadge value={r.calculationStatus} />
                    <StatusBadge value={r.completeness} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "monthly" && (
        <DataCard title="Recent 31-Day Summary">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200"><div className="text-slate-500">Worked Hours</div><div className="text-lg font-bold">{formatSecondsHm(totalWorkedSec)}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200"><div className="text-slate-500">Raw Overtime</div><div className="text-lg font-bold">{formatSecondsHm(totalOtSec)}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200"><div className="text-slate-500">Total Lateness</div><div className="text-lg font-bold">{formatSecondsHm(totalLateSec)}</div></div>
            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200"><div className="text-slate-500">Confirmed Absences</div><div className="text-lg font-bold">{absentDays}</div></div>
          </div>
        </DataCard>
      )}

      {tab === "punches" && (
        <DataCard title={`Immutable Raw Biometric Punches (${rawPunches.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Occurred (UTC)</th>
                <th className="py-2 px-3 text-start">Original Timestamp</th>
                <th className="py-2 px-3 text-start">PIN</th>
                <th className="py-2 px-3 text-start">Source</th>
                <th className="py-2 px-3 text-start">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rawPunches.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 px-3 font-mono">{p.occurredAt.toISOString()}</td>
                  <td className="py-2 px-3 font-mono">{p.originalTimestamp}</td>
                  <td className="py-2 px-3 font-mono">{p.devicePin}</td>
                  <td className="py-2 px-3"><StatusBadge value={p.sourceKind} /></td>
                  <td className="py-2 px-3"><StatusBadge value={p.processingStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "sessions" && (
        <DataCard title={`Derived Work & Break Sessions (${sessions.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Business Date</th>
                <th className="py-2 px-3 text-start">Kind</th>
                <th className="py-2 px-3 text-start">Start</th>
                <th className="py-2 px-3 text-start">End</th>
                <th className="py-2 px-3 text-start">Duration</th>
                <th className="py-2 px-3 text-start">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-3 font-mono">{s.businessDate.toISOString().slice(0, 10)}</td>
                  <td className="py-2 px-3">{s.kind}</td>
                  <td className="py-2 px-3 font-mono">{s.startAt ? s.startAt.toISOString() : "—"}</td>
                  <td className="py-2 px-3 font-mono">{s.endAt ? s.endAt.toISOString() : "—"}</td>
                  <td className="py-2 px-3 font-mono">{formatSecondsHm(s.durationSeconds)}</td>
                  <td className="py-2 px-3"><StatusBadge value={s.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "leaves" && (
        <DataCard title={`Employee Leaves (${leaves.length})`}>
          <ul className="space-y-2 text-xs">
            {leaves.map((l) => (
              <li key={l.id} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                <span>{l.dateFrom.toISOString().slice(0, 10)} → {l.dateTo.toISOString().slice(0, 10)} ({l.reason ?? "Leave"})</span>
                <StatusBadge value={l.status} />
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {tab === "exceptions" && (
        <DataCard title={`Attendance Exceptions (${exceptions.length})`}>
          <ul className="space-y-2 text-xs">
            {exceptions.map((ex) => (
              <li key={ex.id} className="p-2.5 border border-slate-200 rounded-lg flex justify-between gap-2">
                <div>
                  <div className="font-semibold">{ex.type} ({ex.businessDate ? ex.businessDate.toISOString().slice(0, 10) : "—"})</div>
                  <div className="text-slate-600">{ex.explanation}</div>
                </div>
                <StatusBadge value={ex.status} />
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {tab === "adjustments" && (
        <DataCard title={`Manual Corrections & Adjustments (${adjustments.length})`}>
          <ul className="space-y-2 text-xs">
            {adjustments.map((ad) => (
              <li key={ad.id} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                <span><strong>{ad.kind}</strong> on {ad.businessDate.toISOString().slice(0, 10)} — {ad.reason}</span>
                <StatusBadge value={ad.status} />
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {tab === "audit" && (
        <DataCard title={`Immutable Audit History (${audits.length})`}>
          <ul className="space-y-2 text-xs">
            {audits.map((au) => (
              <li key={au.id} className="p-2 border border-slate-200 rounded flex justify-between font-mono">
                <span>{au.createdAt.toISOString()} · {au.action}</span>
                <span className="text-slate-400">{au.hash.slice(0, 12)}…</span>
              </li>
            ))}
          </ul>
        </DataCard>
      )}
    </div>
  );
}
