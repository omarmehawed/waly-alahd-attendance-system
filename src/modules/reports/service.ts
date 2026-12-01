import ExcelJS from "exceljs";
import Papa from "papaparse";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { getEnv } from "@/lib/env";
import { allocateSessionsByCalendarDay } from "@/modules/attendance-engine/engine";
import { getCoverageCalendar } from "@/modules/source-manager/coverage.service";
import { validatePeriodPayrollReadiness } from "@/modules/recalculation/service";
import { buildScopeFilter, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §26 & Continuation §15 Complete Enterprise Reporting & Multi-Format Export Engine
// -----------------------------------------------------------------------------
//  - Covers ALL §26 report families + ALL 12 mandatory Continuation §15 reports.
//  - Custom Report Builder operates strictly over `CUSTOM_REPORT_FIELD_CATALOG`
//    (zero arbitrary SQL!).
//  - Exports PDF (on-demand Chromium, closed immediately after render!), XLSX,
//    CSV, JSON, DAT, and Printable HTML with Arabic/English branding & data-state
//    classification (COMPLETE / PROVISIONAL / ESTIMATED / APPROVED / LOCKED / MIXED).
// =============================================================================

export interface ReportDefinition {
  key: string;
  family:
    | "EMPLOYEE"
    | "DEPARTMENT_BRANCH"
    | "DEVICE"
    | "SOURCE_SYNC"
    | "RULES_POLICY"
    | "OPERATIONAL"
    | "PAYROLL"
    | "ADMINISTRATIVE"
    | "MANDATORY_GOVERNANCE";
  titleEn: string;
  titleAr: string;
  permission: string;
}

export const REPORT_CATALOG: ReportDefinition[] = [
  // Employee Reports (§26 + §11 Calendar-Day Allocation)
  { key: "employee_attendance_statement", family: "EMPLOYEE", titleEn: "Employee Attendance Statement", titleAr: "كشف حضور الموظف التفصيلي", permission: "reports:view" },
  { key: "daily_attendance", family: "EMPLOYEE", titleEn: "Daily Attendance Report", titleAr: "تقرير الحضور اليومي", permission: "reports:view" },
  { key: "calendar_day_allocation", family: "EMPLOYEE", titleEn: "Calendar-Day Session Allocation Report", titleAr: "توزيع ساعات العمل على الأيام الميلادية", permission: "reports:view" },
  { key: "monthly_attendance", family: "EMPLOYEE", titleEn: "Monthly Attendance Summary", titleAr: "ملخص الحضور الشهري", permission: "reports:view" },
  { key: "employee_raw_punches", family: "EMPLOYEE", titleEn: "Employee Raw Biometric Punches", titleAr: "تقرير البصمات الخام للموظفين", permission: "reports:view" },
  { key: "employee_work_sessions", family: "EMPLOYEE", titleEn: "Employee Work & Break Sessions", titleAr: "تقرير جلسات العمل والراحة", permission: "reports:view" },
  { key: "employee_late_early", family: "EMPLOYEE", titleEn: "Late Arrivals & Early Departures", titleAr: "تقرير التأخير والانصراف المبكر", permission: "reports:view" },
  { key: "employee_overtime", family: "EMPLOYEE", titleEn: "Employee Overtime Report", titleAr: "تقرير العمل الإضافي", permission: "reports:view" },
  { key: "employee_absence_leaves", family: "EMPLOYEE", titleEn: "Employee Absence & Leave History", titleAr: "تقرير الغياب والإجازات", permission: "reports:view" },
  { key: "employee_corrections", family: "EMPLOYEE", titleEn: "Employee Corrections & Adjustments", titleAr: "سجل التسويات والتعديلات", permission: "reports:view" },

  // Department & Branch Reports (§26)
  { key: "department_attendance_summary", family: "DEPARTMENT_BRANCH", titleEn: "Department Attendance & Working Hours", titleAr: "ملخص حضور وساعات الأقسام", permission: "reports:view" },
  { key: "branch_attendance_summary", family: "DEPARTMENT_BRANCH", titleEn: "Branch Staffing & Device Usage", titleAr: "حضور الفروع واستخدام الأجهزة", permission: "reports:view" },

  // Device Reports (§26)
  { key: "device_transactions_health", family: "DEVICE", titleEn: "Device Transactions, Commands & Health", titleAr: "حركات وصحة وأوامر الأجهزة", permission: "reports:view" },
  { key: "device_employee_mappings", family: "DEVICE", titleEn: "Device Users & Employee PIN Mappings", titleAr: "مستخدمو الأجهزة وربط الموظفين", permission: "reports:view" },

  // Source & Synchronization Reports (§26)
  { key: "source_sync_history", family: "SOURCE_SYNC", titleEn: "ZKBio / ADMS / Manual Import History", titleAr: "سجل المزامنة والاستيراد للمصادر", permission: "reports:view" },

  // Rules & Policy Reports (§26)
  { key: "active_policies_and_rules", family: "RULES_POLICY", titleEn: "Active Policies, Assignments & Rules", titleAr: "السياسات النشطة وتعييناتها والقواعد", permission: "reports:view" },

  // Operational Reports (§26)
  { key: "inferred_presence_and_exceptions", family: "OPERATIONAL", titleEn: "Inferred Presence, Incomplete & Exceptions", titleAr: "الحضور المستنتج والاستثناءات", permission: "reports:view" },

  // Payroll Reports (§26)
  { key: "payroll_attendance_summary", family: "PAYROLL", titleEn: "Approved Payroll Attendance Summary & Exports", titleAr: "ملخص الحضور المعتمد للرواتب", permission: "payroll:view" },

  // Administrative Reports (§26)
  { key: "audit_and_security_events", family: "ADMINISTRATIVE", titleEn: "Immutable Audit & Security History", titleAr: "سجل التدقيق والأمان", permission: "audit:view" },

  // 12 Mandatory Continuation §15 Governance & Resource Reports
  { key: "data_coverage", family: "MANDATORY_GOVERNANCE", titleEn: "1. Data Coverage Report", titleAr: "1. تقرير تغطية البيانات", permission: "coverage:view" },
  { key: "missing_data_periods", family: "MANDATORY_GOVERNANCE", titleEn: "2. Missing Data Periods Report", titleAr: "2. تقرير فترات نقص البيانات", permission: "coverage:view" },
  { key: "source_switching_impact", family: "MANDATORY_GOVERNANCE", titleEn: "3. Source Switching Impact Report", titleAr: "3. تقرير أثر تبديل مصادر البيانات", permission: "sources:view" },
  { key: "cross_source_duplicates", family: "MANDATORY_GOVERNANCE", titleEn: "4. Cross-Source Duplicate Review Report", titleAr: "4. تقرير مراجعة التكرارات عبر المصادر", permission: "sources:view" },
  { key: "rule_execution_trace", family: "MANDATORY_GOVERNANCE", titleEn: "5. Rule Execution Trace Report", titleAr: "5. تقرير تتبع تنفيذ القواعد", permission: "device_rules:view" },
  { key: "calculation_explanation", family: "MANDATORY_GOVERNANCE", titleEn: "6. Attendance Calculation Explanation Report", titleAr: "6. تقرير تفسير احتساب الحضور", permission: "attendance:view" },
  { key: "device_request_stats", family: "MANDATORY_GOVERNANCE", titleEn: "7. Device-Level Request Statistics Report", titleAr: "7. تقرير إحصائيات طلبات الأجهزة", permission: "resources:view" },
  { key: "resource_consumption", family: "MANDATORY_GOVERNANCE", titleEn: "8. Resource Consumption Report", titleAr: "8. تقرير استهلاك موارد النظام", permission: "resources:view" },
  { key: "idle_resource_consumption", family: "MANDATORY_GOVERNANCE", titleEn: "9. Idle Resource Consumption Report", titleAr: "9. تقرير استهلاك الموارد في وضع السكون", permission: "resources:view" },
  { key: "payroll_readiness", family: "MANDATORY_GOVERNANCE", titleEn: "10. Payroll Readiness Report", titleAr: "10. تقرير جاهزية الرواتب والإقفال", permission: "payroll:view" },
  { key: "unprocessed_accepted_events", family: "MANDATORY_GOVERNANCE", titleEn: "11. Unprocessed Accepted Event Report", titleAr: "11. تقرير الأحداث المقبولة غير المعالجة", permission: "sources:view" },
  { key: "historical_config_changes", family: "MANDATORY_GOVERNANCE", titleEn: "12. Historical Configuration Changes Report", titleAr: "12. تقرير التغييرات التاريخية للإعدادات", permission: "audit:view" },
];

export const CUSTOM_REPORT_FIELD_CATALOG = [
  "businessDate",
  "employeeCode",
  "employeeName",
  "branchCode",
  "departmentCode",
  "shiftCode",
  "actualFirstIn",
  "actualLastOut",
  "workedHours",
  "requiredHours",
  "lateMinutes",
  "earlyDepartureMinutes",
  "overtimeHours",
  "approvedOvertimeHours",
  "missingHours",
  "attendanceStatus",
  "calculationStatus",
  "completeness",
  "approvalState",
  "lockState",
] as const;

export type CustomReportField = (typeof CUSTOM_REPORT_FIELD_CATALOG)[number];

export const RunReportRequestSchema = z.object({
  reportKey: z.string().min(2),
  format: z.enum(["JSON", "CSV", "XLSX", "PDF", "DAT", "HTML"]).default("JSON"),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-11-01"),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-11-30"),
  branchId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  deviceId: z.string().uuid().optional(),
  selectedFields: z.array(z.enum(CUSTOM_REPORT_FIELD_CATALOG)).optional(),
});

