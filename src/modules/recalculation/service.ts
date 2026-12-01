import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getBoss, QUEUES } from "@/infrastructure/queue/boss";
import { recordAudit } from "@/modules/audit/service";
import {
  processEmployeeAttendanceWindow,
  type EmployeeCalculationSummary,
} from "@/modules/attendance-engine/processor.service";
import { getCoverageCalendar } from "@/modules/source-manager/coverage.service";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";

// =============================================================================
// §21 Recalculation Center (Preview, Background Execute, Rollback) &
// §22 Attendance Period Management + Payroll Readiness Validation
// =============================================================================

export const RecalculationScopeSchema = z.object({
  organizationId: z.string().uuid(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  employeeIds: z.array(z.string().uuid()).optional(),
  groupId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  deviceId: z.string().uuid().optional(),
  importBatchId: z.string().uuid().optional(),
});

async function resolveScopeEmployeeIds(
  scope: z.infer<typeof RecalculationScopeSchema>,
): Promise<string[]> {
  const prisma = getPrisma();
  if (scope.employeeIds && scope.employeeIds.length > 0) {
    return scope.employeeIds;
  }
  if (scope.groupId) {
    const members = await prisma.employeeGroupMember.findMany({
      where: { groupId: scope.groupId },
      select: { employeeId: true },
    });
    return [...new Set(members.map((m) => m.employeeId))];
  }
  if (scope.deviceId || scope.importBatchId) {
    const raws = await prisma.rawPunchEvent.findMany({
      where: {
        organizationId: scope.organizationId,
        resolvedEmployeeId: { not: null },
        ...(scope.deviceId ? { deviceId: scope.deviceId } : {}),
        ...(scope.importBatchId ? { importBatchId: scope.importBatchId } : {}),
      },
      select: { resolvedEmployeeId: true },
    });
    return [
      ...new Set(
        raws
          .map((r) => r.resolvedEmployeeId)
          .filter((x): x is string => Boolean(x)),
      ),
    ];
  }

  const emps = await prisma.employee.findMany({
    where: {
      organizationId: scope.organizationId,
      isActive: true,
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
    },
    select: { id: true },
    take: 2000,
  });
  return emps.map((e) => e.id);
}

export async function previewRecalculation(
  actor: AuthenticatedActor,
  scope: z.infer<typeof RecalculationScopeSchema>,
) {
  const prisma = getPrisma();
  const employeeIds = await resolveScopeEmployeeIds(scope);

  const previewRun = await prisma.calculationRun.create({
    data: {
      organizationId: scope.organizationId,
      kind: "PREVIEW",
      trigger: "RECALC_PREVIEW",
      scope: scope as Prisma.InputJsonValue,
      isPreview: true,
      engineVersion: ENGINE_VERSION,
      employeesTotal: employeeIds.length,
      requestedBy: actor.userId,
    },
  });

  const summaries: EmployeeCalculationSummary[] = [];
  let totalChanged = 0;
  let totalLockedConflicts = 0;
  let totalNewExceptions = 0;

  for (const empId of employeeIds) {
    const { summary } = await processEmployeeAttendanceWindow({
      organizationId: scope.organizationId,
      employeeId: empId,
      dateFrom: scope.dateFrom,
      dateTo: scope.dateTo,
      calculationRunId: previewRun.id,
      preview: true,
    });
    summaries.push(summary);
    totalChanged += summary.changedCount;
    totalLockedConflicts += summary.lockedConflicts;
    totalNewExceptions += summary.newExceptions;
  }

  const aggregated = {
    previewRunId: previewRun.id,
    affectedEmployees: employeeIds.length,
    totalChangedResults: totalChanged,
    totalNewExceptions,
    lockedPeriodConflicts: totalLockedConflicts,
    employeeDiffs: summaries.filter((s) => s.changedCount > 0 || s.lockedConflicts > 0),
  };

  await prisma.calculationRun.update({
    where: { id: previewRun.id },
    data: {
      status: "SUCCEEDED",
      employeesDone: employeeIds.length,
      resultsChanged: totalChanged,
      summary: aggregated as unknown as Prisma.InputJsonValue,
      completedAt: new Date(),
    },
  });

  return aggregated;
}

export async function enqueueOrExecuteRecalculation(
  actor: AuthenticatedActor,
  scope: z.infer<typeof RecalculationScopeSchema>,
  runInBackground = true,
) {
  assertPermission(actor, "recalculation:execute", {
    organizationId: scope.organizationId,
    branchId: scope.branchId,
    departmentId: scope.departmentId,
  });

  const prisma = getPrisma();
  const employeeIds = await resolveScopeEmployeeIds(scope);

  const run = await prisma.calculationRun.create({
    data: {
      organizationId: scope.organizationId,
      kind: "RECALCULATION",
      trigger: "RECALC_CENTER",
      scope: scope as Prisma.InputJsonValue,
      status: runInBackground ? "QUEUED" : "RUNNING",
      isPreview: false,
      engineVersion: ENGINE_VERSION,
      employeesTotal: employeeIds.length,
      requestedBy: actor.userId,
    },
  });

  if (runInBackground && employeeIds.length > 25) {
    const boss = await getBoss({ role: "producer" });
    await boss.send(QUEUES.PROC_RECALCULATION, { calculationRunId: run.id });
    return { calculationRunId: run.id, queuedInBackground: true };
  }

  await executeQueuedRecalculationRun(run.id);
  return { calculationRunId: run.id, queuedInBackground: false };
}

export async function executeQueuedRecalculationRun(calculationRunId: string) {
  const prisma = getPrisma();
  const run = await prisma.calculationRun.findUnique({
    where: { id: calculationRunId },
  });
  if (!run || !run.scope) return;

  const scope = RecalculationScopeSchema.parse(run.scope);
  const employeeIds = await resolveScopeEmployeeIds(scope);

  await prisma.calculationRun.update({
    where: { id: run.id },
    data: { status: "RUNNING", employeesTotal: employeeIds.length },
  });

  let changed = 0;
  let done = 0;

  try {
    for (const empId of employeeIds) {
      const { summary } = await processEmployeeAttendanceWindow({
        organizationId: scope.organizationId,
        employeeId: empId,
        dateFrom: scope.dateFrom,
        dateTo: scope.dateTo,
        calculationRunId: run.id,
        preview: false,
      });
      changed += summary.changedCount;
      done += 1;
    }

    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesDone: done,
        resultsChanged: changed,
        completedAt: new Date(),
      },
    });
  } catch (err) {
    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        employeesDone: done,
        error: err instanceof Error ? err.message : String(err),
        completedAt: new Date(),
      },
    });
    throw err;
  }
}

