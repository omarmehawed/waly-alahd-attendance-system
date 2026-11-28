"use client";

import { useEffect, useMemo, useState } from "react";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  formatSecondsHm,
} from "@/components/ui/enterprise";

interface MatrixRow {
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  };
  cells: Record<
    string,
    {
      attendanceStatus: string;
      calculationStatus: string;
      completeness: string;
      workedSeconds: number;
      overtimeSeconds: number;
    }
  >;
  totals: {
    expectedDays: number;
    presentDays: number;
    absentDays: number;
    leaveDays: number;
    pendingDays: number;
    incompleteDays: number;
    workedSeconds: number;
    overtimeSeconds: number;
    approvedOvertimeSeconds: number;
    lateSeconds: number;
  };
}

const CELL_SHORT: Record<string, { code: string; cls: string }> = {
  PRESENT: { code: "P", cls: "bg-emerald-100 text-emerald-900" },
  LATE: { code: "L", cls: "bg-amber-100 text-amber-900" },
  EARLY_DEPARTURE: { code: "ED", cls: "bg-amber-100 text-amber-900" },
  LATE_AND_EARLY: { code: "LE", cls: "bg-amber-100 text-amber-900" },
  HALF_DAY: { code: "HD", cls: "bg-amber-100 text-amber-900" },
  ABSENT: { code: "A", cls: "bg-rose-100 text-rose-900 font-bold" },
  INCOMPLETE: { code: "INC", cls: "bg-rose-50 text-rose-800" },
  PENDING_DATA: { code: "PD", cls: "bg-sky-100 text-sky-900" },
  ON_LEAVE: { code: "LV", cls: "bg-sky-50 text-sky-800" },
  HOLIDAY: { code: "H", cls: "bg-purple-50 text-purple-800" },
  WEEKEND: { code: "W", cls: "bg-slate-100 text-slate-500" },
  OFF_DAY: { code: "-", cls: "bg-slate-50 text-slate-400" },
};

export default function MonthlyAttendanceMatrixPage() {
  const [yearMonth, setYearMonth] = useState("2026-11");
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);

  const days = useMemo(() => {
    const [y, m] = yearMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
    return Array.from({ length: lastDay }, (_, i) =>
      `${yearMonth}-${String(i + 1).padStart(2, "0")}`,
    );
  }, [yearMonth]);

  useEffect(() => {
    const from = `${yearMonth}-01`;
    const to = days[days.length - 1]!;
    fetch(`/api/v1/attendance?mode=monthly_matrix&dateFrom=${from}&dateTo=${to}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setMatrix(res.data.matrix);
      });
  }, [yearMonth, days]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="مصفوفة الحضور الشهري / Monthly Attendance Matrix"
        subtitle="Employee × Date matrix distinguishing Confirmed Absence (A) from Pending Source Data (PD) and Incomplete Punches (INC)"
        actions={
          <input
            type="month"
            value={yearMonth}
            onChange={(e) => setYearMonth(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
        }
      />

      <DataCard title={`مصفوفة شهر ${yearMonth} (${matrix.length} Employees)`}>
        <div className="flex flex-wrap gap-2 mb-3 text-[11px]">
          <StatusBadge value="PRESENT" prefix="P" />
          <StatusBadge value="LATE" prefix="L" />
          <StatusBadge value="ABSENT" prefix="A (Verified)" />
          <StatusBadge value="PENDING_DATA" prefix="PD (Unverified Coverage)" />
          <StatusBadge value="INCOMPLETE" prefix="INC" />
          <StatusBadge value="ON_LEAVE" prefix="LV" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-slate-50">
                <th className="p-1.5 border border-slate-200 text-start min-w-40">Employee</th>
                {days.map((d) => (
                  <th key={d} className="p-1 border border-slate-200 font-mono">
                    {d.slice(8, 10)}
                  </th>
                ))}
                <th className="p-1.5 border border-slate-200">Exp/Act</th>
                <th className="p-1.5 border border-slate-200">Abs/PD</th>
                <th className="p-1.5 border border-slate-200">Worked</th>
                <th className="p-1.5 border border-slate-200">OT</th>
              </tr>
            </thead>
            <tbody>
              {matrix.map((row, idx) => (
                <tr key={row.employee?.id ?? idx}>
                  <td className="p-1.5 border border-slate-200 font-medium">
                    <span className="font-mono text-slate-500">{row.employee?.employeeCode}</span>{" "}
                    {row.employee?.fullNameAr ?? row.employee?.fullName}
                  </td>
                  {days.map((d) => {
                    const cell = row.cells[d];
                    const short = cell
                      ? CELL_SHORT[cell.attendanceStatus] ?? { code: "?", cls: "bg-slate-100" }
                      : { code: "·", cls: "text-slate-300" };
                    return (
                      <td
                        key={d}
                        title={
                          cell
                            ? `${d}: ${cell.attendanceStatus} | Calc: ${cell.calculationStatus} | Cov: ${cell.completeness} | Worked: ${formatSecondsHm(cell.workedSeconds)}`
                            : d
                        }
                        className={`p-1 border border-slate-200 text-center font-mono ${short.cls}`}
                      >
                        {short.code}
                      </td>
                    );
                  })}
                  <td className="p-1.5 border border-slate-200 text-center font-mono">
                    {row.totals.expectedDays}/{row.totals.presentDays}
                  </td>
                  <td className="p-1.5 border border-slate-200 text-center font-mono">
                    {row.totals.absentDays}/{row.totals.pendingDays}
                  </td>
                  <td className="p-1.5 border border-slate-200 text-center font-mono">
                    {formatSecondsHm(row.totals.workedSeconds)}
                  </td>
                  <td className="p-1.5 border border-slate-200 text-center font-mono">
                    {formatSecondsHm(row.totals.overtimeSeconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataCard>
    </div>
  );
}
