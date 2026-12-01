import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { recordAudit } from "@/modules/audit/service";
import { ingestRawPunchBatch } from "@/modules/raw-events/ingestion.service";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";

describe("P0 Database Invariants & §18 Early End-to-End Vertical Slice", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("enforces DISABLED source rejection, GiST non-overlapping PIN mappings, raw event immutability, audit log append-only, and complete E2E vertical slice", async () => {
    const { prisma } = initDb("web");

    // Clean test org if re-run
    const orgCode = `TEST-P0-${Date.now()}`;
    const org = await prisma.organization.create({
      data: {
        code: orgCode,
        nameEn: "Test Hospital",
        nameAr: "مستشفى اختبار",
        timezone: "Africa/Cairo",
      },
    });

    const branch = await prisma.branch.create({
      data: {
        organizationId: org.id,
        code: "B1",
        nameEn: "Main",
        nameAr: "الرئيسي",
      },
    });

    const devIn = await prisma.device.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        code: "DEV-IN",
        name: "Entry Reader",
        serialNumber: `SN-IN-${Date.now()}`,
        mode: "CHECK_IN_ONLY",
        timezone: "Africa/Cairo",
      },
    });
    await prisma.deviceConfigurationVersion.create({
      data: {
        deviceId: devIn.id,
        version: 1,
        mode: "CHECK_IN_ONLY",
        timezone: "Africa/Cairo",
        snapshot: { mode: "CHECK_IN_ONLY" },
        validFrom: new Date("2026-01-01T00:00:00Z"),
      },
    });

    const devOut = await prisma.device.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        code: "DEV-OUT",
        name: "Exit Reader",
        serialNumber: `SN-OUT-${Date.now()}`,
        mode: "CHECK_OUT_ONLY",
        timezone: "Africa/Cairo",
      },
    });
    await prisma.deviceConfigurationVersion.create({
      data: {
        deviceId: devOut.id,
        version: 1,
        mode: "CHECK_OUT_ONLY",
        timezone: "Africa/Cairo",
        snapshot: { mode: "CHECK_OUT_ONLY" },
        validFrom: new Date("2026-01-01T00:00:00Z"),
      },
    });

    const emp1 = await prisma.employee.create({
      data: {
        organizationId: org.id,
        employeeCode: "E-500",
        fullName: "Nour Ali",
        branchId: branch.id,
      },
    });
    const emp2 = await prisma.employee.create({
      data: {
        organizationId: org.id,
        employeeCode: "E-501",
        fullName: "Mona Said",
        branchId: branch.id,
      },
    });

    // Map PIN "500" on both devices to emp1
    await prisma.employeeDeviceMapping.create({
      data: {
        organizationId: org.id,
        employeeId: emp1.id,
        scopeType: "DEVICE",
        deviceId: devIn.id,
        scopeKey: `D:${devIn.id}`,
        pin: "500",
        validFrom: new Date("2026-01-01T00:00:00Z"),
      },
    });
    await prisma.employeeDeviceMapping.create({
      data: {
        organizationId: org.id,
        employeeId: emp1.id,
        scopeType: "DEVICE",
        deviceId: devOut.id,
        scopeKey: `D:${devOut.id}`,
        pin: "500",
        validFrom: new Date("2026-01-01T00:00:00Z"),
      },
    });

    // 1. GiST Exclusion Constraint must reject overlapping PIN "500" on devIn for emp2!
    await expect(
      prisma.employeeDeviceMapping.create({
        data: {
          organizationId: org.id,
          employeeId: emp2.id,
          scopeType: "DEVICE",
          deviceId: devIn.id,
          scopeKey: `D:${devIn.id}`,
          pin: "500",
          validFrom: new Date("2026-06-01T00:00:00Z"),
        },
      }),
    ).rejects.toThrow();

    // 2. Policy setup (08:00-16:00, 15m grace)
    const pol = await prisma.attendancePolicy.create({
      data: {
        organizationId: org.id,
        code: "STD-8H",
        name: "Standard 8H",
        attendanceType: "FIXED",
        currentVersion: 1,
      },
    });
    await prisma.attendancePolicyVersion.create({
      data: {
        policyId: pol.id,
        version: 1,
        status: "ACTIVE",
        config: PolicyConfigSchema.parse({}) as never,
        effectiveFrom: new Date("2026-01-01"),
      },
    });
    await prisma.policyAssignment.create({
      data: {
        organizationId: org.id,
        policyId: pol.id,
        scopeType: "ORGANIZATION",
        scopeId: org.id,
        effectiveFrom: new Date("2026-01-01"),
      },
    });

    // 3. Ensure maintenance lock / disabled manualImportEnabled rejects ingestion!
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: "DISABLED",
        manualImportEnabled: false,
        autoSyncEnabled: false,
        configVersion: 1,
      },
    });
    await expect(
      ingestRawPunchBatch([
        {
          organizationId: org.id,
          sourceKind: "MANUAL_FILE_IMPORT",
          deviceId: devIn.id,
          devicePin: "500",
          originalTimestamp: "2026-11-10 08:05:00",
          sourceTimezone: "Africa/Cairo",
          payload: { line: 1 },
        },
      ]),
    ).rejects.toThrow(/DISABLED|not enabled/i);

    // 4. Enable complementary MANUAL_FILE_IMPORT (configVersion = 2) and verify retired ADMS_PUSH is rejected!
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: "MANUAL_FILE_IMPORT",
        manualImportEnabled: true,
        autoSyncEnabled: false,
        admsRetired: true,
        configVersion: 2,
      },
    });
    await expect(
      ingestRawPunchBatch([
        {
          organizationId: org.id,
          sourceKind: "ADMS_PUSH",
          deviceId: devIn.id,
          devicePin: "500",
          originalTimestamp: "2026-11-10 08:05:00",
          sourceTimezone: "Africa/Cairo",
          payload: {},
        },
      ]),
    ).rejects.toThrow(/retired|inactive/i);

    // 5. Declare Data Coverage (`RECEIVED` first on 2026-11-10 & 2026-11-11)
    await prisma.dataCoverageSegment.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        rangeStart: new Date("2026-11-09T22:00:00Z"),
        rangeEnd: new Date("2026-11-11T22:00:00Z"),
        completeness: "RECEIVED",
      },
    });

    // 6. Atomic Ingestion of Check-In (devIn 08:05) + Duplicate Check-In (devIn 08:06) + Check-Out (devOut 16:05)
    const manualSource = await prisma.integrationSource.findUnique({
      where: { kind: "MANUAL_FILE_IMPORT" },
    });
    const batchRes = await ingestRawPunchBatch([
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        integrationSourceId: manualSource?.id,
        externalEventId: `row-1-${orgCode}`,
        deviceId: devIn.id,
        devicePin: "500",
        originalTimestamp: "2026-11-10 08:05:00",
        sourceTimezone: "Africa/Cairo",
        payload: { row: 1 },
      },
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        integrationSourceId: manualSource?.id,
        externalEventId: `row-2-${orgCode}`,
        deviceId: devIn.id,
        devicePin: "500",
        originalTimestamp: "2026-11-10 08:06:00", // duplicate within 120s
        sourceTimezone: "Africa/Cairo",
        payload: { row: 2 },
      },
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        integrationSourceId: manualSource?.id,
        externalEventId: `row-3-${orgCode}`,
        deviceId: devOut.id,
        devicePin: "500",
        originalTimestamp: "2026-11-10 16:05:00",
        sourceTimezone: "Africa/Cairo",
        payload: { row: 3 },
      },
    ]);
    expect(batchRes.inserted).toBe(3);

    // Re-delivering exact same externalEventId is idempotently skipped (redelivered = 1)
    const redeliverRes = await ingestRawPunchBatch([
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        integrationSourceId: manualSource?.id,
        externalEventId: `row-1-${orgCode}`,
        deviceId: devIn.id,
        devicePin: "500",
        originalTimestamp: "2026-11-10 08:05:00",
        sourceTimezone: "Africa/Cairo",
        payload: { row: 1 },
      },
    ]);
    expect(redeliverRes.inserted).toBe(0);
    expect(redeliverRes.redelivered).toBe(1);

    // 7. Raw Event Immutability Trigger: attempting to mutate originalTimestamp or delete MUST throw!
    const rawId = batchRes.insertedEventIds[0]!;
    await expect(
      prisma.$executeRaw`UPDATE "raw_punch_events" SET "originalTimestamp" = '2026-11-10 07:59:00' WHERE "id" = ${rawId}::uuid`,
    ).rejects.toThrow(/RAW_EVENT_IMMUTABLE/);
    await expect(
      prisma.$executeRaw`DELETE FROM "raw_punch_events" WHERE "id" = ${rawId}::uuid`,
    ).rejects.toThrow(/RAW_EVENT_IMMUTABLE/);

    // 8. Audit Log Append-Only Trigger
    const auditId = await recordAudit({
      organizationId: org.id,
      action: "test.slice.run",
      entityType: "Organization",
      entityId: org.id,
    });
    await expect(
      prisma.$executeRaw`DELETE FROM "audit_logs" WHERE "id" = ${auditId}::uuid`,
    ).rejects.toThrow(/AUDIT_LOG_IMMUTABLE/);

    // 9. Process Ingested Events through Canonical Attendance Engine (even if we switch source to DISABLED first — §05!)
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: { mode: "DISABLED", configVersion: 3 },
    });

    const procRes = await processIngestedRawEvents({
      organizationId: org.id,
      rawEventIds: batchRes.insertedEventIds,
    });
    expect(procRes.processedEvents).toBe(3);
    expect(procRes.affectedEmployees).toBe(1);

    // Verify 2026-11-10 result: 8h worked (28800s), PRESENT, 0 late (within 15m grace), multi-device provenance!
    const day10 = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp1.id,
        businessDate: new Date("2026-11-10T00:00:00Z"),
      },
      include: { provenance: true },
    });
    expect(day10).toBeTruthy();
    expect(day10!.workedSeconds).toBe(28_800);
    expect(day10!.lateSeconds).toBe(0);
    expect(day10!.attendanceStatus).toBe("PRESENT");
    // Multi-device provenance: both devIn and devOut config versions recorded!
    const devProvCount = day10!.provenance.filter(
      (p) => p.kind === "DEVICE_CONFIG_VERSION",
    ).length;
    expect(devProvCount).toBe(2);

    // Verify §23.1: 2026-11-11 (Wednesday workday) has 0 punches and coverage is only RECEIVED (not VERIFIED_COMPLETE)
    // -> MUST be PENDING_DATA (NOT ABSENT)!
    const day11 = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp1.id,
        businessDate: new Date("2026-11-11T00:00:00Z"),
      },
    });
    expect(day11).toBeTruthy();
    expect(day11!.attendanceStatus).toBe("PENDING_DATA");
    expect(day11!.calculationStatus).toBe("PROVISIONAL");
  });
});
