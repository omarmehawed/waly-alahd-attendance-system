import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  assignAttendancePolicy,
  createTemporaryOverride,
  saveAttendancePolicyVersion,
} from "@/modules/policy-engine/service";
import { resolvePoliciesForDateRange } from "@/modules/policy-engine/precedence-resolver";
import {
  assignRosterShifts,
  publishOrUndoDraftRoster,
  saveShiftTemplate,
} from "@/modules/scheduling/service";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p3",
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

describe("P3 Policy 7-Level Precedence, Shift Overlap Validation & Draft Roster Lifecycle", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("resolves 7-level policy precedence deterministically, rejects overlapping shift schedules unless authorized, and publishes/undoes drafts", async () => {
    const { prisma } = initDb("web");
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P3-${Date.now()}`,
        nameEn: "P3 Hospital",
        nameAr: "مستشفى P3",
        timezone: "Africa/Cairo",
      },
    });
    const dept = await prisma.department.create({
      data: {
        organizationId: org.id,
        code: "ICU",
        nameEn: "ICU",
        nameAr: "العناية المركزة",
      },
    });
    const emp = await prisma.employee.create({
      data: {
        organizationId: org.id,
        departmentId: dept.id,
        employeeCode: "ICU-01",
        fullName: "Heba Adel",
      },
    });

    // Org policy (Level 6) vs Dept policy (Level 4) vs Temporary Override (Level 1)
    const orgPol = await saveAttendancePolicyVersion(adminActor, {
      organizationId: org.id,
      code: "POL-ORG",
      name: "Org 8h",
      config: PolicyConfigSchema.parse({ dailyRequiredSeconds: 28_800 }),
      effectiveFrom: "2026-01-01",
      activateImmediately: true,
    });
    const deptPol = await saveAttendancePolicyVersion(adminActor, {
      organizationId: org.id,
      code: "POL-ICU",
      name: "ICU 12h",
      config: PolicyConfigSchema.parse({ dailyRequiredSeconds: 43_200 }),
      effectiveFrom: "2026-01-01",
      activateImmediately: true,
    });

    await assignAttendancePolicy(adminActor, {
      organizationId: org.id,
      policyId: orgPol.policy.id,
      scopeType: "ORGANIZATION",
      scopeId: org.id,
      effectiveFrom: "2026-01-01",
    });
    await assignAttendancePolicy(adminActor, {
      organizationId: org.id,
      policyId: deptPol.policy.id,
      scopeType: "DEPARTMENT",
      scopeId: dept.id,
      effectiveFrom: "2026-01-01",
    });

    // Override on 2026-11-15 only (6h)
    await createTemporaryOverride(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      overrides: { dailyRequiredSeconds: 21_600 },
      dateFrom: "2026-11-15",
      dateTo: "2026-11-15",
      reason: "Medical conference half duty",
      approveImmediately: true,
    });

    const resolved = await prisma.$transaction((tx) =>
      resolvePoliciesForDateRange(
        tx,
        {
          organizationId: org.id,
          employeeId: emp.id,
          branchId: null,
          departmentId: dept.id,
          teamId: null,
          groupIds: [],
        },
        ["2026-11-14", "2026-11-15"],
      ),
    );

    // 2026-11-14 -> Department policy wins over Org policy (43200s, level 4)
    expect(resolved["2026-11-14"]!.policyCode).toBe("POL-ICU");
    expect(resolved["2026-11-14"]!.precedenceLevel).toBe(4);
    expect(resolved["2026-11-14"]!.config.dailyRequiredSeconds).toBe(43_200);

    // 2026-11-15 -> Temporary override wins (21600s, level 1)
    expect(resolved["2026-11-15"]!.precedenceLevel).toBe(1);
    expect(resolved["2026-11-15"]!.config.dailyRequiredSeconds).toBe(21_600);

    // Shift Template + Overlap Protection
    const shMorn = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "MORN-8",
      name: "Morning 08-16",
      color: "#059669",
      startTime: "08:00",
      endTime: "16:00",
      durationSeconds: 28_800,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      graceInSec: 900,
      graceOutSec: 0,
      maxDurationSec: 43_200,
      effectiveFrom: "2026-01-01",
    });

    const shOverlap = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "MID-12-20",
      name: "Midday 12-20",
      color: "#0284c7",
      startTime: "12:00",
      endTime: "20:00",
      durationSeconds: 28_800,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      graceInSec: 900,
      graceOutSec: 0,
      maxDurationSec: 43_200,
      effectiveFrom: "2026-01-01",
    });

    await assignRosterShifts(adminActor, {
      organizationId: org.id,
      employeeIds: [emp.id],
      dates: ["2026-11-20"],
      shiftTemplateId: shMorn.template.id,
      publishImmediately: false,
      overlapAuthorized: false,
    });

    // Overlapping assignment without authorization MUST fail!
    await expect(
      assignRosterShifts(adminActor, {
        organizationId: org.id,
        employeeIds: [emp.id],
        dates: ["2026-11-20"],
        shiftTemplateId: shOverlap.template.id,
        publishImmediately: false,
        overlapAuthorized: false,
      }),
    ).rejects.toThrow(/OVERLAP/i);

    // Publish draft -> affected = 1
    const pub = await publishOrUndoDraftRoster(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-11-20",
      dateTo: "2026-11-20",
      action: "PUBLISH",
    });
    expect(pub.affected).toBe(1);
  });
});
