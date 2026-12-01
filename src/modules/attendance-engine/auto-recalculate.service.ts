import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getBoss, QUEUES } from "@/infrastructure/queue/boss";
import {
  processEmployeeAttendanceWindow,
  processIngestedRawEvents,
} from "@/modules/attendance-engine/processor.service";
import { sha256Hex } from "@/security/crypto";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";
import {
  addDaysYmd,
  formatLocalDate,
  utcToLocalParts,
} from "@/shared/time/timezone";

// =============================================================================
// §13 Event-Driven Automatic Scoped Recalculation
// -----------------------------------------------------------------------------
// Automatically updates derived attendance results whenever effective schedules,
// punches, policies, work modes, mappings, leaves, calendars, or adjustments
// change — without requiring manual visits to the Recalculation Center!
//
// Performance & Safety Guarantees:
//  1. Scoped strictly to affected employees and `[dateFrom - 1, min(dateTo + 1, horizon)]`
//     (includes adjacent cross-midnight days; skips purely future unworked dates).
//  2. Coalesces duplicate recalculation requests within a 30-second window.
//  3. Runs inline for bounded scopes (`<= 30` employees) so UI reflects updated
//     attendance immediately; offloads larger scopes to durable `pg-boss` worker.
//  4. NEVER silently mutates locked periods (`processEmployeeAttendanceWindow`
//     protects `LOCKED` rows and raises `LOCKED_PERIOD_IMPACT` in review queue).
// =============================================================================

export interface AutoRecalculationTriggerInput {
  organizationId: string;
  triggerReason:
    | "INCOMING_PUNCHES"
    | "MANUAL_IMPORT"
    | "AUTO_SYNC"
    | "ROSTER_CHANGE"
    | "ROSTER_PUBLISHED"
    | "WORK_MODE_CHANGE"
    | "POLICY_CHANGE"
    | "PIN_MAPPING_CHANGE"
    | "APPROVED_ADJUSTMENT"
    | "APPROVED_LEAVE_CHANGE"
    | "CALENDAR_CHANGE";
  dateFrom: string;
  dateTo: string;
  employeeIds?: string[];
  departmentId?: string | null;
  branchId?: string | null;
  rosterGroupId?: string | null;
  calendarId?: string | null;
  policyId?: string | null;
  requestedBy?: string | null;
  evaluationTime?: Date;
}

export interface AutoRecalculationResult {
  skipped: boolean;
  skipReason?: string;
  calculationRunId: string | null;
  queuedInBackground: boolean;
  coalesced: boolean;
  affectedEmployees: number;
  resultsChanged: number;
  lockedConflicts: number;
  effectiveDateFrom: string | null;
  effectiveDateTo: string | null;
}

async function resolveAffectedEmployeesForTrigger(
  input: AutoRecalculationTriggerInput,
): Promise<string[]> {
  const prisma = getPrisma();

  if (input.employeeIds && input.employeeIds.length > 0) {
    return [...new Set(input.employeeIds)];
  }

  if (input.policyId) {
    // Resolve employees covered by assignments of this policy (or org default)
    const [org, assignments] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: input.organizationId },
        select: { defaultPolicyId: true },
      }),
      prisma.policyAssignment.findMany({
        where: {
          organizationId: input.organizationId,
          policyId: input.policyId,
        },
        select: { scopeType: true, scopeId: true },
      }),
    ]);

    const isOrgDefault =
      org?.defaultPolicyId === input.policyId ||
      assignments.some((a) => a.scopeType === "ORGANIZATION");

    if (!isOrgDefault && assignments.length > 0) {
      const directEmpIds = assignments
        .filter((a) => a.scopeType === "EMPLOYEE")
        .map((a) => a.scopeId);
      const deptIds = assignments
        .filter((a) => a.scopeType === "DEPARTMENT")
        .map((a) => a.scopeId);
      const branchIds = assignments
        .filter((a) => a.scopeType === "BRANCH")
        .map((a) => a.scopeId);
      const teamIds = assignments
        .filter((a) => a.scopeType === "TEAM")
        .map((a) => a.scopeId);
      const groupIds = assignments
        .filter((a) => a.scopeType === "EMPLOYEE_GROUP")
        .map((a) => a.scopeId);

      const groupMembers =
        groupIds.length > 0
          ? await prisma.employeeGroupMember.findMany({
              where: { groupId: { in: groupIds } },
              select: { employeeId: true },
            })
          : [];

      const orClauses: Prisma.EmployeeWhereInput[] = [];
      if (directEmpIds.length > 0) orClauses.push({ id: { in: directEmpIds } });
      if (groupMembers.length > 0) {
        orClauses.push({ id: { in: groupMembers.map((gm) => gm.employeeId) } });
      }
      if (deptIds.length > 0) orClauses.push({ departmentId: { in: deptIds } });
      if (branchIds.length > 0) orClauses.push({ branchId: { in: branchIds } });
      if (teamIds.length > 0) orClauses.push({ teamId: { in: teamIds } });

      if (orClauses.length === 0) return [];
      const emps = await prisma.employee.findMany({
        where: {
          organizationId: input.organizationId,
          OR: orClauses,
        },
        select: { id: true },
        take: 2000,
      });
      return emps.map((e) => e.id);
    }
  }

  const emps = await prisma.employee.findMany({
    where: {
      organizationId: input.organizationId,
      isActive: true,
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
      ...(input.branchId ? { branchId: input.branchId } : {}),
      ...(input.rosterGroupId ? { rosterGroupId: input.rosterGroupId } : {}),
      ...(input.calendarId
        ? { OR: [{ calendarId: input.calendarId }, { calendarId: null }] }
        : {}),
    },
    select: { id: true },
    take: 2000,
  });
  return emps.map((e) => e.id);
}

