"use client";

import Link from "next/link";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Select,
  DateRangePicker,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { Drawer, Modal, RowActionsMenu } from "@/components/ui/overlays";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import {
  DepartmentAttendancePanel,
  MonthlyEmployeeSummaryPanel,
  ExcelCorrectionsPanel,
} from "@/components/domain/attendance-operations-panels";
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
  approvedOvertimeSeconds?: number;
  missingSeconds: number;
  attendanceStatus: string;
  calculationStatus: string;
  completeness: string;
  approvalState: string;
  lockState: string;
  sources?: string[];
  explanation: { narrative?: string[]; postShiftSeconds?: number };
  provenance: Array<{ kind: string; refId: string }>;
  employee?: {
    id?: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
    workMode?: string;
  } | null;
  branch?: { code: string; nameAr: string; nameEn?: string } | null;
  department?: { code: string; nameAr: string; nameEn?: string } | null;
}

interface LegacySnapshotRow {
  id: string;
  employeeId: string | null;
  businessDate: string;
  originalCheckIn: string | null;
  originalCheckOut: string | null;
  originalWorkedSeconds: number;
  originalOvertimeSeconds: number;
  originalLateSeconds: number;
  originalStatus: string;
  legacySourceTable: string;
}

interface RawTxRow {
  id: string;
  occurredAt: string;
  originalTimestamp: string;
  devicePin: string;
  sourceKind: string;
  rawStatus: string | null;
  processingStatus: string;
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  } | null;
  device?: {
    id: string;
    code: string;
    name: string;
    mode: string;
  } | null;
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
  AWAITING_SHIFT: { code: "AS", cls: "bg-indigo-100 text-indigo-900 font-semibold" },
  PENDING_DATA: { code: "PD", cls: "bg-sky-100 text-sky-900" },
  ON_LEAVE: { code: "LV", cls: "bg-sky-50 text-sky-800" },
  HOLIDAY: { code: "H", cls: "bg-purple-50 text-purple-800" },
  WEEKEND: { code: "W", cls: "bg-slate-100 text-slate-500" },
  OFF_DAY: { code: "-", cls: "bg-slate-50 text-slate-400" },
};