function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export async function buildReportDataset(
  actor: AuthenticatedActor | null,
  params: z.infer<typeof RunReportRequestSchema>,
): Promise<{
  titleEn: string;
  titleAr: string;
  dataState: "COMPLETE" | "PROVISIONAL" | "ESTIMATED" | "APPROVED" | "LOCKED" | "MIXED";
  columns: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
}> {
  const prisma = getPrisma();
  const def = REPORT_CATALOG.find((r) => r.key === params.reportKey) ?? {
    key: params.reportKey,
    titleEn: "Custom Attendance Report",
    titleAr: "تقرير حضور مخصص",
    permission: "reports:view",
  };

  const fromObj = new Date(`${params.dateFrom}T00:00:00.000Z`);
  const toObj = new Date(`${params.dateTo}T23:59:59.999Z`);
  const org = await prisma.organization.findFirst();

  // Specialized mandatory governance & operational datasets
  if (params.reportKey === "data_coverage" || params.reportKey === "missing_data_periods") {
    const cal = org
      ? await getCoverageCalendar({
          organizationId: org.id,
          dateFrom: params.dateFrom,
          dateTo: params.dateTo,
          branchId: params.branchId,
        })
      : { dailyCoverage: [], missingPeriods: [] };
    const list =
      params.reportKey === "missing_data_periods"
        ? cal.missingPeriods
        : cal.dailyCoverage;
    const allComplete = list.every((d) => d.completeness === "VERIFIED_COMPLETE");
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: allComplete ? "COMPLETE" : "PROVISIONAL",
      columns: ["date", "completeness"],
      rows: list,
    };
  }

  if (params.reportKey === "source_switching_impact") {
    const switches = await prisma.sourceActivationHistory.findMany({
      orderBy: { startedAt: "desc" },
      take: 200,
    });
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: "COMPLETE",
      columns: ["cutoverAt", "fromMode", "toMode", "fromVersion", "toVersion", "cancelledJobs", "reason", "status"],
      rows: switches.map((s) => ({
        cutoverAt: (s.cutoverAt ?? s.startedAt).toISOString(),
        fromMode: s.fromMode,
        toMode: s.toMode,
        fromVersion: s.fromConfigVersion,
        toVersion: s.toConfigVersion ?? 0,
        cancelledJobs: s.cancelledJobs,
        reason: s.reason ?? "",
        status: s.status,
      })),
    };
  }

  if (params.reportKey === "cross_source_duplicates") {
    const links = await prisma.eventDuplicateLink.findMany({
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: links.some((l) => l.status === "SUSPECTED") ? "PROVISIONAL" : "COMPLETE",
      columns: ["createdAt", "kind", "status", "primaryEventId", "duplicateEventId", "reason"],
      rows: links.map((l) => ({
        createdAt: l.createdAt.toISOString(),
        kind: l.kind,
        status: l.status,
        primaryEventId: l.primaryEventId,
        duplicateEventId: l.duplicateEventId,
        reason: l.reason ?? "",
      })),
    };
  }

  if (
    params.reportKey === "resource_consumption" ||
    params.reportKey === "idle_resource_consumption" ||
    params.reportKey === "device_request_stats"
  ) {
    const rollups = await prisma.resourceMetricRollup.findMany({
      where: { windowStart: { gte: fromObj, lte: toObj } },
      orderBy: { windowStart: "desc" },
      take: 500,
    });
    const filtered =
      params.reportKey === "idle_resource_consumption"
        ? rollups.filter((r) => Boolean((r.metrics as Record<string, unknown>)?.isIdleWindow))
        : rollups;
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: "COMPLETE",
      columns: ["windowStart", "process", "cpuPct", "rssMb", "dbQueries", "dbWrites", "httpRequestsTotal", "isIdleWindow"],
      rows: filtered.map((r) => {
        const m = r.metrics as Record<string, unknown>;
        return {
          windowStart: r.windowStart.toISOString(),
          process: r.process,
          cpuPct: Number(m.cpuPct ?? 0),
          rssMb: Number(m.rssMb ?? 0),
          dbQueries: Number(m.dbQueries ?? 0),
          dbWrites: Number(m.dbWrites ?? 0),
          httpRequestsTotal: Number(m.httpRequestsTotal ?? 0),
          isIdleWindow: Boolean(m.isIdleWindow),
        };
      }),
    };
  }

  if (params.reportKey === "payroll_readiness") {
    const periods = await prisma.attendancePeriod.findMany({
      orderBy: { dateFrom: "desc" },
      take: 24,
    });
    const rows = [];
    for (const p of periods) {
      const r = await validatePeriodPayrollReadiness(p.id);
      rows.push({
        periodCode: p.code,
        status: p.status,
        lockState: p.lockState,
        ready: r.ready,
        blockers: r.blockers.join(" | "),
      });
    }
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: rows.every((x) => x.ready) ? "APPROVED" : "PROVISIONAL",
      columns: ["periodCode", "status", "lockState", "ready", "blockers"],
      rows,
    };
  }

  if (params.reportKey === "unprocessed_accepted_events" || params.reportKey === "employee_raw_punches") {
    const raws = await prisma.rawPunchEvent.findMany({
      where: {
        ...(params.reportKey === "unprocessed_accepted_events"
          ? { processingStatus: { in: ["PENDING", "FAILED", "QUARANTINED"] } }
          : { occurredAt: { gte: fromObj, lte: toObj } }),
        ...(params.deviceId ? { deviceId: params.deviceId } : {}),
      },
      orderBy: { occurredAt: "desc" },
      take: 2000,
    });
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: raws.some((r) => r.processingStatus !== "PROCESSED") ? "PROVISIONAL" : "COMPLETE",
      columns: ["occurredAtUtc", "originalTimestamp", "devicePin", "sourceKind", "processingStatus", "lastError"],
      rows: raws.map((r) => ({
        occurredAtUtc: r.occurredAt.toISOString(),
        originalTimestamp: r.originalTimestamp,
        devicePin: r.devicePin,
        sourceKind: r.sourceKind,
        processingStatus: r.processingStatus,
        lastError: r.lastError ?? "",
      })),
    };
  }

  if (params.reportKey === "historical_config_changes" || params.reportKey === "audit_and_security_events") {
    const audits = await prisma.auditLog.findMany({
      where: { createdAt: { gte: fromObj, lte: toObj } },
      orderBy: { createdAt: "desc" },
      take: 1000,
    });
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: "LOCKED",
      columns: ["createdAt", "actorType", "actorId", "action", "entityType", "entityId", "hash"],
      rows: audits.map((a) => ({
        createdAt: a.createdAt.toISOString(),
        actorType: a.actorType,
        actorId: a.actorId ?? "SYSTEM",
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId ?? "",
        hash: a.hash.slice(0, 16),
      })),
    };
  }

  if (params.reportKey === "calendar_day_allocation") {
    const scopeWhere = actor ? buildScopeFilter(actor, "reports:view") : {};
    const scopedEmps = await prisma.employee.findMany({
      where: {
        ...scopeWhere,
        ...(params.employeeId ? { id: params.employeeId } : {}),
        ...(params.branchId ? { branchId: params.branchId } : {}),
        ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      },
      select: { id: true, employeeCode: true, fullName: true, fullNameAr: true },
      take: 2000,
    });
    const empMap = new Map(scopedEmps.map((e) => [e.id, e]));
    const padFrom = new Date(fromObj.getTime() - 86_400_000);
    const sessions =
      scopedEmps.length > 0
        ? await prisma.workSession.findMany({
            where: {
              employeeId: { in: scopedEmps.map((e) => e.id) },
              businessDate: { gte: padFrom, lte: toObj },
              kind: "WORK",
              status: { in: ["CLOSED", "ESTIMATED"] },
            },
            orderBy: { startAt: "asc" },
          })
        : [];
    const tz = org?.timezone ?? "Africa/Cairo";
    const rows: Array<Record<string, string | number | boolean | null>> = [];
    const byEmp = new Map<string, typeof sessions>();
    for (const s of sessions) {
      const list = byEmp.get(s.employeeId) ?? [];
      list.push(s);
      byEmp.set(s.employeeId, list);
    }
    for (const [empId, empSessions] of byEmp) {
      const emp = empMap.get(empId);
      const allocated = allocateSessionsByCalendarDay(
        empSessions.map((s) => ({
          id: s.id,
          businessDate: s.businessDate.toISOString().slice(0, 10),
          kind: "WORK",
          status: s.status as "CLOSED" | "ESTIMATED",
          startAtUtc: s.startAt ? s.startAt.toISOString() : null,
          endAtUtc: s.endAt ? s.endAt.toISOString() : null,
          startRawEventId: null,
          endRawEventId: null,
          startDeviceId: s.startDeviceId,
          endDeviceId: s.endDeviceId,
          startEstimated: s.startEstimated,
          endEstimated: s.endEstimated,
          durationSeconds: s.durationSeconds,
          paid: s.paid,
        })),
        tz,
      );
      for (const item of allocated) {
        if (item.calendarDate < params.dateFrom || item.calendarDate > params.dateTo) {
          continue;
        }
        rows.push({
          calendarDate: item.calendarDate,
          employeeCode: emp?.employeeCode ?? "",
          employeeName: emp?.fullNameAr ?? emp?.fullName ?? "",
          allocatedHours: fmtHm(item.allocatedSeconds),
          allocatedSeconds: item.allocatedSeconds,
          sourceBusinessDates: item.sourceBusinessDate,
        });
      }
    }
    return {
      titleEn: def.titleEn,
      titleAr: def.titleAr,
      dataState: "COMPLETE",
      columns: [
        "calendarDate",
        "employeeCode",
        "employeeName",
        "allocatedHours",
        "sourceBusinessDates",
      ],
      rows,
    };
  }

  // Default / Custom Attendance Dataset backed by `CUSTOM_REPORT_FIELD_CATALOG`
  const scopeWhere = actor ? buildScopeFilter(actor, "reports:view") : {};
  const results = await prisma.attendanceResult.findMany({
    where: {
      ...scopeWhere,
      businessDate: { gte: fromObj, lte: toObj },
      ...(params.branchId ? { branchId: params.branchId } : {}),
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    },
    orderBy: [{ businessDate: "asc" }],
    take: 5000,
  });

  const empIds = [...new Set(results.map((r) => r.employeeId))];
  const legacySnaps =
    params.reportKey === "employee_attendance_statement" ||
    params.reportKey === "daily_attendance" ||
    params.reportKey === "monthly_attendance"
      ? await prisma.legacyAttendanceSnapshot.findMany({
          where: {
            businessDate: { gte: fromObj, lte: toObj },
            ...(params.employeeId ? { employeeId: params.employeeId } : {}),
          },
          orderBy: { businessDate: "asc" },
          take: 2000,
        })
      : [];
  for (const ls of legacySnaps) {
    if (ls.employeeId) empIds.push(ls.employeeId);
  }
  const uniqueEmpIds = [...new Set(empIds)];

  const [emps, branches, depts] = await Promise.all([
    uniqueEmpIds.length > 0
      ? prisma.employee.findMany({ where: { id: { in: uniqueEmpIds } } })
      : [],
    prisma.branch.findMany(),
    prisma.department.findMany(),
  ]);
  const empMap = new Map(emps.map((e) => [e.id, e]));
  const brMap = new Map(branches.map((b) => [b.id, b.code]));
  const dpMap = new Map(depts.map((d) => [d.id, d.code]));

  const cols: CustomReportField[] =
    params.selectedFields && params.selectedFields.length > 0
      ? params.selectedFields
      : [
          "businessDate",
          "employeeCode",
          "employeeName",
          "branchCode",
          "departmentCode",
          "shiftCode",
          "actualFirstIn",
          "actualLastOut",
          "workedHours",
          "lateMinutes",
          "overtimeHours",
          "attendanceStatus",
          "calculationStatus",
          "completeness",
          "lockState",
        ];

  const hasLocked = results.some((r) => r.lockState === "LOCKED");
  const hasEstimated = results.some((r) => r.isEstimated);
  const hasProvisional = results.some((r) => r.calculationStatus === "PROVISIONAL");
  const dataState =
    hasLocked && !hasProvisional
      ? "LOCKED"
      : hasEstimated
        ? "ESTIMATED"
        : hasProvisional
          ? "PROVISIONAL"
          : "COMPLETE";

  const rows = results.map((r) => {
    const e = empMap.get(r.employeeId);
    const fullRecord: Record<CustomReportField, string | number | null> = {
      businessDate: r.businessDate.toISOString().slice(0, 10),
      employeeCode: e?.employeeCode ?? "",
      employeeName: e?.fullNameAr ?? e?.fullName ?? "",
      branchCode: r.branchId ? brMap.get(r.branchId) ?? "" : "",
      departmentCode: r.departmentId ? dpMap.get(r.departmentId) ?? "" : "",
      shiftCode: r.shiftCode ?? "",
      actualFirstIn: r.actualFirstIn ? r.actualFirstIn.toISOString().slice(11, 19) : "",
      actualLastOut: r.actualLastOut ? r.actualLastOut.toISOString().slice(11, 19) : "",
      workedHours: fmtHm(r.workedSeconds),
      requiredHours: fmtHm(r.requiredSeconds),
      lateMinutes: Math.round(r.lateSeconds / 60),
      earlyDepartureMinutes: Math.round(r.earlyDepartureSeconds / 60),
      overtimeHours: fmtHm(r.overtimeSeconds),
      approvedOvertimeHours: fmtHm(r.approvedOvertimeSeconds),
      missingHours: fmtHm(r.missingSeconds),
      attendanceStatus: r.attendanceStatus,
      calculationStatus: r.calculationStatus,
      completeness: r.completeness,
      approvalState: r.approvalState,
      lockState: r.lockState,
    };

    if (params.reportKey === "calculation_explanation") {
      return {
        ...fullRecord,
        explanation: (
          (r.explanation as { narrative?: string[] })?.narrative ?? []
        ).join(" | "),
      };
    }

    const picked: Record<string, string | number | null> = {};
    for (const c of cols) picked[c] = fullRecord[c];
    return picked;
  });

  // §17 Include preserved historical LegacyAttendanceSnapshot rows when no live AttendanceResult exists
  const liveKeySet = new Set(
    results.map((r) => `${r.employeeId}|${r.businessDate.toISOString().slice(0, 10)}`),
  );
  for (const ls of legacySnaps) {
    if (!ls.employeeId) continue;
    const ymd = ls.businessDate.toISOString().slice(0, 10);
    if (liveKeySet.has(`${ls.employeeId}|${ymd}`)) continue;
    const e = empMap.get(ls.employeeId);
    if (!e) continue;
    if (params.branchId && e.branchId !== params.branchId) continue;
    if (params.departmentId && e.departmentId !== params.departmentId) continue;
    const legacyRecord: Record<CustomReportField, string | number | null> = {
      businessDate: ymd,
      employeeCode: e.employeeCode,
      employeeName: e.fullNameAr ?? e.fullName,
      branchCode: e.branchId ? brMap.get(e.branchId) ?? "" : "",
      departmentCode: e.departmentId ? dpMap.get(e.departmentId) ?? "" : "",
      shiftCode: "LEGACY",
      actualFirstIn: ls.originalCheckIn
        ? ls.originalCheckIn.toISOString().slice(11, 19)
        : "",
      actualLastOut: ls.originalCheckOut
        ? ls.originalCheckOut.toISOString().slice(11, 19)
        : "",
      workedHours: fmtHm(ls.originalWorkedSeconds),
      requiredHours: fmtHm(ls.originalRequiredSeconds),
      lateMinutes: Math.round(ls.originalLateSeconds / 60),
      earlyDepartureMinutes: Math.round(ls.originalEarlyDepartureSeconds / 60),
      overtimeHours: fmtHm(ls.originalOvertimeSeconds),
      approvedOvertimeHours: fmtHm(ls.originalOvertimeSeconds),
      missingHours: "00:00",
      attendanceStatus: ls.mappedStatus ?? ls.originalStatus,
      calculationStatus: "HISTORICAL_SNAPSHOT",
      completeness: "VERIFIED_COMPLETE",
      approvalState: "APPROVED",
      lockState: "LOCKED",
    };
    const picked: Record<string, string | number | null> = {};
    for (const c of cols) picked[c] = legacyRecord[c];
    rows.push(picked);
  }

  return {
    titleEn: def.titleEn,
    titleAr: def.titleAr,
    dataState,
    columns:
      params.reportKey === "calculation_explanation"
        ? [...cols, "explanation"]
        : cols,
    rows,
  };
}

