"use client";

import { useEffect, useState } from "react";
import { PageHeader, DataCard, StatusBadge, formatSecondsHm } from "@/components/ui/enterprise";

const ANOMALY_TABS = [
  { key: "LATE", label: "Late Arrivals / التأخير" },
  { key: "EARLY", label: "Early Departures / الانصراف المبكر" },
  { key: "ABSENT", label: "Confirmed Absences / الغياب المؤكد" },
  { key: "OVERTIME", label: "Overtime / العمل الإضافي" },
  { key: "MISSING", label: "Missing Hours / نقص الساعات" },
  { key: "INCOMPLETE", label: "Missing Punches / بصمات ناقصة" },
] as const;

export default function AttendanceAnomaliesPage() {
  const [anomaly, setAnomaly] = useState<string>("LATE");
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    fetch(`/api/v1/attendance?dateFrom=2026-01-01&dateTo=2026-12-31&anomaly=${anomaly}`)
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setRows(res.data.rows);
      });
  }, [anomaly]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="سجلات التأخير والغياب والإضافي والبصمات الناقصة / Attendance Anomalies & Overtime"
        subtitle="Filtered operational views across lateness, early departure, verified absence, overtime, and missing punches"
      />
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-xl border border-slate-200">
        {ANOMALY_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setAnomaly(t.key)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              anomaly === t.key ? "bg-emerald-700 text-white" : "hover:bg-slate-100"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <DataCard title={`${anomaly} Records (${rows.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Date</th>
              <th className="py-2 px-3 text-start">Employee</th>
              <th className="py-2 px-3 text-start">Worked</th>
              <th className="py-2 px-3 text-start">Late</th>
              <th className="py-2 px-3 text-start">Early</th>
              <th className="py-2 px-3 text-start">Overtime</th>
              <th className="py-2 px-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const emp = r.employee as { employeeCode?: string; fullName?: string } | null;
              return (
                <tr key={String(r.id)}>
                  <td className="py-2 px-3 font-mono">{String(r.businessDateYmd)}</td>
                  <td className="py-2 px-3">{emp?.employeeCode} — {emp?.fullName}</td>
                  <td className="py-2 px-3 font-mono">{formatSecondsHm(Number(r.workedSeconds))}</td>
                  <td className="py-2 px-3 font-mono">{formatSecondsHm(Number(r.lateSeconds))}</td>
                  <td className="py-2 px-3 font-mono">{formatSecondsHm(Number(r.earlyDepartureSeconds))}</td>
                  <td className="py-2 px-3 font-mono">{formatSecondsHm(Number(r.overtimeSeconds))}</td>
                  <td className="py-2 px-3"><StatusBadge value={String(r.attendanceStatus)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
