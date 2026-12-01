import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertEmployeeAccess, assertPermission } from "@/security/rbac";
import { localDateRangeToHalfOpenUtc } from "@/shared/time/timezone";

function resolveMonthRange(month?: string, dateFrom?: string, dateTo?: string) {
  if (dateFrom && dateTo) {
    return { from: dateFrom, to: dateTo };
  }
  const m =
    month && /^\d{4}-\d{2}$/.test(month)
      ? month
      : new Date().toISOString().slice(0, 7);
  const [yStr, mStr] = m.split("-");
  const y = Number(yStr);
  const mo = Number(mStr);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return {
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`,
  };
}

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees/[id]/history",
    permission: "employees:view",
    querySchema: z.object({
      section: z
        .enum([
          "attendance",
          "archive",
          "biometric",
          "sessions",
          "schedule",
          "leaves_exceptions",
        ])
        .default("attendance"),
      month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      statusFilter: z.string().optional(),
      sourceFilter: z.string().optional(),
      deviceId: z.string().uuid().optional(),
      direction: z.string().optional(),
      duplicatesOnly: z.enum(["true", "false"]).optional(),
      search: z.string().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(31),
    }),
  },
  async ({ actor, params, query }) => {
    const prisma = getPrisma();
    const id = params.id!;
    await assertEmployeeAccess(actor, "employees:view", id);
    assertPermission(actor, "attendance:view");

    const emp = await prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        organizationId: true,
        employeeCode: true,
        fullName: true,
        fullNameAr: true,
        workMode: true,
        branchId: true,
        departmentId: true,
      },
    });
    if (!emp) throw new AppError("NOT_FOUND", "Employee not found", 404);

    const org = await prisma.organization.findUnique({
      where: { id: emp.organizationId },
      select: { timezone: true },
    });
    const tz = org?.timezone ?? "Africa/Cairo";

    // =========================================================================
    // SECTION: ARCHIVE — 1 summary row per available month across ALL years
    // =========================================================================
    if (query.section === "archive") {
      const [canonicalAll, legacyAll] = await Promise.all([
        prisma.attendanceResult.findMany({
          where: { employeeId: emp.id },
          select: {
            businessDate: true,
            attendanceStatus: true,
            requiredSeconds: true,
            workedSeconds: true,
            lateSeconds: true,
            approvedOvertimeSeconds: true,
            approvalState: true,
            lockState: true,
            presenceState: true,
          },
          orderBy: { businessDate: "desc" },
        }),
        prisma.legacyAttendanceSnapshot.findMany({
          where: { employeeId: emp.id, isDeletedOrCancelled: false },
          select: {
            businessDate: true,
            originalStatus: true,
            originalWorkedSeconds: true,
            originalRequiredSeconds: true,
            originalLateSeconds: true,
            originalOvertimeSeconds: true,
            legacyPayrollFinalized: true,
            approvalProtectionState: true,
          },
          orderBy: { businessDate: "desc" },
        }),
      ]);

      // Canonical date set prevents double-counting overlapping legacy snapshots (§07, §18)
      const canonicalDates = new Set(
        canonicalAll.map((r) => r.businessDate.toISOString().slice(0, 10)),
      );

      type MonthAgg = {
        month: string;
        attendanceDays: Set<string>;
        confirmedAbsenceDays: Set<string>;
        scheduledSeconds: number;
        actualSeconds: number;
        lateCount: number;
        lateSeconds: number;
        approvedOvertimeSeconds: number;
        missingPunchCount: number;
        canonicalRows: number;
        legacyRows: number;
        hasLocked: boolean;
        hasApproved: boolean;
      };
      const monthMap = new Map<string, MonthAgg>();
      const getBucket = (m: string): MonthAgg => {
        let b = monthMap.get(m);
        if (!b) {
          b = {
            month: m,
            attendanceDays: new Set(),
            confirmedAbsenceDays: new Set(),
            scheduledSeconds: 0,
            actualSeconds: 0,
            lateCount: 0,
            lateSeconds: 0,
            approvedOvertimeSeconds: 0,
            missingPunchCount: 0,
            canonicalRows: 0,
            legacyRows: 0,
            hasLocked: false,
            hasApproved: false,
          };
          monthMap.set(m, b);
        }
        return b;
      };

      for (const r of canonicalAll) {
        const ymd = r.businessDate.toISOString().slice(0, 10);
        const b = getBucket(ymd.slice(0, 7));
        b.canonicalRows += 1;
        b.scheduledSeconds += r.requiredSeconds;
        b.actualSeconds += r.workedSeconds;
        b.lateSeconds += r.lateSeconds;
        b.approvedOvertimeSeconds += r.approvedOvertimeSeconds;
        if (r.lateSeconds > 0) b.lateCount += 1;
        if (r.workedSeconds > 0 || r.attendanceStatus === "PRESENT" || r.attendanceStatus === "LATE") {
          b.attendanceDays.add(ymd);
        }
        if (r.attendanceStatus === "ABSENT") b.confirmedAbsenceDays.add(ymd);
        if (r.attendanceStatus === "INCOMPLETE" || r.presenceState === "INCOMPLETE") {
          b.missingPunchCount += 1;
        }
        if (r.lockState === "LOCKED") b.hasLocked = true;
        if (r.approvalState === "APPROVED") b.hasApproved = true;
      }

      for (const l of legacyAll) {
        const ymd = l.businessDate.toISOString().slice(0, 10);
        if (canonicalDates.has(ymd)) continue; // Never double-count (§07)
        const b = getBucket(ymd.slice(0, 7));
        b.legacyRows += 1;
        b.scheduledSeconds += l.originalRequiredSeconds;
        b.actualSeconds += l.originalWorkedSeconds;
        b.lateSeconds += l.originalLateSeconds;
        b.approvedOvertimeSeconds += l.originalOvertimeSeconds;
        if (l.originalLateSeconds > 0) b.lateCount += 1;
        if (l.originalWorkedSeconds > 0) b.attendanceDays.add(ymd);
        if (l.originalStatus.toUpperCase().includes("ABSENT")) {
          b.confirmedAbsenceDays.add(ymd);
        }
        if (l.legacyPayrollFinalized || l.approvalProtectionState === "VERIFIED_LOCKED") {
          b.hasLocked = true;
          b.hasApproved = true;
        }
      }

      const months = [...monthMap.values()]
        .sort((a, b) => b.month.localeCompare(a.month))
        .map((m) => ({
          month: m.month,
          attendanceDays: m.attendanceDays.size,
          confirmedAbsenceDays: m.confirmedAbsenceDays.size,
          scheduledSeconds: m.scheduledSeconds,
          actualSeconds: m.actualSeconds,
          lateCount: m.lateCount,
          lateMinutes: Math.round(m.lateSeconds / 60),
          approvedOvertimeSeconds: m.approvedOvertimeSeconds,
          missingPunchCount: m.missingPunchCount,
          origin:
            m.canonicalRows > 0 && m.legacyRows > 0
              ? "MIXED"
              : m.legacyRows > 0
                ? "LEGACY_SNAPSHOT"
                : "CANONICAL",
          approvalStatus: m.hasLocked
            ? "LOCKED"
            : m.hasApproved
              ? "APPROVED"
              : "OPEN",
        }));

      return { section: "archive", months };
    }

    const { from, to } = resolveMonthRange(query.month, query.dateFrom, query.dateTo);
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const toDate = new Date(`${to}T00:00:00.000Z`);
    const { startUtc, endUtc } = localDateRangeToHalfOpenUtc(from, to, tz, "00:00");

    // =========================================================================
    // SECTION: ATTENDANCE — Full Dashboard Summary + Paginated Detailed Timesheet
    // =========================================================================
    if (query.section === "attendance") {
      const [results, legacy, sessions, pendingAdjCount] = await Promise.all([
        prisma.attendanceResult.findMany({
          where: {
            employeeId: emp.id,
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: [{ businessDate: "asc" }, { resultKey: "asc" }],
        }),
        prisma.legacyAttendanceSnapshot.findMany({
          where: {
            employeeId: emp.id,
            isDeletedOrCancelled: false,
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { businessDate: "asc" },
        }),
        prisma.workSession.findMany({
          where: {
            employeeId: emp.id,
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
        }),
        prisma.attendanceAdjustment.count({
          where: {
            employeeId: emp.id,
            status: "PENDING",
            businessDate: { gte: fromDate, lte: toDate },
          },
        }),
      ]);

      const sessionsByResultId = new Map<string, typeof sessions>();
      for (const s of sessions) {
        const arr = sessionsByResultId.get(s.resultId) ?? [];
        arr.push(s);
        sessionsByResultId.set(s.resultId, arr);
      }

      const legacyByDate = new Map(
        legacy.map((l) => [l.businessDate.toISOString().slice(0, 10), l]),
      );
      const canonicalDateSet = new Set<string>();

      type UnifiedRow = {
        id: string;
        businessDate: string;
        origin: "CANONICAL" | "LEGACY_SNAPSHOT";
        effectiveDailyMode: string;
        workMode: string;
        shiftCode: string | null;
        scheduledStart: string | null;
        scheduledEnd: string | null;
        actualFirstIn: string | null;
        actualLastOut: string | null;
        workedSeconds: number;
        requiredSeconds: number;
        missingSeconds: number;
        lateSeconds: number;
        earlyDepartureSeconds: number;
        overtimeSeconds: number;
        approvedOvertimeSeconds: number;
        attendanceStatus: string;
        calculationStatus: string;
        completeness: string;
        sources: string[];
        hasManualAdjustments: boolean;
        approvalState: string;
        lockState: string;
        missingCheckIn: boolean;
        missingCheckOut: boolean;
        sessions: Array<{
          id: string;
          startAt: string | null;
          endAt: string | null;
          durationSeconds: number;
          status: string;
        }>;
        legacyComparison: {
          originalStatus: string;
          originalWorkedSeconds: number;
          originalCheckIn: string | null;
          originalCheckOut: string | null;
        } | null;
      };

      const unified: UnifiedRow[] = [];

      for (const r of results) {
        const ymd = r.businessDate.toISOString().slice(0, 10);
        canonicalDateSet.add(ymd);
        const rSessions = sessionsByResultId.get(r.id) ?? [];
        const missingCheckIn = rSessions.some((s) => s.status === "INCOMPLETE_MISSING_IN");
        const missingCheckOut = rSessions.some((s) => s.status === "INCOMPLETE_MISSING_OUT");
        const leg = legacyByDate.get(ymd) ?? null;
        unified.push({
          id: r.id,
          businessDate: ymd,
          origin: "CANONICAL",
          effectiveDailyMode:
            r.effectiveDailyMode ??
            (r.shiftCode || r.rosterAssignmentId ? "SCHEDULED_SHIFT" : "FLEXIBLE"),
          workMode: emp.workMode,
          shiftCode: r.shiftCode,
          scheduledStart: r.scheduledStart?.toISOString() ?? null,
          scheduledEnd: r.scheduledEnd?.toISOString() ?? null,
          actualFirstIn: r.actualFirstIn?.toISOString() ?? null,
          actualLastOut: r.actualLastOut?.toISOString() ?? null,
          workedSeconds: r.workedSeconds,
          requiredSeconds: r.requiredSeconds,
          missingSeconds: r.missingSeconds,
          lateSeconds: r.lateSeconds,
          earlyDepartureSeconds: r.earlyDepartureSeconds,
          overtimeSeconds: r.overtimeSeconds,
          approvedOvertimeSeconds: r.approvedOvertimeSeconds,
          attendanceStatus: r.attendanceStatus,
          calculationStatus: r.calculationStatus,
          completeness: r.completeness,
          sources: r.sources,
          hasManualAdjustments: r.hasManualAdjustments,
          approvalState: r.approvalState,
          lockState: r.lockState,
          missingCheckIn,
          missingCheckOut,
          sessions: rSessions.map((s) => ({
            id: s.id,
            startAt: s.startAt?.toISOString() ?? null,
            endAt: s.endAt?.toISOString() ?? null,
            durationSeconds: s.durationSeconds,
            status: s.status,
          })),
          legacyComparison: leg
            ? {
                originalStatus: leg.originalStatus,
                originalWorkedSeconds: leg.originalWorkedSeconds,
                originalCheckIn: leg.originalCheckIn?.toISOString() ?? null,
                originalCheckOut: leg.originalCheckOut?.toISOString() ?? null,
              }
            : null,
        });
      }

      // Add non-overlapping legacy snapshots so historical periods before cutover appear seamlessly
      for (const l of legacy) {
        const ymd = l.businessDate.toISOString().slice(0, 10);
        if (canonicalDateSet.has(ymd)) continue;
        unified.push({
          id: l.id,
          businessDate: ymd,
          origin: "LEGACY_SNAPSHOT",
          effectiveDailyMode: l.originalScheduledStart ? "SCHEDULED_SHIFT" : "FLEXIBLE",
          workMode: emp.workMode,
          shiftCode: null,
          scheduledStart: l.originalScheduledStart,
          scheduledEnd: l.originalScheduledEnd,
          actualFirstIn: l.originalCheckIn?.toISOString() ?? null,
          actualLastOut: l.originalCheckOut?.toISOString() ?? null,
          workedSeconds: l.originalWorkedSeconds,
          requiredSeconds: l.originalRequiredSeconds,
          missingSeconds: Math.max(0, l.originalRequiredSeconds - l.originalWorkedSeconds),
          lateSeconds: l.originalLateSeconds,
          earlyDepartureSeconds: l.originalEarlyDepartureSeconds,
          overtimeSeconds: l.originalOvertimeSeconds,
          approvedOvertimeSeconds: l.originalOvertimeSeconds,
          attendanceStatus: l.originalStatus,
          calculationStatus: "COMPLETE",
          completeness: "VERIFIED_COMPLETE",
          sources: ["LEGACY_MIGRATION"],
          hasManualAdjustments: l.isManualCorrection,
          approvalState:
            l.approvalProtectionState === "VERIFIED_LOCKED" || l.legacyPayrollFinalized
              ? "APPROVED"
              : "UNREVIEWED",
          lockState:
            l.legacyPayrollFinalized || l.approvalProtectionState === "VERIFIED_LOCKED"
              ? "LOCKED"
              : "OPEN",
          missingCheckIn: false,
          missingCheckOut: false,
          sessions: [],
          legacyComparison: null,
        });
      }

      unified.sort((a, b) => a.businessDate.localeCompare(b.businessDate));

      // Compute COMPLETE period KPIs BEFORE pagination/filtering (§05)
      const requiredDays = new Set<string>();
      const attendanceDays = new Set<string>();
      const absenceDays = new Set<string>();
      const offDays = new Set<string>();
      const leaveDays = new Set<string>();
      const unscheduledDays = new Set<string>();
      const pendingDataDays = new Set<string>();
      const awaitingShiftDays = new Set<string>();

      let scheduledShifts = 0;
      let missingCheckInCount = 0;
      let missingCheckOutCount = 0;
      let lateArrivalCount = 0;
      let totalLateSeconds = 0;
      let earlyDepartureCount = 0;
      let totalEarlySeconds = 0;
      let requiredSeconds = 0;
      let actualSeconds = 0;
      let missingSeconds = 0;
      let calculatedOvertimeSeconds = 0;
      let approvedOvertimeSeconds = 0;
      let lockedCount = 0;
      let approvedCount = 0;

      for (const r of unified) {
        if (r.shiftCode) scheduledShifts += 1;
        if (r.requiredSeconds > 0) requiredDays.add(r.businessDate);
        if (
          r.workedSeconds > 0 ||
          r.attendanceStatus === "PRESENT" ||
          r.attendanceStatus === "LATE" ||
          r.attendanceStatus === "EARLY_DEPARTURE" ||
          r.attendanceStatus === "LATE_AND_EARLY" ||
          r.attendanceStatus === "HALF_DAY"
        ) {
          attendanceDays.add(r.businessDate);
        }
        if (r.attendanceStatus === "ABSENT") absenceDays.add(r.businessDate);
        if (r.attendanceStatus === "OFF_DAY" || r.attendanceStatus === "WEEKEND") {
          offDays.add(r.businessDate);
        }
        if (r.attendanceStatus === "ON_LEAVE") leaveDays.add(r.businessDate);
        if (r.attendanceStatus === "UNSCHEDULED_WORK") unscheduledDays.add(r.businessDate);
        if (r.attendanceStatus === "PENDING_DATA") pendingDataDays.add(r.businessDate);
        if (r.attendanceStatus === "AWAITING_SHIFT") awaitingShiftDays.add(r.businessDate);
        if (r.missingCheckIn) missingCheckInCount += 1;
        if (r.missingCheckOut) missingCheckOutCount += 1;
        if (r.lateSeconds > 0) {
          lateArrivalCount += 1;
          totalLateSeconds += r.lateSeconds;
        }
        if (r.earlyDepartureSeconds > 0) {
          earlyDepartureCount += 1;
          totalEarlySeconds += r.earlyDepartureSeconds;
        }
        requiredSeconds += r.requiredSeconds;
        actualSeconds += r.workedSeconds;
        missingSeconds += r.missingSeconds;
        calculatedOvertimeSeconds += r.overtimeSeconds;
        approvedOvertimeSeconds += r.approvedOvertimeSeconds;
        if (r.lockState === "LOCKED") lockedCount += 1;
        if (r.approvalState === "APPROVED") approvedCount += 1;
      }

      // Apply filters for detailed timesheet table
      let filtered = unified;
      if (query.statusFilter && query.statusFilter !== "ALL") {
        const sf = query.statusFilter;
        if (sf === "LATE") filtered = filtered.filter((r) => r.lateSeconds > 0);
        else if (sf === "EARLY") filtered = filtered.filter((r) => r.earlyDepartureSeconds > 0);
        else if (sf === "MISSING_IN") filtered = filtered.filter((r) => r.missingCheckIn);
        else if (sf === "MISSING_OUT") filtered = filtered.filter((r) => r.missingCheckOut);
        else if (sf === "MANUAL_ADJUSTED") filtered = filtered.filter((r) => r.hasManualAdjustments);
        else if (sf === "LEGACY") filtered = filtered.filter((r) => r.origin === "LEGACY_SNAPSHOT");
        else filtered = filtered.filter((r) => r.attendanceStatus === sf);
      }
      if (query.sourceFilter && query.sourceFilter !== "ALL") {
        filtered = filtered.filter((r) => r.sources.includes(query.sourceFilter!));
      }
      if (query.search?.trim()) {
        const q = query.search.trim().toLowerCase();
        filtered = filtered.filter(
          (r) =>
            r.businessDate.includes(q) ||
            (r.shiftCode ?? "").toLowerCase().includes(q) ||
            r.attendanceStatus.toLowerCase().includes(q),
        );
      }

      const total = filtered.length;
      const paged = filtered.slice(
        (query.page - 1) * query.pageSize,
        query.page * query.pageSize,
      );

      return {
        section: "attendance",
        dateFrom: from,
        dateTo: to,
        summary: {
          requiredWorkingDays: requiredDays.size,
          scheduledShifts,
          attendanceDays: attendanceDays.size,
          confirmedAbsenceDays: absenceDays.size,
          offDays: offDays.size,
          leaveDays: leaveDays.size,
          unscheduledDays: unscheduledDays.size,
          pendingDataDays: pendingDataDays.size,
          awaitingShiftDays: awaitingShiftDays.size,
          missingCheckInCount,
          missingCheckOutCount,
          lateArrivalCount,
          totalLateMinutes: Math.round(totalLateSeconds / 60),
          earlyDepartureCount,
          totalEarlyDepartureMinutes: Math.round(totalEarlySeconds / 60),
          requiredSeconds,
          actualSeconds,
          missingSeconds,
          calculatedOvertimeSeconds,
          approvedOvertimeSeconds,
          pendingCorrections: pendingAdjCount,
          approvalStatus:
            lockedCount > 0 && lockedCount === unified.length
              ? "LOCKED"
              : approvedCount > 0 && approvedCount === unified.length
                ? "APPROVED"
                : "OPEN",
        },
        rows: paged,
        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    }

    // =========================================================================
    // SECTION: BIOMETRIC HISTORY (Date-scoped, paginated, filterable)
    // =========================================================================
    if (query.section === "biometric") {
      const where = {
        resolvedEmployeeId: emp.id,
        occurredAt: { gte: startUtc, lt: endUtc },
        ...(query.deviceId ? { deviceId: query.deviceId } : {}),
        ...(query.sourceFilter && query.sourceFilter !== "ALL"
          ? { sourceKind: query.sourceFilter as never }
          : {}),
      };
      const [total, rawEvents, devices] = await Promise.all([
        prisma.rawPunchEvent.count({ where }),
        prisma.rawPunchEvent.findMany({
          where,
          orderBy: { occurredAt: "desc" },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        prisma.device.findMany({
          where: { organizationId: emp.organizationId },
          select: { id: true, code: true, name: true, serialNumber: true, mode: true },
        }),
      ]);
      const devMap = new Map(devices.map((d) => [d.id, d]));
      const rawIds = rawEvents.map((r) => r.id);
      const [interps, dupLinks] = await Promise.all([
        rawIds.length > 0
          ? prisma.interpretedPunch.findMany({
              where: { rawEventId: { in: rawIds }, isCurrent: true },
            })
          : Promise.resolve([]),
        rawIds.length > 0
          ? prisma.eventDuplicateLink.findMany({
              where: {
                OR: [
                  { primaryEventId: { in: rawIds } },
                  { duplicateEventId: { in: rawIds } },
                ],
              },
            })
          : Promise.resolve([]),
      ]);
      const interpMap = new Map(interps.map((i) => [i.rawEventId, i]));
      const dupMap = new Map<string, string>();
      for (const d of dupLinks) {
        dupMap.set(d.duplicateEventId, d.status);
      }

      let items = rawEvents.map((r) => {
        const dev = r.deviceId ? devMap.get(r.deviceId) ?? null : null;
        const ip = interpMap.get(r.id) ?? null;
        return {
          id: r.id,
          originalTimestamp: r.originalTimestamp,
          occurredAt: r.occurredAt.toISOString(),
          sourceTimezone: r.sourceTimezone,
          deviceCode: dev?.code ?? null,
          deviceName: dev?.name ?? null,
          deviceSerial: dev?.serialNumber ?? r.deviceSerial,
          devicePin: r.devicePin,
          sourceKind: r.sourceKind,
          rawStatus: r.rawStatus,
          processingStatus: r.processingStatus,
          direction: ip?.direction ?? (dev?.mode === "CHECK_IN_ONLY" ? "IN" : dev?.mode === "CHECK_OUT_ONLY" ? "OUT" : "UNKNOWN"),
          interpretationStatus: ip?.status ?? "UNINTERPRETED",
          interpretationReason: ip?.reason ?? null,
          duplicateStatus: dupMap.get(r.id) ?? null,
          importBatchId: r.importBatchId,
        };
      });

      if (query.direction && query.direction !== "ALL") {
        items = items.filter((i) => i.direction === query.direction);
      }
      if (query.duplicatesOnly === "true") {
        items = items.filter((i) => Boolean(i.duplicateStatus));
      }

      return {
        section: "biometric",
        dateFrom: from,
        dateTo: to,
        items,
        devices,
        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    }

    // =========================================================================
    // SECTION: WORK SESSIONS
    // =========================================================================
    if (query.section === "sessions") {
      const where = {
        employeeId: emp.id,
        businessDate: { gte: fromDate, lte: toDate },
      };
      const [total, items] = await Promise.all([
        prisma.workSession.count({ where }),
        prisma.workSession.findMany({
          where,
          orderBy: [{ businessDate: "desc" }, { startAt: "desc" }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
      ]);
      return {
        section: "sessions",
        dateFrom: from,
        dateTo: to,
        items: items.map((s) => ({
          ...s,
          businessDate: s.businessDate.toISOString().slice(0, 10),
          startAt: s.startAt?.toISOString() ?? null,
          endAt: s.endAt?.toISOString() ?? null,
        })),
        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
      };
    }

    // =========================================================================
    // SECTION: SCHEDULE (Past, Current & Future Published/Draft Assignments)
    // =========================================================================
    if (query.section === "schedule") {
      const [assignments, leaves, holidays] = await Promise.all([
        prisma.rosterAssignment.findMany({
          where: {
            employeeId: emp.id,
            status: { not: "CANCELLED" },
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { businessDate: "asc" },
        }),
        prisma.employeeLeave.findMany({
          where: {
            employeeId: emp.id,
            status: "APPROVED",
            dateFrom: { lte: toDate },
            dateTo: { gte: fromDate },
          },
          orderBy: { dateFrom: "asc" },
        }),
        prisma.holiday.findMany({
          where: {
            organizationId: emp.organizationId,
            dateFrom: { lte: toDate },
            dateTo: { gte: fromDate },
          },
          orderBy: { dateFrom: "asc" },
        }),
      ]);
      return {
        section: "schedule",
        dateFrom: from,
        dateTo: to,
        assignments: assignments.map((a) => ({
          ...a,
          businessDate: a.businessDate.toISOString().slice(0, 10),
          startAt: a.startAt?.toISOString() ?? null,
          endAt: a.endAt?.toISOString() ?? null,
        })),
        leaves,
        holidays,
      };
    }

    // =========================================================================
    // SECTION: LEAVES, EXCEPTIONS & CORRECTIONS
    // =========================================================================
    const [leaves, exceptions, adjustments] = await Promise.all([
      prisma.employeeLeave.findMany({
        where: {
          employeeId: emp.id,
          dateFrom: { lte: toDate },
          dateTo: { gte: fromDate },
        },
        orderBy: { dateFrom: "desc" },
      }),
      prisma.attendanceException.findMany({
        where: {
          employeeId: emp.id,
          businessDate: { gte: fromDate, lte: toDate },
        },
        orderBy: { businessDate: "desc" },
      }),
      prisma.attendanceAdjustment.findMany({
        where: {
          employeeId: emp.id,
          businessDate: { gte: fromDate, lte: toDate },
        },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    return {
      section: "leaves_exceptions",
      dateFrom: from,
      dateTo: to,
      leaves,
      exceptions,
      adjustments,
    };
  },
);