/**
 * Triggers bounded, coalesced automatic recalculation for affected employees
 * and dates (§13).
 */
export async function triggerEventDrivenRecalculation(
  input: AutoRecalculationTriggerInput,
): Promise<AutoRecalculationResult> {
  const prisma = getPrisma();
  const employeeIds = await resolveAffectedEmployeesForTrigger(input);
  if (employeeIds.length === 0) {
    return {
      skipped: true,
      skipReason: "NO_AFFECTED_EMPLOYEES",
      calculationRunId: null,
      queuedInBackground: false,
      coalesced: false,
      affectedEmployees: 0,
      resultsChanged: 0,
      lockedConflicts: 0,
      effectiveDateFrom: null,
      effectiveDateTo: null,
    };
  }

  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { timezone: true },
  });
  const tz = org?.timezone ?? "Africa/Cairo";
  const now = input.evaluationTime ?? new Date();
  const todayLocalYmd = formatLocalDate(utcToLocalParts(now, tz));

  // Determine activity horizon so we never waste CPU recalculating purely future
  // unworked planning months, while ALWAYS recalculating any date (even in Dec 2026
  // simulations/retroactive tests) that already has raw punches, approved leaves,
  // or previously calculated attendance results!
  const [maxPunchAgg, maxResultAgg, maxLeaveAgg] = await Promise.all([
    prisma.rawPunchEvent.aggregate({
      where: {
        organizationId: input.organizationId,
        resolvedEmployeeId: { in: employeeIds },
      },
      _max: { occurredAt: true },
    }),
    prisma.attendanceResult.aggregate({
      where: {
        organizationId: input.organizationId,
        employeeId: { in: employeeIds },
      },
      _max: { businessDate: true },
    }),
    prisma.employeeLeave.aggregate({
      where: {
        organizationId: input.organizationId,
        employeeId: { in: employeeIds },
        status: "APPROVED",
      },
      _max: { dateTo: true },
    }),
  ]);

  let horizonYmd = addDaysYmd(todayLocalYmd, 1);
  if (maxPunchAgg._max.occurredAt) {
    const pYmd = addDaysYmd(
      formatLocalDate(utcToLocalParts(maxPunchAgg._max.occurredAt, tz)),
      1,
    );
    if (pYmd > horizonYmd) horizonYmd = pYmd;
  }
  if (maxResultAgg._max.businessDate) {
    const rYmd = addDaysYmd(
      maxResultAgg._max.businessDate.toISOString().slice(0, 10),
      1,
    );
    if (rYmd > horizonYmd) horizonYmd = rYmd;
  }
  if (maxLeaveAgg._max.dateTo) {
    const lYmd = maxLeaveAgg._max.dateTo.toISOString().slice(0, 10);
    if (lYmd > horizonYmd) horizonYmd = lYmd;
  }

  // Pad +/- 1 day to safely capture cross-midnight sessions on adjacent business days (§13)
  const paddedFrom = addDaysYmd(input.dateFrom, -1);
  const paddedToCandidate = addDaysYmd(input.dateTo, 1);
  const effectiveTo =
    paddedToCandidate < horizonYmd ? paddedToCandidate : horizonYmd;

  if (input.dateFrom > horizonYmd || paddedFrom > effectiveTo) {
    return {
      skipped: true,
      skipReason: "PURELY_FUTURE_UNWORKED_WINDOW",
      calculationRunId: null,
      queuedInBackground: false,
      coalesced: false,
      affectedEmployees: employeeIds.length,
      resultsChanged: 0,
      lockedConflicts: 0,
      effectiveDateFrom: null,
      effectiveDateTo: null,
    };
  }

  // Cap single auto-recalculation window to 95 days to stay bounded
  const minAllowedFrom = addDaysYmd(effectiveTo, -95);
  const effectiveFrom = paddedFrom < minAllowedFrom ? minAllowedFrom : paddedFrom;

  const sortedIds = [...employeeIds].sort();
  const coalesceHash = sha256Hex(
    `${input.organizationId}|${effectiveFrom}|${effectiveTo}|${sortedIds.join(",")}`,
  ).slice(0, 24);
  const triggerTag = `AUTO_EVENT:${input.triggerReason}:${coalesceHash}`;

  // Coalesce duplicate queued/running runs within the last 30 seconds
  const recentCutoff = new Date(Date.now() - 30_000);
  const inFlight = await prisma.calculationRun.findFirst({
    where: {
      organizationId: input.organizationId,
      trigger: triggerTag,
      status: { in: ["QUEUED", "RUNNING"] },
      startedAt: { gte: recentCutoff },
    },
    orderBy: { startedAt: "desc" },
  });

  if (inFlight) {
    return {
      skipped: false,
      calculationRunId: inFlight.id,
      queuedInBackground: inFlight.status === "QUEUED",
      coalesced: true,
      affectedEmployees: sortedIds.length,
      resultsChanged: 0,
      lockedConflicts: 0,
      effectiveDateFrom: effectiveFrom,
      effectiveDateTo: effectiveTo,
    };
  }

  const scopePayload = {
    organizationId: input.organizationId,
    dateFrom: effectiveFrom,
    dateTo: effectiveTo,
    employeeIds: sortedIds,
  };

  const runInBackground = sortedIds.length > 30;
  const run = await prisma.calculationRun.create({
    data: {
      organizationId: input.organizationId,
      kind: "RECALCULATION",
      trigger: triggerTag,
      scope: scopePayload as Prisma.InputJsonValue,
      status: runInBackground ? "QUEUED" : "RUNNING",
      isPreview: false,
      engineVersion: ENGINE_VERSION,
      employeesTotal: sortedIds.length,
      requestedBy: input.requestedBy ?? null,
    },
  });

  if (runInBackground) {
    try {
      const boss = await getBoss({ role: "producer" });
      await boss.send(
        QUEUES.PROC_RECALCULATION,
        { calculationRunId: run.id },
        { singletonKey: coalesceHash, singletonSeconds: 20 },
      );
      return {
        skipped: false,
        calculationRunId: run.id,
        queuedInBackground: true,
        coalesced: false,
        affectedEmployees: sortedIds.length,
        resultsChanged: 0,
        lockedConflicts: 0,
        effectiveDateFrom: effectiveFrom,
        effectiveDateTo: effectiveTo,
      };
    } catch {
      // Fallback to inline execution if background broker is unavailable
    }
  }

  let resultsChanged = 0;
  let lockedConflicts = 0;
  let done = 0;

  // Keep wall-clock `now` for real-time/historical dates so ongoing live shifts stay OPEN;
  // advance evaluationTime only when simulated future-dated punches exist beyond `now`.
  const maxOccurredMs = maxPunchAgg._max.occurredAt
    ? maxPunchAgg._max.occurredAt.getTime() + 4 * 3600_000
    : 0;
  const evalTime =
    input.evaluationTime ?? new Date(Math.max(now.getTime(), maxOccurredMs));

  try {
    for (const empId of sortedIds) {
      const { summary } = await processEmployeeAttendanceWindow({
        organizationId: input.organizationId,
        employeeId: empId,
        dateFrom: effectiveFrom,
        dateTo: effectiveTo,
        calculationRunId: run.id,
        preview: false,
        evaluationTime: evalTime,
      });
      resultsChanged += summary.changedCount;
      lockedConflicts += summary.lockedConflicts;
      done += 1;
    }

    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesDone: done,
        resultsChanged,
        summary: {
          triggerReason: input.triggerReason,
          effectiveDateFrom: effectiveFrom,
          effectiveDateTo: effectiveTo,
          affectedEmployees: done,
          resultsChanged,
          lockedConflicts,
        } as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });

    return {
      skipped: false,
      calculationRunId: run.id,
      queuedInBackground: false,
      coalesced: false,
      affectedEmployees: done,
      resultsChanged,
      lockedConflicts,
      effectiveDateFrom: effectiveFrom,
      effectiveDateTo: effectiveTo,
    };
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
 * Processes newly ingested raw events immediately for bounded batches (`<= 500` events)
 * so Automatic Sync and Manual File Import reflect calculated attendance right away
 * without waiting for an external worker poll cycle!
 */
export async function processIngestedBatchInlineIfBounded(params: {
  organizationId: string;
  insertedEventIds: string[];
  trigger: string;
}): Promise<{ processedInline: boolean; processedEvents: number }> {
  if (params.insertedEventIds.length === 0) {
    return { processedInline: true, processedEvents: 0 };
  }
  if (params.insertedEventIds.length > 500) {
    return { processedInline: false, processedEvents: 0 };
  }
  const res = await processIngestedRawEvents({
    organizationId: params.organizationId,
    rawEventIds: params.insertedEventIds,
  });
  return { processedInline: true, processedEvents: res.processedEvents };
}
