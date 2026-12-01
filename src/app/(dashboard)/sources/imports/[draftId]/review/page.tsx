"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Edit3,
  Trash2,
  RotateCcw,
  Save,
  AlertTriangle,
  Plus,
  Users,
  ShieldCheck,
  Clock,
  FileSpreadsheet,
} from "lucide-react";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Input,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";

interface DraftSummaryPayload {
  id: string;
  organizationId: string;
  status: string;
  title: string | null;
  timezone: string;
  activeEmployeeId: string | null;
  committedSessionId: string | null;
  createdAt: string;
  updatedAt: string;
  files: Array<{
    fileIndex: number;
    deviceId: string;
    deviceCode: string;
    deviceName: string;
    deviceMode: string;
    deviceSerialExpected: string | null;
    detectedDeviceSerial: string | null;
    deviceVerificationStatus: string;
    fileName: string;
    fileSize: number;
    startDate: string;
    endDate: string;
    detectedMinTimestamp: string | null;
    detectedMaxTimestamp: string | null;
    totalRowsInFile: number;
    inRangeRows: number;
    boundaryRows: number;
    outOfRangeSkippedRows: number;
    invalidRows: number;
    duplicateRows: number;
    unknownPinRows: number;
  }>;
  departments: Array<{ id: string; code: string; nameEn: string; nameAr: string }>;
  kpis: {
    totalEmployees: number;
    acceptedEmployees: number;
    rejectedEmployees: number;
    pendingEmployees: number;
    modifiedEmployees: number;
    totalTransactions: number;
    checkInTransactions: number;
    checkOutTransactions: number;
    duplicateTransactions: number;
    invalidRows: number;
    unknownEmployeePins: number;
    excludedTransactions: number;
    proposedCorrections: number;
    progressPct: number;
  };
  employees: Array<{
    employeeId: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
    departmentId: string | null;
    departmentName: string | null;
    workMode: string;
    pins: string[];
    attendanceDays: number;
    checkInCount: number;
    checkOutCount: number;
    missingPunchCount: number;
    excludedCount: number;
    boundaryCount: number;
    editCount: number;
    duplicateCount: number;
    warnings: string[];
    reviewStatus: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
    modified: boolean;
    rejectionReason: string | null;
  }>;
  allEmployeeIds: string[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  unresolvedPins: Array<{
    pin: string;
    deviceCode: string;
    deviceName: string;
    count: number;
    sampleTimestamp: string;
  }>;
}

interface EmployeePreviewPayload {
  draftId: string;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
    workMode: string;
  };
  dateFrom: string;
  dateTo: string;
  decision: {
    status: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
    modified: boolean;
    rejectionReason?: string | null;
  };
  candidateRows: Array<{
    rowIdentity: string;
    deviceCode: string;
    deviceName: string;
    deviceMode: string;
    pin: string;
    originalTimestamp: string;
    occurredAtUtc: string;
    localDate: string;
    resolvedDirection: string;
    scopeKind: string;
    status: string;
    excluded: boolean;
    boundaryIncluded: boolean;
    edited: boolean;
  }>;
  proposedEdits: Array<{
    id: string;
    businessDate: string;
    kind: string;
    targetRowIdentity?: string | null;
    originalValue?: Record<string, unknown> | null;
    proposedValue: Record<string, unknown>;
    reason: string;
  }>;
  comparison: Array<{
    businessDate: string;
    before: {
      attendanceStatus: string;
      workedSeconds: number;
      lateSeconds: number;
      actualFirstIn: string | null;
      actualLastOut: string | null;
      lockState: string;
    } | null;
    after: {
      shiftCode: string | null;
      scheduledStartUtc: string | null;
      scheduledEndUtc: string | null;
      actualFirstInUtc: string | null;
      actualLastOutUtc: string | null;
      requiredSeconds: number;
      workedSeconds: number;
      lateSeconds: number;
      earlyDepartureSeconds: number;
      overtimeSeconds: number;
      missingSeconds: number;
      attendanceStatus: string;
      completeness: string;
      hasManualAdjustments: boolean;
      sessions: Array<{
        startAtUtc: string | null;
        endAtUtc: string | null;
        durationSeconds: number;
        status: string;
      }>;
    };
    changed: boolean;
  }>;
}

interface FinalSummaryPayload {
  draftId: string;
  status: string;
  canCommit: boolean;
  blockers: string[];
  totalEmployees: number;
  acceptedEmployees: number;
  acceptedEmployeesWithCorrections: number;
  rejectedEmployees: number;
  pendingEmployees: number;
  originalCandidateTransactions: number;
  acceptedTransactions: number;
  excludedTransactions: number;
  proposedManualCorrections: number;
  duplicateTransactions: number;
  affectedDates: string[];
  lockedPeriods: Array<{ id: string; code: string; name: string; dateFrom: string; dateTo: string }>;
  coverageWarnings: string[];
}