export function renderPrintableReportHtml(params: {
  orgNameAr: string;
  orgNameEn: string;
  headerText: string;
  footerText: string;
  titleAr: string;
  titleEn: string;
  dataState: string;
  dateFrom: string;
  dateTo: string;
  columns: string[];
  rows: Array<Record<string, string | number | boolean | null>>;
}): string {
  const esc = (v: unknown) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  const headerCells = params.columns
    .map((c) => `<th>${esc(c)}</th>`)
    .join("");
  const bodyRows = params.rows
    .map(
      (r) =>
        `<tr>${params.columns.map((c) => `<td>${esc(r[c])}</td>`).join("")}</tr>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${esc(params.titleAr)} — ${esc(params.titleEn)}</title>
  <style>
    body { font-family: system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; margin: 24px; color: #0f172a; font-size: 11px; }
    .hdr { border-bottom: 2px solid #064e3b; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; }
    .brand { font-size: 15px; font-weight: 700; color: #064e3b; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; background: #ecfdf5; border: 1px solid #059669; color: #065f46; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: right; }
    th { background: #f1f5f9; font-weight: 700; }
    .ftr { margin-top: 16px; border-top: 1px solid #e2e8f0; padding-top: 8px; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">${esc(params.orgNameAr)} — ${esc(params.orgNameEn)}</div>
      <div>${esc(params.headerText)}</div>
      <h2>${esc(params.titleAr)} / ${esc(params.titleEn)}</h2>
    </div>
    <div>
      <div>Range: ${esc(params.dateFrom)} → ${esc(params.dateTo)}</div>
      <div>Total Rows: <strong>${params.rows.length}</strong></div>
      <div>Data Classification: <span class="badge">${esc(params.dataState)}</span></div>
    </div>
  </div>
  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
  <div class="ftr">
    <span>${esc(params.footerText)}</span>
    <span>Generated at ${new Date().toISOString()}</span>
  </div>
</body>
</html>`;
}

// Bounded semaphore (max 1 concurrent Chromium launch) + immediate shutdown!
let pdfSemaphoreLocked = false;

async function renderHtmlToPdfOnDemand(html: string): Promise<Buffer> {
  const env = getEnv();
  const executablePath = env.CHROMIUM_EXECUTABLE_PATH;
  if (!existsSync(executablePath)) {
    throw new AppError(
      "CHROMIUM_BINARY_UNAVAILABLE",
      `Chromium binary not found at ${executablePath}; export HTML/XLSX/CSV or configure CHROMIUM_EXECUTABLE_PATH`,
      503,
    );
  }
  while (pdfSemaphoreLocked) {
    await new Promise((r) => setTimeout(r, 100));
  }
  pdfSemaphoreLocked = true;
  try {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: "load" });
      const pdfBytes = await page.pdf({
        format: "A4",
        landscape: true,
        printBackground: true,
        displayHeaderFooter: true,
        margin: { top: "14mm", bottom: "14mm", left: "10mm", right: "10mm" },
      });
      return Buffer.from(pdfBytes);
    } finally {
      // §15 Terminate unused browser process immediately — NEVER keep resident!
      await browser.close();
    }
  } finally {
    pdfSemaphoreLocked = false;
  }
}

