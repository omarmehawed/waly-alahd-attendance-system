import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  AuthorizationError,
  assertPermission,
  buildScopeFilter,
  loadActorByUserId,
  type AuthenticatedActor,
} from "@/security/rbac";
import {
  createAdminControlledUser,
  revokeSessions,
  updateUserAccess,
  verifyAuditLogHashChain,
} from "@/modules/administration/users.service";
import {
  applyPerformanceProfile,
  getResourceControlCenterData,
  previewPerformanceProfileSwitch,
  restoreDefaultResourceSettings,
} from "@/modules/administration/resources.service";
import {
  SIMULATOR_PRESETS,
  activateProductionProcessing,
  getSetupWizardStatus,
  runRuleSimulation,
} from "@/modules/administration/setup-simulator.service";
import {
  createDatabaseBackup,
  runAuthorizedRetentionPolicies,
  updateRetentionPolicy,
  verifyOrRestoreDatabaseBackup,
} from "@/modules/administration/retention.service";
import { switchActiveSource } from "@/modules/source-manager/service";
import {
  ingestRawPunchBatch,
  sweepUnprocessedRawEvents,
} from "@/modules/raw-events/ingestion.service";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";

const superAdmin: AuthenticatedActor = {
  userId: "admin-p9",
  email: "admin-p9@waly.local",
  name: "Super Admin P9",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "sess-p9",
  ipAddress: "127.0.0.1",
  userAgent: "vitest",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P9 Security, Scoped RBAC, Concurrency, Crash Recovery, Simulator, Profiles & Encrypted pg_dump Backup", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("enforces cross-branch/cross-org RBAC isolation, immediate session revocation, Setup Wizard pre-flight gate, zero-write Rule Simulator comparison, Performance Profile determinism, advisory-locked concurrent punches, crash-recovery sweeper, SHA-256 audit chain, and encrypted pg_dump backup (§13-16, §31-33)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();

    // Ensure at least 1 active superadmin user row exists for Setup Step 1
    await prisma.user.upsert({
      where: { email: "super-p9@waly.local" },
      update: { isSuperAdmin: true, status: "ACTIVE" },
      create: {
        id: `usr-super-${stamp}`,
        email: "super-p9@waly.local",
        name: "Super Admin",
        isSuperAdmin: true,
        status: "ACTIVE",
      },
    });

    const orgA = await prisma.organization.create({
      data: {
        code: `ORG-P9A-${stamp}`,
        nameEn: "Waly Hospital Main",
        nameAr: "مستشفى ولي العهد الرئيسي",
        timezone: "Africa/Cairo",
      },
    });
    const orgB = await prisma.organization.create({
      data: {
        code: `ORG-P9B-${stamp}`,
        nameEn: "External Clinic Org",
        nameAr: "مؤسسة خارجية",
        timezone: "Africa/Cairo",
      },
    });

    const [branchA1, branchA2] = await Promise.all([
      prisma.branch.create({
        data: {
          organizationId: orgA.id,
          code: "BR-A1",
          nameEn: "Main Tower",
          nameAr: "البرج الرئيسي",
        },
      }),
      prisma.branch.create({
        data: {
          organizationId: orgA.id,
          code: "BR-A2",
          nameEn: "Outpatient Wing",
          nameAr: "العيادات الخارجية",
        },
      }),
    ]);

    const deptA1 = await prisma.department.create({
      data: {
        organizationId: orgA.id,
        branchId: branchA1.id,
        code: "DEPT-ICU",
        nameEn: "ICU",
        nameAr: "العناية المركزة",
      },
    });

    const [empA1, empA2] = await Promise.all([
      prisma.employee.create({
        data: {
          organizationId: orgA.id,
          branchId: branchA1.id,
          departmentId: deptA1.id,
          employeeCode: `EMP-A1-${stamp}`,
          fullName: "Nurse Branch A1",
        },
      }),
      prisma.employee.create({
        data: {
          organizationId: orgA.id,
          branchId: branchA2.id,
          employeeCode: `EMP-A2-${stamp}`,
          fullName: "Nurse Branch A2",
        },
      }),
    ]);

    await prisma.employeeDeviceMapping.create({
      data: {
        organizationId: orgA.id,
        employeeId: empA1.id,
        scopeType: "SOURCE_NAMESPACE",
        namespace: "DEFAULT",
        scopeKey: `N:P9:${stamp}`,
        pin: empA1.employeeCode,
        validFrom: new Date("2026-01-01T00:00:00Z"),
      },
    });

    const pol = await prisma.attendancePolicy.create({
      data: {
        organizationId: orgA.id,
        code: `POL-P9-${stamp}`,
        name: "Standard Fixed",
        attendanceType: "FIXED",
        currentVersion: 1,
      },
    });
    await prisma.attendancePolicyVersion.create({
      data: {
        policyId: pol.id,
        version: 1,
        status: "ACTIVE",
        config: PolicyConfigSchema.parse({
          attendanceType: "FIXED",
          calculationMethod: "ALL_PAIRED_SESSIONS",
          scheduledStartLocal: "08:00",
          scheduledEndLocal: "16:00",
        }) as never,
        effectiveFrom: new Date("2026-01-01"),
      },
    });
    await prisma.policyAssignment.create({
      data: {
        organizationId: orgA.id,
        policyId: pol.id,
        scopeType: "ORGANIZATION",
        scopeId: orgA.id,
        effectiveFrom: new Date("2026-01-01"),
      },
    });

    // -------------------------------------------------------------------------
    // 1. Scoped RBAC Isolation & Session Revocation (§16, §29, §33.59)
    // -------------------------------------------------------------------------
    const branchAdminUser = await createAdminControlledUser(superAdmin, {
      email: `branch-admin-${stamp}@waly.local`,
      name: "Branch A1 Admin",
      password: "BranchSecure#2026!",
      assignments: [
        {
          roleCode: "BRANCH_ADMIN",
          scopeType: "BRANCH",
          organizationId: orgA.id,
          branchId: branchA1.id,
        },
      ],
    });

    await prisma.session.create({
      data: {
        id: `sess-br-${stamp}`,
        token: `tok-br-${stamp}`,
        userId: branchAdminUser.id,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });

    const branchActor = await loadActorByUserId(branchAdminUser.id);
    expect(branchActor).not.toBeNull();

    // Permitted within assigned Branch A1:
    expect(() =>
      assertPermission(branchActor, "employees:view", {
        organizationId: orgA.id,
        branchId: branchA1.id,
      }),
    ).not.toThrow();

    // Rejected across sibling Branch A2 and external Organization B:
    expect(() =>
      assertPermission(branchActor, "employees:view", {
        organizationId: orgA.id,
        branchId: branchA2.id,
      }),
    ).toThrow(AuthorizationError);

    expect(() =>
      assertPermission(branchActor, "employees:view", {
        organizationId: orgB.id,
      }),
    ).toThrow(AuthorizationError);

    // Unassigned sensitive permission rejected everywhere:
    expect(() => assertPermission(branchActor, "backups:manage")).toThrow(
      AuthorizationError,
    );

    // Repository scope filter returns ONLY Branch A1 employees:
    const scopedWhere = buildScopeFilter(branchActor!, "employees:view");
    const visibleEmployees = await prisma.employee.findMany({
      where: {
        ...scopedWhere,
        id: { in: [empA1.id, empA2.id] },
      },
    });
    expect(visibleEmployees.map((e) => e.id)).toEqual([empA1.id]);

    // Immediate session revocation & suspension:
    const rev = await revokeSessions(superAdmin, { userId: branchAdminUser.id });
    expect(rev.deleted).toBe(1);
    await updateUserAccess(superAdmin, {
      userId: branchAdminUser.id,
      banned: true,
      banReason: "Security test suspension",
    });
    const suspendedActor = await loadActorByUserId(branchAdminUser.id);
    expect(suspendedActor).toBeNull();

    // -------------------------------------------------------------------------
    // 2. 17-Step Setup Wizard Validation Gate (§31)
    // -------------------------------------------------------------------------
    await switchActiveSource(superAdmin, {
      targetMode: "DISABLED",
      reason: "Test disabled source blocker",
    });
    await expect(
      activateProductionProcessing(superAdmin, { reason: "Should fail" }),
    ).rejects.toThrow(/Cannot activate production processing/);

    await switchActiveSource(superAdmin, {
      targetMode: "MANUAL_FILE_IMPORT",
      reason: "Enable manual import for setup activation",
    });
    const wizardAfter = await activateProductionProcessing(superAdmin, {
      reason: "Pre-flight passed",
    });
    expect(wizardAfter.productionProcessingEnabled).toBe(true);
    const statusCheck = await getSetupWizardStatus();
    expect(statusCheck.readyToActivate).toBe(true);

    // -------------------------------------------------------------------------
    // 3. Pure In-Memory Rule Simulator & Policy A vs B Comparison (§32)
    // -------------------------------------------------------------------------
    const rawCountBeforeSim = await prisma.rawPunchEvent.count();
    const resCountBeforeSim = await prisma.attendanceResult.count();

    const simOut = runRuleSimulation(SIMULATOR_PRESETS[0]!.payload);
    expect(simOut.persistedToDatabase).toBe(false);
    const dayA = simOut.policyA.output.results[0]!;
    expect(dayA.attendanceStatus).toBe("PRESENT");
    expect(dayA.paidWorkedSeconds).toBe(29_520); // 08:11->16:50 (8h39m) minus 27m unpaid break = 8h12m (29,520s)
    expect(dayA.breakSeconds).toBe(1_620); // 00:27 break
    expect(dayA.overtimeSeconds).toBe(720); // 12m net excess over 8h00m required shift
    expect(simOut.comparison?.[0]?.paidWorkedSecondsDelta).not.toBe(0);

    // Zero production DB writes guaranteed!
    expect(await prisma.rawPunchEvent.count()).toBe(rawCountBeforeSim);
    expect(await prisma.attendanceResult.count()).toBe(resCountBeforeSim);

    // -------------------------------------------------------------------------
    // 4. Performance Profiles & Identical Calculation Accuracy (§13, §14)
    // -------------------------------------------------------------------------
    const previewBal = await previewPerformanceProfileSwitch({
      profileName: "Balanced",
    });
    expect(previewBal.diffs.length).toBeGreaterThan(5);

    await applyPerformanceProfile(superAdmin, {
      profileName: "High Performance",
      reason: "Benchmark switch",
    });
    const simUnderHighPerf = runRuleSimulation(SIMULATOR_PRESETS[0]!.payload);
    expect(simUnderHighPerf.policyA.output.results[0]!.inputHash).toBe(
      dayA.inputHash,
    );

    await restoreDefaultResourceSettings(superAdmin);
    const resourceDashboard = await getResourceControlCenterData({ hours: 1 });
    expect(resourceDashboard.activeProfile?.kind).toBe("RESOURCE_SAVER");
    expect(resourceDashboard.applicationMeasured.measurementKind).toBe(
      "APPLICATION_MEASURED",
    );

    // -------------------------------------------------------------------------
    // 5. Transaction Rollback, Crash-Recovery Sweeper & Concurrent Punches (§33.56-58)
    // -------------------------------------------------------------------------
    // 5a. DB transaction failure rollback leaves zero partial raw events:
    const rawBeforeRollback = await prisma.rawPunchEvent.count();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.rawPunchEvent.create({
          data: {
            organizationId: orgA.id,
            sourceKind: "MANUAL_CORRECTION",
            sourceConfigVersion: 1,
            devicePin: empA1.employeeCode,
            originalTimestamp: "2026-11-23 08:00:00",
            occurredAt: new Date("2026-11-23T06:00:00Z"),
            sourceTimezone: "Africa/Cairo",
            payload: {},
            fingerprint: "rollback-fp",
            isManual: true,
          },
        });
        throw new Error("SIMULATED_TX_FAILURE");
      }),
    ).rejects.toThrow("SIMULATED_TX_FAILURE");
    expect(await prisma.rawPunchEvent.count()).toBe(rawBeforeRollback);

    // 5b. Concurrent punches on same employee serialized cleanly via advisory lock:
    const [batchIn, batchOut] = await Promise.all([
      ingestRawPunchBatch([
        {
          organizationId: orgA.id,
          sourceKind: "MANUAL_FILE_IMPORT",
          devicePin: empA1.employeeCode,
          originalTimestamp: "2026-11-23 08:02:00",
          sourceTimezone: "Africa/Cairo",
          rawStatus: "IN",
          payload: { seq: 1 },
        },
      ]),
      ingestRawPunchBatch([
        {
          organizationId: orgA.id,
          sourceKind: "MANUAL_FILE_IMPORT",
          devicePin: empA1.employeeCode,
          originalTimestamp: "2026-11-23 16:04:00",
          sourceTimezone: "Africa/Cairo",
          rawStatus: "OUT",
          payload: { seq: 2 },
        },
      ]),
    ]);

    // Run concurrent processing on the same employee — advisory lock serializes without deadlock or duplicate results!
    await Promise.all([
      processIngestedRawEvents({
        organizationId: orgA.id,
        rawEventIds: batchIn.insertedEventIds,
      }),
      processIngestedRawEvents({
        organizationId: orgA.id,
        rawEventIds: batchOut.insertedEventIds,
      }),
    ]);

    const dayResults = await prisma.attendanceResult.findMany({
      where: {
        employeeId: empA1.id,
        businessDate: new Date("2026-11-23"),
      },
    });
    expect(dayResults).toHaveLength(1);
    expect(dayResults[0]!.workedSeconds).toBeGreaterThan(28_000);

    // 5c. Crash-recovery sweeper recovers old PENDING raw events:
    const stuckEvent = await prisma.rawPunchEvent.create({
      data: {
        organizationId: orgA.id,
        sourceKind: "MANUAL_CORRECTION",
        sourceConfigVersion: 1,
        devicePin: empA1.employeeCode,
        originalTimestamp: "2026-11-24 08:05:00",
        occurredAt: new Date("2026-11-24T06:05:00Z"),
        receivedAt: new Date(Date.now() - 600_000), // 10 minutes ago
        sourceTimezone: "Africa/Cairo",
        rawStatus: "IN",
        payload: {},
        fingerprint: `stuck-${stamp}`,
        isManual: true,
        processingStatus: "PENDING",
      },
    });
    const sweepRes = await sweepUnprocessedRawEvents(300, 100);
    expect(sweepRes.sweptCount).toBeGreaterThanOrEqual(1);
    await processIngestedRawEvents({
      organizationId: orgA.id,
      rawEventIds: [stuckEvent.id],
    });
    const recoveredRow = await prisma.rawPunchEvent.findUnique({
      where: { id: stuckEvent.id },
    });
    expect(recoveredRow?.processingStatus).toBe("PROCESSED");

    // -------------------------------------------------------------------------
    // 6. Cryptographic Audit Chain, Encrypted pg_dump Backup & Retention (§33.67)
    // -------------------------------------------------------------------------
    const chain = await verifyAuditLogHashChain(500);
    expect(chain.valid).toBe(true);
    expect(chain.verifiedCount).toBeGreaterThan(0);

    const backup = await createDatabaseBackup(superAdmin, {
      kind: "SCHEMA",
      encrypt: true,
    });
    expect(backup.status).toBe("SUCCEEDED");
    expect(backup.encrypted).toBe(true);

    const verifiedBackup = await verifyOrRestoreDatabaseBackup(superAdmin, {
      backupId: backup.id,
      mode: "VERIFY_ONLY",
    });
    expect(verifiedBackup.checksumVerified).toBe(true);

    await updateRetentionPolicy(superAdmin, {
      dataset: "METRICS",
      retainDays: 30,
      enabled: true,
    });
    const retentionRes = await runAuthorizedRetentionPolicies({
      actorId: superAdmin.userId,
      onlyDataset: "METRICS",
    });
    expect(retentionRes[0]?.dataset).toBe("METRICS");
  });
});
