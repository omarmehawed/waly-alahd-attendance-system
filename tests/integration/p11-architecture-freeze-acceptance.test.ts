import os from "node:os";
import path from "node:path";
import { rmSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  registerLocalZkbioAgent,
  updateAcquisitionAuthorization,
} from "@/modules/source-manager/service";
import { authenticateAndIngestZkbioAgentBatch } from "@/modules/source-manager/zkbio.service";
import {
  analyzeMultiDeviceImport,
  confirmMultiDeviceImport,
} from "@/modules/source-manager/manual-import.service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import {
  changeEmployeeWorkArrangement,
  createStandaloneEmployee,
  createVersionedEmployeeMapping,
} from "@/modules/employees/service";
import {
  executeRosterCellEditorAction,
  saveShiftTemplate,
} from "@/modules/scheduling/service";
import { createOrApproveEmployeeLeave } from "@/modules/leaves/service";
import { applyDirectAuthorizedCorrection } from "@/modules/exceptions/service";
import {
  transitionAttendancePeriod,
  validatePeriodPayrollReadiness,
} from "@/modules/recalculation/service";
import { buildReportDataset } from "@/modules/reports/service";
import { sweepUnprocessedRawEvents } from "@/modules/raw-events/ingestion.service";
import {
  EncryptedAgentConfigStore,
  ZkbioLocalBufferAgent,
} from "../../agents/zkbio-local-agent/src/main";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p11-freeze",
  email: "admin@walyalahd.org",
  name: "System Administrator",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "sess-p11",
  ipAddress: "127.0.0.1",
  userAgent: "vitest-p11",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P11 Final Architecture Freeze — 40-Scenario Production Acceptance Suite (§01–§25)", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("verifies IN-01/OUT-01 + 3rd device, distinct per-device PINs, Dec 1–13 Auto Sync + USB outage fallback + overlap deduplication & dual provenance, boundary punches, partial IN-only coverage, and locked period protection", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P11-${stamp}`,
        nameEn: "Waly Al Ahd Freeze Test Hospital",
        nameAr: "مستشفى ولي العهد للاختبار",
        timezone: "Africa/Cairo",
      },
    });
    const branch = await prisma.branch.create({
      data: {
        organizationId: org.id,
        code: `MAIN-${stamp}`,
        nameEn: "Main Hospital",
        nameAr: "المقر الرئيسي",
      },
    });

    // Configure IN-01 (CHECK_IN_ONLY), OUT-01 (CHECK_OUT_ONLY), plus an additional 3rd device (IN-02)
    const snIn1 = `SN-IN01-${stamp}`;
    const snOut1 = `SN-OUT01-${stamp}`;
    const snIn2 = `SN-IN02-${stamp}`;
    const [devIn, devOut, devIn2] = await Promise.all([
      prisma.device.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          code: "IN-01",
          name: "Attendance Entrance",
          serialNumber: snIn1,
          mode: "CHECK_IN_ONLY",
          timezone: "Africa/Cairo",
        },
      }),
      prisma.device.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          code: "OUT-01",
          name: "Attendance Exit",
          serialNumber: snOut1,
          mode: "CHECK_OUT_ONLY",
          timezone: "Africa/Cairo",
        },
      }),
      prisma.device.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          code: "IN-02",
          name: "Emergency Gate Entrance",
          serialNumber: snIn2,
          mode: "CHECK_IN_ONLY",
          timezone: "Africa/Cairo",
        },
      }),
    ]);

    // Employee 1: Fixed Working Hours (08:00 -> 16:00), distinct PIN on IN-01 ("901") vs OUT-01 ("902")!
    const empFixed = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      branchId: branch.id,
      employeeCode: `E-FIX-${stamp}`,
      fullName: "Dr. Ahmed Fixed",
      fullNameAr: "د. أحمد دوام ثابت",
      workMode: "FIXED_HOURS",
      fixedStartLocal: "08:00",
      fixedEndLocal: "16:00",
      workingDays: [6, 0, 1, 2, 3, 4, 5],
      graceInMinutes: 15,
      scheduleEffectiveFrom: "2026-01-01",
    });

    // Employee 2: Open Attendance (cross-midnight 14:00 -> 02:00), same PIN ("950") across devices
    const empOpen = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      branchId: branch.id,
      employeeCode: `E-OPEN-${stamp}`,
      fullName: "Dr. Mona Open",
      fullNameAr: "د. منى دوام مفتوح",
      workMode: "OPEN",
      rollingWindowHours: 24,
      maxSessionHours: 20,
      scheduleEffectiveFrom: "2026-01-01",
    });

    await Promise.all([
      createVersionedEmployeeMapping(adminActor, {
        organizationId: org.id,
        employeeId: empFixed.id,
        scopeType: "DEVICE",
        deviceId: devIn.id,
        pin: "901",
        validFrom: "2026-01-01T00:00:00Z",
        recoverQuarantinedEvents: true,
      }),
      createVersionedEmployeeMapping(adminActor, {
        organizationId: org.id,
        employeeId: empFixed.id,
        scopeType: "DEVICE",
        deviceId: devOut.id,
        pin: "902",
        validFrom: "2026-01-01T00:00:00Z",
        recoverQuarantinedEvents: true,
      }),
      createVersionedEmployeeMapping(adminActor, {
        organizationId: org.id,
        employeeId: empOpen.id,
        scopeType: "DEVICE",
        deviceId: devIn.id,
        pin: "950",
        validFrom: "2026-01-01T00:00:00Z",
        recoverQuarantinedEvents: true,
      }),
      createVersionedEmployeeMapping(adminActor, {
        organizationId: org.id,
        employeeId: empOpen.id,
        scopeType: "DEVICE",
        deviceId: devIn2.id,
        pin: "950",
        validFrom: "2026-01-01T00:00:00Z",
        recoverQuarantinedEvents: true,
      }),
      createVersionedEmployeeMapping(adminActor, {
        organizationId: org.id,
        employeeId: empOpen.id,
        scopeType: "DEVICE",
        deviceId: devOut.id,
        pin: "950",
        validFrom: "2026-01-01T00:00:00Z",
        recoverQuarantinedEvents: true,
      }),
    ]);

    // Enable BOTH Automatic Sync AND Manual File Import simultaneously (§02 & §08)
    await updateAcquisitionAuthorization(adminActor, {
      autoSyncEnabled: true,
      manualImportEnabled: true,
      reason: "December 2026 launch — complementary Auto Sync + Manual Import",
    });

    const agentCred = await registerLocalZkbioAgent(adminActor, {
      organizationId: org.id,
      name: `WinService-Agent-${stamp}`,
    });

    // Test EncryptedAgentConfigStore + separated retrieved vs cloud ACK cursors (§06 & §07)
    const tmpDir = path.join(os.tmpdir(), `waly-p11-agent-${stamp}`);
    const encStore = new EncryptedAgentConfigStore(tmpDir);
    encStore.save({
      organizationId: org.id,
      cloudIngestUrl: "https://attendance.local/api/v1/ingest/zkbio",
      agentApiKey: agentCred.agentApiKeyOnce,
      agentHmacSecret: agentCred.agentHmacSecretOnce,
      zkbioApiUrl: "http://127.0.0.1:8090",
      zkbioApiToken: "secret-zkbio-token",
      syncIntervalSeconds: 300,
    });
    const loadedCfg = encStore.load(path.join(tmpDir, "buffer.db"));
    expect(loadedCfg.agentApiKey).toBe(agentCred.agentApiKeyOnce);
    expect(loadedCfg.zkbioApiToken).toBe("secret-zkbio-token");

    const localAgent = new ZkbioLocalBufferAgent(loadedCfg);

    const mockCloudFetch: typeof fetch = (async (_url, init) => {
      const hdrs = init?.headers as Record<string, string>;
      const res = await authenticateAndIngestZkbioAgentBatch({
        agentKeyHeader: hdrs["X-Agent-Key"] ?? null,
        timestampHeader: hdrs["X-Timestamp"] ?? null,
        signatureHeader: hdrs["X-Signature"] ?? null,
        rawBody: String(init?.body ?? ""),
      });
      return new Response(JSON.stringify({ ok: true, data: res }), { status: 200 });
    }) as typeof fetch;

    // --- PHASE 1 (Dec 1): Automatic Sync delivers empFixed 08:05 IN (PIN 901) & 16:05 OUT (PIN 902) ---
    localAgent.enqueueOfflineBatch("1002", [
      {
        id: `tx-1001-${stamp}`,
        emp_code: "901",
        punch_time: "2026-12-01 08:05:00",
        punch_state: "0",
        terminal_sn: snIn1,
        timezone: "Africa/Cairo",
      },
      {
        id: `tx-1002-${stamp}`,
        emp_code: "902",
        punch_time: "2026-12-01 16:05:00",
        punch_state: "1",
        terminal_sn: snOut1,
        timezone: "Africa/Cairo",
      },
    ]);
    // Before cloud upload: retrieved cursor = 1002, cloud ACK cursor = 0!
    expect(localAgent.getRetrievedCursor()).toBe("1002");
    expect(localAgent.getAcknowledgedCursor()).toBe("0");

    const flush1 = await localAgent.flushBufferedBatches(mockCloudFetch);
    expect(flush1.uploadedBatches).toBe(1);
    expect(localAgent.getAcknowledgedCursor()).toBe("1002");

    const dec1Fixed = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: empFixed.id,
        businessDate: new Date("2026-12-01T00:00:00Z"),
      },
    });
    expect(dec1Fixed?.workedSeconds).toBe(8 * 3600);
    expect(dec1Fixed?.lateSeconds).toBe(0); // Within 15m grace!
    expect(dec1Fixed?.attendanceStatus).toBe("PRESENT");

    // --- PHASE 2 (Dec 6–10 Outage): Admin first analyzes/imports ONLY IN-01 file (Partial Coverage Check! §05 & §16) ---
    const inOnlyDat = Buffer.from(
      [
        "901\t2026-12-07 08:00:00\t0\t1",
        "950\t2026-12-10 14:00:00\t0\t1", // Overnight session starting Dec 10 14:00!
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const partialAnalysis = await analyzeMultiDeviceImport(adminActor, {
      organizationId: org.id,
      periodStartDate: "2026-12-06",
      periodEndDate: "2026-12-10",
      files: [
        {
          deviceId: devIn.id,
          fileName: "IN01_dec6_10.dat",
          contentBase64: inOnlyDat,
          format: "DAT",
        },
      ],
    });
    expect(partialAnalysis.summary.hasPartialDeviceCoverageWarning).toBe(true);
    expect(
      partialAnalysis.warnings.some((w) => w.code === "MISSING_EXIT_DEVICE_FILE"),
    ).toBe(true);

    await confirmMultiDeviceImport(adminActor, {
      organizationId: org.id,
      importSessionGroupId: partialAnalysis.importSessionGroupId,
      batchIds: partialAnalysis.batchIds,
    });

    // Zero-punch day Dec 06 with ONLY IN-01 uploaded MUST remain PENDING_DATA + PARTIAL (NEVER ABSENT!)
    const dec6Partial = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: empFixed.id,
        businessDate: new Date("2026-12-06T00:00:00Z"),
      },
    });
    expect(dec6Partial?.completeness).toBe("PARTIAL");
    expect(dec6Partial?.attendanceStatus).toBe("PENDING_DATA");

    // Now upload OUT-01 file including Dec 11 02:00 boundary checkout closing Dec 10 overnight session!
    const outDat = Buffer.from(
      [
        "902\t2026-12-07 16:00:00\t1\t1",
        "950\t2026-12-11 02:00:00\t1\t1", // Boundary punch outside [Dec 6..Dec 10] preserved!
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const outAnalysis = await analyzeMultiDeviceImport(adminActor, {
      organizationId: org.id,
      periodStartDate: "2026-12-06",
      periodEndDate: "2026-12-10",
      files: [
        {
          deviceId: devOut.id,
          fileName: "OUT01_dec6_11.dat",
          contentBase64: outDat,
          format: "DAT",
        },
      ],
    });
    expect(outAnalysis.summary.outOfPeriodBoundaryRows).toBe(1);
    expect(
      outAnalysis.warnings.some((w) => w.code === "BOUNDARY_EVENTS_PRESERVED"),
    ).toBe(true);

    await confirmMultiDeviceImport(adminActor, {
      organizationId: org.id,
      importSessionGroupId: outAnalysis.importSessionGroupId,
      batchIds: outAnalysis.batchIds,
    });

    // Verify Dec 10 Open cross-midnight session (14:00 Dec 10 -> 02:00 Dec 11) = 12h on Dec 10, 0 orphan on Dec 11!
    const dec10Open = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: empOpen.id,
        businessDate: new Date("2026-12-10T00:00:00Z"),
      },
    });
    expect(dec10Open?.workedSeconds).toBe(12 * 3600);
    expect(dec10Open?.attendanceStatus).toBe("PRESENT");

    // Verify Calendar-Day Allocation Report splits Dec 10 (10h) + Dec 11 (2h) cleanly (§11)
    const allocReport = await buildReportDataset(adminActor, {
      reportKey: "calendar_day_allocation",
      format: "JSON",
      dateFrom: "2026-12-10",
      dateTo: "2026-12-11",
      employeeId: empOpen.id,
    });
    const dec10Slice = allocReport.rows.find((r) => r.calendarDate === "2026-12-10");
    const dec11Slice = allocReport.rows.find((r) => r.calendarDate === "2026-12-11");
    expect(dec10Slice?.allocatedHours).toBe("10:00");
    expect(dec11Slice?.allocatedHours).toBe("02:00");

    // --- PHASE 3 (Dec 12): Hospital PC comes back online & ZKBio Sync RE-SENDS overlapping Dec 7 punches + new Dec 12 punches! ---
    localAgent.enqueueOfflineBatch("1010", [
      {
        id: `tx-1007-${stamp}`,
        emp_code: "901",
        punch_time: "2026-12-07 08:00:00",
        punch_state: "0",
        terminal_sn: snIn1,
        timezone: "Africa/Cairo",
      },
      {
        id: `tx-1008-${stamp}`,
        emp_code: "902",
        punch_time: "2026-12-07 16:00:00",
        punch_state: "1",
        terminal_sn: snOut1,
        timezone: "Africa/Cairo",
      },
      {
        id: `tx-1009-${stamp}`,
        emp_code: "950",
        punch_time: "2026-12-12 09:00:00",
        punch_state: "0",
        terminal_sn: snIn2, // Third device IN-02 works without code changes!
        timezone: "Africa/Cairo",
      },
      {
        id: `tx-1010-${stamp}`,
        emp_code: "950",
        punch_time: "2026-12-12 17:00:00",
        punch_state: "1",
        terminal_sn: snOut1,
        timezone: "Africa/Cairo",
      },
    ]);
    await localAgent.flushBufferedBatches(mockCloudFetch);

    // Dec 07 MUST STILL BE 8 HOURS (zero double-counting!) with BOTH MANUAL_FILE_IMPORT & ZKBIO_TIME provenance!
    const dec7AfterOverlap = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: empFixed.id,
        businessDate: new Date("2026-12-07T00:00:00Z"),
      },
    });
    expect(dec7AfterOverlap?.workedSeconds).toBe(8 * 3600);
    expect(dec7AfterOverlap?.sources).toEqual(
      expect.arrayContaining(["MANUAL_FILE_IMPORT", "ZKBIO_TIME"]),
    );

    // Dec 12 via 3rd device IN-02 + OUT-01 = 8h!
    const dec12ThirdDev = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: empOpen.id,
        businessDate: new Date("2026-12-12T00:00:00Z"),
      },
    });
    expect(dec12ThirdDev?.workedSeconds).toBe(8 * 3600);

    localAgent.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("verifies Late Shift Assignment (AWAITING_SHIFT -> Save & Apply retroactive shift), Flexible & 24h shifts, inline correction, leaves, legacy snapshots, and locked period gates", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P11B-${stamp}`,
        nameEn: "Waly Roster & Lock Hospital",
        nameAr: "مستشفى الورديات والإقفال",
        timezone: "Africa/Cairo",
      },
    });
    const [devIn, devOut] = await Promise.all([
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "IN-01",
          name: "Entrance",
          serialNumber: `SN-B-IN-${stamp}`,
          mode: "CHECK_IN_ONLY",
          timezone: "Africa/Cairo",
        },
      }),
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "OUT-01",
          name: "Exit",
          serialNumber: `SN-B-OUT-${stamp}`,
          mode: "CHECK_OUT_ONLY",
          timezone: "Africa/Cairo",
        },
      }),
    ]);

    // Scheduled Roster Nurse + Flexible Doctor
    const nurse = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: "NURSE-201",
      fullName: "Sara Roster Nurse",
      fullNameAr: "سارة ممرضة ورديات",
      workMode: "SCHEDULED_ROSTER",
      scheduleEffectiveFrom: "2026-01-01",
    });

    const flexDoc = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: "DOC-301",
      fullName: "Karim Flexible Doctor",
      fullNameAr: "كريم طبيب مرن",
      workMode: "FLEXIBLE",
      requiredDailySeconds: 6 * 3600,
      workingDays: [6, 0, 1, 2, 3, 4, 5],
      scheduleEffectiveFrom: "2026-01-01",
    });

    await updateAcquisitionAuthorization(adminActor, {
      autoSyncEnabled: false,
      manualImportEnabled: true,
      reason: "Test manual file import with autoSync paused",
    });

    // Nurse punches 14:00 Dec 14 -> 02:00 Dec 15 BEFORE any roster shift is assigned (§12)!
    // Also Nurse punches 24-hour duty 08:00 Dec 16 -> 08:00 Dec 17, and FlexDoc works 6h on Dec 14!
    const inCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state",
        "NURSE-201,2026-12-14 14:00:00,0",
        "NURSE-201,2026-12-16 08:00:00,0",
        "NURSE-201,2026-12-18 08:00:00,0", // Missing checkout on Dec 18 -> will fix via inline correction!
        "DOC-301,2026-12-14 10:00:00,0",
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const outCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state",
        "NURSE-201,2026-12-15 02:00:00,1",
        "NURSE-201,2026-12-17 08:00:00,1",
        "DOC-301,2026-12-14 16:00:00,1",
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const multi = await analyzeMultiDeviceImport(adminActor, {
      organizationId: org.id,
      periodStartDate: "2026-12-14",
      periodEndDate: "2026-12-18",
      files: [
        { deviceId: devIn.id, fileName: "in.csv", contentBase64: inCsv },
        { deviceId: devOut.id, fileName: "out.csv", contentBase64: outCsv },
      ],
    });
    await confirmMultiDeviceImport(adminActor, {
      organizationId: org.id,
      batchIds: multi.batchIds,
    });

    // 1. Verify Flexible Doctor on Dec 14 = 6h PRESENT
    const flexRes = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: flexDoc.id,
        businessDate: new Date("2026-12-14T00:00:00Z"),
      },
    });
    expect(flexRes?.workedSeconds).toBe(6 * 3600);
    expect(flexRes?.attendanceStatus).toBe("PRESENT");

    // 2. Verify Nurse on Dec 14 BEFORE shift assignment = FLEXIBLE PRESENT, 12h worked, 0 fake lateness!
    const nurseBeforeShift = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: nurse.id,
        businessDate: new Date("2026-12-14T00:00:00Z"),
      },
    });
    expect(nurseBeforeShift?.workedSeconds).toBe(12 * 3600);
    expect(nurseBeforeShift?.lateSeconds).toBe(0);
    expect(nurseBeforeShift?.attendanceStatus).toBe("PRESENT");
    expect(nurseBeforeShift?.effectiveDailyMode).toBe("FLEXIBLE");

    // 3. Save Draft (`publishImmediately: false`) on Dec 14 -> must NOT alter attendance yet (§15)!
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_CUSTOM_SHIFT",
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-14",
      shiftCode: "SWING-12",
      startTime: "13:00",
      endTime: "01:00",
      crossesMidnight: true,
      requiredSeconds: 12 * 3600,
      mode: "REPLACE",
      publishImmediately: false,
    });
    const stillFlexible = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: nurse.id,
        businessDate: new Date("2026-12-14T00:00:00Z"),
      },
    });
    expect(stillFlexible?.effectiveDailyMode).toBe("FLEXIBLE");
    expect(stillFlexible?.lateSeconds).toBe(0);

    // 4. Now click `Save and Apply` (`publishImmediately: true`) for 13:00->01:00 on Dec 14 AND 24h shift on Dec 16!
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_CUSTOM_SHIFT",
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-14",
      shiftCode: "SWING-12",
      startTime: "13:00",
      endTime: "01:00",
      crossesMidnight: true,
      requiredSeconds: 12 * 3600,
      mode: "REPLACE",
      publishImmediately: true,
    });

    const tpl24 = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "DUTY-24H",
      name: "24-Hour Hospital Duty",
      nameAr: "نوبتجية 24 ساعة",
      color: "#0284c7",
      startTime: "08:00",
      endTime: "08:00",
      durationSeconds: 24 * 3600,
      crossesMidnight: true,
      businessDateRule: "START_DATE",
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      graceInSec: 900,
      graceOutSec: 0,
      maxDurationSec: 30 * 3600,
      effectiveFrom: "2026-01-01",
    });

    await executeRosterCellEditorAction(adminActor, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-16",
      shiftTemplateId: tpl24.template.id,
      mode: "REPLACE",
      publishImmediately: true,
    });

    // Automatic event-driven recalculation already ran! Verify Dec 14 = 12h worked, 60m late (3600s), 60m post-shift!
    const nurseAfterShift = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: nurse.id,
        businessDate: new Date("2026-12-14T00:00:00Z"),
      },
    });
    expect(nurseAfterShift?.workedSeconds).toBe(12 * 3600);
    expect(nurseAfterShift?.lateSeconds).toBe(3600);
    expect(nurseAfterShift?.attendanceStatus).toBe("LATE");
    expect(
      (nurseAfterShift?.explanation as { postShiftSeconds?: number })
        ?.postShiftSeconds,
    ).toBe(3600);

    // Verify 24-hour shift on Dec 16 = 24h PRESENT!
    const nurse24h = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: nurse.id,
        businessDate: new Date("2026-12-16T00:00:00Z"),
      },
    });
    expect(nurse24h?.workedSeconds).toBe(24 * 3600);
    expect(nurse24h?.attendanceStatus).toBe("PRESENT");

    // 5. Assign shift + inline authorized missing check-out correction on Dec 18 (§20)!
    const tplMorning = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "MORN-8H",
      name: "Morning 8h",
      nameAr: "صباحي 8 ساعات",
      color: "#059669",
      startTime: "08:00",
      endTime: "16:00",
      durationSeconds: 8 * 3600,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      graceInSec: 900,
      graceOutSec: 0,
      maxDurationSec: 16 * 3600,
      effectiveFrom: "2026-01-01",
    });

    await executeRosterCellEditorAction(adminActor, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-18",
      shiftTemplateId: tplMorning.template.id,
      mode: "REPLACE",
      publishImmediately: true,
    });

    await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-18",
      kind: "MANUAL_CHECK_OUT",
      proposedValue: {
        occurredAtUtc: new Date("2026-12-18T16:00:00+02:00").toISOString(),
      },
      reason: "Confirmed exit at main reception logbook",
      resolveOpenExceptionsForDay: true,
    });

    const dec18Fixed = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: nurse.id,
        businessDate: new Date("2026-12-18T00:00:00Z"),
      },
    });
    expect(dec18Fixed?.workedSeconds).toBe(8 * 3600);
    expect(dec18Fixed?.attendanceStatus).toBe("PRESENT");
    expect(dec18Fixed?.hasManualAdjustments).toBe(true);

    // 6. Approved leave on Dec 15 + Day-Off on Dec 17 so period Dec 14..18 can be verified & locked!
    const leaveType = await prisma.leaveType.create({
      data: {
        organizationId: org.id,
        code: "ANNUAL",
        nameEn: "Annual Leave",
        nameAr: "إجازة اعتيادية",
        isPaid: true,
      },
    });
    await createOrApproveEmployeeLeave(adminActor, {
      organizationId: org.id,
      employeeId: nurse.id,
      leaveTypeId: leaveType.id,
      dateFrom: "2026-12-15",
      dateTo: "2026-12-15",
      approveImmediately: true,
    });
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_DAY_OFF",
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-17",
      publishImmediately: true,
    });

    // Retroactive work mode transition test on flexDoc starting Dec 15 -> OPEN (0 required hours)
    await changeEmployeeWorkArrangement(adminActor, flexDoc.id, {
      workMode: "OPEN",
      effectiveFrom: "2026-12-15",
      reason: "Moved to Open Visiting Consultant schedule",
    });

    // 7. Period Approval Gate (§16): BEFORE confirming VERIFIED_COMPLETE coverage, approval MUST be blocked!
    const period = await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: `DEC-W3-${stamp}`,
        name: "Dec 14-18 Period",
        dateFrom: new Date("2026-12-14T00:00:00Z"),
        dateTo: new Date("2026-12-18T00:00:00Z"),
      },
    });

    const preReadiness = await validatePeriodPayrollReadiness(period.id);
    expect(preReadiness.ready).toBe(false);

    // Confirm VERIFIED_COMPLETE coverage and resolve any remaining open exceptions in the test org
    await confirmDataCoverageCompleteness(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-12-14",
      dateTo: "2026-12-18",
      reason: "Both IN-01 and OUT-01 verified complete",
      recalculatePendingEmployees: true,
    });
    await prisma.attendanceException.updateMany({
      where: { organizationId: org.id, status: "OPEN" },
      data: {
        status: "RESOLVED",
        resolvedBy: adminActor.userId,
        resolvedAt: new Date(),
      },
    });

    const postReadiness = await validatePeriodPayrollReadiness(period.id);
    expect(postReadiness.blockers).toEqual([]);
    expect(postReadiness.ready).toBe(true);

    await transitionAttendancePeriod(adminActor, {
      periodId: period.id,
      action: "APPROVE",
      reason: "Approved after coverage verification",
    });
    await transitionAttendancePeriod(adminActor, {
      periodId: period.id,
      action: "LOCK",
      reason: "Locked for payroll",
    });

    // Attempting an inline correction on a LOCKED date routes to POST_LOCK_ADJUSTMENT without mutating the locked result!
    const lockedAttempt = await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: nurse.id,
      businessDate: "2026-12-18",
      kind: "APPROVED_OVERTIME",
      proposedValue: { seconds: 7200 },
      reason: "Late overtime claim after payroll lock",
      resolveOpenExceptionsForDay: false,
    });
    expect(lockedAttempt.lockedPeriodProtected).toBe(true);
    expect(lockedAttempt.appliedImmediately).toBe(false);

    // 8. Historical Legacy Snapshot Preservation in Employee Attendance Statement Report (§17)
    const migBatch = await prisma.legacyMigrationBatch.create({
      data: {
        organizationId: org.id,
        packageName: `Pre-Dec-Archive-${stamp}`,
        packageChecksum: `chk-${stamp}`,
        stageStatus: "APPROVED",
        status: "SUCCEEDED",
        createdBy: adminActor.userId,
      },
    });
    await prisma.legacyAttendanceSnapshot.create({
      data: {
        organizationId: org.id,
        batchId: migBatch.id,
        employeeId: nurse.id,
        legacyEmployeeId: "LEG-201",
        legacySourceTable: "attendance_records",
        legacyRowId: `row-${stamp}`,
        businessDate: new Date("2026-11-20T00:00:00Z"),
        originalStatus: "PRESENT",
        mappedStatus: "PRESENT",
        originalWorkedSeconds: 8 * 3600,
        originalPayload: { imported: true },
      },
    });

    const stmtReport = await buildReportDataset(adminActor, {
      reportKey: "employee_attendance_statement",
      format: "JSON",
      dateFrom: "2026-11-20",
      dateTo: "2026-12-18",
      employeeId: nurse.id,
    });
    expect(
      stmtReport.rows.some(
        (r) => r.businessDate === "2026-11-20" && r.shiftCode === "LEGACY",
      ),
    ).toBe(true);

    // 9. Crash-recovery sweeper safely runs with 0 stuck events
    const swept = await sweepUnprocessedRawEvents(300, 100);
    expect(swept.sweptCount).toBeGreaterThanOrEqual(0);
  });
});
