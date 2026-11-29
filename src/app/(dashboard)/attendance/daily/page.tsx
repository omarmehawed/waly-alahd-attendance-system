"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  Select,
  DateRangePicker,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { Drawer, RowActionsMenu } from "@/components/ui/overlays";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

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
  explanation: { narrative?: string[] };
  provenance: Array<{ kind: string; refId: string }>;
  employee?: {
    id?: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  } | null;
  branch?: { code: string; nameAr: string; nameEn?: string } | null;
  department?: { code: string; nameAr: string; nameEn?: string } | null;
}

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
    lateSeconds: number;
  };
}

const CELL_SHORT: Record<string, { code: string; cls: string }> = {
  PRESENT: { code: "P", cls: "bg-emerald-100 text-emerald-900" },
  LATE: { code: "L", cls: "bg-amber-100 text-amber-900" },
  EARLY_DEPARTURE: { code: "E", cls: "bg-amber-100 text-amber-900" },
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

function AttendanceWorkspace() {
  const t = useTranslations("attendance");
  const ta = useTranslations("app");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "daily";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/attendance/daily?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const currentYm = today.slice(0, 7);
  const [dateFrom, setDateFrom] = useState(`${currentYm}-01`);
  const [dateTo, setDateTo] = useState(today);
  const [yearMonth, setYearMonth] = useState(currentYm);
  const [statusFilter, setStatusFilter] = useState(
    searchParams.get("status") ?? "",
  );
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<DailyRow[]>([]);
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [explainRow, setExplainRow] = useState<DailyRow | null>(null);

  const monthDays = useMemo(() => {
    const [y, m] = yearMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
    return Array.from(
      { length: lastDay },
      (_, i) => `${yearMonth}-${String(i + 1).padStart(2, "0")}`,
    );
  }, [yearMonth]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (activeTab === "monthly") {
        const from = `${yearMonth}-01`;
        const to = monthDays[monthDays.length - 1]!;
        const res = await fetch(
          `/api/v1/attendance?mode=monthly_matrix&dateFrom=${from}&dateTo=${to}`,
        ).then((r) => r.json());
        if (res.ok) setMatrix(res.data.matrix ?? []);
      } else if (activeTab === "sessions") {
        const res = await fetch(
          `/api/v1/attendance?mode=sessions&dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ).then((r) => r.json());
        if (res.ok) setSessions(res.data.sessions ?? []);
      } else {
        const qs = new URLSearchParams({
          mode: "daily",
          dateFrom,
          dateTo,
          ...(statusFilter ? { status: statusFilter } : {}),
        });
        const res = await fetch(`/api/v1/attendance?${qs.toString()}`).then(
          (r) => r.json(),
        );
        if (res.ok) {
          const loaded: DailyRow[] = res.data.rows ?? [];
          setRows(loaded);
          if (!selectedEmployeeId && loaded[0]?.employeeId) {
            setSelectedEmployeeId(loaded[0].employeeId);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeTab, dateFrom, dateTo, statusFilter, yearMonth, monthDays, selectedEmployeeId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Weekly / Multi-day aggregated summary per employee
  const weeklySummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeCode: string;
        name: string;
        daysCount: number;
        presentCount: number;
        absentCount: number;
        pendingCount: number;
        workedSeconds: number;
        requiredSeconds: number;
        lateSeconds: number;
        overtimeSeconds: number;
      }
    >();
    for (const r of rows) {
      const existing = map.get(r.employeeId) ?? {
        employeeId: r.employeeId,
        employeeCode: r.employee?.employeeCode ?? "—",
        name: localizedName(r.employee?.fullNameAr, r.employee?.fullName),
        daysCount: 0,
        presentCount: 0,
        absentCount: 0,
        pendingCount: 0,
        workedSeconds: 0,
        requiredSeconds: 0,
        lateSeconds: 0,
        overtimeSeconds: 0,
      };
      existing.daysCount += 1;
      if (
        ["PRESENT", "LATE", "EARLY_DEPARTURE", "LATE_AND_EARLY"].includes(
          r.attendanceStatus,
        )
      ) {
        existing.presentCount += 1;
      } else if (r.attendanceStatus === "ABSENT") {
        existing.absentCount += 1;
      } else if (r.attendanceStatus === "PENDING_DATA") {
        existing.pendingCount += 1;
      }
      existing.workedSeconds += r.workedSeconds;
      existing.requiredSeconds += r.requiredSeconds;
      existing.lateSeconds += r.lateSeconds;
      existing.overtimeSeconds += r.overtimeSeconds;
      map.set(r.employeeId, existing);
    }
    return Array.from(map.values());
  }, [rows, localizedName]);

  const distinctEmployees = useMemo(() => {
    const seen = new Map<string, { id: string; label: string }>();
    for (const r of rows) {
      if (!seen.has(r.employeeId)) {
        seen.set(r.employeeId, {
          id: r.employeeId,
          label: `${r.employee?.employeeCode ?? ""} — ${localizedName(r.employee?.fullNameAr, r.employee?.fullName)}`,
        });
      }
    }
    return Array.from(seen.values());
  }, [rows, localizedName]);

  const statementRows = useMemo(
    () => rows.filter((r) => r.employeeId === selectedEmployeeId),
    [rows, selectedEmployeeId],
  );

  async function recalculateSingle(r: DailyRow) {
    const res = await fetch("/api/v1/attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: r.organizationId,
        employeeId: r.employeeId,
        dateFrom: r.businessDateYmd,
        dateTo: r.businessDateYmd,
        preview: false,
      }),
    }).then((x) => x.json());
    if (res.ok) {
      toast("success", tc("operationSucceeded"));
      await loadData();
    } else {
      toast("error", res.error?.message ?? tc("operationFailed"));
    }
  }

  function exportCsv() {
    const header =
      "Date,Code,Employee,Shift,Worked,Required,Late,Early,Overtime,Status,Calculation,Coverage,Approval,Lock\n";
    const lines = rows.map((r) =>
      [
        r.businessDateYmd,
        r.employee?.employeeCode ?? "",
        `"${localizedName(r.employee?.fullNameAr, r.employee?.fullName)}"`,
        r.shiftCode ?? "",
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
    a.download = `attendance-${dateFrom}-${dateTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const dailyColumns: DataColumn<DailyRow>[] = [
    {
      key: "date",
      header: tc("date"),
      sortable: true,
      sortValue: (r) => r.businessDateYmd,
      render: (r) => (
        <span className="font-mono text-xs font-semibold">
          {r.businessDateYmd}
        </span>
      ),
    },
    {
      key: "employee",
      header: tc("name"),
      sortable: true,
      sortValue: (r) =>
        localizedName(r.employee?.fullNameAr, r.employee?.fullName),
      render: (r) => (
        <div>
          <Link
            href={`/employees/${r.employeeId}`}
            className="font-mono font-bold text-emerald-800 hover:underline"
          >
            {r.employee?.employeeCode}
          </Link>
          <div className="text-xs font-medium text-slate-900">
            {localizedName(r.employee?.fullNameAr, r.employee?.fullName)}
          </div>
        </div>
      ),
    },
    {
      key: "shift",
      header: t("scheduledShift"),
      render: (r) => (
        <div className="font-mono text-xs">
          <div className="font-semibold text-slate-800">
            {r.shiftCode ?? "—"}
          </div>
          {r.scheduledStart && r.scheduledEnd && (
            <div className="text-[11px] text-slate-500">
              {formatDateTime(r.scheduledStart, { dateStyle: undefined })} →{" "}
              {formatDateTime(r.scheduledEnd, { dateStyle: undefined })}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "inOut",
      header: t("actualInOut"),
      render: (r) => (
        <span className="font-mono text-xs">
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
      header: `${t("workedHours")} / ${t("requiredHours")}`,
      render: (r) => (
        <span className="font-mono text-xs">
          <strong>{formatSecondsHm(r.workedSeconds)}</strong> /{" "}
          {formatSecondsHm(r.requiredSeconds)}
        </span>
      ),
    },
    {
      key: "variances",
      header: `${t("lateness")} / ${t("overtime")}`,
      render: (r) => (
        <span className="font-mono text-xs">
          {formatSecondsHm(r.lateSeconds)} /{" "}
          {formatSecondsHm(r.overtimeSeconds)}
        </span>
      ),
    },
    {
      key: "status",
      header: tc("status"),
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge value={r.attendanceStatus} />
          <StatusBadge value={r.completeness} />
          {r.lockState === "LOCKED" && <StatusBadge value="LOCKED" />}
        </div>
      ),
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (r) => (
        <RowActionsMenu
          items={[
            {
              key: "explain",
              label: t("explainCalculation"),
              onClick: () => setExplainRow(r),
            },
            {
              key: "recalc",
              label: t("recalculateDay"),
              disabledReason:
                r.lockState === "LOCKED" ? translateStatus("LOCKED") : null,
              onClick: () => void recalculateSingle(r),
            },
            {
              key: "correct",
              label: t("addManualPunch"),
              onClick: () =>
                router.push(
                  `/processing/exceptions?tab=manualCorrections&employeeId=${r.employeeId}&date=${r.businessDateYmd}`,
                ),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            <Link
              href="/processing/exceptions?tab=manualCorrections"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              {t("addManualPunch")}
            </Link>
            <Button variant="secondary" onClick={exportCsv}>
              {tc("exportCsv")}
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              {tc("print")}
            </Button>
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "daily", label: t("tabs.daily"), badge: rows.length },
          {
            key: "weekly",
            label: t("tabs.weekly"),
            badge: weeklySummaries.length,
          },
          { key: "monthly", label: t("tabs.monthly") },
          { key: "statements", label: t("tabs.statements") },
          { key: "sessions", label: t("tabs.sessions") },
        ]}
      />

      {activeTab !== "monthly" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <DateRangePicker
              dateFrom={dateFrom}
              dateTo={dateTo}
              onChangeFrom={setDateFrom}
              onChangeTo={setDateTo}
            />
            {activeTab === "daily" && (
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-44"
              >
                <option value="">{tc("all")}</option>
                {[
                  "PRESENT",
                  "LATE",
                  "EARLY_DEPARTURE",
                  "ABSENT",
                  "INCOMPLETE",
                  "PENDING_DATA",
                  "ON_LEAVE",
                  "HOLIDAY",
                ].map((s) => (
                  <option key={s} value={s}>
                    {translateStatus(s)}
                  </option>
                ))}
              </Select>
            )}
            {activeTab === "statements" && (
              <Select
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="w-64"
              >
                <option value="">{t("selectEmployeeForStatement")}</option>
                {distinctEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.label}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <Button size="sm" variant="secondary" onClick={() => void loadData()}>
            {tc("refresh")}
          </Button>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "daily" ? (
        <DataCard title={t("tabs.daily")}>
          <DataTable
            data={rows}
            columns={dailyColumns}
            rowKey={(r) => r.id}
            searchFn={(r, q) =>
              (r.employee?.employeeCode ?? "").toLowerCase().includes(q) ||
              (r.employee?.fullName ?? "").toLowerCase().includes(q) ||
              (r.employee?.fullNameAr ?? "").toLowerCase().includes(q)
            }
          />
        </DataCard>
      ) : activeTab === "weekly" ? (
        <DataCard title={t("tabs.weekly")}>
          <DataTable
            data={weeklySummaries}
            rowKey={(w) => w.employeeId}
            searchFn={(w, q) =>
              w.employeeCode.toLowerCase().includes(q) ||
              w.name.toLowerCase().includes(q)
            }
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (w) => (
                  <span className="font-mono font-bold">{w.employeeCode}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (w) => (
                  <span className="font-medium text-slate-900">{w.name}</span>
                ),
              },
              {
                key: "present",
                header: translateStatus("PRESENT"),
                align: "end",
                render: (w) => (
                  <span className="font-mono">{w.presentCount}</span>
                ),
              },
              {
                key: "absent",
                header: translateStatus("ABSENT"),
                align: "end",
                render: (w) => (
                  <span className="font-mono text-rose-700 font-semibold">
                    {w.absentCount}
                  </span>
                ),
              },
              {
                key: "pending",
                header: translateStatus("PENDING_DATA"),
                align: "end",
                render: (w) => (
                  <span className="font-mono text-sky-700">
                    {w.pendingCount}
                  </span>
                ),
              },
              {
                key: "worked",
                header: t("workedHours"),
                align: "end",
                render: (w) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(w.workedSeconds)}
                  </span>
                ),
              },
              {
                key: "overtime",
                header: t("overtime"),
                align: "end",
                render: (w) => (
                  <span className="font-mono">
                    {formatSecondsHm(w.overtimeSeconds)}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "monthly" ? (
        <DataCard
          title={`${t("tabs.monthly")} (${yearMonth})`}
          actions={
            <input
              type="month"
              value={yearMonth}
              onChange={(e) => setYearMonth(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-mono"
            />
          }
        >
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <StatusBadge value="PRESENT" />
            <StatusBadge value="LATE" />
            <StatusBadge value="ABSENT" />
            <StatusBadge value="PENDING_DATA" />
            <StatusBadge value="INCOMPLETE" />
            <StatusBadge value="ON_LEAVE" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-50">
                  <th className="p-2 border border-slate-200 text-start min-w-44">
                    {tc("name")}
                  </th>
                  {monthDays.map((d) => (
                    <th
                      key={d}
                      className="p-1 border border-slate-200 font-mono"
                    >
                      {d.slice(8, 10)}
                    </th>
                  ))}
                  <th className="p-1.5 border border-slate-200">
                    {t("workedHours")}
                  </th>
                  <th className="p-1.5 border border-slate-200">
                    {t("overtime")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((row, idx) => (
                  <tr key={row.employee?.id ?? idx}>
                    <td className="p-2 border border-slate-200 font-medium">
                      <span className="font-mono font-bold text-slate-700">
                        {row.employee?.employeeCode}
                      </span>{" "}
                      {localizedName(
                        row.employee?.fullNameAr,
                        row.employee?.fullName,
                      )}
                    </td>
                    {monthDays.map((d) => {
                      const cell = row.cells[d];
                      const short = cell
                        ? CELL_SHORT[cell.attendanceStatus] ?? {
                            code: "?",
                            cls: "bg-slate-100",
                          }
                        : { code: "·", cls: "text-slate-300" };
                      return (
                        <td
                          key={d}
                          title={
                            cell
                              ? `${d}: ${translateStatus(cell.attendanceStatus)} (${formatSecondsHm(cell.workedSeconds)})`
                              : d
                          }
                          className={`p-1 border border-slate-200 text-center font-mono ${short.cls}`}
                        >
                          {short.code}
                        </td>
                      );
                    })}
                    <td className="p-1.5 border border-slate-200 text-center font-mono font-semibold">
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
      ) : activeTab === "statements" ? (
        <DataCard title={t("tabs.statements")}>
          {!selectedEmployeeId || statementRows.length === 0 ? (
            <EmptyState title={t("selectEmployeeForStatement")} />
          ) : (
            <div className="space-y-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {ta("hospitalName")} — {t("tabs.statements")}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-600">
                    {statementRows[0]?.employee?.employeeCode} —{" "}
                    {localizedName(
                      statementRows[0]?.employee?.fullNameAr,
                      statementRows[0]?.employee?.fullName,
                    )}{" "}
                    ({dateFrom} → {dateTo})
                  </div>
                </div>
                <Button variant="secondary" onClick={() => window.print()}>
                  {tc("print")}
                </Button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <StatCard
                  label={t("workedHours")}
                  value={formatSecondsHm(
                    statementRows.reduce((a, r) => a + r.workedSeconds, 0),
                  )}
                  tone="emerald"
                />
                <StatCard
                  label={t("overtime")}
                  value={formatSecondsHm(
                    statementRows.reduce((a, r) => a + r.overtimeSeconds, 0),
                  )}
                  tone="sky"
                />
                <StatCard
                  label={t("lateness")}
                  value={formatSecondsHm(
                    statementRows.reduce((a, r) => a + r.lateSeconds, 0),
                  )}
                  tone="amber"
                />
                <StatCard
                  label={translateStatus("ABSENT")}
                  value={
                    statementRows.filter((r) => r.attendanceStatus === "ABSENT")
                      .length
                  }
                  tone="rose"
                />
              </div>

              <DataTable
                data={statementRows}
                columns={dailyColumns.filter((c) => c.key !== "employee")}
                rowKey={(r) => r.id}
              />
            </div>
          )}
        </DataCard>
      ) : (
        <DataCard title={t("tabs.sessions")}>
          <DataTable
            data={sessions}
            rowKey={(s) => String(s.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (s) => (
                  <span className="font-mono text-xs">
                    {String(s.businessDate).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "kind",
                header: tc("status"),
                render: (s) => <StatusBadge value={String(s.kind)} />,
              },
              {
                key: "time",
                header: tc("time"),
                render: (s) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(s.startAt as string | null)} →{" "}
                    {formatDateTime(s.endAt as string | null)}
                  </span>
                ),
              },
              {
                key: "dur",
                header: t("workedHours"),
                render: (s) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(Number(s.durationSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (s) => <StatusBadge value={String(s.status)} />,
              },
            ]}
          />
        </DataCard>
      )}

      {/* Calculation Explanation Drawer */}
      <Drawer
        open={Boolean(explainRow)}
        onClose={() => setExplainRow(null)}
        title={t("explainCalculation")}
        subtitle={
          explainRow
            ? `${explainRow.employee?.employeeCode ?? ""} · ${explainRow.businessDateYmd}`
            : ""
        }
      >
        {explainRow && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <StatusBadge value={explainRow.attendanceStatus} />
              <StatusBadge value={explainRow.calculationStatus} />
              <StatusBadge value={explainRow.completeness} />
              <StatusBadge value={explainRow.approvalState} />
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-slate-900">
                {t("narrativeTitle")}
              </div>
              <ul className="list-disc ps-5 space-y-1.5 text-slate-700 leading-relaxed">
                {(explainRow.explanation?.narrative ?? []).map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-slate-900">
                {t("provenanceTitle")} ({explainRow.provenance.length})
              </div>
              <div className="space-y-1.5">
                {explainRow.provenance.map((p, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <StatusBadge value={p.kind} />
                    <span className="font-mono text-[11px] text-slate-600">
                      {p.refId.slice(0, 12)}…
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function DailyAttendancePage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <AttendanceWorkspace />
    </Suspense>
  );
}
