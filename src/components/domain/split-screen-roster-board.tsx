"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  FormField,
  Input,
  Select,
  Switch,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { Modal, ConfirmDialog, RowActionsMenu } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

export interface RosterShiftTemplate {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  color: string;
  status: string;
  notes?: string | null;
  versions?: Array<Record<string, unknown>>;
}

interface RosterAssignmentRow {
  id: string;
  employeeId: string;
  businessDate: string;
  cellType: "SCHEDULED_SHIFT" | "DAY_OFF" | "LEAVE" | "FLEXIBLE_DAY";
  shiftTemplateVersionId: string | null;
  shiftCode: string | null;
  startAt: string | null;
  endAt: string | null;
  customStartLocal: string | null;
  customEndLocal: string | null;
  isCustomHours: boolean;
  requiredSeconds: number;
  status: "DRAFT" | "PUBLISHED" | "CANCELLED";
  isParallel: boolean;
  note: string | null;
}

interface ScheduledEmpRow {
  id: string;
  employeeCode: string;
  fullName: string;
  fullNameAr: string | null;
  workMode: string;
  branch: { id: string; code: string; nameEn: string; nameAr: string } | null;
  department: { id: string; code: string; nameEn: string; nameAr: string } | null;
  rosterGroup: { id: string; code: string; nameEn: string; nameAr: string; color: string } | null;
  scheduledSecondsInWindow: number;
}

interface FlexibleEmpRow {
  id: string;
  employeeCode: string;
  fullName: string;
  fullNameAr: string | null;
  workMode: "FIXED_HOURS" | "FLEXIBLE" | "OPEN";
  department: { id: string; code: string; nameEn: string; nameAr: string } | null;
  policy: { id: string; code: string; name: string; nameAr: string | null } | null;
  todayStatus: string;
  todayWorkedSeconds: number;
  requiredDailySeconds: number | null;
  requiredMonthlySeconds: number | null;
  scheduleEffectiveFrom: string | null;
}

function addDaysClient(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta));
  return dt.toISOString().slice(0, 10);
}

function enumerateClientDates(fromYmd: string, toYmd: string): string[] {
  const out: string[] = [];
  let cur = fromYmd;
  let guard = 0;
  while (cur <= toYmd && guard < 62) {
    out.push(cur);
    cur = addDaysClient(cur, 1);
    guard += 1;
  }
  return out;
}

