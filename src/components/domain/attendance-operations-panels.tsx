"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import {
  DataCard,
  Button,
  StatusBadge,
  Input,
  Skeleton,
} from "@/components/ui/enterprise";
import { useToast } from "@/components/ui/toast";

function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function DepartmentAttendancePanel() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const { toast } = useToast();

  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        view: "departments",
        date,
        ...(branchId ? { branchId } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await fetch(`/api/v1/attendance/operations?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load");
      setData(json.data);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Error loading departments");
    } finally {
      setLoading(false);
    }
  }, [date, branchId, departmentId, search, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const depts = (data?.departments ?? []) as Array<Record<string, unknown>>;
  const catDepts = (data?.catalogDepartments ?? []) as Array<{ id: string; nameEn: string; nameAr: string }>;
  const catBranches = (data?.catalogBranches ?? []) as Array<{ id: string; nameEn: string; nameAr: string }>;

  return (
    <div className="space-y-4">
      <DataCard
        title={isAr ? "حضور الأقسام حسب التاريخ" : "Department Attendance View"}
        actions={
          <a
            href={`/api/v1/attendance/operations?view=departments&date=${date}&export=xlsx${branchId ? `&branchId=${branchId}` : ""}${departmentId ? `&departmentId=${departmentId}` : ""}`}
            target="_blank"
            rel="noreferrer"
          >
            <Button size="sm" variant="secondary">
              <Download className="w-3.5 h-3.5 me-1" />
              {isAr ? "تصدير حضور الأقسام XLSX" : "Export Department XLSX"}
            </Button>
          </a>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-4">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <select
            className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
          >
            <option value="">{isAr ? "كل الفروع" : "All Branches"}</option>
            {catBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {isAr ? b.nameAr : b.nameEn}
              </option>
            ))}
          </select>
          <select
            className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
          >
            <option value="">{isAr ? "كل الأقسام" : "All Departments"}</option>
            {catDepts.map((d) => (
              <option key={d.id} value={d.id}>
                {isAr ? d.nameAr : d.nameEn}
              </option>
            ))}
          </select>
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isAr ? "بحث باسم الموظف أو الكود..." : "Search employee name or code..."}
          />
        </div>

        {loading ? (
          <Skeleton className="h-48 w-full" />
        ) : (
          <div className="space-y-3">
            {depts.map((d) => {
              const id = String(d.departmentId);
              const isOpen = Boolean(expanded[id]);
              const emps = (d.employees ?? []) as Array<Record<string, unknown>>;
              return (
                <div key={id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))}
                    className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50 text-start"
                  >
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-emerald-700" />
                      <span className="font-semibold text-sm text-slate-900">
                        {isAr ? String(d.departmentNameAr) : String(d.departmentNameEn)}
                      </span>
                      <span className="text-xs text-slate-500">({emps.length})</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">
                        {isAr ? "حضور" : "Present"}: {String(d.recordedAttendance)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-red-50 text-red-800">
                        {isAr ? "غياب مؤكد" : "Absent"}: {String(d.confirmedAbsence)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                        {isAr ? "تأخير" : "Late"}: {String(d.lateArrivals)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {isAr ? "بانتظار البيانات" : "Pending Data"}: {String(d.pendingData)}
                      </span>
                      {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-200 overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-slate-50 text-slate-500 border-b border-slate-100">
                            <th className="p-2 text-start">{isAr ? "الموظف" : "Employee"}</th>
                            <th className="p-2 text-start">{isAr ? "نمط الدوام" : "Work Mode"}</th>
                            <th className="p-2 text-start">{isAr ? "الوردية" : "Shift"}</th>
                            <th className="p-2 text-start">{isAr ? "الدخول / الخروج" : "In / Out"}</th>
                            <th className="p-2 text-start">{isAr ? "المدة" : "Duration"}</th>
                            <th className="p-2 text-start">{isAr ? "الحالة" : "Status"}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {emps.map((emp) => (
                            <tr key={String(emp.employeeId)} className="hover:bg-slate-50">
                              <td className="p-2">
                                <Link
                                  href={`/employees/${String(emp.employeeId)}?tab=daily&dateFrom=${date}&dateTo=${date}`}
                                  className="font-medium text-emerald-700 hover:underline"
                                >
                                  {isAr && emp.fullNameAr ? String(emp.fullNameAr) : String(emp.fullName)}
                                </Link>
                                <span className="ms-1.5 text-[11px] text-slate-400">
                                  ({String(emp.employeeCode)})
                                </span>
                              </td>
                              <td className="p-2">{String(emp.workMode)}</td>
                              <td className="p-2">{String(emp.shiftCode ?? "—")}</td>
                              <td className="p-2 font-mono">
                                {emp.actualFirstIn ? String(emp.actualFirstIn).slice(11, 16) : "—"} →{" "}
                                {emp.actualLastOut ? String(emp.actualLastOut).slice(11, 16) : "—"}
                              </td>
                              <td className="p-2 font-mono">{fmtHm(Number(emp.workedSeconds ?? 0))}</td>
                              <td className="p-2">
                                <StatusBadge value={String(emp.attendanceStatus)} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
            {depts.length === 0 && (
              <p className="text-xs text-slate-400 text-center py-6">
                {isAr ? "لا توجد بيانات للأقسام في هذا التاريخ" : "No department data for selected date"}
              </p>
            )}
          </div>
        )}
      </DataCard>
    </div>
  );
}

export function MonthlyEmployeeSummaryPanel() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const { toast } = useToast();

  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [workMode, setWorkMode] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        view: "monthly_summary",
        month,
        page: String(page),
        pageSize: "25",
        ...(branchId ? { branchId } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(workMode !== "ALL" ? { workMode } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await fetch(`/api/v1/attendance/operations?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load monthly summary");
      setData(json.data);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Error loading summary");
    } finally {
      setLoading(false);
    }
  }, [month, branchId, departmentId, workMode, search, page, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = (data?.rows ?? []) as Array<Record<string, unknown>>;
  const totals = (data?.totals ?? null) as Record<string, number> | null;
  const pagination = (data?.pagination ?? { page: 1, totalPages: 1, total: 0 }) as {
    page: number;
    totalPages: number;
    total: number;
  };
  const catDepts = (data?.catalogDepartments ?? []) as Array<{ id: string; nameEn: string; nameAr: string }>;

  const exportQs = new URLSearchParams({
    view: "monthly_summary",
    month,
    export: "xlsx",
    ...(branchId ? { branchId } : {}),
    ...(departmentId ? { departmentId } : {}),
    ...(workMode !== "ALL" ? { workMode } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  });

  return (
    <DataCard
      title={isAr ? "الملخص الشهري لجميع الموظفين" : "All-Employee Monthly Attendance Summary"}
      subtitle={
        totals
          ? isAr
            ? `${totals.employees ?? 0} موظف · إجمالي ساعات العمل: ${fmtHm(totals.actualSeconds ?? 0)} / المطلوب: ${fmtHm(totals.requiredSeconds ?? 0)}`
            : `${totals.employees ?? 0} employees · Total Worked: ${fmtHm(totals.actualSeconds ?? 0)} / Required: ${fmtHm(totals.requiredSeconds ?? 0)}`
          : undefined
      }
      actions={
        <a href={`/api/v1/attendance/operations?${exportQs.toString()}`} target="_blank" rel="noreferrer">
          <Button size="sm" variant="secondary">
            <Download className="w-3.5 h-3.5 me-1" />
            {isAr ? "تصدير Excel كامل" : "Export Complete XLSX"}
          </Button>
        </a>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-4">
        <Input
          type="month"
          value={month}
          onChange={(e) => {
            if (e.target.value) {
              setMonth(e.target.value);
              setPage(1);
            }
          }}
        />
        <select
          className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
          value={departmentId}
          onChange={(e) => {
            setDepartmentId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{isAr ? "كل الأقسام" : "All Departments"}</option>
          {catDepts.map((d) => (
            <option key={d.id} value={d.id}>
              {isAr ? d.nameAr : d.nameEn}
            </option>
          ))}
        </select>
        <select
          className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
          value={workMode}
          onChange={(e) => {
            setWorkMode(e.target.value);
            setPage(1);
          }}
        >
          <option value="ALL">{isAr ? "كل أنماط الدوام" : "All Work Modes"}</option>
          <option value="FIXED_HOURS">{isAr ? "ساعات عمل ثابتة" : "Fixed Hours"}</option>
          <option value="SCHEDULED_ROSTER">{isAr ? "جدول ورديات" : "Scheduled Shifts"}</option>
          <option value="FLEXIBLE">{isAr ? "دوام مرن" : "Flexible"}</option>
          <option value="OPEN">{isAr ? "مفتوح" : "Open"}</option>
        </select>
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={isAr ? "بحث بالاسم أو الكود..." : "Search name or code..."}
        />
      </div>

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "الموظف" : "Employee"}</th>
                  <th className="p-2 text-start">{isAr ? "القسم" : "Department"}</th>
                  <th className="p-2 text-start">{isAr ? "أيام الحضور" : "Present"}</th>
                  <th className="p-2 text-start">{isAr ? "غياب مؤكد" : "Absent"}</th>
                  <th className="p-2 text-start">{isAr ? "إجازات" : "Leave"}</th>
                  <th className="p-2 text-start">{isAr ? "تأخير (د)" : "Late"}</th>
                  <th className="p-2 text-start">{isAr ? "نقص بصمات" : "Missing"}</th>
                  <th className="p-2 text-start">{isAr ? "الفعلي / المطلوب" : "Actual / Req"}</th>
                  <th className="p-2 text-start">{isAr ? "إضافي معتمد" : "Appr OT"}</th>
                  <th className="p-2 text-start">{isAr ? "الحالة" : "State"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={String(r.employeeId)} className="hover:bg-slate-50">
                    <td className="p-2">
                      <Link
                        href={`/employees/${String(r.employeeId)}?tab=daily&month=${month}`}
                        className="font-medium text-emerald-700 hover:underline"
                      >
                        {isAr && r.fullNameAr ? String(r.fullNameAr) : String(r.fullName)}
                      </Link>
                      <div className="text-[11px] text-slate-400 font-mono">{String(r.employeeCode)}</div>
                    </td>
                    <td className="p-2">{isAr ? String(r.departmentNameAr) : String(r.departmentNameEn)}</td>
                    <td className="p-2 font-mono">{String(r.attendanceDays)}</td>
                    <td className="p-2 font-mono text-red-700">{String(r.confirmedAbsenceDays)}</td>
                    <td className="p-2 font-mono">{String(r.leaveDays)}</td>
                    <td className="p-2 font-mono">
                      {String(r.lateArrivalCount)} ({String(r.totalLateMinutes)}m)
                    </td>
                    <td className="p-2 font-mono">{String(r.missingPunches)}</td>
                    <td className="p-2 font-mono">
                      <strong>{fmtHm(Number(r.actualSeconds ?? 0))}</strong> / {fmtHm(Number(r.requiredSeconds ?? 0))}
                    </td>
                    <td className="p-2 font-mono">{fmtHm(Number(r.approvedOvertimeSeconds ?? 0))}</td>
                    <td className="p-2">
                      <StatusBadge
                        value={r.noDataReceived ? "PENDING_DATA" : String(r.approvalStatus)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {isAr ? "السابق" : "Prev"}
              </Button>
              <span>{page} / {pagination.totalPages} ({pagination.total})</span>
              <Button size="sm" variant="secondary" disabled={page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                {isAr ? "التالي" : "Next"}
              </Button>
            </div>
          )}
        </>
      )}
    </DataCard>
  );
}

export function ExcelCorrectionsPanel({ organizationId }: { organizationId: string }) {
  const locale = useLocale();
  const isAr = locale === "ar";
  const { toast } = useToast();

  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [proposals, setProposals] = useState<Array<Record<string, unknown>>>([]);
  const [selectedIdx, setSelectedIdx] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);

  async function handleUploadWorkbook(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const s = String(reader.result ?? "");
          resolve(s.includes(",") ? s.split(",")[1]! : s);
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const res = await fetch("/api/v1/attendance/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "PREVIEW_EXCEL_CORRECTIONS", contentBase64: b64 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to parse workbook");
      const list = (json.data.proposals ?? []) as Array<Record<string, unknown>>;
      setProposals(list);
      const initSel: Record<number, boolean> = {};
      list.forEach((p, idx) => {
        initSel[idx] = !p.lockedConflict && !p.staleConflict;
      });
      setSelectedIdx(initSel);
      toast(
        "success",
        isAr
          ? `تم اكتشاف ${list.length} تصحيح مقترح للمراجعة قبل التطبيق`
          : `Detected ${list.length} proposed correction(s) ready for review`,
      );
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleApplySelected() {
    const items = proposals
      .filter((_, idx) => selectedIdx[idx])
      .map((p) => ({
        employeeId: String(p.employeeId),
        businessDate: String(p.businessDate),
        kind: String(p.kind) as "MANUAL_CHECK_IN" | "MANUAL_CHECK_OUT" | "OVERRIDE_STATUS",
        proposedValue: p.proposedValue as Record<string, unknown>,
        reason: String(p.reason),
      }));
    if (items.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/v1/attendance/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "APPLY_EXCEL_CORRECTIONS",
          organizationId,
          items,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to apply corrections");
      toast(
        "success",
        isAr
          ? `تم تطبيق ${json.data.appliedCount} تصحيح وإعادة احتساب الحضور بنجاح`
          : `Applied ${json.data.appliedCount} correction(s) and recalculated attendance`,
      );
      setProposals([]);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Apply failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DataCard
      title={isAr ? "تصحيحات الحضور المنضبطة عبر ملف Excel" : "Controlled Excel-Based Attendance Corrections"}
      subtitle={
        isAr
          ? "قم بتنزيل قالب Excel الرسمي بالمعرفات الثابتة، عدّل خانات التصحيح فقط، ثم ارفعه لمعاينة الفروقات قبل الاعتماد."
          : "Export the versioned correction template with stable record IDs, edit correction columns, upload to preview diffs, and approve selectively."
      }
    >
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Input type="month" className="w-40" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <a
          href={`/api/v1/attendance/operations?view=excel_template&month=${month}`}
          target="_blank"
          rel="noreferrer"
        >
          <Button size="sm" variant="secondary">
            <FileSpreadsheet className="w-3.5 h-3.5 me-1" />
            {isAr ? "تنزيل قالب التصحيح (XLSX)" : "Download Correction Template (XLSX)"}
          </Button>
        </a>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100">
          <Upload className="w-3.5 h-3.5" />
          <span>{isAr ? "رفع ملف التصحيحات للمعاينة" : "Upload Workbook to Preview"}</span>
          <input type="file" accept=".xlsx" className="sr-only" onChange={(e) => void handleUploadWorkbook(e)} />
        </label>
      </div>

      {proposals.length > 0 && (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="p-2 text-start">{isAr ? "اعتماد" : "Approve"}</th>
                  <th className="p-2 text-start">{isAr ? "الموظف" : "Employee"}</th>
                  <th className="p-2 text-start">{isAr ? "التاريخ" : "Date"}</th>
                  <th className="p-2 text-start">{isAr ? "النوع" : "Kind"}</th>
                  <th className="p-2 text-start">{isAr ? "قبل → بعد" : "Before → After"}</th>
                  <th className="p-2 text-start">{isAr ? "السبب" : "Reason"}</th>
                  <th className="p-2 text-start">{isAr ? "التحقق" : "Check"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {proposals.map((p, idx) => (
                  <tr key={idx}>
                    <td className="p-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedIdx[idx])}
                        disabled={Boolean(p.lockedConflict)}
                        onChange={(e) => setSelectedIdx((prev) => ({ ...prev, [idx]: e.target.checked }))}
                      />
                    </td>
                    <td className="p-2 font-medium">{String(p.employeeName)} ({String(p.employeeCode)})</td>
                    <td className="p-2 font-mono">{String(p.businessDate)}</td>
                    <td className="p-2">{String(p.kind)}</td>
                    <td className="p-2 font-mono">
                      <span className="text-slate-400">{String(p.beforeValue)}</span> →{" "}
                      <strong className="text-emerald-800">{String(p.afterValue)}</strong>
                    </td>
                    <td className="p-2">{String(p.reason)}</td>
                    <td className="p-2">
                      {p.lockedConflict ? (
                        <span className="text-red-700 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {isAr ? "فترة مقفلة" : "Locked"}
                        </span>
                      ) : p.staleConflict ? (
                        <span className="text-amber-700">{isAr ? "تغير منذ التصدير" : "Stale"}</span>
                      ) : (
                        <span className="text-emerald-700 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {isAr ? "جاهز" : "Ready"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <Button size="sm" loading={busy} onClick={() => void handleApplySelected()}>
              {isAr ? "تطبيق التصحيحات المعتمدة وإعادة الاحتساب" : "Apply Approved Corrections & Recalculate"}
            </Button>
          </div>
        </div>
      )}
    </DataCard>
  );
}