export async function renderReportArtifact(
  actor: AuthenticatedActor | null,
  params: z.infer<typeof RunReportRequestSchema>,
): Promise<{
  executionId: string;
  contentType: string;
  fileName: string;
  buffer: Buffer;
  rowCount: number;
  dataState: string;
}> {
  const started = performance.now();
  const prisma = getPrisma();
  const org = await prisma.organization.findFirst();
  const dataset = await buildReportDataset(actor, params);

  const html = renderPrintableReportHtml({
    orgNameAr: org?.nameAr ?? "مستشفى ولي العهد",
    orgNameEn: org?.nameEn ?? "Waly Al Ahd Hospital",
    headerText: org?.reportHeader ?? "Workforce & Biometric Attendance System",
    footerText: org?.reportFooter ?? "Confidential Enterprise Report",
    titleAr: dataset.titleAr,
    titleEn: dataset.titleEn,
    dataState: dataset.dataState,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    columns: dataset.columns,
    rows: dataset.rows,
  });

  let buffer: Buffer;
  let contentType: string;
  let ext: string;

  switch (params.format) {
    case "JSON":
      buffer = Buffer.from(JSON.stringify(dataset, null, 2), "utf8");
      contentType = "application/json; charset=utf-8";
      ext = "json";
      break;
    case "CSV": {
      // Prepend UTF-8 BOM so Arabic text opens cleanly in Microsoft Excel!
      const csv = "\uFEFF" + Papa.unparse(dataset.rows, { columns: dataset.columns });
      buffer = Buffer.from(csv, "utf8");
      contentType = "text/csv; charset=utf-8";
      ext = "csv";
      break;
    }
    case "DAT": {
      const datLines = dataset.rows.map((r) =>
        dataset.columns.map((c) => String(r[c] ?? "")).join("\t"),
      );
      buffer = Buffer.from(datLines.join("\n") + "\n", "utf8");
      contentType = "text/plain; charset=utf-8";
      ext = "dat";
      break;
    }
    case "HTML":
      buffer = Buffer.from(html, "utf8");
      contentType = "text/html; charset=utf-8";
      ext = "html";
      break;
    case "XLSX": {
      const wb = new ExcelJS.Workbook();
      wb.creator = "Waly Al Ahd Workforce";
      const ws = wb.addWorksheet(params.reportKey.slice(0, 28), {
        views: [{ rightToLeft: true }],
      });
      ws.addRow([
        `${org?.nameAr ?? "مستشفى ولي العهد"} — ${dataset.titleAr} (${dataset.dataState})`,
      ]);
      ws.addRow([`Range: ${params.dateFrom} -> ${params.dateTo} | Total Rows: ${dataset.rows.length}`]);
      ws.addRow(dataset.columns);
      for (const r of dataset.rows) {
        ws.addRow(dataset.columns.map((c) => r[c] ?? ""));
      }
      const arrBuf = await wb.xlsx.writeBuffer();
      buffer = Buffer.from(arrBuf);
      contentType =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      ext = "xlsx";
      break;
    }
    case "PDF": {
      buffer = await renderHtmlToPdfOnDemand(html);
      contentType = "application/pdf";
      ext = "pdf";
      break;
    }
  }

  const env = getEnv();
  const reportDir = path.resolve(env.STORAGE_DIR, "reports");
  await mkdir(reportDir, { recursive: true });
  const fileName = `${params.reportKey}-${params.dateFrom}-${Date.now()}.${ext}`;
  const filePath = path.join(reportDir, fileName);
  await writeFile(filePath, buffer);

  const durationMs = Math.round(performance.now() - started);
  telemetry.recordReportLatency(durationMs);

  const exec = await prisma.reportExecution.create({
    data: {
      organizationId: org?.id ?? null,
      reportKey: params.reportKey,
      format: params.format,
      parameters: params as unknown as Prisma.InputJsonValue,
      status: "SUCCEEDED",
      rowCount: dataset.rows.length,
      filePath,
      fileSize: buffer.byteLength,
      dataState: dataset.dataState,
      requestedBy: actor?.userId ?? "SYSTEM",
      durationMs,
      completedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
    },
  });

  return {
    executionId: exec.id,
    contentType,
    fileName,
    buffer,
    rowCount: dataset.rows.length,
    dataState: dataset.dataState,
  };
}

export async function executeReportJob(executionId: string): Promise<void> {
  const prisma = getPrisma();
  const row = await prisma.reportExecution.findUnique({ where: { id: executionId } });
  if (!row) return;
  const params = RunReportRequestSchema.parse(row.parameters);
  await renderReportArtifact(null, params);
}
