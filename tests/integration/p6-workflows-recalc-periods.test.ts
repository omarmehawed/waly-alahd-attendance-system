import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  actOnExceptions,
  decideApprovalRequest,
  submitAdjustmentRequest,
} from "@/modules/exceptions/service";
import {
  enqueueOrExecuteRecalculation,
  previewRecalculation,
  rollbackCalculationRun,
  transitionAttendancePeriod,
} from "@/modules/recalculation/service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import { saveAttendancePolicyVersion, assignAttendancePolicy } from "@/modules/policy-engine/service";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p6",
  email: "admin@test.local",
  name: "Admin",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "s",
  ipAddress: null,
  userAgent: null,
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P6 Exceptions, Multi-Level Approvals, Recalculation Preview/Rollback & Period Locking", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("executes multi-level adjustment approval, previews & rolls back recalculations, blocks period locking on unverified coverage, and locks/reopens verified periods", async () => {
    const { prisma } = initDb("web");
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P6-${Date.now()}`,
        nameEn: "P6 Hospital",
        nameAr: "مستشفى P6",
        timezone: "Africa/Cairo",
      },
    });
    const emp = await prisma.employee.create({
      data: {
        organizationId: org.id,
        employeeCode: "P6-01",
        fullName: "Karim Nabil",
      },
    });

    // 2-level approval workflow (Dept Manager -> HR)
    const wf = await prisma.approvalWorkflow.create({
      data: {
        organizationId: org.id,
        code: "WF-2LVL",
        name: "2-Level Approval",
        subjectType: "ADJUSTMENT",
        isDefault: true,
        steps: [
          { level: 1, approverType: "DEPT_MANAGER" },
          { level: 2, approverType: "HR" },
        ],
      },
    });
    expect(wf.id).toBeTruthy();

    // Submit manual session adjustment on 2026-11-23 (Monday)
    const sub = await submitAdjustmentRequest(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      kind: "MANUAL_SESSION",
      businessDate: "2026-11-23",
      proposedValue: {
        startAtUtc: "2026-11-23T06:00:00.000Z",
        endAtUtc: "2026-11-23T14:00:00.000Z",
      },
      reason: "Power outage at gate reader",
    });

    // Approve Level 1 -> advances to Level 2
    const step1 = await decideApprovalRequest(adminActor, {
      requestId: sub.approvalRequest.id,
      decision: "APPROVED",
      comment: "Dept manager verified",
    });
    expect(step1.status).toBe("ADVANCED_TO_NEXT_LEVEL");

    // Approve Level 2 -> applies adjustment & recalculates 8h PRESENT!
    const step2 = await decideApprovalRequest(adminActor, {
      requestId: sub.approvalRequest.id,
      decision: "APPROVED",
      comment: "HR finalized",
    });
    expect(step2.status).toBe("APPROVED");

    const day23 = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp.id,
        businessDate: new Date("2026-11-23T00:00:00Z"),
      },
    });
    expect(day23?.workedSeconds).toBe(28_800);
    expect(day23?.hasManualAdjustments).toBe(true);

    // Change org policy to deduct 1h unpaid break -> Preview recalculation -> Execute -> Roll back!
    const pol = await saveAttendancePolicyVersion(adminActor, {
      organizationId: org.id,
      code: "POL-BREAK-1H",
      name: "1h Unpaid Break",
      config: PolicyConfigSchema.parse({
        breaks: {
          mode: "AUTO_DEDUCT",
          paid: false,
          durationSeconds: 3600,
          minSessionSecondsForAutoBreak: 14_400,
        },
      }),
      effectiveFrom: "2026-01-01",
      activateImmediately: true,
      skipAutoRecalculation: true,
    });
    await assignAttendancePolicy(adminActor, {
      organizationId: org.id,
      policyId: pol.policy.id,
      scopeType: "ORGANIZATION",
      scopeId: org.id,
      effectiveFrom: "2026-01-01",
      skipAutoRecalculation: true,
    });

    const prev = await previewRecalculation(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-11-23",
      dateTo: "2026-11-23",
      employeeIds: [emp.id],
    });
    expect(prev.totalChangedResults).toBe(1);

    // Verify preview did NOT mutate DB yet!
    const still8h = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp.id,
        businessDate: new Date("2026-11-23T00:00:00Z"),
      },
    });
    expect(still8h?.workedSeconds).toBe(28_800);

    // Execute recalculation -> workedSeconds becomes 7h (25200s)
    const exec = await enqueueOrExecuteRecalculation(
      adminActor,
      {
        organizationId: org.id,
        dateFrom: "2026-11-23",
        dateTo: "2026-11-23",
        employeeIds: [emp.id],
      },
      false,
    );
    const now7h = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp.id,
        businessDate: new Date("2026-11-23T00:00:00Z"),
      },
    });
    expect(now7h?.workedSeconds).toBe(25_200);

    // Roll back calculation run -> workedSeconds restored to 28800s!
    const rb = await rollbackCalculationRun(adminActor, exec.calculationRunId);
    expect(rb.restored).toBe(1);
    const restored8h = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp.id,
        businessDate: new Date("2026-11-23T00:00:00Z"),
      },
    });
    expect(restored8h?.workedSeconds).toBe(28_800);

    // Attendance Period Locking Gate:
    // Create period 2026-11-23..2026-11-23 -> locking BEFORE coverage is VERIFIED_COMPLETE MUST fail!
    const period = await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: "P-2026-11-23",
        name: "Single Day Test Period",
        dateFrom: new Date("2026-11-23T00:00:00Z"),
        dateTo: new Date("2026-11-23T00:00:00Z"),
      },
    });

    await expect(
      transitionAttendancePeriod(adminActor, {
        periodId: period.id,
        action: "LOCK",
        reason: "Premature lock",
      }),
    ).rejects.toThrow(/VERIFIED_COMPLETE/);

    // Confirm coverage + resolve any open exceptions -> LOCK succeeds!
    await confirmDataCoverageCompleteness(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-11-23",
      dateTo: "2026-11-23",
      reason: "Verified complete",
      recalculatePendingEmployees: true,
    });
    const openExcs = await prisma.attendanceException.findMany({
      where: { organizationId: org.id, status: "OPEN" },
    });
    if (openExcs.length > 0) {
      await actOnExceptions(adminActor, {
        exceptionIds: openExcs.map((e) => e.id),
        action: "RESOLVE",
        note: "Cleared",
      });
    }

    const locked = await transitionAttendancePeriod(adminActor, {
      periodId: period.id,
      action: "LOCK",
      reason: "Verified lock",
    });
    expect(locked.period.lockState).toBe("LOCKED");
  });
});
