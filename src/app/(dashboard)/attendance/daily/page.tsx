"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";

interface DailyRow {
  id: string;
  organizationId: string;
  employeeId: string;
  businessDateYmd: string;
  shiftCode: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  actualFirstIn: string | null;
  actualLastOut: string | null;
  workedSeconds: number;
  requiredSeconds: number;
  breakSeconds: number;
  lateSeconds: number;
  earlyDepartureSeconds: number;
  overtimeSeconds: number;
  missingSeconds: number;
  attendanceStatus: string;
  calculationStatus: string;
  completeness: string;
  approvalState: string;
  lockState: string;
  exceptionCount: number;
  sources: string[];
  explanation: { narrative?: string[]; trace?: Array<Record<string, unknown>> };
  provenance: Array<{ kind: string; refId: string }>;
  employee?: {
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  } | null;
  branch?: { code: string; nameAr: string } | null;
  department?: { code: string; nameAr: string } | null;
}

export default function DailyAttendancePage() {
  const [dateFrom, setDateFrom] = useState("2026-11-01");
  const [dateTo, setDateTo] = useState("2026-11-30");
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<DailyRow[]>([]);
  const [showBreakAndMissing, setShowBreakAndMissing] = useState(true);
  const [selectedRow, setSelectedRow] = useState<DailyRow | null>(null);

  async function loadDaily() {
    const qs = new URLSearchParams({
      mode: "daily",
      dateFrom,
      dateTo,
      ...(status ? { status } : {}),
    });
    const res = await fetch(`/api/v1/attendance?${qs.toString()}`).then((r) =>
      r.json(),
    );
    if (res.ok) setRows(res.data.rows);
  }

  useEffect(() => {
    void loadDaily();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, status]);

  async function recalculateSingle(r: DailyRow) {
    await fetch("/api/v1/attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: r.organizationId,
        employeeId: r.employeeId,
        dateFrom: r.businessDateYmd,
        dateTo: r.businessDateYmd,
        preview: false,
      }),
    });
    await loadDaily();
  }

  function exportCsv() {
    const header =
      "Date,Code,Employee,Branch,Department,Shift,FirstIn,LastOut,Worked,Required,Late,Early,Overtime,Attendance,Calc,Completeness,Approval,Lock\n";
    const lines = rows.map((r) =>
      [
        r.businessDateYmd,
        r.employee?.employeeCode ?? "",
        `"${r.employee?.fullName ?? ""}"`,
        r.branch?.code ?? "",
        r.department?.code ?? "",
        r.shiftCode ?? "",
        r.actualFirstIn ?? "",
        r.actualLastOut ?? "",
        formatSecondsHm(r.workedSeconds),
        formatSecondsHm(r.requiredSeconds),
        formatSecondsHm(r.lateSeconds),
        formatSecondsHm(r.earlyDepartureSeconds),
        formatSecondsHm(r.overtimeSeconds),
        r.attendanceStatus,
        r.calculationStatus,
        r.completeness,
        r.approvalState,
        r.lockState,
      ].join(","),
    );
    const blob = new Blob([header + lines.join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `daily-attendance-${dateFrom}-${dateTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="سجل الحضور والانصراف اليومي الشامل / Daily Attendance"
        subtitle="Multi-dimension status model: Attendance · Calculation · Coverage Completeness · Approval · Period Lock"
        actions={
          <>
            <ActionButton
              variant="secondary"
              onClick={() => setShowBreakAndMissing((v) => !v)}
            >
              {showBreakAndMissing ? "Hide Break/Missing Cols" : "Show All Columns"}
            </ActionButton>
            <ActionButton variant="secondary" onClick={exportCsv}>
              تصدير CSV / Export
            </ActionButton>
            <ActionButton variant="secondary" onClick={() => window.print()}>
              طباعة / Print
            </ActionButton>
          </>
        }
      />

      <DataCard title="عوامل التصفية / Filters">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-600">من تاريخ / Date From</span>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">إلى تاريخ / Date To</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
          </label>
          <label className="space-y-1">
            <span className="text-slate-600">الحالة / Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="">ALL STATUSES</option>
              {["PRESENT", "LATE", "EARLY_DEPARTURE", "ABSENT", "INCOMPLETE", "PENDING_DATA", "ON_LEAVE", "HOLIDAY"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <Link
              href="/attendance/corrections"
              className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold"
            >
              + بصمة يدوية أو تسوية / Add Manual Punch
            </Link>
          </div>
        </div>
      </DataCard>

      <DataCard title={`سجلات الحضور اليومي (${rows.length})`}>
        {rows.length === 0 ? (
          <EmptyState
            title="لا توجد نتائج محسوبة في هذا النطاق / No attendance results in selected window"
            description="Import an attendance file, receive device events, or run Attendance Recalculation."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-2 text-start">Date</th>
                  <th className="py-2 px-2 text-start">Employee</th>
                  <th className="py-2 px-2 text-start">Branch / Dept</th>
                  <th className="py-2 px-2 text-start">Shift / Sched</th>
                  <th className="py-2 px-2 text-start">Actual In / Out</th>
                  <th className="py-2 px-2 text-start">Worked / Req</th>
                  {showBreakAndMissing && (
                    <th className="py-2 px-2 text-start">Break / Missing</th>
                  )}
                  <th className="py-2 px-2 text-start">Late / Early / OT</th>
                  <th className="py-2 px-2 text-start">4-Dimension Status</th>
                  <th className="py-2 px-2 text-start">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-2 font-mono">{r.businessDateYmd}</td>
                    <td className="py-2 px-2">
                      <Link href={`/employees/${r.employeeId}`} className="font-semibold text-emerald-800 hover:underline">
                        {r.employee?.employeeCode}
                      </Link>
                      <div>{r.employee?.fullNameAr ?? r.employee?.fullName}</div>
                    </td>
                    <td className="py-2 px-2">
                      {r.branch?.code ?? "—"} / {r.department?.code ?? "—"}
                    </td>
                    <td className="py-2 px-2 font-mono">
                      <div>{r.shiftCode ?? "POLICY"}</div>
                      <div className="text-slate-500 text-[11px]">
                        {r.scheduledStart ? r.scheduledStart.slice(11, 16) : "—"}→{r.scheduledEnd ? r.scheduledEnd.slice(11, 16) : "—"}
                      </div>
                    </td>
                    <td className="py-2 px-2 font-mono">
                      {r.actualFirstIn ? r.actualFirstIn.slice(11, 19) : "—"} →{" "}
                      {r.actualLastOut ? r.actualLastOut.slice(11, 19) : "—"}
                    </td>
                    <td className="py-2 px-2 font-mono">
                      <strong>{formatSecondsHm(r.workedSeconds)}</strong> /{" "}
                      {formatSecondsHm(r.requiredSeconds)}
                    </td>
                    {showBreakAndMissing && (
                      <td className="py-2 px-2 font-mono">
                        {formatSecondsHm(r.breakSeconds)} /{" "}
                        {formatSecondsHm(r.missingSeconds)}
                      </td>
                    )}
                    <td className="py-2 px-2 font-mono">
                      L:{formatSecondsHm(r.lateSeconds)} E:
                      {formatSecondsHm(r.earlyDepartureSeconds)} OT:
                      {formatSecondsHm(r.overtimeSeconds)}
                    </td>
                    <td className="py-2 px-2">
                      <div className="flex flex-wrap gap-1">
                        <StatusBadge value={r.attendanceStatus} />
                        <StatusBadge value={r.calculationStatus} prefix="Calc" />
                        <StatusBadge value={r.completeness} prefix="Cov" />
                        <StatusBadge value={r.approvalState} prefix="App" />
                        {r.lockState === "LOCKED" && <StatusBadge value="LOCKED" />}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <div className="flex flex-wrap gap-1">
                        <ActionButton
                          variant="secondary"
                          onClick={() => setSelectedRow(r)}
                        >
                          Explain
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          onClick={() => void recalculateSingle(r)}
                        >
                          Recalc
                        </ActionButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      {selectedRow && (
        <DataCard
          title={`تفسير الاحتساب والأدلة المرجعية / Calculation Explanation & Provenance (${selectedRow.employee?.employeeCode} · ${selectedRow.businessDateYmd})`}
          actions={
            <ActionButton variant="secondary" onClick={() => setSelectedRow(null)}>
              Close
            </ActionButton>
          }
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div>
              <div className="font-semibold mb-1">Calculation Narrative</div>
              <ul className="list-disc ps-5 space-y-1 text-slate-700">
                {(selectedRow.explanation?.narrative ?? []).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
            <div>
              <div className="font-semibold mb-1">
                Multi-Source & Multi-Device Provenance ({selectedRow.provenance.length})
              </div>
              <div className="space-y-1 font-mono text-[11px]">
                {selectedRow.provenance.map((p, idx) => (
                  <div key={idx} className="p-1.5 bg-slate-50 border border-slate-200 rounded">
                    <strong>{p.kind}</strong>: {p.refId}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </DataCard>
      )}
    </div>
  );
}
