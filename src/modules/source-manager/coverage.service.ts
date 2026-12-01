import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import { evaluateWindowCompleteness } from "@/modules/attendance-engine/engine";
import { processEmployeeAttendanceWindow } from "@/modules/attendance-engine/processor.service";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";
import {
  enumerateDatesInclusive,
  localDateRangeToHalfOpenUtc,
  localDateToHalfOpenUtc,
} from "@/shared/time/timezone";

// =============================================================================
// §08 & §23.1 Data Coverage Management, Completeness Confirmation & Payroll Gate
// =============================================================================

export async function getCoverageCalendar(params: {
  organizationId: string;
  dateFrom: string;
  dateTo: string;
  branchId?: string;
}) {
  const prisma = getPrisma();
  const [org, segments, confirmations, overrides, devices] = await Promise.all([
    prisma.organization.findUnique({ where: { id: params.organizationId } }),
    prisma.dataCoverageSegment.findMany({
      where: {
        organizationId: params.organizationId,
        supersededById: null,
        ...(params.branchId ? { branchId: params.branchId } : {}),
      },
      orderBy: { rangeStart: "asc" },
    }),
    prisma.coverageConfirmation.findMany({
      where: { organizationId: params.organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.coverageOverride.findMany({
      where: { organizationId: params.organizationId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.device.findMany({
      where: { organizationId: params.organizationId, status: "ACTIVE" },
      select: {
        id: true,
        code: true,
        name: true,
        mode: true,
        branchId: true,
        connectionState: true,
      },
    }),
  ]);

  const tz = org?.timezone ?? "Africa/Cairo";
  const boundary = org?.businessDayBoundary ?? "00:00";
  const dates = enumerateDatesInclusive(params.dateFrom, params.dateTo);

  const entryOnlyIds = new Set(
    devices
      .filter((d) => d.mode === "CHECK_IN_ONLY" || d.mode === "DEPARTMENT_ENTRY")
      .map((d) => d.id),
  );
  const exitOnlyIds = new Set(
    devices
      .filter((d) => d.mode === "CHECK_OUT_ONLY" || d.mode === "DEPARTMENT_EXIT")
      .map((d) => d.id),
  );
  const hasSplitEntryExit = entryOnlyIds.size > 0 && exitOnlyIds.size > 0;

  const windows = segments.map((s) => {
    let completeness = s.completeness;
    if (
      hasSplitEntryExit &&
      s.deviceId &&
      (entryOnlyIds.has(s.deviceId) || exitOnlyIds.has(s.deviceId)) &&
      (s.completeness === "RECEIVED" || s.completeness === "VERIFIED_COMPLETE")
    ) {
      const counterpartSet = entryOnlyIds.has(s.deviceId)
        ? exitOnlyIds
        : entryOnlyIds;
      const hasCounterpart = segments.some(
        (other) =>
          other.id !== s.id &&
          (other.completeness === "RECEIVED" ||
            other.completeness === "VERIFIED_COMPLETE") &&
          (other.deviceId === null ||
            (other.deviceId !== null && counterpartSet.has(other.deviceId))) &&
          other.rangeEnd > s.rangeStart &&
          other.rangeStart < s.rangeEnd,
      );
      if (!hasCounterpart) {
        completeness = "PARTIAL";
      }
    }
    return {
      segmentId: s.id,
      deviceId: s.deviceId,
      branchId: s.branchId,
      sourceKind: s.sourceKind,
      rangeStartUtc: s.rangeStart.toISOString(),
      rangeEndUtc: s.rangeEnd.toISOString(),
      completeness,
    };
  });

  const dailyCoverage = dates.map((ymd) => {
    const { startUtc, endUtc } = localDateToHalfOpenUtc(ymd, tz, boundary);
    const completeness = evaluateWindowCompleteness(
      windows,
      startUtc.getTime(),
      endUtc.getTime(),
      params.branchId ?? null,
    );
    return {
      date: ymd,
      completeness,
      rangeStartUtc: startUtc.toISOString(),
      rangeEndUtc: endUtc.toISOString(),
    };
  });

  const missingPeriods = dailyCoverage.filter(
    (d) => d.completeness !== "VERIFIED_COMPLETE",
  );

  return {
    dailyCoverage,
    missingPeriods,
    segments,
    confirmations,
    overrides,
    devices,
  };
}

export const ConfirmCoverageSchema = z.object({
  organizationId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  deviceId: z.string().uuid().nullable().optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(3).max(400),
  recalculatePendingEmployees: z.boolean().default(true),
});

export async function confirmDataCoverageCompleteness(
  actor: AuthenticatedActor,
  input: z.infer<typeof ConfirmCoverageSchema>,
) {
  assertPermission(actor, "coverage:confirm", {
    organizationId: input.organizationId,
    branchId: input.branchId,
  });

  const prisma = getPrisma();
  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
  });
  const tz = org?.timezone ?? "Africa/Cairo";
  const boundary = org?.businessDayBoundary ?? "00:00";

  const { startUtc: rangeStart, endUtc: rangeEnd } = localDateRangeToHalfOpenUtc(
    input.dateFrom,
    input.dateTo,
    tz,
    boundary,
  );

  const active = await prisma.activeSourceConfiguration.findUnique({
    where: { id: 1 },
  });
  const sourceKind =
    active?.mode && active.mode !== "DISABLED"
      ? active.mode
      : "MANUAL_FILE_IMPORT";

  const eventCount = await prisma.rawPunchEvent.count({
    where: {
      organizationId: input.organizationId,
      occurredAt: { gte: rangeStart, lt: rangeEnd },
    },
  });

  const [seg, conf] = await prisma.$transaction([
    prisma.dataCoverageSegment.create({
      data: {
        organizationId: input.organizationId,
        branchId: input.branchId ?? null,
        deviceId: input.deviceId ?? null,
        sourceKind: sourceKind as never,
        rangeStart,
        rangeEnd,
        completeness: "VERIFIED_COMPLETE",
        declaredBy: actor.userId,
        evidence: { confirmedEventCount: eventCount, reason: input.reason },
      },
    }),
    prisma.coverageConfirmation.create({
      data: {
        organizationId: input.organizationId,
        branchId: input.branchId ?? null,
        deviceId: input.deviceId ?? null,
        rangeStart,
        rangeEnd,
        evidenceSummary: { confirmedEventCount: eventCount },
        confirmedBy: actor.userId,
        reason: input.reason,
      },
    }),
  ]);

  // Re-evaluate active employees over confirmed dates so PENDING_DATA transitions accurately!
  let recalculatedEmployees = 0;
  if (input.recalculatePendingEmployees) {
    const employees = await prisma.employee.findMany({
      where: {
        organizationId: input.organizationId,
        isActive: true,
        ...(input.branchId ? { branchId: input.branchId } : {}),
      },
      select: { id: true },
      take: 500,
    });
    if (employees.length > 0) {
      const run = await prisma.calculationRun.create({
        data: {
          organizationId: input.organizationId,
          kind: "RECALCULATION",
          trigger: `COVERAGE_CONFIRMED:${conf.id}`,
          engineVersion: ENGINE_VERSION,
          requestedBy: actor.userId,
        },
      });
      const evalTime = new Date(
        Math.max(Date.now(), rangeEnd.getTime() + 4 * 3600_000),
      );
      for (const e of employees) {
        await processEmployeeAttendanceWindow({
          organizationId: input.organizationId,
          employeeId: e.id,
          dateFrom: input.dateFrom,
          dateTo: input.dateTo,
          calculationRunId: run.id,
          evaluationTime: evalTime,
        });
        recalculatedEmployees += 1;
      }
      await prisma.calculationRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCEEDED",
          employeesTotal: employees.length,
          employeesDone: employees.length,
          completedAt: new Date(),
        },
      });
    }
  }

  await recordAudit({
    organizationId: input.organizationId,
    branchId: input.branchId,
    actorId: actor.userId,
    action: "coverage.confirm_verified_complete",
    entityType: "CoverageConfirmation",
    entityId: conf.id,
    after: { segId: seg.id, recalculatedEmployees },
  });

  return { segment: seg, confirmation: conf, recalculatedEmployees };
}

export async function authorizeExceptionalCoverageOverride(
  actor: AuthenticatedActor,
  params: {
    organizationId: string;
    periodId?: string;
    dateFrom: string;
    dateTo: string;
    reason: string;
  },
) {
  assertPermission(actor, "coverage:override", {
    organizationId: params.organizationId,
  });

  const prisma = getPrisma();
  const cal = await getCoverageCalendar({
    organizationId: params.organizationId,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  });

  const override = await prisma.coverageOverride.create({
    data: {
      organizationId: params.organizationId,
      periodId: params.periodId ?? null,
      scope: { dateFrom: params.dateFrom, dateTo: params.dateTo } as Prisma.InputJsonValue,
      reason: params.reason,
      impact: {
        unverifiedDaysCount: cal.missingPeriods.length,
        unverifiedDates: cal.missingPeriods.map((m) => m.date),
      } as Prisma.InputJsonValue,
      approvedBy: actor.userId,
    },
  });

  await recordAudit({
    organizationId: params.organizationId,
    actorId: actor.userId,
    action: "coverage.exceptional_override",
    entityType: "CoverageOverride",
    entityId: override.id,
    after: override,
  });

  return override;
}
