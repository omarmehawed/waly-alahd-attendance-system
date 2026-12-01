"use client";

import { useCallback, useEffect, useState } from "react";
import { useLocale } from "next-intl";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Fingerprint,
  Clock,
  Calendar,
  Archive,
  Plus,
  RefreshCw,
  Printer,
} from "lucide-react";
import {
  DataCard,
  Button,
  StatusBadge,
  Input,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";

interface EmployeeCompleteAttendanceHubProps {
  employeeId: string;
  organizationId: string;
  initialMonth?: string;
  initialDateFrom?: string;
  initialDateTo?: string;
  initialSubTab?: "timesheet" | "archive" | "biometric" | "sessions" | "schedule";
}

function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fmtStamp(iso: string | null, isAr: boolean): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(isAr ? "ar-EG" : "en-GB", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m! - 1) + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function EmployeeCompleteAttendanceHub({
  employeeId,
  organizationId,
  initialMonth,
  initialDateFrom,
  initialDateTo,
  initialSubTab = "timesheet",
}: EmployeeCompleteAttendanceHubProps) {
  const locale = useLocale();
  const isAr = locale === "ar";
  const { toast } = useToast();

  const currentMonthDefault = new Date().toISOString().slice(0, 7);
  const [subTab, setSubTab] = useState<
    "timesheet" | "archive" | "biometric" | "sessions" | "schedule"
  >(initialSubTab);

  const [month, setMonth] = useState(initialMonth || currentMonthDefault);
  const [useCustomRange, setUseCustomRange] = useState(
    Boolean(initialDateFrom && initialDateTo),
  );
  const [customFrom, setCustomFrom] = useState(initialDateFrom || `${currentMonthDefault}-01`);
  const [customTo, setCustomTo] = useState(initialDateTo || `${currentMonthDefault}-28`);

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [deviceFilter, setDeviceFilter] = useState("");
  const [directionFilter, setDirectionFilter] = useState("ALL");
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [attData, setAttData] = useState<Record<string, unknown> | null>(null);
  const [archiveMonths, setArchiveMonths] = useState<Array<Record<string, unknown>>>([]);
  const [bioData, setBioData] = useState<Record<string, unknown> | null>(null);
  const [sessionsData, setSessionsData] = useState<Record<string, unknown> | null>(null);
  const [scheduleData, setScheduleData] = useState<Record<string, unknown> | null>(null);

  // Direct Correction Modal (even for dates without an existing attendance result!)
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrDate, setCorrDate] = useState(new Date().toISOString().slice(0, 10));
  const [corrKind, setCorrKind] = useState<"MANUAL_CHECK_IN" | "MANUAL_CHECK_OUT" | "OVERRIDE_STATUS">("MANUAL_CHECK_OUT");
  const [corrTime, setCorrTime] = useState(`${new Date().toISOString().slice(0, 10)}T16:00`);
  const [corrStatus, setCorrStatus] = useState("PRESENT");
  const [corrReason, setCorrReason] = useState("");
  const [corrBusy, setCorrBusy] = useState(false);

  const activeRange = (() => {
    if (useCustomRange) return { from: customFrom, to: customTo };
    const [yStr, mStr] = month.split("-");
    const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
    return {
      from: `${yStr}-${mStr}-01`,
      to: `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`,
    };
  })();

  const loadSection = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        section:
          subTab === "timesheet"
            ? "attendance"
            : subTab === "archive"
              ? "archive"
              : subTab === "biometric"
                ? "biometric"
                : subTab === "sessions"
                  ? "sessions"
                  : "schedule",
        page: String(page),
        pageSize: "31",
      });
      if (useCustomRange) {
        qs.set("dateFrom", customFrom);
        qs.set("dateTo", customTo);
      } else {
        qs.set("month", month);
      }
      if (subTab === "timesheet") {
        if (statusFilter !== "ALL") qs.set("statusFilter", statusFilter);
        if (sourceFilter !== "ALL") qs.set("sourceFilter", sourceFilter);
        if (search.trim()) qs.set("search", search.trim());
      } else if (subTab === "biometric") {
        if (deviceFilter) qs.set("deviceId", deviceFilter);
        if (directionFilter !== "ALL") qs.set("direction", directionFilter);
        if (sourceFilter !== "ALL") qs.set("sourceFilter", sourceFilter);
        if (duplicatesOnly) qs.set("duplicatesOnly", "true");
      }

      const res = await fetch(`/api/v1/employees/${employeeId}/history?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load history");
      if (subTab === "timesheet") setAttData(json.data);
      else if (subTab === "archive") setArchiveMonths(json.data.months ?? []);
      else if (subTab === "biometric") setBioData(json.data);
      else if (subTab === "sessions") setSessionsData(json.data);
      else setScheduleData(json.data);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Error loading employee history");
    } finally {
      setLoading(false);
    }
  }, [
    employeeId,
    subTab,
    month,
    useCustomRange,
    customFrom,
    customTo,
    statusFilter,
    sourceFilter,
    search,
    page,
    deviceFilter,
    directionFilter,
    duplicatesOnly,
    toast,
  ]);

  useEffect(() => {
    void loadSection();
  }, [loadSection]);

  async function handleDirectCorrection() {
    if (corrReason.trim().length < 3) return;
    setCorrBusy(true);
    try {
      const proposedValue =
        corrKind === "OVERRIDE_STATUS"
          ? { attendanceStatus: corrStatus }
          : { occurredAtUtc: new Date(corrTime).toISOString() };
      const res = await fetch("/api/v1/exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "DIRECT_CORRECTION",
          data: {
            organizationId,
            employeeId,
            businessDate: corrDate,
            kind: corrKind,
            proposedValue,
            reason: corrReason.trim(),
            resolveOpenExceptionsForDay: true,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Correction failed");
      toast(
        "success",
        isAr
          ? "تم تسجيل التصحيح وإعادة احتساب حضور الموظف تلقائياً"
          : "Attendance correction applied and recalculated automatically",
      );
      setCorrOpen(false);
      setCorrReason("");
      await loadSection();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Correction failed");
    } finally {
      setCorrBusy(false);
    }
  }

  const exportUrl = (kind: "schedule" | "statement" | "biometric" | "sessions", format: "pdf" | "xlsx" | "csv" | "html") =>
    `/api/v1/employees/${employeeId}/export?kind=${kind}&format=${format}&dateFrom=${activeRange.from}&dateTo=${activeRange.to}&locale=${locale}`;

  const summary = (attData?.summary ?? null) as Record<string, number | string> | null;
  const rows = ((attData?.rows ?? []) as Array<Record<string, unknown>>);

  return (
    <div className="space-y-4">
      {/* Persistent Month / Year / Custom Date Range Navigator & Direct Exports Toolbar */}
      <DataCard
        title={isAr ? "سجل الحضور التاريخي الكامل والتقارير الفردية" : "Complete Historical Attendance, Biometrics & Exports"}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              onClick={() => {
                setCorrDate(activeRange.from);
                setCorrTime(`${activeRange.from}T16:00`);
                setCorrOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5 me-1" />
              {isAr ? "تصحيح / حركة يدوية" : "Direct Correction"}
            </Button>
            <a href={exportUrl("statement", "xlsx")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <Download className="w-3.5 h-3.5 me-1" />
                {isAr ? "كشف الحضور XLSX" : "Statement XLSX"}
              </Button>
            </a>
            <a href={exportUrl("statement", "pdf")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <FileText className="w-3.5 h-3.5 me-1" />
                {isAr ? "كشف الحضور PDF" : "Statement PDF"}
              </Button>
            </a>
            <a href={exportUrl("schedule", "pdf")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <Calendar className="w-3.5 h-3.5 me-1" />
                {isAr ? "جدول الورديات PDF" : "Schedule PDF"}
              </Button>
            </a>
            <a href={exportUrl("schedule", "html")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="ghost">
                <Printer className="w-3.5 h-3.5" />
              </Button>
            </a>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Month / Year / Custom Range Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {!useCustomRange ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setMonth((m) => shiftMonth(m, -1));
                    setPage(1);
                  }}
                >
                  {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                </Button>
                <select
                  className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white font-mono"
                  value={month.slice(0, 4)}
                  onChange={(e) => {
                    setMonth(`${e.target.value}-${month.slice(5, 7)}`);
                    setPage(1);
                  }}
                >
                  {["2022", "2023", "2024", "2025", "2026", "2027"].map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
                <Input
                  type="month"
                  className="w-40"
                  value={month}
                  onChange={(e) => {
                    if (e.target.value) {
                      setMonth(e.target.value);
                      setPage(1);
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setMonth((m) => shiftMonth(m, 1));
                    setPage(1);
                  }}
                >
                  {isAr ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setMonth(currentMonthDefault);
                    setPage(1);
                  }}
                >
                  {isAr ? "الشهر الحالي" : "Current Month"}
                </Button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value);
                    setPage(1);
                  }}
                />
                <span className="text-xs text-slate-400">→</span>
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value);
                    setPage(1);
                  }}
                />
              </div>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setUseCustomRange((v) => !v)}
            >
              {useCustomRange
                ? isAr ? "العودة لاختيار الشهر" : "Switch to Month"
                : isAr ? "نطاق تاريخ مخصص" : "Custom Date Range"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void loadSection()}>
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
          </div>

          {/* Sub-section Switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["timesheet", isAr ? "كشف الحضور التفصيلي" : "Detailed Timesheet", FileText],
                ["archive", isAr ? "الأرشيف الشهري التاريخي" : "Monthly Archive", Archive],
                ["biometric", isAr ? "سجل البصمات الخام" : "Biometric History", Fingerprint],
                ["sessions", isAr ? "جلسات العمل" : "Work Sessions", Clock],
                ["schedule", isAr ? "جدول الورديات" : "Schedule", Calendar],
              ] as const
            ).map(([key, label, Icon]) => (
              <Button
                key={key}
                size="sm"
                variant={subTab === key ? "primary" : "secondary"}
                onClick={() => {
                  setSubTab(key);
                  setPage(1);
                }}
              >
                <Icon className="w-3.5 h-3.5 me-1" />
                {label}
              </Button>
            ))}
          </div>
        </div>
      </DataCard>

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : subTab === "timesheet" ? (
        <div className="space-y-4">
          {/* Clickable Employee Monthly Attendance Dashboard KPIs (§05) */}
          {summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {[
                {
                  key: "ALL",
                  label: isAr ? "أيام الحضور / المطلوب" : "Attendance / Req Days",
                  value: `${summary.attendanceDays} / ${summary.requiredWorkingDays}`,
                  sub: `${isAr ? "ورديات" : "Shifts"}: ${summary.scheduledShifts}`,
                },
                {
                  key: "ABSENT",
                  label: isAr ? "الغياب المؤكد" : "Confirmed Absence",
                  value: String(summary.confirmedAbsenceDays),
                  sub: `${isAr ? "إجازات" : "Leaves"}: ${summary.leaveDays} · ${isAr ? "راحة" : "Off"}: ${summary.offDays}`,
                },
                {
                  key: "LATE",
                  label: isAr ? "مرات ودقائق التأخير" : "Late Arrivals",
                  value: String(summary.lateArrivalCount),
                  sub: `${summary.totalLateMinutes} ${isAr ? "دقيقة" : "min"}`,
                },
                {
                  key: "MISSING_OUT",
                  label: isAr ? "نقص بصمة خروج / دخول" : "Missing OUT / IN",
                  value: `${summary.missingCheckOutCount} / ${summary.missingCheckInCount}`,
                  sub: `${isAr ? "انصراف مبكر" : "Early"}: ${summary.earlyDepartureCount}`,
                },
                {
                  key: "PENDING_DATA",
                  label: isAr ? "بانتظار بيانات / وردية" : "Pending / Awaiting Shift",
                  value: `${summary.pendingDataDays} / ${summary.awaitingShiftDays}`,
                  sub: `${isAr ? "تسويات معلقة" : "Pending Adj"}: ${summary.pendingCorrections}`,
                },
                {
                  key: "MANUAL_ADJUSTED",
                  label: isAr ? "الساعات الفعلية / المطلوبة" : "Actual / Required Hrs",
                  value: `${fmtHm(Number(summary.actualSeconds ?? 0))} / ${fmtHm(Number(summary.requiredSeconds ?? 0))}`,
                  sub: `${isAr ? "إضافي معتمد" : "Appr OT"}: ${fmtHm(Number(summary.approvedOvertimeSeconds ?? 0))}`,
                },
              ].map((card) => (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter((cur) => (cur === card.key ? "ALL" : card.key));
                    setPage(1);
                  }}
                  className={`text-start rounded-xl border p-3 transition-all ${
                    statusFilter === card.key
                      ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500"
                      : "border-slate-200 bg-white hover:border-emerald-300"
                  }`}
                >
                  <div className="text-[11px] text-slate-500">{card.label}</div>
                  <div className="text-lg font-bold text-slate-900 mt-0.5 font-mono">{card.value}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{card.sub}</div>
                </button>
              ))}
            </div>
          )}

          {/* Filters & Detailed Timesheet Table (§06) */}
          <DataCard
            title={`${isAr ? "كشف الحضور اليومي" : "Detailed Timesheet"} (${activeRange.from} → ${activeRange.to})`}
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={isAr ? "بحث بالتاريخ أو الوردية أو الحالة..." : "Search date, shift, or status..."}
              />
              <select
                className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">{isAr ? "كل الحالات" : "All Statuses"}</option>
                <option value="PRESENT">{isAr ? "حاضر" : "Present"}</option>
                <option value="ABSENT">{isAr ? "غياب مؤكد" : "Confirmed Absence"}</option>
                <option value="LATE">{isAr ? "تأخير" : "Late Arrival"}</option>
                <option value="EARLY">{isAr ? "انصراف مبكر" : "Early Departure"}</option>
                <option value="MISSING_IN">{isAr ? "نقص دخول" : "Missing Check-In"}</option>
                <option value="MISSING_OUT">{isAr ? "نقص خروج" : "Missing Check-Out"}</option>
                <option value="ON_LEAVE">{isAr ? "إجازة" : "Leave"}</option>
                <option value="OFF_DAY">{isAr ? "يوم راحة" : "Off Day"}</option>
                <option value="PENDING_DATA">{isAr ? "بانتظار البيانات" : "Pending Data"}</option>
                <option value="AWAITING_SHIFT">{isAr ? "بانتظار الوردية" : "Awaiting Shift"}</option>
                <option value="MANUAL_ADJUSTED">{isAr ? "معدّل يدوياً" : "Manual Adjustments"}</option>
                <option value="LEGACY">{isAr ? "سجل تاريخي مرحّل" : "Legacy Snapshots"}</option>
              </select>
              <select
                className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">{isAr ? "كل مصادر التسجيل" : "All Sources"}</option>
                <option value="MANUAL_FILE_IMPORT">{isAr ? "استيراد ملف USB" : "USB File Import"}</option>
                <option value="ZKBIO_TIME">ZKBio Time</option>
                <option value="MANUAL_CORRECTION">{isAr ? "تصحيح يدوي" : "Manual Correction"}</option>
                <option value="LEGACY_MIGRATION">{isAr ? "بيانات تاريخية" : "Legacy Migration"}</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="p-2 text-start">{isAr ? "التاريخ" : "Date"}</th>
                    <th className="p-2 text-start">{isAr ? "الوردية" : "Shift"}</th>
                    <th className="p-2 text-start">{isAr ? "أول دخول" : "First In"}</th>
                    <th className="p-2 text-start">{isAr ? "آخر خروج" : "Last Out"}</th>
                    <th className="p-2 text-start">{isAr ? "الفعلي / المطلوب" : "Actual / Req"}</th>
                    <th className="p-2 text-start">{isAr ? "تأخير / إضافي" : "Late / OT"}</th>
                    <th className="p-2 text-start">{isAr ? "الحالة" : "Status"}</th>
                    <th className="p-2 text-start">{isAr ? "المصدر" : "Source"}</th>
                    <th className="p-2 text-end">{isAr ? "إجراء" : "Action"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => (
                    <tr key={String(r.id)} className="hover:bg-slate-50">
                      <td className="p-2 font-mono font-medium text-slate-900">
                        {String(r.businessDate)}
                      </td>
                      <td className="p-2">
                        <div>{String(r.shiftCode ?? (r.effectiveDailyMode === "FLEXIBLE" ? (isAr ? "دوام مرن" : "Flexible") : "—"))}</div>
                        <div className="text-[10px] text-slate-400">
                          {r.effectiveDailyMode === "SCHEDULED_SHIFT"
                            ? isAr ? "مجدول بوردية" : "Scheduled Shift"
                            : r.effectiveDailyMode === "APPROVED_LEAVE"
                              ? isAr ? "إجازة معتمدة" : "Approved Leave"
                              : r.effectiveDailyMode === "DAY_OFF"
                                ? isAr ? "يوم راحة" : "Day Off"
                                : isAr ? "دوام مرن" : "Flexible"}
                        </div>
                      </td>
                      <td className="p-2 font-mono">{fmtStamp(r.actualFirstIn as string | null, isAr)}</td>
                      <td className="p-2 font-mono">{fmtStamp(r.actualLastOut as string | null, isAr)}</td>
                      <td className="p-2 font-mono">
                        <strong>{fmtHm(Number(r.workedSeconds ?? 0))}</strong>
                        {r.effectiveDailyMode === "SCHEDULED_SHIFT" ? (
                          <>
                            {" / "}
                            <span className="text-slate-400">{fmtHm(Number(r.requiredSeconds ?? 0))}</span>
                          </>
                        ) : (
                          <span className="ms-1 text-[10px] text-slate-400">
                            ({isAr ? "مرن" : "Flex"})
                          </span>
                        )}
                      </td>
                      <td className="p-2 font-mono">
                        {r.effectiveDailyMode === "FLEXIBLE" ? (
                          <span className="text-slate-400">{isAr ? "غير منطبق" : "N/A"}</span>
                        ) : (
                          <>
                            {Number(r.lateSeconds ?? 0) > 0 ? `${Math.round(Number(r.lateSeconds) / 60)}m` : "—"} /{" "}
                            {Number(r.approvedOvertimeSeconds ?? 0) > 0 ? fmtHm(Number(r.approvedOvertimeSeconds)) : "—"}
                          </>
                        )}
                      </td>
                      <td className="p-2">
                        {r.effectiveDailyMode === "FLEXIBLE" &&
                        Number(r.workedSeconds ?? 0) === 0 &&
                        r.attendanceStatus === "OFF_DAY" ? (
                          <span className="text-[11px] text-slate-500">
                            {isAr ? "لا توجد حركات مسجلة" : "No recorded transactions"}
                          </span>
                        ) : (
                          <StatusBadge value={String(r.attendanceStatus)} />
                        )}
                        {Boolean(r.hasManualAdjustments) && (
                          <span className="ms-1 text-[10px] text-blue-700 font-semibold">
                            ({isAr ? "معدّل" : "Adj"})
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-[11px] text-slate-500">
                        {r.origin === "LEGACY_SNAPSHOT"
                          ? isAr ? "أرشيف سابق" : "Legacy"
                          : ((r.sources as string[]) ?? []).join(", ") || "—"}
                      </td>
                      <td className="p-2 text-end">
                        {r.lockState !== "LOCKED" && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setCorrDate(String(r.businessDate));
                              setCorrTime(`${String(r.businessDate)}T16:00`);
                              setCorrOpen(true);
                            }}
                          >
                            {isAr ? "تصحيح" : "Correct"}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-slate-400">
                        {isAr ? "لا توجد سجلات حضور في هذه الفترة" : "No attendance records for this period"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {(() => {
              const pg = attData?.pagination as { page: number; totalPages: number; total: number } | undefined;
              if (!pg || pg.totalPages <= 1) return null;
              return (
                <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs">
                  <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    {isAr ? "السابق" : "Previous"}
                  </Button>
                  <span>{page} / {pg.totalPages} ({pg.total})</span>
                  <Button size="sm" variant="secondary" disabled={page >= pg.totalPages} onClick={() => setPage((p) => p + 1)}>
                    {isAr ? "التالي" : "Next"}
                  </Button>
                </div>
              );
            })()}
          </DataCard>
        </div>
      ) : subTab === "archive" ? (
        /* Monthly & Historical Attendance Archive (§07) */
        <DataCard
          title={isAr ? "الأرشيف الشهري والتاريخي الكامل للموظف" : "Monthly & Historical Attendance Archive"}
          subtitle={
            isAr
              ? "اضغط على أي شهر لفتح كشف الحضور التفصيلي الكامل لذلك الشهر"
              : "Click any month to open the complete detailed timesheet for that period"
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "الشهر" : "Month"}</th>
                  <th className="p-2 text-start">{isAr ? "أيام الحضور" : "Attendance Days"}</th>
                  <th className="p-2 text-start">{isAr ? "الغياب المؤكد" : "Absence Days"}</th>
                  <th className="p-2 text-start">{isAr ? "الساعات الفعلية / المجدولة" : "Actual / Scheduled"}</th>
                  <th className="p-2 text-start">{isAr ? "التأخير" : "Late (Count / Min)"}</th>
                  <th className="p-2 text-start">{isAr ? "الإضافي المعتمد" : "Approved OT"}</th>
                  <th className="p-2 text-start">{isAr ? "المصدر" : "Origin"}</th>
                  <th className="p-2 text-start">{isAr ? "الاعتماد" : "Approval"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {archiveMonths.map((m) => (
                  <tr
                    key={String(m.month)}
                    className="hover:bg-emerald-50/40 cursor-pointer"
                    onClick={() => {
                      setUseCustomRange(false);
                      setMonth(String(m.month));
                      setSubTab("timesheet");
                      setPage(1);
                    }}
                  >
                    <td className="p-2 font-mono font-bold text-emerald-700 underline">
                      {String(m.month)}
                    </td>
                    <td className="p-2">{String(m.attendanceDays)}</td>
                    <td className="p-2">{String(m.confirmedAbsenceDays)}</td>
                    <td className="p-2 font-mono">
                      {fmtHm(Number(m.actualSeconds ?? 0))} / {fmtHm(Number(m.scheduledSeconds ?? 0))}
                    </td>
                    <td className="p-2">
                      {String(m.lateCount)} ({String(m.lateMinutes)}m)
                    </td>
                    <td className="p-2 font-mono">{fmtHm(Number(m.approvedOvertimeSeconds ?? 0))}</td>
                    <td className="p-2">{String(m.origin)}</td>
                    <td className="p-2">
                      <StatusBadge value={String(m.approvalStatus)} />
                    </td>
                  </tr>
                ))}
                {archiveMonths.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-slate-400">
                      {isAr ? "لا توجد شهور تاريخية مسجلة" : "No historical months found"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </DataCard>
      ) : subTab === "biometric" ? (
        /* Employee Biometric History (§08) */
        <DataCard
          title={isAr ? "سجل حركات البصمة التاريخي" : "Employee Biometric Transaction History"}
          actions={
            <a href={exportUrl("biometric", "xlsx")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <Download className="w-3.5 h-3.5 me-1" />
                {isAr ? "تصدير XLSX" : "Export XLSX"}
              </Button>
            </a>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-3">
            <select
              className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
              value={deviceFilter}
              onChange={(e) => setDeviceFilter(e.target.value)}
            >
              <option value="">{isAr ? "كل الأجهزة" : "All Devices"}</option>
              {((bioData?.devices ?? []) as Array<{ id: string; code: string; name: string }>).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
            <select
              className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value)}
            >
              <option value="ALL">{isAr ? "كل الاتجاهات" : "All Directions"}</option>
              <option value="IN">{isAr ? "دخول (IN)" : "Check-In"}</option>
              <option value="OUT">{isAr ? "خروج (OUT)" : "Check-Out"}</option>
            </select>
            <select
              className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="ALL">{isAr ? "كل المصادر" : "All Sources"}</option>
              <option value="MANUAL_FILE_IMPORT">USB File Import</option>
              <option value="ZKBIO_TIME">ZKBio Time</option>
              <option value="ADMS_PUSH">ADMS (Historical)</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-700 px-2">
              <input
                type="checkbox"
                checked={duplicatesOnly}
                onChange={(e) => setDuplicatesOnly(e.target.checked)}
              />
              {isAr ? "التكرارات فقط" : "Duplicates only"}
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "الوقت الأصلي" : "Original Time"}</th>
                  <th className="p-2 text-start">{isAr ? "الجهاز" : "Device"}</th>
                  <th className="p-2 text-start">{isAr ? "PIN" : "PIN"}</th>
                  <th className="p-2 text-start">{isAr ? "الاتجاه" : "Direction"}</th>
                  <th className="p-2 text-start">{isAr ? "المصدر" : "Source"}</th>
                  <th className="p-2 text-start">{isAr ? "التفسير" : "Interpretation"}</th>
                  <th className="p-2 text-start">{isAr ? "التكرار" : "Duplicate"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {((bioData?.items ?? []) as Array<Record<string, unknown>>).map((b) => (
                  <tr key={String(b.id)}>
                    <td className="p-2 font-mono">{String(b.originalTimestamp)}</td>
                    <td className="p-2">{String(b.deviceCode ?? "—")}</td>
                    <td className="p-2 font-mono">{String(b.devicePin)}</td>
                    <td className="p-2">
                      <StatusBadge value={String(b.direction)} />
                    </td>
                    <td className="p-2">{String(b.sourceKind)}</td>
                    <td className="p-2">{String(b.interpretationStatus)}</td>
                    <td className="p-2">{String(b.duplicateStatus ?? "—")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      ) : subTab === "sessions" ? (
        /* Employee Work Sessions */
        <DataCard
          title={isAr ? "جلسات العمل المحسوبة" : "Calculated Work Sessions"}
          actions={
            <a href={exportUrl("sessions", "xlsx")} target="_blank" rel="noreferrer">
              <Button size="sm" variant="secondary">
                <Download className="w-3.5 h-3.5 me-1" />
                {isAr ? "تصدير XLSX" : "Export XLSX"}
              </Button>
            </a>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "يوم العمل" : "Business Date"}</th>
                  <th className="p-2 text-start">{isAr ? "الدخول" : "Start"}</th>
                  <th className="p-2 text-start">{isAr ? "الخروج" : "End"}</th>
                  <th className="p-2 text-start">{isAr ? "المدة" : "Duration"}</th>
                  <th className="p-2 text-start">{isAr ? "الحالة" : "Status"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {((sessionsData?.items ?? []) as Array<Record<string, unknown>>).map((s) => (
                  <tr key={String(s.id)}>
                    <td className="p-2 font-mono font-medium">{String(s.businessDate)}</td>
                    <td className="p-2 font-mono">{fmtStamp(s.startAt as string | null, isAr)}</td>
                    <td className="p-2 font-mono">{fmtStamp(s.endAt as string | null, isAr)}</td>
                    <td className="p-2 font-mono font-bold">{fmtHm(Number(s.durationSeconds ?? 0))}</td>
                    <td className="p-2"><StatusBadge value={String(s.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      ) : (
        /* Employee Schedule Tab + PDF/XLSX/CSV Export (§12) */
        <DataCard
          title={isAr ? "جدول الورديات والإجازات للفترة المختارة" : "Employee Shift Schedule"}
          actions={
            <div className="flex items-center gap-1.5">
              <a href={exportUrl("schedule", "pdf")} target="_blank" rel="noreferrer">
                <Button size="sm">PDF</Button>
              </a>
              <a href={exportUrl("schedule", "xlsx")} target="_blank" rel="noreferrer">
                <Button size="sm" variant="secondary">XLSX</Button>
              </a>
              <a href={exportUrl("schedule", "csv")} target="_blank" rel="noreferrer">
                <Button size="sm" variant="secondary">CSV</Button>
              </a>
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="p-2 text-start">{isAr ? "النوع" : "Cell Type"}</th>
                  <th className="p-2 text-start">{isAr ? "الوردية" : "Shift"}</th>
                  <th className="p-2 text-start">{isAr ? "البداية" : "Start"}</th>
                  <th className="p-2 text-start">{isAr ? "النهاية" : "End"}</th>
                  <th className="p-2 text-start">{isAr ? "الحالة" : "Status"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {((scheduleData?.assignments ?? []) as Array<Record<string, unknown>>).map((a) => (
                  <tr key={String(a.id)}>
                    <td className="p-2 font-mono">{String(a.businessDate)}</td>
                    <td className="p-2">{String(a.cellType)}</td>
                    <td className="p-2 font-medium">{String(a.shiftCode ?? "—")}</td>
                    <td className="p-2 font-mono">{fmtStamp(a.startAt as string | null, isAr)}</td>
                    <td className="p-2 font-mono">{fmtStamp(a.endAt as string | null, isAr)}</td>
                    <td className="p-2"><StatusBadge value={String(a.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      )}

      {/* Direct Authorized Correction Modal (§09) */}
      <Modal
        open={corrOpen}
        onClose={() => setCorrOpen(false)}
        title={isAr ? "تسجيل تصحيح أو حركة حضور يدوية مباشرة" : "Direct Attendance Correction"}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "نوع التصحيح" : "Correction Type"}
            </label>
            <select
              className="w-full h-9 rounded-lg border border-slate-300 px-2 bg-white"
              value={corrKind}
              onChange={(e) => setCorrKind(e.target.value as typeof corrKind)}
            >
              <option value="MANUAL_CHECK_IN">{isAr ? "تسجيل دخول يدوي ناقص" : "Record Missing Check-In"}</option>
              <option value="MANUAL_CHECK_OUT">{isAr ? "تسجيل خروج يدوي ناقص" : "Record Missing Check-Out"}</option>
              <option value="OVERRIDE_STATUS">{isAr ? "تعديل حالة الحضور" : "Override Attendance Status"}</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "تاريخ يوم العمل" : "Business Date"}
            </label>
            <Input type="date" value={corrDate} onChange={(e) => setCorrDate(e.target.value)} />
          </div>
          {corrKind === "OVERRIDE_STATUS" ? (
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {isAr ? "الحالة الجديدة" : "New Status"}
              </label>
              <select
                className="w-full h-9 rounded-lg border border-slate-300 px-2 bg-white"
                value={corrStatus}
                onChange={(e) => setCorrStatus(e.target.value)}
              >
                <option value="PRESENT">PRESENT</option>
                <option value="ABSENT">ABSENT</option>
                <option value="ON_LEAVE">ON_LEAVE</option>
                <option value="OFF_DAY">OFF_DAY</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {isAr ? "التاريخ والوقت (يدعم ما بعد منتصف الليل)" : "Timestamp (supports overnight dates)"}
              </label>
              <Input type="datetime-local" value={corrTime} onChange={(e) => setCorrTime(e.target.value)} />
            </div>
          )}
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "سبب التصحيح (إلزامي)" : "Correction Reason (required)"}
            </label>
            <Input
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder={isAr ? "اكتب سبب التصحيح..." : "Enter correction reason..."}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button size="sm" variant="secondary" onClick={() => setCorrOpen(false)}>
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              size="sm"
              loading={corrBusy}
              disabled={corrReason.trim().length < 3}
              onClick={() => void handleDirectCorrection()}
            >
              {isAr ? "تطبيق وإعادة الاحتساب" : "Apply & Recalculate"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