function fmtHours(sec: number): string {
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

export default function AttendanceImportReviewPage() {
  const params = useParams<{ draftId: string }>();
  const draftId = params?.draftId ?? "";
  const router = useRouter();
  const locale = useLocale();
  const isAr = locale === "ar";
  const { toast } = useToast();

  const [summary, setSummary] = useState<DraftSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("ALL");
  const [reviewStatus, setReviewStatus] = useState("ALL");
  const [page, setPage] = useState(1);

  const [selectedEmpId, setSelectedEmpId] = useState<string | null>(null);
  const [empPreview, setEmpPreview] = useState<EmployeePreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Modals
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editKind, setEditKind] = useState<
    "EDIT_PUNCH_TIME" | "MANUAL_CHECK_IN" | "MANUAL_CHECK_OUT" | "MANUAL_SESSION"
  >("MANUAL_CHECK_OUT");
  const [editTargetRowId, setEditTargetRowId] = useState<string | null>(null);
  const [editOriginalStamp, setEditOriginalStamp] = useState<string | null>(null);
  const [editBusinessDate, setEditBusinessDate] = useState("");
  const [editDateTime, setEditDateTime] = useState("");
  const [editCheckOutDateTime, setEditCheckOutDateTime] = useState("");
  const [editReason, setEditReason] = useState("");

  const [finalModalOpen, setFinalModalOpen] = useState(false);
  const [finalSummary, setFinalSummary] = useState<FinalSummaryPayload | null>(null);

  const loadSummary = useCallback(async () => {
    if (!draftId) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "25",
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(departmentId !== "ALL" ? { departmentId } : {}),
        ...(reviewStatus !== "ALL" ? { reviewStatus } : {}),
      });
      const res = await fetch(`/api/v1/imports/drafts/${draftId}?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load draft");
      const data = json.data as DraftSummaryPayload;
      setSummary(data);
      setSelectedEmpId((prev) => prev ?? data.activeEmployeeId ?? data.employees[0]?.employeeId ?? null);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Error loading import draft");
    } finally {
      setLoading(false);
    }
  }, [draftId, page, search, departmentId, reviewStatus, toast]);

  const loadEmployeePreview = useCallback(
    async (empId: string) => {
      if (!draftId || !empId) return;
      setPreviewLoading(true);
      try {
        const res = await fetch(`/api/v1/imports/drafts/${draftId}?employeeId=${empId}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error?.message ?? "Failed to load employee preview");
        setEmpPreview(json.data as EmployeePreviewPayload);
      } catch (err) {
        toast("error", err instanceof Error ? err.message : "Error loading preview");
      } finally {
        setPreviewLoading(false);
      }
    },
    [draftId, toast],
  );

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (selectedEmpId) {
      void loadEmployeePreview(selectedEmpId);
    }
  }, [selectedEmpId, loadEmployeePreview]);

  const patchDraft = async (payload: Record<string, unknown>, reloadPreview = true) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/imports/drafts/${draftId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Action failed");
      await loadSummary();
      if (reloadPreview && selectedEmpId) {
        await loadEmployeePreview(selectedEmpId);
      }
      return json.data;
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Action failed");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const navigateEmployee = (delta: number) => {
    if (!summary || !selectedEmpId) return;
    const idx = summary.allEmployeeIds.indexOf(selectedEmpId);
    if (idx < 0) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < summary.allEmployeeIds.length) {
      setSelectedEmpId(summary.allEmployeeIds[nextIdx]!);
    }
  };

  const handleAcceptAndContinue = async () => {
    if (!selectedEmpId) return;
    const ok = await patchDraft({
      action: "SET_EMPLOYEE_DECISION",
      employeeId: selectedEmpId,
      status: "ACCEPTED",
    });
    if (ok) {
      toast("success", isAr ? "تم اعتماد الموظف" : "Employee accepted");
      navigateEmployee(1);
    }
  };

  const handleRejectSubmit = async () => {
    if (!selectedEmpId || rejectReason.trim().length < 3) return;
    const ok = await patchDraft({
      action: "SET_EMPLOYEE_DECISION",
      employeeId: selectedEmpId,
      status: "REJECTED",
      rejectionReason: rejectReason.trim(),
    });
    if (ok) {
      setRejectModalOpen(false);
      setRejectReason("");
      toast("success", isAr ? "تم استبعاد الموظف من هذا الاستيراد" : "Employee rejected from import");
    }
  };

  const handleProposeEditSubmit = async () => {
    if (!selectedEmpId || !editBusinessDate || editReason.trim().length < 3) return;
    const proposedValue: Record<string, unknown> =
      editKind === "MANUAL_SESSION"
        ? {
            checkInUtc: new Date(editDateTime).toISOString(),
            checkOutUtc: new Date(editCheckOutDateTime).toISOString(),
          }
        : {
            occurredAtUtc: new Date(editDateTime).toISOString(),
          };

    const ok = await patchDraft({
      action: "PROPOSE_EDIT",
      employeeId: selectedEmpId,
      businessDate: editBusinessDate,
      kind: editKind,
      targetRowIdentity: editTargetRowId,
      originalValue: editOriginalStamp ? { originalTimestamp: editOriginalStamp } : null,
      proposedValue,
      reason: editReason.trim(),
    });
    if (ok) {
      setEditModalOpen(false);
      setEditReason("");
      toast(
        "success",
        isAr
          ? "تم حفظ التعديل المقترح وإعادة حساب المعاينة"
          : "Proposed correction saved and preview recalculated",
      );
    }
  };

  const openFinalModal = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/imports/drafts/${draftId}?finalSummary=true`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to validate draft");
      setFinalSummary(json.data as FinalSummaryPayload);
      setFinalModalOpen(true);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Validation failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCommitDraft = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/imports/drafts/${draftId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "COMMIT" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Commit failed");
      toast(
        "success",
        isAr
          ? "تم اعتماد وتنفيذ الاستيراد وإعادة حساب الحضور بنجاح"
          : "Reviewed import committed and attendance recalculated",
      );
      setFinalModalOpen(false);
      router.push("/sources");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Commit failed");
    } finally {
      setBusy(false);
    }
  };

  if (loading && !summary) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!summary) {
    return (
      <DataCard title={isAr ? "المسودة غير موجودة" : "Draft Not Found"}>
        <Link href="/sources" className="text-emerald-700 underline text-sm">
          {isAr ? "العودة إلى استيراد ومزامنة البصمات" : "Back to Attendance Import & Sync"}
        </Link>
      </DataCard>
    );
  }

  const currentIdx = selectedEmpId ? summary.allEmployeeIds.indexOf(selectedEmpId) : -1;

  return (
    <div className="space-y-5 pb-24">
      <PageHeader
        title={isAr ? "مراجعة استيراد الحضور والانصراف" : "Attendance Import Review"}
        subtitle={
          summary.title ??
          (isAr
            ? "مراجعة وتعديل واعتماد حركات الموظفين قبل ترحيلها إلى سجل الحضور الفعلي"
            : "Review, edit, exclude, and accept or reject employee attendance before committing to production")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/sources">
              <Button variant="secondary" size="sm">
                {isAr ? <ArrowRight className="w-4 h-4 me-1" /> : <ArrowLeft className="w-4 h-4 me-1" />}
                {isAr ? "العودة للاستيراد" : "Back to Import"}
              </Button>
            </Link>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={async () => {
                await patchDraft({ action: "SAVE_PROGRESS", activeEmployeeId: selectedEmpId }, false);
                toast("success", isAr ? "تم حفظ المسودة للمتابعة لاحقاً" : "Draft progress saved");
              }}
            >
              <Save className="w-4 h-4 me-1" />
              {isAr ? "حفظ المسودة" : "Save Draft"}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={async () => {
                const ok = await patchDraft({ action: "BULK_ACCEPT_READY" });
                if (ok) {
                  toast(
                    "success",
                    isAr
                      ? "تم اعتماد جميع الموظفين الجاهزين دون تعارضات"
                      : "Accepted all valid review-ready employees",
                  );
                }
              }}
            >
              <CheckCircle2 className="w-4 h-4 me-1 text-emerald-600" />
              {isAr ? "اعتماد الجاهزين جماعياً" : "Bulk Accept Ready"}
            </Button>
            <Button size="sm" disabled={busy || summary.status === "COMMITTED"} onClick={openFinalModal}>
              <ShieldCheck className="w-4 h-4 me-1" />
              {isAr ? "المراجعة النهائية والترحيل" : "Final Review & Commit"}
            </Button>
          </div>
        }
      />

      {/* KPI Summary Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <StatCard
          label={isAr ? "نسبة إنجاز المراجعة" : "Review Progress"}
          value={`${summary.kpis.progressPct}%`}
          hint={`${summary.kpis.acceptedEmployees + summary.kpis.rejectedEmployees} / ${summary.kpis.totalEmployees}`}
          tone="sky"
        />
        <StatCard
          label={isAr ? "موظفون معتمدون" : "Accepted Employees"}
          value={summary.kpis.acceptedEmployees}
          hint={`${isAr ? "معدّلون" : "Modified"}: ${summary.kpis.modifiedEmployees}`}
          tone="emerald"
        />
        <StatCard
          label={isAr ? "قيد المراجعة" : "Pending Review"}
          value={summary.kpis.pendingEmployees}
          tone={summary.kpis.pendingEmployees > 0 ? "amber" : "emerald"}
        />
        <StatCard
          label={isAr ? "مستبعدون" : "Rejected Employees"}
          value={summary.kpis.rejectedEmployees}
          tone={summary.kpis.rejectedEmployees > 0 ? "rose" : "slate"}
        />
        <StatCard
          label={isAr ? "الحركات (حضور / انصراف)" : "Transactions (IN / OUT)"}
          value={summary.kpis.totalTransactions}
          hint={`${summary.kpis.checkInTransactions} IN · ${summary.kpis.checkOutTransactions} OUT`}
        />
        <StatCard
          label={isAr ? "استبعادات وتعديلات" : "Excluded & Edits"}
          value={`${summary.kpis.excludedTransactions} / ${summary.kpis.proposedCorrections}`}
          hint={`${isAr ? "تكرار" : "Dup"}: ${summary.kpis.duplicateTransactions} · ${isAr ? "غير مربوط" : "Unmapped"}: ${summary.kpis.unknownEmployeePins}`}
        />
      </div>

      {/* Uploaded Files Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {summary.files.map((f) => {
          const isExit = f.deviceMode === "CHECK_OUT_ONLY" || f.deviceMode === "DEPARTMENT_EXIT";
          return (
            <div
              key={f.fileIndex}
              className={`rounded-xl border p-3.5 bg-white ${
                isExit ? "border-amber-300 bg-amber-50/30" : "border-emerald-300 bg-emerald-50/30"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className={`w-4 h-4 ${isExit ? "text-amber-600" : "text-emerald-600"}`} />
                  <span className="font-semibold text-sm text-slate-900">
                    {f.deviceCode} — {f.deviceName}
                  </span>
                </div>
                <StatusBadge value={f.deviceVerificationStatus} />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600">
                <div>
                  <span className="text-slate-400">{isAr ? "الملف:" : "File:"}</span> {f.fileName}
                </div>
                <div>
                  <span className="text-slate-400">{isAr ? "الفترة المختارة:" : "Selected:"}</span>{" "}
                  <strong className="text-slate-800">{f.startDate} → {f.endDate}</strong>
                </div>
                <div>
                  <span className="text-slate-400">{isAr ? "داخل الفترة:" : "In Range:"}</span>{" "}
                  {f.inRangeRows} ({isAr ? "حدود ليلية" : "Boundary"}: {f.boundaryRows})
                </div>
                <div>
                  <span className="text-slate-400">{isAr ? "خارج الفترة (تم تجاهلها):" : "Out-of-Range Skipped:"}</span>{" "}
                  {f.outOfRangeSkippedRows}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Split: Employee Directory (Left) + On-Demand Employee Import Preview (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Employee Review Directory */}
        <div className="lg:col-span-4 space-y-3">
          <DataCard
            title={isAr ? "دليل مراجعة الموظفين" : "Employee Review Directory"}
            subtitle={`${summary.pagination.total} ${isAr ? "موظف" : "employees"}`}
          >
            <div className="space-y-2 mb-3">
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={isAr ? "بحث بالاسم، الكود، أو رقم البصمة..." : "Search name, code, or PIN..."}
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">{isAr ? "كل الأقسام" : "All Departments"}</option>
                  {summary.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {isAr ? d.nameAr : d.nameEn}
                    </option>
                  ))}
                </select>
                <select
                  className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                  value={reviewStatus}
                  onChange={(e) => {
                    setReviewStatus(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="ALL">{isAr ? "كل الحالات" : "All Statuses"}</option>
                  <option value="PENDING_REVIEW">{isAr ? "قيد المراجعة" : "Pending Review"}</option>
                  <option value="ACCEPTED">{isAr ? "معتمد" : "Accepted"}</option>
                  <option value="REJECTED">{isAr ? "مستبعد" : "Rejected"}</option>
                </select>
              </div>
            </div>

            <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
              {summary.employees.map((emp) => {
                const active = emp.employeeId === selectedEmpId;
                return (
                  <button
                    key={emp.employeeId}
                    type="button"
                    onClick={() => setSelectedEmpId(emp.employeeId)}
                    className={`w-full text-start p-2.5 transition-colors rounded-lg ${
                      active ? "bg-emerald-50 border border-emerald-300" : "hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-slate-900 truncate">
                          {isAr && emp.fullNameAr ? emp.fullNameAr : emp.fullName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {emp.employeeCode} · {emp.pins.join(", ")}
                        </div>
                      </div>
                      <StatusBadge value={emp.reviewStatus} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span>{emp.attendanceDays} {isAr ? "أيام" : "days"}</span>
                      <span>· {emp.checkInCount} IN / {emp.checkOutCount} OUT</span>
                      {emp.modified && (
                        <span className="text-blue-700 font-medium">
                          · {isAr ? "معدّل" : "Modified"}
                        </span>
                      )}
                      {emp.missingPunchCount > 0 && (
                        <span className="text-amber-700 font-medium">
                          · {emp.missingPunchCount} {isAr ? "ناقص" : "unbalanced"}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {summary.employees.length === 0 && (
                <p className="text-xs text-slate-500 py-6 text-center">
                  {isAr ? "لا يوجد موظفون مطابقون للبحث" : "No matching employees"}
                </p>
              )}
            </div>

            {summary.pagination.totalPages > 1 && (
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 mt-2 text-xs">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {isAr ? "السابق" : "Prev"}
                </Button>
                <span>
                  {page} / {summary.pagination.totalPages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page >= summary.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {isAr ? "التالي" : "Next"}
                </Button>
              </div>
            )}
          </DataCard>

          {/* Unresolved / Unknown PINs Section */}
          {summary.unresolvedPins.length > 0 && (
            <DataCard
              title={isAr ? "أرقام بصمة غير مربوطة بموظفين" : "Unresolved / Unknown Employee PINs"}
              subtitle={
                isAr
                  ? "لن يتم ترحيل هذه السجلات حتى يتم ربطها بالموظفين"
                  : "These records are isolated and will not be committed automatically"
              }
            >
              <div className="space-y-1.5 text-xs">
                {summary.unresolvedPins.map((u) => (
                  <div
                    key={`${u.deviceCode}-${u.pin}`}
                    className="flex items-center justify-between p-2 rounded-lg bg-amber-50 border border-amber-200"
                  >
                    <div>
                      <span className="font-semibold text-amber-900">PIN: {u.pin}</span>{" "}
                      <span className="text-amber-700">({u.deviceCode})</span>
                    </div>
                    <span className="text-amber-800">{u.count} {isAr ? "حركات" : "rows"}</span>
                  </div>
                ))}
              </div>
            </DataCard>
          )}
        </div>

        {/* Right: On-Demand Employee Import Preview */}
        <div className="lg:col-span-8 space-y-4">
          {previewLoading && <Skeleton className="h-96 w-full" />}
          {!previewLoading && empPreview && (
            <>
              <DataCard
                title={`${isAr && empPreview.employee.fullNameAr ? empPreview.employee.fullNameAr : empPreview.employee.fullName} (${empPreview.employee.employeeCode})`}
                subtitle={`${empPreview.dateFrom} → ${empPreview.dateTo} · ${empPreview.employee.workMode}`}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={currentIdx <= 0}
                      onClick={() => navigateEmployee(-1)}
                    >
                      {isAr ? "السابق" : "Prev"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={currentIdx < 0 || currentIdx >= summary.allEmployeeIds.length - 1}
                      onClick={() => navigateEmployee(1)}
                    >
                      {isAr ? "التالي" : "Next"}
                    </Button>
                    {empPreview.decision.status !== "ACCEPTED" ? (
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                        disabled={busy}
                        onClick={handleAcceptAndContinue}
                      >
                        <CheckCircle2 className="w-4 h-4 me-1" />
                        {isAr ? "اعتماد والمتابعة" : "Accept & Continue"}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          patchDraft({
                            action: "SET_EMPLOYEE_DECISION",
                            employeeId: empPreview.employee.id,
                            status: "PENDING_REVIEW",
                          })
                        }
                      >
                        <RotateCcw className="w-4 h-4 me-1" />
                        {isAr ? "إلغاء الاعتماد" : "Undo Acceptance"}
                      </Button>
                    )}
                    {empPreview.decision.status !== "REJECTED" ? (
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => setRejectModalOpen(true)}
                      >
                        <XCircle className="w-4 h-4 me-1" />
                        {isAr ? "استبعاد الموظف" : "Reject Employee"}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          patchDraft({
                            action: "SET_EMPLOYEE_DECISION",
                            employeeId: empPreview.employee.id,
                            status: "PENDING_REVIEW",
                          })
                        }
                      >
                        <RotateCcw className="w-4 h-4 me-1" />
                        {isAr ? "التراجع عن الاستبعاد" : "Undo Rejection"}
                      </Button>
                    )}
                  </div>
                }
              >
                {empPreview.decision.status === "REJECTED" && empPreview.decision.rejectionReason && (
                  <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    <strong>{isAr ? "سبب الاستبعاد:" : "Rejection Reason:"}</strong>{" "}
                    {empPreview.decision.rejectionReason}
                  </div>
                )}

                {/* Before vs After Attendance Comparison Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 bg-slate-50">
                        <th className="p-2 text-start">{isAr ? "التاريخ" : "Business Date"}</th>
                        <th className="p-2 text-start">{isAr ? "الوردية" : "Shift"}</th>
                        <th className="p-2 text-start">{isAr ? "الدخول المقترح" : "Proposed IN"}</th>
                        <th className="p-2 text-start">{isAr ? "الخروج المقترح" : "Proposed OUT"}</th>
                        <th className="p-2 text-start">{isAr ? "الساعات (قبل → بعد)" : "Hours (Before → After)"}</th>
                        <th className="p-2 text-start">{isAr ? "التأخير" : "Late"}</th>
                        <th className="p-2 text-start">{isAr ? "الحالة المقترحة" : "Proposed Status"}</th>
                        <th className="p-2 text-end">{isAr ? "تعديل" : "Action"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {empPreview.comparison.map((row) => (
                        <tr
                          key={row.businessDate}
                          className={row.changed ? "bg-emerald-50/30" : ""}
                        >
                          <td className="p-2 font-mono font-medium text-slate-800">{row.businessDate}</td>
                          <td className="p-2 text-slate-600">{row.after.shiftCode ?? "—"}</td>
                          <td className="p-2 font-mono">{fmtStamp(row.after.actualFirstInUtc, isAr)}</td>
                          <td className="p-2 font-mono">{fmtStamp(row.after.actualLastOutUtc, isAr)}</td>
                          <td className="p-2 font-mono">
                            <span className="text-slate-400">
                              {row.before ? fmtHours(row.before.workedSeconds) : "00:00"}
                            </span>
                            {" → "}
                            <strong className="text-slate-900">{fmtHours(row.after.workedSeconds)}</strong>
                          </td>
                          <td className="p-2">
                            {row.after.lateSeconds > 0
                              ? `${Math.round(row.after.lateSeconds / 60)}m`
                              : "—"}
                          </td>
                          <td className="p-2">
                            <StatusBadge value={row.after.attendanceStatus} />
                            {row.after.hasManualAdjustments && (
                              <span className="ms-1 text-[10px] text-blue-700 font-semibold">
                                ({isAr ? "معدّل" : "Edited"})
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-end space-x-1 rtl:space-x-reverse">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setEditKind("MANUAL_CHECK_OUT");
                                setEditTargetRowId(null);
                                setEditOriginalStamp(null);
                                setEditBusinessDate(row.businessDate);
                                setEditDateTime(`${row.businessDate}T16:00`);
                                setEditCheckOutDateTime(`${row.businessDate}T16:00`);
                                setEditModalOpen(true);
                              }}
                            >
                              <Plus className="w-3.5 h-3.5 me-1" />
                              {isAr ? "تعديل/إضافة" : "Edit/Add"}
                            </Button>
                            {(() => {
                              const dayRowIds = empPreview.candidateRows
                                .filter((cr) => cr.localDate === row.businessDate && !cr.excluded)
                                .map((cr) => cr.rowIdentity);
                              if (dayRowIds.length === 0) return null;
                              return (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() =>
                                    void patchDraft({
                                      action: "EXCLUDE_ROWS",
                                      employeeId: empPreview.employee.id,
                                      rowIdentities: dayRowIds,
                                    })
                                  }
                                >
                                  <Trash2 className="w-3.5 h-3.5 me-1 text-red-600" />
                                  {isAr ? "استبعاد اليوم" : "Exclude Day"}
                                </Button>
                              );
                            })()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </DataCard>

              {/* Candidate Biometric Transactions (Edit / Delete / Undo Delete / Boundary Toggle) */}
              <DataCard
                title={isAr ? "حركات البصمة المرشحة لهذا الموظف" : "Candidate Biometric Transactions"}
                subtitle={
                  isAr
                    ? "يمكنك تعديل الوقت أو استبعاد حركات مرشحة أو تضمين بصمات الحدود الليلية دون تعديل الملف الأصلي"
                    : "Edit timestamps, exclude candidate rows, or toggle overnight boundary punches without altering original files"
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 bg-slate-50">
                        <th className="p-2 text-start">{isAr ? "الوقت الأصلي" : "Original Time"}</th>
                        <th className="p-2 text-start">{isAr ? "الجهاز" : "Device"}</th>
                        <th className="p-2 text-start">{isAr ? "الاتجاه" : "Direction"}</th>
                        <th className="p-2 text-start">{isAr ? "النطاق" : "Scope"}</th>
                        <th className="p-2 text-start">{isAr ? "الحالة" : "State"}</th>
                        <th className="p-2 text-end">{isAr ? "إجراءات" : "Actions"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {empPreview.candidateRows.map((row) => (
                        <tr
                          key={row.rowIdentity}
                          className={row.excluded ? "bg-red-50/40 line-through opacity-65" : ""}
                        >
                          <td className="p-2 font-mono">{row.originalTimestamp}</td>
                          <td className="p-2">
                            {row.deviceCode} <span className="text-slate-400">(PIN {row.pin})</span>
                          </td>
                          <td className="p-2">
                            <StatusBadge value={row.resolvedDirection} />
                          </td>
                          <td className="p-2">
                            {row.scopeKind === "IN_RANGE"
                              ? isAr ? "داخل الفترة" : "In Range"
                              : isAr ? "بصمة حدود ليلية" : "Overnight Boundary"}
                          </td>
                          <td className="p-2">
                            {row.excluded
                              ? isAr ? "مستبعدة" : "Excluded"
                              : row.edited
                                ? isAr ? "معدّلة" : "Edited"
                                : row.status}
                          </td>
                          <td className="p-2 text-end space-x-1 rtl:space-x-reverse">
                            {row.scopeKind !== "IN_RANGE" && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                  patchDraft({
                                    action: "TOGGLE_BOUNDARY_ROW",
                                    employeeId: empPreview.employee.id,
                                    rowIdentity: row.rowIdentity,
                                    include: !row.boundaryIncluded,
                                  })
                                }
                              >
                                <Clock className="w-3.5 h-3.5 me-1" />
                                {row.boundaryIncluded
                                  ? isAr ? "إلغاء التضمين" : "Exclude Boundary"
                                  : isAr ? "تضمين الليلية" : "Include Boundary"}
                              </Button>
                            )}
                            {!row.excluded && (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => {
                                  setEditKind("EDIT_PUNCH_TIME");
                                  setEditTargetRowId(row.rowIdentity);
                                  setEditOriginalStamp(row.originalTimestamp);
                                  setEditBusinessDate(row.localDate || empPreview.dateFrom);
                                  setEditDateTime(row.occurredAtUtc.slice(0, 16));
                                  setEditModalOpen(true);
                                }}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                            {!row.excluded ? (
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={busy}
                                onClick={() =>
                                  patchDraft({
                                    action: "EXCLUDE_ROWS",
                                    employeeId: empPreview.employee.id,
                                    rowIdentities: [row.rowIdentity],
                                  })
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                  patchDraft({
                                    action: "UNDO_EXCLUDE_ROWS",
                                    employeeId: empPreview.employee.id,
                                    rowIdentities: [row.rowIdentity],
                                  })
                                }
                              >
                                <RotateCcw className="w-3.5 h-3.5 me-1" />
                                {isAr ? "استرجاع" : "Undo Delete"}
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Proposed Corrections List */}
                {empPreview.proposedEdits.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-slate-200 space-y-2">
                    <h4 className="text-xs font-semibold text-slate-700">
                      {isAr ? "التعديلات المقترحة لهذا الموظف" : "Proposed Corrections"}
                    </h4>
                    {empPreview.proposedEdits.map((ed) => (
                      <div
                        key={ed.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-lg bg-blue-50 border border-blue-200 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-blue-900">{ed.kind}</span> ·{" "}
                          <span>{ed.businessDate}</span> ·{" "}
                          <span className="text-blue-800">{ed.reason}</span>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() =>
                            patchDraft({
                              action: "REMOVE_EDIT",
                              employeeId: empPreview.employee.id,
                              editId: ed.id,
                            })
                          }
                        >
                          {isAr ? "حذف التعديل" : "Remove"}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </DataCard>
            </>
          )}
        </div>
      </div>

      {/* Reject Employee Modal */}
      <Modal
        open={rejectModalOpen}
        onClose={() => setRejectModalOpen(false)}
        title={isAr ? "استبعاد الموظف من هذا الاستيراد" : "Reject Employee from Import"}
      >
        <div className="space-y-3 text-sm">
          <p className="text-slate-600 text-xs">
            {isAr
              ? "سيتم استبعاد جميع حركات هذا الموظف من هذا الاستيراد فقط، دون حذف حساب الموظف أو تعديل حضوره السابق."
              : "All candidate transactions for this employee will be excluded from this import. Existing employee records and historical attendance are unaffected."}
          </p>
          <Input
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder={isAr ? "سبب الاستبعاد (إلزامي)..." : "Rejection reason (required)..."}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRejectModalOpen(false)}>
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={busy || rejectReason.trim().length < 3}
              onClick={handleRejectSubmit}
            >
              {isAr ? "تأكيد الاستبعاد" : "Confirm Rejection"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit / Add Transaction Modal */}
      <Modal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title={isAr ? "تعديل أو إضافة حركة حضور مقترحة" : "Edit or Add Proposed Attendance Adjustment"}
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "نوع التعديل" : "Adjustment Kind"}
            </label>
            <select
              className="w-full h-9 rounded-lg border border-slate-300 px-2 bg-white"
              value={editKind}
              onChange={(e) => setEditKind(e.target.value as typeof editKind)}
            >
              <option value="EDIT_PUNCH_TIME">{isAr ? "تعديل وقت بصمة مرشحة" : "Correct Candidate Punch Time"}</option>
              <option value="MANUAL_CHECK_IN">{isAr ? "إضافة حضور يدوي ناقص" : "Add Missing Manual Check-In"}</option>
              <option value="MANUAL_CHECK_OUT">{isAr ? "إضافة انصراف يدوي ناقص" : "Add Missing Manual Check-Out"}</option>
              <option value="MANUAL_SESSION">{isAr ? "إضافة جلسة عمل يدوية كاملة" : "Add Complete Manual Session"}</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "يوم العمل" : "Business Date"}
            </label>
            <Input type="date" value={editBusinessDate} onChange={(e) => setEditBusinessDate(e.target.value)} />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {editKind === "MANUAL_SESSION"
                ? isAr ? "وقت الدخول" : "Check-In Timestamp"
                : isAr ? "الوقت المصحح" : "Corrected Timestamp"}
            </label>
            <Input
              type="datetime-local"
              value={editDateTime}
              onChange={(e) => setEditDateTime(e.target.value)}
            />
          </div>
          {editKind === "MANUAL_SESSION" && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {isAr ? "وقت الخروج" : "Check-Out Timestamp"}
              </label>
              <Input
                type="datetime-local"
                value={editCheckOutDateTime}
                onChange={(e) => setEditCheckOutDateTime(e.target.value)}
              />
            </div>
          )}
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {isAr ? "سبب التعديل (إلزامي)" : "Correction Reason (required)"}
            </label>
            <Input
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              placeholder={isAr ? "مثال: نسي الموظف بصمة الانصراف وتم التأكد من دفتر الأمن" : "e.g., Confirmed exit time from security logbook"}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setEditModalOpen(false)}>
              {isAr ? "إلغاء" : "Cancel"}
            </Button>
            <Button
              size="sm"
              disabled={busy || editReason.trim().length < 3 || !editDateTime}
              onClick={handleProposeEditSubmit}
            >
              {isAr ? "حفظ وإعادة حساب المعاينة" : "Save & Recalculate Preview"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Final Confirmation Modal */}
      <Modal
        open={finalModalOpen}
        onClose={() => setFinalModalOpen(false)}
        title={isAr ? "الملخص النهائي وتأكيد ترحيل الاستيراد" : "Final Review & Import Commit"}
      >
        {finalSummary && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                <div className="text-emerald-700">{isAr ? "موظفون معتمدون" : "Accepted Employees"}</div>
                <div className="text-lg font-bold text-emerald-900">{finalSummary.acceptedEmployees}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-slate-600">{isAr ? "حركات مقبولة للترحيل" : "Accepted Transactions"}</div>
                <div className="text-lg font-bold text-slate-900">{finalSummary.acceptedTransactions}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200">
                <div className="text-red-700">{isAr ? "موظفون مستبعدون" : "Rejected Employees"}</div>
                <div className="text-lg font-bold text-red-900">{finalSummary.rejectedEmployees}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                <div className="text-amber-700">{isAr ? "قيد المراجعة (معلّق)" : "Pending Employees"}</div>
                <div className="text-lg font-bold text-amber-900">{finalSummary.pendingEmployees}</div>
              </div>
            </div>

            {finalSummary.blockers.length > 0 && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-300 text-red-800 space-y-1">
                <div className="font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" />
                  {isAr ? "عوائق يجب حلها قبل الترحيل:" : "Blockers Preventing Commit:"}
                </div>
                {finalSummary.blockers.map((b, i) => (
                  <div key={i}>• {b}</div>
                ))}
              </div>
            )}

            {finalSummary.coverageWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 space-y-1">
                <div className="font-semibold">{isAr ? "تنبيهات التغطية:" : "Coverage Notes:"}</div>
                {finalSummary.coverageWarnings.map((w, i) => (
                  <div key={i}>• {w}</div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => setFinalModalOpen(false)}>
                {isAr ? "إغلاق" : "Close"}
              </Button>
              <Button
                size="sm"
                disabled={busy || !finalSummary.canCommit}
                onClick={handleCommitDraft}
              >
                <Users className="w-4 h-4 me-1" />
                {isAr ? "تأكيد وترحيل الاستيراد" : "Confirm & Commit Import"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Sticky Action Footer (§16) */}
      <div className="fixed bottom-0 inset-x-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur px-6 py-3 shadow-lg">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-900">
              {isAr ? "تقدم المراجعة:" : "Review Progress:"} {summary.kpis.progressPct}%
            </span>
            <span className="text-emerald-700">
              {isAr ? "معتمد:" : "Accepted:"} {summary.kpis.acceptedEmployees}
            </span>
            <span className="text-red-700">
              {isAr ? "مستبعد:" : "Rejected:"} {summary.kpis.rejectedEmployees}
            </span>
            <span className="text-amber-700">
              {isAr ? "معلق:" : "Pending:"} {summary.kpis.pendingEmployees}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="danger"
              disabled={busy || summary.status === "COMMITTED"}
              onClick={async () => {
                const ok = await patchDraft(
                  { action: "DISCARD_DRAFT", reason: "Discarded by administrator" },
                  false,
                );
                if (ok) {
                  toast("success", isAr ? "تم إلغاء المسودة دون تعديل الحضور الفعلي" : "Draft discarded safely");
                  router.push("/sources");
                }
              }}
            >
              <Trash2 className="w-3.5 h-3.5 me-1" />
              {isAr ? "إلغاء وحذف المسودة" : "Discard Draft"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                await patchDraft({ action: "SAVE_PROGRESS", activeEmployeeId: selectedEmpId }, false);
                toast("success", isAr ? "تم حفظ المسودة للمتابعة لاحقاً" : "Draft progress saved");
              }}
            >
              <Save className="w-3.5 h-3.5 me-1" />
              {isAr ? "حفظ المسودة" : "Save Draft"}
            </Button>
            <Button
              size="sm"
              disabled={busy || summary.status === "COMMITTED"}
              onClick={openFinalModal}
            >
              <ShieldCheck className="w-3.5 h-3.5 me-1" />
              {isAr ? "المراجعة النهائية والترحيل" : "Final Review & Commit"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