/**
 * §21 Roll Back Eligible Calculation Run:
 * Restores derived `AttendanceResult`s from `CalculationSnapshot.previous`
 * ONLY where the current result was last written by `calculationRunId` (so
 * later unrelated changes are NEVER discarded!) and NEVER deletes raw events!
 */
export async function rollbackCalculationRun(
  actor: AuthenticatedActor,
  calculationRunId: string,
) {
  const prisma = getPrisma();
  const run = await prisma.calculationRun.findUnique({
    where: { id: calculationRunId },
  });
  if (!run) throw new AppError("NOT_FOUND", "Calculation run not found", 404);
  if (run.status === "ROLLED_BACK") {
    throw new AppError("ALREADY_ROLLED_BACK", "Run already rolled back", 409);
  }

  assertPermission(actor, "recalculation:execute", {
    organizationId: run.organizationId,
  });

  const snapshots = await prisma.calculationSnapshot.findMany({
    where: { calculationRunId: run.id },
  });

  let restored = 0;
  let skippedLaterModified = 0;

  await prisma.$transaction(async (tx) => {
    const rollbackRun = await tx.calculationRun.create({
      data: {
        organizationId: run.organizationId,
        kind: "ROLLBACK",
        trigger: `ROLLBACK_OF:${run.id}`,
        status: "SUCCEEDED",
        engineVersion: ENGINE_VERSION,
        requestedBy: actor.userId,
        completedAt: new Date(),
      },
    });

    for (const snap of snapshots) {
      const current = await tx.attendanceResult.findUnique({
        where: {
          employeeId_businessDate_resultKey: {
            employeeId: snap.employeeId,
            businessDate: snap.businessDate,
            resultKey: snap.resultKey,
          },
        },
      });

      // Preserve later unrelated changes (§21)!
      if (current && current.calculationRunId !== run.id) {
        skippedLaterModified += 1;
        continue;
      }

      if (current?.lockState === "LOCKED") {
        skippedLaterModified += 1;
        continue;
      }

      if (!snap.previous) {
        // Result did not exist prior to this run -> remove derived row
        if (current) {
          await tx.workSession.deleteMany({ where: { resultId: current.id } });
          await tx.attendanceResult.delete({ where: { id: current.id } });
          restored += 1;
        }
      } else if (current) {
        const prev = snap.previous as Record<string, unknown>;
        await tx.attendanceResult.update({
          where: { id: current.id },
          data: {
            workedSeconds: Number(prev.workedSeconds ?? 0),
            paidWorkedSeconds: Number(prev.paidWorkedSeconds ?? 0),
            overtimeSeconds: Number(prev.overtimeSeconds ?? 0),
            approvedOvertimeSeconds: Number(prev.approvedOvertimeSeconds ?? 0),
            lateSeconds: Number(prev.lateSeconds ?? 0),
            earlyDepartureSeconds: Number(prev.earlyDepartureSeconds ?? 0),
            missingSeconds: Number(prev.missingSeconds ?? 0),
            attendanceStatus: String(prev.attendanceStatus) as never,
            calculationStatus: String(prev.calculationStatus) as never,
            completeness: String(prev.completeness) as never,
            calculationRunId: rollbackRun.id,
          },
        });
        restored += 1;
      }
    }

    await tx.calculationRun.update({
      where: { id: run.id },
      data: { status: "ROLLED_BACK", rolledBackById: rollbackRun.id },
    });
  });

  await recordAudit({
    organizationId: run.organizationId,
    actorId: actor.userId,
    action: "recalculation.rollback",
    entityType: "CalculationRun",
    entityId: run.id,
    after: { restored, skippedLaterModified },
  });

  return { restored, skippedLaterModified };
}