export function SplitScreenRosterBoard({
  orgId,
  branches,
  departments,
  onTemplatesLoaded,
}: {
  orgId: string;
  branches: Array<{ id: string; code: string; nameEn: string; nameAr: string }>;
  departments: Array<{ id: string; code: string; nameEn: string; nameAr: string }>;
  onTemplatesLoaded?: (templates: RosterShiftTemplate[]) => void;
}) {
  const locale = useLocale();
  const isAr = locale === "ar";
  const t = useTranslations("shifts");
  const te = useTranslations("employees");
  const tc = useTranslations("common");
  const { localizedName, formatNumber } = useEnumTranslator();
  const { toast } = useToast();

  const todayYmd = new Date().toISOString().slice(0, 10);

  // View & Date Window Controls (§15 Default Monthly Roster Board!)
  const [viewMode, setViewMode] = useState<"WEEKLY" | "MONTHLY" | "CUSTOM">("MONTHLY");
  const [anchorDate, setAnchorDate] = useState(todayYmd);
  const [customToDate, setCustomToDate] = useState(() => addDaysClient(todayYmd, 13));

  const { dateFrom, dateTo } = useMemo(() => {
    if (viewMode === "WEEKLY") {
      return { dateFrom: anchorDate, dateTo: addDaysClient(anchorDate, 6) };
    }
    if (viewMode === "MONTHLY") {
      const [y, m] = anchorDate.split("-").map(Number);
      const start = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
      const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
      const end = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
      return { dateFrom: start, dateTo: end };
    }
    return {
      dateFrom: anchorDate,
      dateTo: customToDate >= anchorDate ? customToDate : anchorDate,
    };
  }, [viewMode, anchorDate, customToDate]);

  const dateColumns = useMemo(
    () => enumerateClientDates(dateFrom, dateTo),
    [dateFrom, dateTo],
  );

  // Server-Side Filters & Pagination (§05 — Removes 40-employee limit!)
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [rosterGroupFilter, setRosterGroupFilter] = useState("");
  const [empCatFilter, setEmpCatFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [flexPage, setFlexPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
      setFlexPage(1);
    }, 280);
    return () => clearTimeout(timer);
  }, [search]);

  // Workspace State
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [templates, setTemplates] = useState<RosterShiftTemplate[]>([]);
  const [rosterGroups, setRosterGroups] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string; color: string }>
  >([]);
  const [leaveTypes, setLeaveTypes] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [empCategories, setEmpCategories] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [policies, setPolicies] = useState<
    Array<{ id: string; code: string; name: string; nameAr: string | null }>
  >([]);

  const [scheduledRows, setScheduledRows] = useState<ScheduledEmpRow[]>([]);
  const [scheduledTotal, setScheduledTotal] = useState(0);
  const [flexibleRows, setFlexibleRows] = useState<FlexibleEmpRow[]>([]);
  const [flexibleTotal, setFlexibleTotal] = useState(0);
  const [rosterCells, setRosterCells] = useState<RosterAssignmentRow[]>([]);
  const [dailyTotals, setDailyTotals] = useState<
    Record<string, { shifts: number; hours: number; dayOffs: number }>
  >({});
  const [summary, setSummary] = useState<{
    draftCount: number;
    publishedCount: number;
    lockedDates: string[];
  }>({ draftCount: 0, publishedCount: 0, lockedDates: [] });

  // Quick Stamp Mode (§08) vs Normal Structured Cell Editor (§06)
  const [stampTool, setStampTool] = useState<string>(""); // "" = off (normal click opens Cell Editor), "TPL:<id>" | "DAY_OFF" | "CLEAR"
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);

  // Structured Cell Editor Modal (§06)
  const [cellEditor, setCellEditor] = useState<{
    employee: ScheduledEmpRow;
    businessDate: string;
    tab: "TEMPLATE" | "CUSTOM" | "DAY_OFF" | "FLEXIBLE" | "LEAVE";
    shiftTemplateId: string;
    mode: "REPLACE" | "ADD_PARALLEL";
    customCode: string;
    customStart: string;
    customEnd: string;
    crossesMidnight: boolean;
    requiredHours: number;
    leaveTypeId: string;
    note: string;
    publishImmediately: boolean;
  } | null>(null);

  // Bulk Scheduling & Pattern Wizard Modal (§08)
  const [bulkModal, setBulkModal] = useState<{
    operation:
      | "BULK_ASSIGN_SHIFT"
      | "BULK_ASSIGN_DAY_OFF"
      | "BULK_CLEAR"
      | "COPY_PERIOD"
      | "APPLY_PATTERN";
    scopeMode: "SELECTED_EMPLOYEES" | "DEPARTMENT" | "ROSTER_GROUP" | "ALL_FILTERED";
    departmentId: string;
    rosterGroupId: string;
    dateFrom: string;
    dateTo: string;
    shiftTemplateId: string;
    replaceExisting: boolean;
    publishImmediately: boolean;
    copyPreset: "PREV_WEEK" | "PREV_MONTH" | "ARBITRARY";
    sourceDateFrom: string;
    sourceDateTo: string;
    patternSteps: Array<{
      cellType: "SCHEDULED_SHIFT" | "DAY_OFF" | "FLEXIBLE_DAY";
      shiftTemplateId: string;
    }>;
    rotateAcrossEmployees: boolean;
  } | null>(null);
  const [bulkPreview, setBulkPreview] = useState<Record<string, unknown> | null>(
    null,
  );

  // Schedule Publish & Recalculation Confirmation Modal (§09)
  const [publishModal, setPublishModal] = useState<{
    recalculationMode: "EXECUTE" | "PREVIEW" | "NONE";
    previewStats: Record<string, unknown> | null;
  } | null>(null);

  const [undoConfirmOpen, setUndoConfirmOpen] = useState(false);

  // Move Between Scheduled <-> Flexible Workforce Modal (§05 Section B)
  const [transitionModal, setTransitionModal] = useState<{
    employeeId: string;
    employeeName: string;
    targetMode: "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN";
    policyId: string;
    rosterGroupId: string;
    requiredMonthlyHours: string;
    effectiveFrom: string;
  } | null>(null);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        ...(orgId ? { organizationId: orgId } : {}),
        dateFrom,
        dateTo,
        page: String(page),
        pageSize: String(pageSize),
        flexPage: String(flexPage),
        flexPageSize: "25",
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(branchFilter ? { branchId: branchFilter } : {}),
        ...(deptFilter ? { departmentId: deptFilter } : {}),
        ...(rosterGroupFilter ? { rosterGroupId: rosterGroupFilter } : {}),
        ...(empCatFilter ? { employmentCategoryId: empCatFilter } : {}),
      });
      const res = await fetch(`/api/v1/shifts?${qs.toString()}`).then((r) =>
        r.json(),
      );
      if (res.ok) {
        const d = res.data;
        const activeTpls = (d.templates ?? []).filter(
          (t: RosterShiftTemplate) => t.status === "ACTIVE",
        );
        setTemplates(activeTpls);
        onTemplatesLoaded?.(d.templates ?? []);
        setRosterGroups(d.rosterGroups ?? []);
        setLeaveTypes(d.leaveTypes ?? []);
        setEmpCategories(d.employmentCategories ?? []);
        setPolicies(d.policies ?? []);
        setScheduledRows(d.scheduledWorkforce?.rows ?? []);
        setScheduledTotal(d.scheduledWorkforce?.total ?? 0);
        setFlexibleRows(d.flexibleWorkforce?.rows ?? []);
        setFlexibleTotal(d.flexibleWorkforce?.total ?? 0);
        setRosterCells(d.roster ?? []);
        setDailyTotals(d.dailyTotals ?? {});
        setSummary(
          d.summary ?? { draftCount: 0, publishedCount: 0, lockedDates: [] },
        );
      }
    } finally {
      setLoading(false);
    }
  }, [
    orgId,
    dateFrom,
    dateTo,
    page,
    pageSize,
    flexPage,
    debouncedSearch,
    branchFilter,
    deptFilter,
    rosterGroupFilter,
    empCatFilter,
    onTemplatesLoaded,
  ]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const tplByCode = useMemo(
    () => new Map(templates.map((tp) => [tp.code, tp])),
    [templates],
  );

  const cellLookup = useMemo(() => {
    const map = new Map<string, RosterAssignmentRow[]>();
    for (const r of rosterCells) {
      const ymd = String(r.businessDate).slice(0, 10);
      const key = `${r.employeeId}|${ymd}`;
      const list = map.get(key) ?? [];
      list.push(r);
      map.set(key, list);
    }
    return map;
  }, [rosterCells]);

  const lockedDateSet = useMemo(
    () => new Set(summary.lockedDates),
    [summary.lockedDates],
  );

  function shiftPeriod(direction: -1 | 1) {
    if (viewMode === "WEEKLY") {
      setAnchorDate((prev) => addDaysClient(prev, direction * 7));
    } else if (viewMode === "MONTHLY") {
      const [y, m] = anchorDate.split("-").map(Number);
      const dt = new Date(Date.UTC(y!, m! - 1 + direction, 1));
      setAnchorDate(dt.toISOString().slice(0, 10));
    } else {
      const span = Math.max(1, dateColumns.length);
      setAnchorDate((prev) => addDaysClient(prev, direction * span));
      setCustomToDate((prev) => addDaysClient(prev, direction * span));
    }
  }

  async function handleCellClick(emp: ScheduledEmpRow, ymd: string) {
    if (lockedDateSet.has(ymd)) {
      toast("error", t("lockedDateWarning"));
      return;
    }

    // If Quick Stamp Tool is explicitly active (§08), stamp cleanly:
    if (stampTool) {
      if (stampTool === "CLEAR") {
        const res = await fetch("/api/v1/shifts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            op: "CELL_ACTION",
            data: {
              action: "CLEAR_CELL",
              organizationId: orgId,
              employeeId: emp.id,
              businessDate: ymd,
            },
          }),
        }).then((r) => r.json());
        if (!res.ok) {
          toast("error", res.error?.message ?? tc("operationFailed"));
          return;
        }
        await loadWorkspace();
        return;
      }
      if (stampTool === "DAY_OFF") {
        const res = await fetch("/api/v1/shifts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            op: "CELL_ACTION",
            data: {
              action: "SET_DAY_OFF",
              organizationId: orgId,
              employeeId: emp.id,
              businessDate: ymd,
              publishImmediately: true,
            },
          }),
        }).then((r) => r.json());
        if (!res.ok) {
          toast("error", res.error?.message ?? tc("operationFailed"));
          return;
        }
        await loadWorkspace();
        return;
      }
      if (stampTool.startsWith("TPL:")) {
        const tplId = stampTool.slice(4);
        const res = await fetch("/api/v1/shifts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            op: "CELL_ACTION",
            data: {
              action: "SET_SHIFT_TEMPLATE",
              organizationId: orgId,
              employeeId: emp.id,
              businessDate: ymd,
              shiftTemplateId: tplId,
              mode: "REPLACE",
              publishImmediately: true,
            },
          }),
        }).then((r) => r.json());
        if (!res.ok) {
          toast("error", res.error?.message ?? tc("operationFailed"));
          return;
        }
        await loadWorkspace();
        return;
      }
    }

    // Normal click: ALWAYS open the Structured Roster Cell Editor (§06)!
    setCellEditor({
      employee: emp,
      businessDate: ymd,
      tab: "TEMPLATE",
      shiftTemplateId: templates[0]?.id ?? "",
      mode: "REPLACE",
      customCode: "CUSTOM",
      customStart: "08:00",
      customEnd: "16:00",
      crossesMidnight: false,
      requiredHours: 8,
      leaveTypeId: leaveTypes[0]?.id ?? "",
      note: "",
      publishImmediately: true,
    });
  }

  async function submitCellEditorWithMode(publishImmediately: boolean) {
    if (!cellEditor || !orgId) return;
    setSubmitting(true);
    try {
      let payload: Record<string, unknown>;
      if (cellEditor.tab === "TEMPLATE") {
        payload = {
          action: "SET_SHIFT_TEMPLATE",
          organizationId: orgId,
          employeeId: cellEditor.employee.id,
          businessDate: cellEditor.businessDate,
          shiftTemplateId: cellEditor.shiftTemplateId,
          mode: cellEditor.mode,
          note: cellEditor.note || undefined,
          publishImmediately,
        };
      } else if (cellEditor.tab === "CUSTOM") {
        payload = {
          action: "SET_CUSTOM_SHIFT",
          organizationId: orgId,
          employeeId: cellEditor.employee.id,
          businessDate: cellEditor.businessDate,
          shiftCode: cellEditor.customCode,
          startTime: cellEditor.customStart,
          endTime: cellEditor.customEnd,
          crossesMidnight: cellEditor.crossesMidnight,
          requiredSeconds: Math.round(cellEditor.requiredHours * 3600),
          mode: cellEditor.mode,
          note: cellEditor.note || undefined,
          publishImmediately,
        };
      } else if (cellEditor.tab === "DAY_OFF") {
        payload = {
          action: "SET_DAY_OFF",
          organizationId: orgId,
          employeeId: cellEditor.employee.id,
          businessDate: cellEditor.businessDate,
          note: cellEditor.note || undefined,
          publishImmediately,
        };
      } else if (cellEditor.tab === "FLEXIBLE") {
        payload = {
          action: "SET_FLEXIBLE_DAY",
          organizationId: orgId,
          employeeId: cellEditor.employee.id,
          businessDate: cellEditor.businessDate,
          requiredSeconds: Math.round(cellEditor.requiredHours * 3600),
          note: cellEditor.note || undefined,
          publishImmediately,
        };
      } else {
        payload = {
          action: "SET_LEAVE",
          organizationId: orgId,
          employeeId: cellEditor.employee.id,
          businessDate: cellEditor.businessDate,
          leaveTypeId: cellEditor.leaveTypeId,
          note: cellEditor.note || undefined,
        };
      }

      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "CELL_ACTION", data: payload }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast(
        "success",
        publishImmediately
          ? isAr
            ? "تم حفظ وتطبيق الوردية وإعادة احتساب الحضور تلقائياً"
            : "Saved, published, and recalculated attendance automatically"
          : isAr
            ? "تم حفظ الوردية كمسودة تخطيط (لن تطبق على الحضور حتى النشر)"
            : "Saved as planning draft (will not affect attendance until published)",
      );
      setCellEditor(null);
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitCellEditor(e: FormEvent) {
    e.preventDefault();
    await submitCellEditorWithMode(cellEditor?.publishImmediately ?? true);
  }

  async function removeSingleAssignment(assignmentId: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CELL_ACTION",
          data: {
            action: "REMOVE_SINGLE_ASSIGNMENT",
            organizationId: orgId,
            assignmentId,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  }

  async function clearEntireCell(employeeId: string, businessDate: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CELL_ACTION",
          data: {
            action: "CLEAR_CELL",
            organizationId: orgId,
            employeeId,
            businessDate,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setCellEditor(null);
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  }

  function buildBulkPayload(dryRunPreview: boolean) {
    if (!bulkModal) return null;
    const targetScope: Record<string, unknown> = {};
    if (bulkModal.scopeMode === "SELECTED_EMPLOYEES") {
      targetScope.employeeIds = selectedEmpIds;
    } else if (bulkModal.scopeMode === "DEPARTMENT") {
      targetScope.departmentId = bulkModal.departmentId || deptFilter || undefined;
    } else if (bulkModal.scopeMode === "ROSTER_GROUP") {
      targetScope.rosterGroupId =
        bulkModal.rosterGroupId || rosterGroupFilter || undefined;
    } else {
      if (branchFilter) targetScope.branchId = branchFilter;
      if (deptFilter) targetScope.departmentId = deptFilter;
      if (rosterGroupFilter) targetScope.rosterGroupId = rosterGroupFilter;
    }

    let sourceDateFrom = bulkModal.sourceDateFrom;
    let sourceDateTo = bulkModal.sourceDateTo;
    if (bulkModal.operation === "COPY_PERIOD") {
      if (bulkModal.copyPreset === "PREV_WEEK") {
        sourceDateFrom = addDaysClient(bulkModal.dateFrom, -7);
        sourceDateTo = addDaysClient(bulkModal.dateTo, -7);
      } else if (bulkModal.copyPreset === "PREV_MONTH") {
        sourceDateFrom = addDaysClient(bulkModal.dateFrom, -28);
        sourceDateTo = addDaysClient(bulkModal.dateTo, -28);
      }
    }

    return {
      organizationId: orgId,
      operation: bulkModal.operation,
      dryRunPreview,
      targetScope,
      dateFrom: bulkModal.dateFrom,
      dateTo: bulkModal.dateTo,
      shiftTemplateId: bulkModal.shiftTemplateId || undefined,
      replaceExisting: bulkModal.replaceExisting,
      publishImmediately: bulkModal.publishImmediately,
      sourceDateFrom: sourceDateFrom || undefined,
      sourceDateTo: sourceDateTo || undefined,
      patternSteps:
        bulkModal.operation === "APPLY_PATTERN"
          ? bulkModal.patternSteps.map((s) => ({
              cellType: s.cellType,
              shiftTemplateId:
                s.cellType === "SCHEDULED_SHIFT" ? s.shiftTemplateId : null,
            }))
          : undefined,
      rotateAcrossEmployees: bulkModal.rotateAcrossEmployees,
    };
  }

  async function runBulkSchedule(
    dryRunPreview: boolean,
    overridePublishImmediately?: boolean,
  ) {
    const body = buildBulkPayload(dryRunPreview);
    if (!body) return;
    if (overridePublishImmediately !== undefined) {
      body.publishImmediately = overridePublishImmediately;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "BULK_OPERATION", data: body }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      if (dryRunPreview) {
        setBulkPreview(res.data);
      } else {
        toast("success", tc("operationSucceeded"));
        setBulkModal(null);
        setBulkPreview(null);
        await loadWorkspace();
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function openPublishModal() {
    if (!orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PUBLISH_SCHEDULE",
          data: {
            organizationId: orgId,
            dateFrom,
            dateTo,
            branchId: branchFilter || undefined,
            departmentId: deptFilter || undefined,
            rosterGroupId: rosterGroupFilter || undefined,
            previewOnly: true,
            recalculationMode: "EXECUTE",
          },
        }),
      }).then((r) => r.json());
      setPublishModal({
        recalculationMode: "EXECUTE",
        previewStats: res.ok ? res.data : null,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmPublishSchedule(e: FormEvent) {
    e.preventDefault();
    if (!publishModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PUBLISH_SCHEDULE",
          data: {
            organizationId: orgId,
            dateFrom,
            dateTo,
            branchId: branchFilter || undefined,
            departmentId: deptFilter || undefined,
            rosterGroupId: rosterGroupFilter || undefined,
            previewOnly: false,
            recalculationMode: publishModal.recalculationMode,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setPublishModal(null);
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  }

  async function exportRosterFile(format: "XLSX" | "CSV") {
    if (!orgId) return;
    const resp = await fetch("/api/v1/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "EXPORT_ROSTER",
        organizationId: orgId,
        dateFrom,
        dateTo,
        format,
        branchId: branchFilter || undefined,
        departmentId: deptFilter || undefined,
        rosterGroupId: rosterGroupFilter || undefined,
      }),
    });
    if (!resp.ok) {
      toast("error", tc("operationFailed"));
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `roster-${dateFrom}-to-${dateTo}.${format.toLowerCase()}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function submitWorkforceTransition(e: FormEvent) {
    e.preventDefault();
    if (!transitionModal) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/employees/${transitionModal.employeeId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CHANGE_ARRANGEMENT",
          data: {
            workMode: transitionModal.targetMode,
            policyId: transitionModal.policyId || null,
            rosterGroupId: transitionModal.rosterGroupId || null,
            requiredMonthlySeconds: transitionModal.requiredMonthlyHours
              ? Math.round(Number(transitionModal.requiredMonthlyHours) * 3600)
              : null,
            effectiveFrom: transitionModal.effectiveFrom,
            reason: "Split-Screen Roster arrangement update",
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setTransitionModal(null);
      await loadWorkspace();
    } finally {
      setSubmitting(false);
    }
  }

  const totalScheduledPages = Math.max(1, Math.ceil(scheduledTotal / pageSize));
  const currentCellItems = cellEditor
    ? cellLookup.get(`${cellEditor.employee.id}|${cellEditor.businessDate}`) ?? []
    : [];

  return (
    <div className="space-y-6">
      {/* Top Schedule Status & KPI Strip (§09) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <StatCard
          label={t("scheduledWorkforceTitle")}
          value={formatNumber(scheduledTotal)}
          subValue={`${dateFrom} → ${dateTo}`}
          tone="emerald"
        />
        <StatCard
          label={t("flexibleWorkforceTitle")}
          value={formatNumber(flexibleTotal)}
          subValue={t("flexibleSubtitle")}
          tone="sky"
        />
        <StatCard
          label={t("unpublishedDrafts")}
          value={formatNumber(summary.draftCount)}
          subValue={`${t("publishedCells")}: ${formatNumber(summary.publishedCount)}`}
          tone={summary.draftCount > 0 ? "amber" : "emerald"}
        />
        <StatCard
          label={t("lockedPeriodDates")}
          value={formatNumber(summary.lockedDates.length)}
          subValue={
            summary.lockedDates.length > 0
              ? t("lockedDateWarning")
              : t("allDatesEditable")
          }
          tone={summary.lockedDates.length > 0 ? "rose" : "slate"}
        />
      </div>

      {/* §15 Prominent Warning Banner When Unpublished Drafts Exist */}
      {summary.draftCount > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3 no-print">
          <span>
            <strong>
              {isAr
                ? `تنبيه هام: يوجد ${summary.draftCount} وردية محفوظة كمسودة غير منشورة في هذه الفترة. `
                : `Important: ${summary.draftCount} unpublished draft shift assignment(s) exist in this period. `}
            </strong>
            {isAr
              ? "مسودات الجدول مخصصة للتخطيط المسبق فقط ولن تدخل في احتساب الحضور الفعلي حتى يتم نشرها وتطبيقها."
              : "Draft schedules are for planning only and do NOT affect attendance calculation until published and applied."}
          </span>
          <Button
            size="sm"
            variant="primary"
            onClick={() => void openPublishModal()}
          >
            {isAr ? "نشر وتطبيق المسودات الآن" : "Publish & Apply Drafts Now"}
          </Button>
        </div>
      )}

      {/* Unified Period, Filter, Stamp & Action Bar (§05 & §08) */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* View Mode & Period Navigation */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
              {(["WEEKLY", "MONTHLY", "CUSTOM"] as const).map((vm) => (
                <button
                  key={vm}
                  type="button"
                  onClick={() => setViewMode(vm)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    viewMode === vm
                      ? "bg-emerald-700 text-white"
                      : "text-slate-700 hover:bg-slate-200/70"
                  }`}
                >
                  {t(`viewModes.${vm}`)}
                </button>
              ))}
            </div>

            <Button size="sm" variant="outline" onClick={() => shiftPeriod(-1)}>
              ‹
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAnchorDate(todayYmd)}
            >
              {t("todayBtn")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => shiftPeriod(1)}>
              ›
            </Button>

            <Input
              type="date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="w-36 font-mono text-xs"
            />
            {viewMode === "CUSTOM" && (
              <Input
                type="date"
                value={customToDate}
                onChange={(e) => setCustomToDate(e.target.value)}
                className="w-36 font-mono text-xs"
              />
            )}
          </div>

          {/* Bulk, Undo, Export, Print & Publish Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setBulkPreview(null);
                setBulkModal({
                  operation: "BULK_ASSIGN_SHIFT",
                  scopeMode:
                    selectedEmpIds.length > 0
                      ? "SELECTED_EMPLOYEES"
                      : "ALL_FILTERED",
                  departmentId: deptFilter,
                  rosterGroupId: rosterGroupFilter,
                  dateFrom,
                  dateTo,
                  shiftTemplateId: templates[0]?.id ?? "",
                  replaceExisting: true,
                  publishImmediately: false,
                  copyPreset: "PREV_WEEK",
                  sourceDateFrom: addDaysClient(dateFrom, -7),
                  sourceDateTo: addDaysClient(dateTo, -7),
                  patternSteps: [
                    {
                      cellType: "SCHEDULED_SHIFT",
                      shiftTemplateId: templates[0]?.id ?? "",
                    },
                    {
                      cellType: "SCHEDULED_SHIFT",
                      shiftTemplateId: templates[0]?.id ?? "",
                    },
                    { cellType: "DAY_OFF", shiftTemplateId: "" },
                  ],
                  rotateAcrossEmployees: false,
                });
              }}
            >
              {t("bulkToolsBtn")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={summary.draftCount === 0}
              onClick={() => setUndoConfirmOpen(true)}
            >
              {t("undoDrafts")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportRosterFile("XLSX")}
            >
              XLSX
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportRosterFile("CSV")}
            >
              CSV
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => window.print()}
            >
              {tc("print")}
            </Button>
            <Button
              size="sm"
              onClick={() => void openPublishModal()}
              loading={submitting}
            >
              {t("publishSchedule")} ({formatNumber(summary.draftCount)})
            </Button>
          </div>
        </div>

        {/* Filter Row + Quick Stamp Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tc("searchPlaceholder")}
              className="w-48"
            />
            <Select
              value={branchFilter}
              onChange={(e) => {
                setBranchFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="">
                {tc("all")} — {te("branch")}
              </option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} — {localizedName(b.nameAr, b.nameEn)}
                </option>
              ))}
            </Select>
            <Select
              value={deptFilter}
              onChange={(e) => {
                setDeptFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="">
                {tc("all")} — {te("department")}
              </option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {localizedName(d.nameAr, d.nameEn)}
                </option>
              ))}
            </Select>
            <Select
              value={rosterGroupFilter}
              onChange={(e) => {
                setRosterGroupFilter(e.target.value);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="">
                {tc("all")} — {te("rosterGroup")}
              </option>
              {rosterGroups.map((rg) => (
                <option key={rg.id} value={rg.id}>
                  {rg.code} — {localizedName(rg.nameAr, rg.nameEn)}
                </option>
              ))}
            </Select>
            {empCategories.length > 0 && (
              <Select
                value={empCatFilter}
                onChange={(e) => {
                  setEmpCatFilter(e.target.value);
                  setPage(1);
                }}
                className="w-40"
              >
                <option value="">{tc("all")}</option>
                {empCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {localizedName(c.nameAr, c.nameEn)}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {/* Quick Stamp Tool (§08) */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-600">
              {t("quickStampLabel")}:
            </span>
            <Select
              value={stampTool}
              onChange={(e) => setStampTool(e.target.value)}
              className="w-48"
            >
              <option value="">{t("stampOffCellEditor")}</option>
              {templates.map((tp) => (
                <option key={tp.id} value={`TPL:${tp.id}`}>
                  {tp.code} — {localizedName(tp.nameAr, tp.name)}
                </option>
              ))}
              <option value="DAY_OFF">{t("assignDayOff")}</option>
              <option value="CLEAR">{t("clearCell")}</option>
            </Select>
          </div>
        </div>

        {/* Shift Color Legend */}
        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-600">
          <span className="font-semibold">{t("shiftLegend")}:</span>
          {templates.map((tp) => (
            <span
              key={tp.id}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50"
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: tp.color }}
              />
              <span className="font-mono font-bold text-slate-900">
                {tp.code}
              </span>
              <span>{localizedName(tp.nameAr, tp.name)}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-300 bg-amber-50 text-amber-900 font-semibold">
            * {t("draftIndicator")}
          </span>
        </div>
      </div>

      {/* =================================================================== */}
      {/* SECTION A: SCHEDULED WORKFORCE GRID (§05)                           */}
      {/* =================================================================== */}
      <DataCard
        title={`${t("sectionAScheduledTitle")} (${formatNumber(scheduledTotal)})`}
        actions={
          <div className="flex items-center gap-2 text-xs no-print">
            <Select
              value={String(pageSize)}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="w-24"
            >
              <option value="25">25 / p</option>
              <option value="50">50 / p</option>
              <option value="100">100 / p</option>
            </Select>
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {tc("previous")}
            </Button>
            <span className="font-mono">
              {page} / {totalScheduledPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalScheduledPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {tc("next")}
            </Button>
          </div>
        }
      >
        {loading ? (
          <Skeleton className="h-64 w-full" />
        ) : scheduledRows.length === 0 ? (
          <EmptyState title={tc("noResultsTitle")} />
        ) : (
          <div className="overflow-x-auto max-h-[620px] enterprise-scroll border border-slate-200 rounded-xl">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700 shadow-2xs">
                <tr>
                  <th className="sticky start-0 z-30 bg-slate-100 p-2.5 border-b border-e border-slate-200 text-start min-w-56">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={
                          scheduledRows.length > 0 &&
                          scheduledRows.every((r) =>
                            selectedEmpIds.includes(r.id),
                          )
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedEmpIds(scheduledRows.map((r) => r.id));
                          } else {
                            setSelectedEmpIds([]);
                          }
                        }}
                      />
                      <span>{tc("name")}</span>
                    </label>
                  </th>
                  <th className="p-2 border-b border-e border-slate-200 text-center min-w-20">
                    {t("scheduledHours")}
                  </th>
                  {dateColumns.map((ymd) => (
                    <th
                      key={ymd}
                      className={`p-2 border-b border-e border-slate-200 font-mono text-center min-w-28 ${
                        lockedDateSet.has(ymd)
                          ? "bg-purple-50 text-purple-900"
                          : ymd === todayYmd
                            ? "bg-emerald-50 text-emerald-900"
                            : ""
                      }`}
                    >
                      <div>{ymd.slice(5)}</div>
                      {lockedDateSet.has(ymd) && (
                        <div className="text-[10px] font-sans">LOCKED</div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scheduledRows.map((emp) => {
                  const checked = selectedEmpIds.includes(emp.id);
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/60">
                      <td className="sticky start-0 z-10 bg-white p-2.5 border-b border-e border-slate-200 align-top">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedEmpIds((prev) => [...prev, emp.id]);
                                } else {
                                  setSelectedEmpIds((prev) =>
                                    prev.filter((x) => x !== emp.id),
                                  );
                                }
                              }}
                              className="mt-0.5"
                            />
                            <div>
                              <Link
                                href={`/employees/${emp.id}`}
                                className="font-semibold text-slate-900 hover:text-emerald-800 hover:underline block"
                              >
                                {localizedName(emp.fullNameAr, emp.fullName)}
                              </Link>
                              <div className="font-mono text-[11px] text-slate-500">
                                {emp.employeeCode}
                                {emp.department
                                  ? ` · ${emp.department.code}`
                                  : ""}
                              </div>
                            </div>
                          </label>
                          <RowActionsMenu
                            items={[
                              {
                                key: "toFlex",
                                label: te("moveToFlexibleAttendance"),
                                onClick: () =>
                                  setTransitionModal({
                                    employeeId: emp.id,
                                    employeeName: localizedName(
                                      emp.fullNameAr,
                                      emp.fullName,
                                    ),
                                    targetMode: "FLEXIBLE",
                                    policyId: "",
                                    rosterGroupId: "",
                                    requiredMonthlyHours: "176",
                                    effectiveFrom: todayYmd,
                                  }),
                              },
                            ]}
                          />
                        </div>
                      </td>

                      <td className="p-2 border-b border-e border-slate-200 text-center font-mono font-semibold text-slate-800 align-middle">
                        {formatSecondsHm(emp.scheduledSecondsInWindow)}
                      </td>

                      {dateColumns.map((ymd) => {
                        const items =
                          cellLookup.get(`${emp.id}|${ymd}`) ?? [];
                        const isLocked = lockedDateSet.has(ymd);
                        return (
                          <td
                            key={`${emp.id}:${ymd}`}
                            onClick={() => void handleCellClick(emp, ymd)}
                            data-testid={`roster-cell-${emp.employeeCode}-${ymd}`}
                            className={`p-1.5 border-b border-e border-slate-200 align-top h-14 transition-colors ${
                              isLocked
                                ? "bg-purple-50/40 cursor-not-allowed"
                                : "cursor-pointer hover:bg-emerald-50/50"
                            }`}
                          >
                            <div className="space-y-1">
                              {items.length === 0 && (
                                <div className="px-1.5 py-0.5 rounded text-[11px] font-medium text-slate-400 bg-slate-50 border border-slate-100 text-center">
                                  {isAr ? "دوام مرن" : "Flexible"}
                                </div>
                              )}
                              {items.map((it) => {
                                const tplColor =
                                  (it.shiftCode
                                    ? tplByCode.get(it.shiftCode)?.color
                                    : null) ?? "#059669";
                                const isDraft = it.status === "DRAFT";

                                if (it.cellType === "DAY_OFF") {
                                  return (
                                    <div
                                      key={it.id}
                                      className={`px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
                                        isDraft
                                          ? "border-dashed border-slate-400 bg-slate-100 text-slate-700"
                                          : "border-slate-300 bg-slate-100 text-slate-800"
                                      }`}
                                    >
                                      OFF{isDraft ? " *" : ""}
                                    </div>
                                  );
                                }
                                if (it.cellType === "LEAVE") {
                                  return (
                                    <div
                                      key={it.id}
                                      className="px-1.5 py-0.5 rounded text-[11px] font-semibold border border-sky-300 bg-sky-50 text-sky-900"
                                    >
                                      {it.shiftCode ?? "LEAVE"}
                                    </div>
                                  );
                                }
                                if (it.cellType === "FLEXIBLE_DAY") {
                                  return (
                                    <div
                                      key={it.id}
                                      className={`px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
                                        isDraft
                                          ? "border-dashed border-teal-400 bg-teal-50 text-teal-900"
                                          : "border-teal-300 bg-teal-50 text-teal-900"
                                      }`}
                                    >
                                      FLEX ({Math.round(it.requiredSeconds / 3600)}h)
                                      {isDraft ? " *" : ""}
                                    </div>
                                  );
                                }

                                return (
                                  <div
                                    key={it.id}
                                    style={{
                                      borderInlineStartWidth: "3px",
                                      borderInlineStartColor: tplColor,
                                    }}
                                    className={`px-1.5 py-0.5 rounded text-[11px] border flex items-center justify-between gap-1 ${
                                      isDraft
                                        ? "border-dashed border-amber-400 bg-amber-50/70 text-slate-900"
                                        : "border-slate-200 bg-white text-slate-900 shadow-2xs"
                                    }`}
                                  >
                                    <span className="font-mono font-bold truncate">
                                      {it.shiftCode ?? "SHIFT"}
                                      {it.isParallel ? "+" : ""}
                                    </span>
                                    {isDraft && (
                                      <span className="text-[10px] font-bold text-amber-800">
                                        *
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              {/* Daily Staffing Totals Row (§05) */}
              <tfoot className="bg-slate-50 font-semibold text-slate-700 border-t-2 border-slate-300">
                <tr>
                  <td className="sticky start-0 z-10 bg-slate-50 p-2 border-e border-slate-200">
                    {t("dailyStaffingTotals")}
                  </td>
                  <td className="p-2 border-e border-slate-200 text-center font-mono">
                    —
                  </td>
                  {dateColumns.map((ymd) => {
                    const tot = dailyTotals[ymd];
                    return (
                      <td
                        key={`tot:${ymd}`}
                        className="p-1.5 border-e border-slate-200 text-center font-mono text-[11px]"
                      >
                        <div>
                          {tot ? `${tot.shifts} ${t("shiftsShort")}` : "0"}
                        </div>
                        <div className="text-slate-500">
                          {tot ? `${Math.round(tot.hours)}h` : "0h"}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </DataCard>

      {/* Unified Roster Board (§07): Section B hidden when unified grid holds all employees */}
      {flexibleRows.length > 0 && (
      <DataCard
        title={`${t("sectionBFlexibleTitle")} (${formatNumber(flexibleTotal)})`}
      >
        {flexibleRows.length === 0 ? (
          <EmptyState title={t("noFlexibleEmployees")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 text-start">{tc("name")}</th>
                  <th className="py-2.5 px-3 text-start">{te("department")}</th>
                  <th className="py-2.5 px-3 text-start">{te("workModeLabel")}</th>
                  <th className="py-2.5 px-3 text-start">{te("assignedPolicy")}</th>
                  <th className="py-2.5 px-3 text-start">{t("todayStatus")}</th>
                  <th className="py-2.5 px-3 text-start">{t("todayDuration")}</th>
                  <th className="py-2.5 px-3 text-start">
                    {te("monthlyHoursTarget")}
                  </th>
                  <th className="py-2.5 px-3 text-end">{tc("actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {flexibleRows.map((fe) => (
                  <tr key={fe.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <Link
                        href={`/employees/${fe.id}`}
                        className="font-semibold text-slate-900 hover:underline"
                      >
                        {localizedName(fe.fullNameAr, fe.fullName)}
                      </Link>
                      <div className="font-mono text-[11px] text-slate-500">
                        {fe.employeeCode}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      {fe.department
                        ? localizedName(
                            fe.department.nameAr,
                            fe.department.nameEn,
                          )
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge value={fe.workMode} />
                    </td>
                    <td className="py-2.5 px-3">
                      {fe.policy
                        ? localizedName(fe.policy.nameAr, fe.policy.name)
                        : tc("default")}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge value={fe.todayStatus} />
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold">
                      {formatSecondsHm(fe.todayWorkedSeconds)}
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      {fe.requiredMonthlySeconds
                        ? formatSecondsHm(fe.requiredMonthlySeconds)
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-end">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setTransitionModal({
                            employeeId: fe.id,
                            employeeName: localizedName(
                              fe.fullNameAr,
                              fe.fullName,
                            ),
                            targetMode: "SCHEDULED_ROSTER",
                            policyId: fe.policy?.id ?? "",
                            rosterGroupId: rosterGroups[0]?.id ?? "",
                            requiredMonthlyHours: fe.requiredMonthlySeconds
                              ? String(fe.requiredMonthlySeconds / 3600)
                              : "",
                            effectiveFrom: todayYmd,
                          })
                        }
                      >
                        {te("moveToScheduledRoster")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>
      )}

      {/* =================================================================== */}
      {/* COMPLETE ROSTER CELL EDITOR MODAL (§06 & §15 Save & Apply vs Draft) */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(cellEditor)}
        onClose={() => setCellEditor(null)}
        title={
          cellEditor
            ? `${localizedName(cellEditor.employee.fullNameAr, cellEditor.employee.fullName)} — ${cellEditor.businessDate}`
            : t("cellEditorTitle")
        }
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button variant="outline" onClick={() => setCellEditor(null)}>
              {tc("cancel")}
            </Button>
            {cellEditor?.tab !== "LEAVE" && (
              <Button
                variant="secondary"
                loading={submitting}
                onClick={() => void submitCellEditorWithMode(false)}
              >
                {isAr ? "حفظ كمسودة (Save Draft)" : "Save Draft"}
              </Button>
            )}
            <Button
              variant="primary"
              loading={submitting}
              onClick={() => void submitCellEditorWithMode(true)}
            >
              {isAr ? "حفظ وتطبيق فوراً (Save and Apply)" : "Save and Apply"}
            </Button>
          </>
        }
      >
        {cellEditor && (
          <div className="space-y-4">
            {/* Existing Assignments in Cell with Individual Remove */}
            {currentCellItems.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    {t("existingCellAssignments")}
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() =>
                      void clearEntireCell(
                        cellEditor.employee.id,
                        cellEditor.businessDate,
                      )
                    }
                  >
                    {t("clearCell")}
                  </Button>
                </div>
                {currentCellItems.map((ci) => (
                  <div
                    key={ci.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-200 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <StatusBadge value={ci.cellType} />
                      <span className="font-mono font-bold">
                        {ci.shiftCode ?? "—"}
                      </span>
                      <StatusBadge value={ci.status} />
                      {ci.note && (
                        <span className="text-slate-500">({ci.note})</span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeSingleAssignment(ci.id)}
                    >
                      {tc("delete")}
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {/* Cell Action Type Selector */}
            <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
              {(
                [
                  ["TEMPLATE", t("assignTemplateTab")],
                  ["CUSTOM", t("customHoursTab")],
                  ["DAY_OFF", t("assignDayOff")],
                  ["FLEXIBLE", t("assignFlexibleDay")],
                  ["LEAVE", t("assignLeaveTab")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCellEditor({ ...cellEditor, tab: key })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    cellEditor.tab === key
                      ? "bg-emerald-700 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {cellEditor.tab === "TEMPLATE" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={tc("template")} required>
                  <Select
                    required
                    value={cellEditor.shiftTemplateId}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        shiftTemplateId: e.target.value,
                      })
                    }
                  >
                    {templates.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {tp.code} — {localizedName(tp.nameAr, tp.name)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={t("assignmentBehavior")}>
                  <Select
                    value={cellEditor.mode}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        mode: e.target.value as "REPLACE" | "ADD_PARALLEL",
                      })
                    }
                  >
                    <option value="REPLACE">{t("replaceExistingShift")}</option>
                    <option value="ADD_PARALLEL">
                      {t("addParallelShift")}
                    </option>
                  </Select>
                </FormField>
              </div>
            )}

            {cellEditor.tab === "CUSTOM" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={tc("code")} required>
                  <Input
                    required
                    value={cellEditor.customCode}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        customCode: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField label={t("assignmentBehavior")}>
                  <Select
                    value={cellEditor.mode}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        mode: e.target.value as "REPLACE" | "ADD_PARALLEL",
                      })
                    }
                  >
                    <option value="REPLACE">{t("replaceExistingShift")}</option>
                    <option value="ADD_PARALLEL">
                      {t("addParallelShift")}
                    </option>
                  </Select>
                </FormField>
                <FormField label={t("startTime")} required>
                  <Input
                    type="time"
                    required
                    value={cellEditor.customStart}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        customStart: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField label={t("endTime")} required>
                  <Input
                    type="time"
                    required
                    value={cellEditor.customEnd}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        customEnd: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField label={t("requiredHours")} required>
                  <Input
                    type="number"
                    min={1}
                    max={48}
                    step={0.5}
                    value={cellEditor.requiredHours}
                    onChange={(e) =>
                      setCellEditor({
                        ...cellEditor,
                        requiredHours: Number(e.target.value),
                      })
                    }
                  />
                </FormField>
                <div className="flex items-end pb-1">
                  <Switch
                    checked={cellEditor.crossesMidnight}
                    onChange={(v) =>
                      setCellEditor({ ...cellEditor, crossesMidnight: v })
                    }
                    label={t("crossesMidnight")}
                  />
                </div>
              </div>
            )}

            {cellEditor.tab === "FLEXIBLE" && (
              <FormField label={t("requiredHours")} required>
                <Input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  value={cellEditor.requiredHours}
                  onChange={(e) =>
                    setCellEditor({
                      ...cellEditor,
                      requiredHours: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            )}

            {cellEditor.tab === "LEAVE" && (
              <FormField label={tc("type")} required>
                <Select
                  required
                  value={cellEditor.leaveTypeId}
                  onChange={(e) =>
                    setCellEditor({
                      ...cellEditor,
                      leaveTypeId: e.target.value,
                    })
                  }
                >
                  {leaveTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.code} — {localizedName(lt.nameAr, lt.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            <FormField label={tc("notes")}>
              <Input
                value={cellEditor.note}
                onChange={(e) =>
                  setCellEditor({ ...cellEditor, note: e.target.value })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* =================================================================== */}
      {/* ADVANCED BULK SCHEDULING & ROTATING PATTERN MODAL (§08)             */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(bulkModal)}
        onClose={() => {
          setBulkModal(null);
          setBulkPreview(null);
        }}
        title={t("bulkToolsBtn")}
        size="xl"
        loading={submitting}
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => {
                setBulkModal(null);
                setBulkPreview(null);
              }}
            >
              {tc("cancel")}
            </Button>
            <Button
              variant="secondary"
              loading={submitting}
              onClick={() => void runBulkSchedule(true)}
            >
              {t("previewImpactBtn")}
            </Button>
            {bulkModal?.operation !== "BULK_CLEAR" && (
              <Button
                variant="secondary"
                loading={submitting}
                onClick={() => void runBulkSchedule(false, false)}
              >
                {isAr ? "حفظ كمسودة (Save Draft)" : "Save Draft"}
              </Button>
            )}
            <Button
              variant="primary"
              loading={submitting}
              onClick={() => void runBulkSchedule(false, true)}
            >
              {isAr ? "حفظ وتطبيق فوراً (Save and Apply)" : "Save and Apply"}
            </Button>
          </>
        }
      >
        {bulkModal && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("bulkOperationType")}>
                <Select
                  value={bulkModal.operation}
                  onChange={(e) =>
                    setBulkModal({
                      ...bulkModal,
                      operation: e.target.value as typeof bulkModal.operation,
                    })
                  }
                >
                  <option value="BULK_ASSIGN_SHIFT">
                    {t("bulkOps.BULK_ASSIGN_SHIFT")}
                  </option>
                  <option value="BULK_ASSIGN_DAY_OFF">
                    {t("bulkOps.BULK_ASSIGN_DAY_OFF")}
                  </option>
                  <option value="COPY_PERIOD">
                    {t("bulkOps.COPY_PERIOD")}
                  </option>
                  <option value="APPLY_PATTERN">
                    {t("bulkOps.APPLY_PATTERN")}
                  </option>
                  <option value="BULK_CLEAR">{t("bulkOps.BULK_CLEAR")}</option>
                </Select>
              </FormField>

              <FormField label={tc("scope")}>
                <Select
                  value={bulkModal.scopeMode}
                  onChange={(e) =>
                    setBulkModal({
                      ...bulkModal,
                      scopeMode: e.target.value as typeof bulkModal.scopeMode,
                    })
                  }
                >
                  <option value="ALL_FILTERED">
                    {t("scopeAllFiltered")}
                  </option>
                  <option value="SELECTED_EMPLOYEES">
                    {t("scopeSelectedEmployees")} ({selectedEmpIds.length})
                  </option>
                  <option value="DEPARTMENT">{te("department")}</option>
                  <option value="ROSTER_GROUP">{te("rosterGroup")}</option>
                </Select>
              </FormField>

              {bulkModal.scopeMode === "DEPARTMENT" && (
                <FormField label={te("department")} required>
                  <Select
                    value={bulkModal.departmentId}
                    onChange={(e) =>
                      setBulkModal({
                        ...bulkModal,
                        departmentId: e.target.value,
                      })
                    }
                  >
                    <option value="">{tc("select")}</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {localizedName(d.nameAr, d.nameEn)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              {bulkModal.scopeMode === "ROSTER_GROUP" && (
                <FormField label={te("rosterGroup")} required>
                  <Select
                    value={bulkModal.rosterGroupId}
                    onChange={(e) =>
                      setBulkModal({
                        ...bulkModal,
                        rosterGroupId: e.target.value,
                      })
                    }
                  >
                    <option value="">{tc("select")}</option>
                    {rosterGroups.map((rg) => (
                      <option key={rg.id} value={rg.id}>
                        {rg.code} — {localizedName(rg.nameAr, rg.nameEn)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              <FormField label={tc("dateFrom")} required>
                <Input
                  type="date"
                  value={bulkModal.dateFrom}
                  onChange={(e) =>
                    setBulkModal({ ...bulkModal, dateFrom: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <Input
                  type="date"
                  value={bulkModal.dateTo}
                  onChange={(e) =>
                    setBulkModal({ ...bulkModal, dateTo: e.target.value })
                  }
                />
              </FormField>
            </div>

            {bulkModal.operation === "BULK_ASSIGN_SHIFT" && (
              <FormField label={tc("template")} required>
                <Select
                  value={bulkModal.shiftTemplateId}
                  onChange={(e) =>
                    setBulkModal({
                      ...bulkModal,
                      shiftTemplateId: e.target.value,
                    })
                  }
                >
                  {templates.map((tp) => (
                    <option key={tp.id} value={tp.id}>
                      {tp.code} — {localizedName(tp.nameAr, tp.name)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            {bulkModal.operation === "COPY_PERIOD" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <FormField label={t("copySourcePreset")}>
                  <Select
                    value={bulkModal.copyPreset}
                    onChange={(e) =>
                      setBulkModal({
                        ...bulkModal,
                        copyPreset: e.target.value as typeof bulkModal.copyPreset,
                      })
                    }
                  >
                    <option value="PREV_WEEK">{t("copyPreviousWeek")}</option>
                    <option value="PREV_MONTH">{t("copyPreviousMonth")}</option>
                    <option value="ARBITRARY">{t("copyArbitraryPeriod")}</option>
                  </Select>
                </FormField>
                {bulkModal.copyPreset === "ARBITRARY" && (
                  <>
                    <FormField label={t("sourceFrom")}>
                      <Input
                        type="date"
                        value={bulkModal.sourceDateFrom}
                        onChange={(e) =>
                          setBulkModal({
                            ...bulkModal,
                            sourceDateFrom: e.target.value,
                          })
                        }
                      />
                    </FormField>
                    <FormField label={t("sourceTo")}>
                      <Input
                        type="date"
                        value={bulkModal.sourceDateTo}
                        onChange={(e) =>
                          setBulkModal({
                            ...bulkModal,
                            sourceDateTo: e.target.value,
                          })
                        }
                      />
                    </FormField>
                  </>
                )}
              </div>
            )}

            {bulkModal.operation === "APPLY_PATTERN" && (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    {t("patternCycleDays")} ({bulkModal.patternSteps.length})
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setBulkModal({
                        ...bulkModal,
                        patternSteps: [
                          ...bulkModal.patternSteps,
                          {
                            cellType: "DAY_OFF",
                            shiftTemplateId: templates[0]?.id ?? "",
                          },
                        ],
                      })
                    }
                  >
                    + {t("addPatternDay")}
                  </Button>
                </div>
                {bulkModal.patternSteps.map((st, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="font-mono text-xs w-12">D+{idx + 1}</span>
                    <Select
                      value={st.cellType}
                      onChange={(e) => {
                        const copy = [...bulkModal.patternSteps];
                        copy[idx] = {
                          ...st,
                          cellType: e.target.value as typeof st.cellType,
                        };
                        setBulkModal({ ...bulkModal, patternSteps: copy });
                      }}
                      className="w-44"
                    >
                      <option value="SCHEDULED_SHIFT">SCHEDULED_SHIFT</option>
                      <option value="DAY_OFF">DAY_OFF</option>
                      <option value="FLEXIBLE_DAY">FLEXIBLE_DAY</option>
                    </Select>
                    {st.cellType === "SCHEDULED_SHIFT" && (
                      <Select
                        value={st.shiftTemplateId}
                        onChange={(e) => {
                          const copy = [...bulkModal.patternSteps];
                          copy[idx] = { ...st, shiftTemplateId: e.target.value };
                          setBulkModal({ ...bulkModal, patternSteps: copy });
                        }}
                        className="w-48"
                      >
                        {templates.map((tp) => (
                          <option key={tp.id} value={tp.id}>
                            {tp.code}
                          </option>
                        ))}
                      </Select>
                    )}
                    {bulkModal.patternSteps.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setBulkModal({
                            ...bulkModal,
                            patternSteps: bulkModal.patternSteps.filter(
                              (_, i) => i !== idx,
                            ),
                          })
                        }
                      >
                        ×
                      </Button>
                    )}
                  </div>
                ))}
                <Switch
                  checked={bulkModal.rotateAcrossEmployees}
                  onChange={(v) =>
                    setBulkModal({ ...bulkModal, rotateAcrossEmployees: v })
                  }
                  label={t("rotateAcrossTeam")}
                />
              </div>
            )}

            <div className="flex flex-wrap gap-4">
              <Switch
                checked={bulkModal.replaceExisting}
                onChange={(v) =>
                  setBulkModal({ ...bulkModal, replaceExisting: v })
                }
                label={t("replaceExistingShift")}
              />
            </div>

            {bulkPreview && (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-xs space-y-1">
                <div className="font-bold text-emerald-950">
                  {t("previewImpactTitle")}
                </div>
                <div>
                  {te("title")}:{" "}
                  <strong>
                    {String(bulkPreview.affectedEmployeesCount ?? 0)}
                  </strong>{" "}
                  · {t("targetCells")}:{" "}
                  <strong>{String(bulkPreview.targetCellsCount ?? 0)}</strong>{" "}
                  · {t("existingCellAssignments")}:{" "}
                  <strong>
                    {String(bulkPreview.existingAssignmentsInWindow ?? 0)}
                  </strong>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* =================================================================== */}
      {/* PUBLISH SCHEDULE & RECALCULATION MODAL (§09)                        */}
      {/* =================================================================== */}
      <Modal
        open={Boolean(publishModal)}
        onClose={() => setPublishModal(null)}
        title={t("publishSchedule")}
        loading={submitting}
        onSubmit={confirmPublishSchedule}
        submitLabel={t("publishSchedule")}
      >
        {publishModal && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
              <div>
                {t("unpublishedDrafts")}:{" "}
                <strong className="font-mono">
                  {String(
                    publishModal.previewStats?.draftAssignmentsToPublish ?? 0,
                  )}
                </strong>
              </div>
              <div>
                {te("title")}:{" "}
                <strong className="font-mono">
                  {String(
                    publishModal.previewStats?.affectedEmployeesCount ?? 0,
                  )}
                </strong>
              </div>
            </div>
            <FormField label={t("recalcOnPublishLabel")}>
              <Select
                value={publishModal.recalculationMode}
                onChange={(e) =>
                  setPublishModal({
                    ...publishModal,
                    recalculationMode: e.target
                      .value as typeof publishModal.recalculationMode,
                  })
                }
              >
                <option value="EXECUTE">{t("recalcExecuteUnlocked")}</option>
                <option value="PREVIEW">{t("recalcPreviewOnly")}</option>
                <option value="NONE">{t("recalcSkip")}</option>
              </Select>
            </FormField>
          </div>
        )}
      </Modal>

      {/* Undo Unpublished Drafts Confirm */}
      <ConfirmDialog
        open={undoConfirmOpen}
        onClose={() => setUndoConfirmOpen(false)}
        title={t("undoDrafts")}
        description={`${dateFrom} → ${dateTo}`}
        tone="warning"
        loading={submitting}
        onConfirm={async () => {
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/shifts", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "BATCH_ACTION",
                organizationId: orgId,
                dateFrom,
                dateTo,
                action: "UNDO_DRAFTS",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setUndoConfirmOpen(false);
            await loadWorkspace();
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Move Employee Between Scheduled <-> Flexible Workforce Modal */}
      <Modal
        open={Boolean(transitionModal)}
        onClose={() => setTransitionModal(null)}
        title={transitionModal?.employeeName ?? ""}
        loading={submitting}
        onSubmit={submitWorkforceTransition}
      >
        {transitionModal && (
          <div className="space-y-4">
            <FormField label={te("workModeLabel")} required>
              <Select
                value={transitionModal.targetMode}
                onChange={(e) =>
                  setTransitionModal({
                    ...transitionModal,
                    targetMode: e.target
                      .value as typeof transitionModal.targetMode,
                  })
                }
              >
                <option value="SCHEDULED_ROSTER">
                  {te("modeScheduledRoster")}
                </option>
                <option value="FLEXIBLE">{te("modeFlexible")}</option>
                <option value="OPEN">{te("modeOpen")}</option>
              </Select>
            </FormField>
            <FormField label={tc("effectiveFrom")} required>
              <Input
                type="date"
                required
                value={transitionModal.effectiveFrom}
                onChange={(e) =>
                  setTransitionModal({
                    ...transitionModal,
                    effectiveFrom: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={te("assignedPolicy")}>
              <Select
                value={transitionModal.policyId}
                onChange={(e) =>
                  setTransitionModal({
                    ...transitionModal,
                    policyId: e.target.value,
                  })
                }
              >
                <option value="">{tc("default")}</option>
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {localizedName(p.nameAr, p.name)}
                  </option>
                ))}
              </Select>
            </FormField>
            {transitionModal.targetMode === "SCHEDULED_ROSTER" ? (
              <FormField label={te("rosterGroup")}>
                <Select
                  value={transitionModal.rosterGroupId}
                  onChange={(e) =>
                    setTransitionModal({
                      ...transitionModal,
                      rosterGroupId: e.target.value,
                    })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {rosterGroups.map((rg) => (
                    <option key={rg.id} value={rg.id}>
                      {rg.code} — {localizedName(rg.nameAr, rg.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
            ) : (
              <FormField label={te("monthlyHoursTarget")}>
                <Input
                  type="number"
                  min={0}
                  max={744}
                  value={transitionModal.requiredMonthlyHours}
                  onChange={(e) =>
                    setTransitionModal({
                      ...transitionModal,
                      requiredMonthlyHours: e.target.value,
                    })
                  }
                />
              </FormField>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