function formatCairoYmd(iso: string | null): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function AttendanceWorkspace() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const t = useTranslations("attendance");
  const ta = useTranslations("app");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = searchParams.get("tab") ?? "daily";
  const activeTab = rawTab === "sessions" ? "transactions" : rawTab;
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
  const [legacySnapshots, setLegacySnapshots] = useState<LegacySnapshotRow[]>(
    [],
  );
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);
  const [transactions, setTransactions] = useState<RawTxRow[]>([]);
  const [reviewRows, setReviewRows] = useState<DailyRow[]>([]);
  const [explainRow, setExplainRow] = useState<DailyRow | null>(null);

  // §20 Inline Authorized Attendance Correction Modal directly on Attendance page
  const [correctionModal, setCorrectionModal] = useState<{
    organizationId: string;
    employeeId: string;
    employeeLabel: string;
    businessDate: string;
    kind:
      | "MANUAL_CHECK_OUT"
      | "MANUAL_CHECK_IN"
      | "MANUAL_SESSION"
      | "APPROVED_OVERTIME";
    checkInDate: string;
    checkInTime: string;
    checkOutDate: string;
    checkOutTime: string;
    overtimeHours: string;
    reason: string;
  } | null>(null);
  const [submittingCorrection, setSubmittingCorrection] = useState(false);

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
      } else if (activeTab === "transactions") {
        const res = await fetch(
          `/api/v1/attendance?mode=transactions&dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ).then((r) => r.json());
        if (res.ok) setTransactions(res.data.transactions ?? []);
      } else if (activeTab === "review") {
        const res = await fetch(
          `/api/v1/attendance?mode=review_queue&dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ).then((r) => r.json());
        if (res.ok) setReviewRows(res.data.rows ?? []);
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
          setLegacySnapshots(res.data.legacySnapshots ?? []);
          if (!selectedEmployeeId && loaded[0]?.employeeId) {
            setSelectedEmployeeId(loaded[0].employeeId);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [
    activeTab,
    dateFrom,
    dateTo,
    statusFilter,
    yearMonth,
    monthDays,
    selectedEmployeeId,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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

  const statementLegacyRows = useMemo(
    () => legacySnapshots.filter((s) => s.employeeId === selectedEmployeeId),
    [legacySnapshots, selectedEmployeeId],
  );

  function openCorrectionForRow(r: DailyRow) {
    setCorrectionModal({
      organizationId: r.organizationId,
      employeeId: r.employeeId,
      employeeLabel: `${r.employee?.employeeCode ?? ""} — ${localizedName(r.employee?.fullNameAr, r.employee?.fullName)}`,
      businessDate: r.businessDateYmd,
      kind:
        r.actualFirstIn && !r.actualLastOut
          ? "MANUAL_CHECK_OUT"
          : !r.actualFirstIn && r.actualLastOut
            ? "MANUAL_CHECK_IN"
            : "MANUAL_SESSION",
      checkInDate: r.businessDateYmd,
      checkInTime: "08:00",
      checkOutDate: r.businessDateYmd,
      checkOutTime: "16:00",
      overtimeHours: "2",
      reason: "",
    });
  }

  async function submitInlineCorrection(e: FormEvent) {
    e.preventDefault();
    if (!correctionModal || correctionModal.reason.trim().length < 3) return;
    setSubmittingCorrection(true);
    try {
      const toCairoIso = (d: string, hm: string) => `${d}T${hm}:00+02:00`;
      const proposedValue: Record<string, unknown> =
        correctionModal.kind === "MANUAL_CHECK_IN"
          ? {
              occurredAtUtc: new Date(
                toCairoIso(
                  correctionModal.checkInDate,
                  correctionModal.checkInTime,
                ),
              ).toISOString(),
            }
          : correctionModal.kind === "MANUAL_CHECK_OUT"
            ? {
                occurredAtUtc: new Date(
                  toCairoIso(
                    correctionModal.checkOutDate,
                    correctionModal.checkOutTime,
                  ),
                ).toISOString(),
              }
            : correctionModal.kind === "MANUAL_SESSION"
              ? {
                  startAtUtc: new Date(
                    toCairoIso(
                      correctionModal.checkInDate,
                      correctionModal.checkInTime,
                    ),
                  ).toISOString(),
                  endAtUtc: new Date(
                    toCairoIso(
                      correctionModal.checkOutDate,
                      correctionModal.checkOutTime,
                    ),
                  ).toISOString(),
                }
              : {
                  seconds: Math.round(
                    Number(correctionModal.overtimeHours || 0) * 3600,
                  ),
                };

      const res = await fetch("/api/v1/exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "DIRECT_CORRECTION",
          data: {
            organizationId: correctionModal.organizationId,
            employeeId: correctionModal.employeeId,
            businessDate: correctionModal.businessDate,
            kind: correctionModal.kind,
            proposedValue,
            reason: correctionModal.reason.trim(),
            resolveOpenExceptionsForDay: true,
          },
        }),
      }).then((x) => x.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }

      if (res.data?.lockedPeriodProtected) {
        toast(
          "info",
          isAr
            ? "الفترة مقفلة — تم تسجيل طلب تعديل ما بعد الإقفال للمراجعة دون المساس بالنتيجة المقفلة"
            : "Period is locked — created a post-lock adjustment request without altering locked results",
        );
      } else {
        toast(
          "success",
          isAr
            ? "تم تطبيق التصحيح وإعادة احتساب حضور اليوم تلقائياً"
            : "Correction applied and attendance recalculated automatically",
        );
      }
      setCorrectionModal(null);
      await loadData();
    } finally {
      setSubmittingCorrection(false);
    }
  }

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
      "BusinessDate,Code,Employee,Department,WorkMode,Shift,CheckIn,CheckOut,Worked,Required,Late,Early,ApprovedOvertime,Status,Coverage\n";
    const lines = rows.map((r) =>
      [
        r.businessDateYmd,
        r.employee?.employeeCode ?? "",
        `"${localizedName(r.employee?.fullNameAr, r.employee?.fullName)}"`,
        `"${localizedName(r.department?.nameAr, r.department?.nameEn)}"`,
        r.employee?.workMode ?? "",
        r.shiftCode ?? "",
        r.actualFirstIn ?? "",
        r.actualLastOut ?? "",
        formatSecondsHm(r.workedSeconds),
        formatSecondsHm(r.requiredSeconds),
        formatSecondsHm(r.lateSeconds),
        formatSecondsHm(r.earlyDepartureSeconds),
        formatSecondsHm(r.approvedOvertimeSeconds ?? r.overtimeSeconds),
        r.attendanceStatus,
        r.completeness,
      ].join(","),
    );
    const blob = new Blob(["\uFEFF" + header + lines.join("\n")], {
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
      header: isAr ? "يوم العمل" : "Business Date",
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
          {r.department && (
            <div className="text-[11px] text-slate-500">
              {localizedName(r.department.nameAr, r.department.nameEn)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "modeAndShift",
      header: isAr ? "نظام العمل والوردية" : "Mode & Shift",
      render: (r) => (
        <div className="space-y-1 text-xs">
          {r.employee?.workMode && (
            <div>
              <StatusBadge value={r.employee.workMode} />
            </div>
          )}
          <div className="font-mono font-semibold text-slate-800">
            {r.shiftCode ?? "—"}
          </div>
          {r.scheduledStart && r.scheduledEnd && (
            <div className="font-mono text-[11px] text-slate-500">
              {formatDateTime(r.scheduledStart, { dateStyle: undefined })} →{" "}
              {formatDateTime(r.scheduledEnd, { dateStyle: undefined })}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "inOut",
      header: isAr ? "الدخول والخروج الفعلي" : "Actual Check-In & Check-Out",
      render: (r) => {
        const inDay = formatCairoYmd(r.actualFirstIn);
        const outDay = formatCairoYmd(r.actualLastOut);
        const crossesMidnight = Boolean(inDay && outDay && inDay !== outDay);
        return (
          <div className="space-y-0.5 text-xs">
            <div>
              <span className="text-slate-500">
                {isAr ? "دخول: " : "In: "}
              </span>
              <span className="font-mono font-medium text-slate-900">
                {r.actualFirstIn
                  ? crossesMidnight || inDay !== r.businessDateYmd
                    ? `${inDay} — ${formatDateTime(r.actualFirstIn, { dateStyle: undefined })}`
                    : formatDateTime(r.actualFirstIn, { dateStyle: undefined })
                  : "—"}
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-slate-500">
                {isAr ? "خروج: " : "Out: "}
              </span>
              <span className="font-mono font-medium text-slate-900">
                {r.actualLastOut
                  ? crossesMidnight || outDay !== r.businessDateYmd
                    ? `${outDay} — ${formatDateTime(r.actualLastOut, { dateStyle: undefined })}`
                    : formatDateTime(r.actualLastOut, { dateStyle: undefined })
                  : "—"}
              </span>
              {crossesMidnight && (
                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 border border-indigo-200">
                  {isAr ? "+1 يوم (عبر منتصف الليل)" : "+1d Cross-Midnight"}
                </span>
              )}
            </div>
          </div>
        );
      },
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
      header: isAr
        ? "تأخير / انصراف مبكر / إضافي"
        : "Late / Early / Overtime",
      render: (r) => (
        <div className="font-mono text-xs space-y-0.5">
          <div>
            {formatSecondsHm(r.lateSeconds)} /{" "}
            {formatSecondsHm(r.earlyDepartureSeconds)}
          </div>
          <div className="text-emerald-700 font-semibold">
            +{formatSecondsHm(r.approvedOvertimeSeconds ?? r.overtimeSeconds)}
          </div>
        </div>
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
        <div className="flex items-center justify-end gap-1">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => openCorrectionForRow(r)}
          >
            {isAr ? "تصحيح" : "Correct"}
          </Button>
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
                key: "roster",
                label: isAr ? "تعيين وردية في الجدول" : "Open in Roster",
                onClick: () => router.push("/workforce/shifts"),
              },
            ]}
          />
        </div>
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
            key: "departments",
            label: isAr ? "حضور الأقسام" : "Department Attendance",
          },
          { key: "monthly", label: t("tabs.monthly") },
          {
            key: "monthly_summary",
            label: isAr ? "الملخص الشهري للموظفين" : "Monthly Employee Summary",
          },
          { key: "statements", label: t("tabs.statements") },
          {
            key: "transactions",
            label: isAr ? "حركات البصمة" : "Attendance Transactions",
          },
          {
            key: "review",
            label: isAr ? "سجلات تحتاج مراجعة" : "Records Requiring Review",
            badge: reviewRows.length || undefined,
          },
          {
            key: "excel_corrections",
            label: isAr ? "تصحيحات Excel" : "Excel Corrections",
          },
        ]}
      />

      {activeTab === "departments" && <DepartmentAttendancePanel />}
      {activeTab === "monthly_summary" && <MonthlyEmployeeSummaryPanel />}
      {activeTab === "excel_corrections" && (
        <ExcelCorrectionsPanel
          organizationId={rows[0]?.organizationId ?? ""}
        />
      )}

      {activeTab !== "monthly" &&
        activeTab !== "departments" &&
        activeTab !== "monthly_summary" &&
        activeTab !== "excel_corrections" && (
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
                className="w-48"
              >
                <option value="">{tc("all")}</option>
                {[
                  "PRESENT",
                  "LATE",
                  "EARLY_DEPARTURE",
                  "AWAITING_SHIFT",
                  "INCOMPLETE",
                  "PENDING_DATA",
                  "ABSENT",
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
            <StatusBadge value="AWAITING_SHIFT" />
            <StatusBadge value="INCOMPLETE" />
            <StatusBadge value="PENDING_DATA" />
            <StatusBadge value="ABSENT" />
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
          {!selectedEmployeeId ||
          (statementRows.length === 0 && statementLegacyRows.length === 0) ? (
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
                    statementRows.reduce((a, r) => a + r.workedSeconds, 0) +
                      statementLegacyRows.reduce(
                        (a, s) => a + s.originalWorkedSeconds,
                        0,
                      ),
                  )}
                  tone="emerald"
                />
                <StatCard
                  label={t("overtime")}
                  value={formatSecondsHm(
                    statementRows.reduce((a, r) => a + r.overtimeSeconds, 0) +
                      statementLegacyRows.reduce(
                        (a, s) => a + s.originalOvertimeSeconds,
                        0,
                      ),
                  )}
                  tone="sky"
                />
                <StatCard
                  label={t("lateness")}
                  value={formatSecondsHm(
                    statementRows.reduce((a, r) => a + r.lateSeconds, 0) +
                      statementLegacyRows.reduce(
                        (a, s) => a + s.originalLateSeconds,
                        0,
                      ),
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

              {/* §17 Historical Legacy Attendance Archive in Employee Statement */}
              {statementLegacyRows.length > 0 && (
                <div className="space-y-2 border-t border-slate-200 pt-4">
                  <h3 className="text-sm font-bold text-slate-800">
                    {isAr
                      ? "سجلات الأرشيف التاريخي المرحّل (قبل 1 ديسمبر 2026)"
                      : "Preserved Historical Legacy Attendance Snapshots"}
                  </h3>
                  <DataTable
                    data={statementLegacyRows}
                    rowKey={(s) => s.id}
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
                        key: "inOut",
                        header: t("actualInOut"),
                        render: (s) => (
                          <span className="font-mono text-xs">
                            {s.originalCheckIn
                              ? formatDateTime(s.originalCheckIn)
                              : "—"}{" "}
                            →{" "}
                            {s.originalCheckOut
                              ? formatDateTime(s.originalCheckOut)
                              : "—"}
                          </span>
                        ),
                      },
                      {
                        key: "worked",
                        header: t("workedHours"),
                        render: (s) => (
                          <span className="font-mono text-xs font-semibold">
                            {formatSecondsHm(s.originalWorkedSeconds)}
                          </span>
                        ),
                      },
                      {
                        key: "status",
                        header: tc("status"),
                        render: (s) => (
                          <span className="text-xs font-medium">
                            {s.originalStatus} ({s.legacySourceTable})
                          </span>
                        ),
                      },
                    ]}
                  />
                </div>
              )}
            </div>
          )}
        </DataCard>
      ) : activeTab === "transactions" ? (
        <DataCard
          title={
            isAr ? "حركات البصمة الخام المستلمة" : "Raw Attendance Transactions"
          }
        >
          <DataTable
            data={transactions}
            rowKey={(tx) => tx.id}
            columns={[
              {
                key: "time",
                header: tc("time"),
                render: (tx) => (
                  <span className="font-mono text-xs font-semibold">
                    {formatDateTime(tx.occurredAt)}
                  </span>
                ),
              },
              {
                key: "employee",
                header: tc("name"),
                render: (tx) =>
                  tx.employee ? (
                    <span className="text-xs font-medium">
                      <span className="font-mono font-bold">
                        {tx.employee.employeeCode}
                      </span>{" "}
                      —{" "}
                      {localizedName(
                        tx.employee.fullNameAr,
                        tx.employee.fullName,
                      )}
                    </span>
                  ) : (
                    <span className="font-mono text-xs text-amber-700">
                      PIN: {tx.devicePin}
                    </span>
                  ),
              },
              {
                key: "device",
                header: isAr ? "الجهاز والاتجاه" : "Device & Direction",
                render: (tx) =>
                  tx.device ? (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="font-mono font-semibold">
                        {tx.device.code}
                      </span>
                      <span>{tx.device.name}</span>
                      <StatusBadge value={tx.device.mode} />
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  ),
              },
              {
                key: "source",
                header: isAr ? "مصدر الاستلام" : "Acquisition Method",
                render: (tx) => <StatusBadge value={tx.sourceKind} />,
              },
              {
                key: "status",
                header: tc("status"),
                render: (tx) => <StatusBadge value={tx.processingStatus} />,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard
          title={
            isAr
              ? "السجلات التي تتطلب مراجعة أو استكمال (بصمة ناقصة / بانتظار الوردية)"
              : "Records Requiring Review (Missing Punches / Awaiting Shift / Partial Coverage)"
          }
        >
          <DataTable
            data={reviewRows}
            columns={dailyColumns}
            rowKey={(r) => r.id}
            emptyTitle={
              isAr
                ? "لا توجد سجلات معلقة تتطلب مراجعة في هذه الفترة"
                : "No attendance records require review in this period"
            }
          />
        </DataCard>
      )}

      {/* §20 Inline Authorized Attendance Correction Modal */}
      <Modal
        open={Boolean(correctionModal)}
        onClose={() => setCorrectionModal(null)}
        title={
          isAr
            ? "تصحيح سجل الحضور مباشرة (مع سجل تدقيق وإعادة احتساب فورية)"
            : "Authorized Attendance Correction (Audited & Auto-Recalculated)"
        }
        loading={submittingCorrection}
        onSubmit={submitInlineCorrection}
      >
        {correctionModal && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <div className="font-semibold text-slate-900">
                {correctionModal.employeeLabel}
              </div>
              <div className="font-mono text-slate-600">
                {isAr ? "يوم العمل: " : "Business Date: "}
                {correctionModal.businessDate}
              </div>
            </div>

            <FormField
              label={isAr ? "نوع التصحيح" : "Correction Type"}
              required
            >
              <Select
                value={correctionModal.kind}
                onChange={(e) =>
                  setCorrectionModal({
                    ...correctionModal,
                    kind: e.target.value as
                      | "MANUAL_CHECK_OUT"
                      | "MANUAL_CHECK_IN"
                      | "MANUAL_SESSION"
                      | "APPROVED_OVERTIME",
                  })
                }
              >
                <option value="MANUAL_CHECK_OUT">
                  {isAr
                    ? "إضافة بصمة انصراف ناقصة"
                    : "Add Missing Check-Out"}
                </option>
                <option value="MANUAL_CHECK_IN">
                  {isAr ? "إضافة بصمة حضور ناقصة" : "Add Missing Check-In"}
                </option>
                <option value="MANUAL_SESSION">
                  {isAr
                    ? "إضافة جلسة عمل كاملة (دخول وخروج — يدعم عبور منتصف الليل)"
                    : "Add Complete Work Session (Check-In & Check-Out)"}
                </option>
                <option value="APPROVED_OVERTIME">
                  {isAr ? "اعتماد ساعات إضافية" : "Approve Overtime Hours"}
                </option>
              </Select>
            </FormField>

            {(correctionModal.kind === "MANUAL_CHECK_IN" ||
              correctionModal.kind === "MANUAL_SESSION") && (
              <div className="grid grid-cols-2 gap-3">
                <FormField
                  label={isAr ? "تاريخ الدخول" : "Check-In Date"}
                  required
                >
                  <Input
                    type="date"
                    required
                    value={correctionModal.checkInDate}
                    onChange={(e) =>
                      setCorrectionModal({
                        ...correctionModal,
                        checkInDate: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField
                  label={isAr ? "وقت الدخول" : "Check-In Time"}
                  required
                >
                  <Input
                    type="time"
                    required
                    value={correctionModal.checkInTime}
                    onChange={(e) =>
                      setCorrectionModal({
                        ...correctionModal,
                        checkInTime: e.target.value,
                      })
                    }
                  />
                </FormField>
              </div>
            )}

            {(correctionModal.kind === "MANUAL_CHECK_OUT" ||
              correctionModal.kind === "MANUAL_SESSION") && (
              <div className="grid grid-cols-2 gap-3">
                <FormField
                  label={
                    isAr
                      ? "تاريخ الخروج (اختر اليوم التالي للوردية الليلية)"
                      : "Check-Out Date (select next day if cross-midnight)"
                  }
                  required
                >
                  <Input
                    type="date"
                    required
                    value={correctionModal.checkOutDate}
                    onChange={(e) =>
                      setCorrectionModal({
                        ...correctionModal,
                        checkOutDate: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField
                  label={isAr ? "وقت الخروج" : "Check-Out Time"}
                  required
                >
                  <Input
                    type="time"
                    required
                    value={correctionModal.checkOutTime}
                    onChange={(e) =>
                      setCorrectionModal({
                        ...correctionModal,
                        checkOutTime: e.target.value,
                      })
                    }
                  />
                </FormField>
              </div>
            )}

            {correctionModal.kind === "APPROVED_OVERTIME" && (
              <FormField
                label={isAr ? "عدد الساعات الإضافية المعتمدة" : "Approved Overtime Hours"}
                required
              >
                <Input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  required
                  value={correctionModal.overtimeHours}
                  onChange={(e) =>
                    setCorrectionModal({
                      ...correctionModal,
                      overtimeHours: e.target.value,
                    })
                  }
                />
              </FormField>
            )}

            <FormField
              label={isAr ? "سبب التصحيح الموثق" : "Audited Reason"}
              required
            >
              <Input
                required
                placeholder={
                  isAr
                    ? "مثال: نسيان بصمة الانصراف بعد انتهاء النوبتجية..."
                    : "e.g. Missed exit terminal scan after night duty..."
                }
                value={correctionModal.reason}
                onChange={(e) =>
                  setCorrectionModal({
                    ...correctionModal,
                    reason: e.target.value,
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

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
              {(explainRow.sources ?? []).map((src) => (
                <StatusBadge key={src} value={src} />
              ))}
            </div>

            {typeof explainRow.explanation?.postShiftSeconds === "number" &&
              explainRow.explanation.postShiftSeconds > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950 font-medium">
                  {isAr ? "عمل ما بعد انتهاء الوردية: " : "Post-Shift Work: "}
                  <span className="font-mono font-bold">
                    {formatSecondsHm(explainRow.explanation.postShiftSeconds)}
                  </span>
                </div>
              )}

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