// =============================================================================
// §22 Attendance Period Management & §08 Payroll Readiness Validation
// =============================================================================

export async function validatePeriodPayrollReadiness(periodId: string) {
  const prisma = getPrisma();
  const period = await prisma.attendancePeriod.findUnique({
    where: { id: periodId },
  });
  if (!period) throw new AppError("NOT_FOUND", "Attendance period not found", 404);

  const fromYmd = period.dateFrom.toISOString().slice(0, 10);
  const toYmd = period.dateTo.toISOString().slice(0, 10);

  const [
    unresolvedExceptions,
    incompleteResults,
    pendingDataResults,
    quarantinedEvents,
    pendingRawEvents,
    pendingApprovals,
    coverageCal,
    overrides,
  ] = await Promise.all([
    prisma.attendanceException.count({
      where: {
        organizationId: period.organizationId,
        status: { in: ["OPEN", "ASSIGNED", "ESCALATED"] },
        businessDate: { gte: period.dateFrom, lte: period.dateTo },
      },
    }),
    prisma.attendanceResult.count({
      where: {
        organizationId: period.organizationId,
        businessDate: { gte: period.dateFrom, lte: period.dateTo },
        attendanceStatus: { in: ["INCOMPLETE", "AWAITING_SHIFT"] },
      },
    }),
    prisma.attendanceResult.count({
      where: {
        organizationId: period.organizationId,
        businessDate: { gte: period.dateFrom, lte: period.dateTo },
        attendanceStatus: "PENDING_DATA",
      },
    }),
    prisma.rawPunchEvent.count({
      where: {
        organizationId: period.organizationId,
        processingStatus: "QUARANTINED",
        occurredAt: {
          gte: period.dateFrom,
          lte: new Date(period.dateTo.getTime() + 86_400_000),
        },
      },
    }),
    prisma.rawPunchEvent.count({
      where: {
        organizationId: period.organizationId,
        processingStatus: { in: ["PENDING", "FAILED"] },
        occurredAt: {
          gte: period.dateFrom,
          lte: new Date(period.dateTo.getTime() + 86_400_000),
        },
      },
    }),
    prisma.approvalRequest.count({
      where: {
        organizationId: period.organizationId,
        status: "PENDING",
      },
    }),
    getCoverageCalendar({
      organizationId: period.organizationId,
      dateFrom: fromYmd,
      dateTo: toYmd,
      branchId: period.branchId ?? undefined,
    }),
    prisma.coverageOverride.findMany({
      where: {
        organizationId: period.organizationId,
        OR: [{ periodId: period.id }, { periodId: null }],
      },
    }),
  ]);

  const hasAuthorizedOverride = overrides.length > 0;
  const unverifiedCoverageDays = coverageCal.missingPeriods.length;

  const blockers: string[] = [];
  if (unverifiedCoverageDays > 0 && !hasAuthorizedOverride) {
    blockers.push(
      `${unverifiedCoverageDays} day(s) do not have VERIFIED_COMPLETE data coverage`,
    );
  }
  if (unresolvedExceptions > 0) {
    blockers.push(`${unresolvedExceptions} unresolved attendance exception(s)`);
  }
  if (incompleteResults > 0) {
    blockers.push(`${incompleteResults} incomplete attendance record(s)`);
  }
  if (pendingDataResults > 0 && !hasAuthorizedOverride) {
    blockers.push(`${pendingDataResults} PENDING_DATA employee-day record(s)`);
  }
  if (quarantinedEvents > 0) {
    blockers.push(`${quarantinedEvents} unmapped/quarantined raw event(s)`);
  }
  if (pendingRawEvents > 0) {
    blockers.push(`${pendingRawEvents} unprocessed accepted raw event(s)`);
  }
  if (pendingApprovals > 0) {
    blockers.push(`${pendingApprovals} pending approval request(s)`);
  }

  const ready = blockers.length === 0;

  return {
    periodId: period.id,
    code: period.code,
    status: period.status,
    lockState: period.lockState,
    ready,
    hasAuthorizedCoverageOverride: hasAuthorizedOverride,
    checks: {
      unverifiedCoverageDays,
      unresolvedExceptions,
      incompleteResults,
      pendingDataResults,
      quarantinedEvents,
      pendingRawEvents,
      pendingApprovals,
    },
    blockers,
  };
}

export async function transitionAttendancePeriod(
  actor: AuthenticatedActor,
  params: {
    periodId: string;
    action: "START_REVIEW" | "APPROVE" | "LOCK" | "REOPEN";
    reason: string;
  },
) {
  const prisma = getPrisma();
  const period = await prisma.attendancePeriod.findUnique({
    where: { id: params.periodId },
  });
  if (!period) throw new AppError("NOT_FOUND", "Period not found", 404);

  if (params.action === "REOPEN") {
    assertPermission(actor, "periods:reopen", {
      organizationId: period.organizationId,
    });
  } else {
    assertPermission(actor, "periods:manage", {
      organizationId: period.organizationId,
    });
  }

  const readiness = await validatePeriodPayrollReadiness(period.id);

  if ((params.action === "APPROVE" || params.action === "LOCK") && !readiness.ready) {
    throw new AppError(
      "PERIOD_VALIDATION_FAILED",
      `Cannot ${params.action} period '${period.code}': ${readiness.blockers.join("; ")}`,
      409,
      { readiness },
    );
  }

  const nextStatus =
    params.action === "START_REVIEW"
      ? ("REVIEW" as const)
      : params.action === "APPROVE"
        ? ("APPROVED" as const)
        : params.action === "LOCK"
          ? ("LOCKED" as const)
          : ("REOPENED" as const);

  const nextLock =
    params.action === "LOCK"
      ? ("LOCKED" as const)
      : params.action === "REOPEN"
        ? ("REOPENED" as const)
        : period.lockState;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.attendancePeriod.update({
      where: { id: period.id },
      data: {
        status: nextStatus,
        lockState: nextLock,
        validation: readiness as unknown as Prisma.InputJsonValue,
        ...(params.action === "APPROVE"
          ? { approvedAt: new Date(), approvedBy: actor.userId }
          : {}),
        ...(params.action === "LOCK"
          ? { lockedAt: new Date(), lockedBy: actor.userId }
          : {}),
        ...(params.action === "REOPEN" ? { version: { increment: 1 } } : {}),
      },
    });

    if (params.action === "LOCK" || params.action === "REOPEN") {
      await tx.attendanceResult.updateMany({
        where: {
          organizationId: period.organizationId,
          businessDate: { gte: period.dateFrom, lte: period.dateTo },
        },
        data: { lockState: nextLock },
      });
    }

    await tx.attendancePeriodLock.create({
      data: {
        periodId: period.id,
        action: params.action,
        fromStatus: period.status,
        toStatus: nextStatus,
        reason: params.reason,
        actorId: actor.userId,
      },
    });

    return u;
  });

  await recordAudit({
    organizationId: period.organizationId,
    actorId: actor.userId,
    action: `period.${params.action.toLowerCase()}`,
    entityType: "AttendancePeriod",
    entityId: period.id,
    after: { status: updated.status, lockState: updated.lockState, reason: params.reason },
  });

  return { period: updated, readiness };
}
