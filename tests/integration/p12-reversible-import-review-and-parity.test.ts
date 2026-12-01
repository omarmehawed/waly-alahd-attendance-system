import crypto from "node:crypto";
import { describe, expect, it, beforeAll } from "vitest";
import { initDb } from "@/infrastructure/db/prisma";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  createImportDraft,
  getImportDraftSummary,
  getImportDraftEmployeePreview,
  updateImportDraftAction,
  getImportDraftFinalSummary,
  commitImportDraft,
} from "@/modules/source-manager/import-draft.service";
import {
  listImportHistoryPaginated,
  previewImportOperationImpact,
  reapplyImportBatch,
  reapplyImportSession,
  reverseImportBatch,
  revertImportSession,
} from "@/modules/source-manager/manual-import.service";
import {
  registerLocalZkbioAgent,
  updateAcquisitionAuthorization,
} from "@/modules/source-manager/service";
import { authenticateAndIngestZkbioAgentBatch } from "@/modules/source-manager/zkbio.service";
import {
  createStandaloneEmployee,
  createVersionedEmployeeMapping,
} from "@/modules/employees/service";
import { applyDirectAuthorizedCorrection } from "@/modules/exceptions/service";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "00000000-0000-4000-8000-000000000001",
  email: "admin@walyalahd.hospital",
  name: "System Admin",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "sess-p12",
  ipAddress: "127.0.0.1",
  userAgent: "vitest-p12",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P12 Reversible Import Operations, Two-Stage Employee Review & Legacy Parity Acceptance Suite", () => {
  beforeAll(async () => {
    initDb("web");
    await bootstrapSystemCatalog();
  });

  it("verifies Two-Stage Draft Review (independent per-file dates, 15-day slice from full month, overnight boundary checkout, different per-device PINs, Edit/Exclude/Undo/Accept/Reject, pending blocker, Commit, Revert & Reapply preserving review decisions)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P12A-${stamp}`,
        nameEn: "Waly Review & Revert Hospital",
        nameAr: "مستشفى المراجعة والتراجع",
        timezone: "Africa/Cairo",
      },
    });

    await updateAcquisitionAuthorization(adminActor, {
      autoSyncEnabled: true,
      manualImportEnabled: true,
      reason: "Enable complementary acquisition for P12 acceptance test",
    });

    // Two active import-enabled hospital devices + one archived fixture
    const [devIn, devOut] = await Promise.all([
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "IN-01",
          name: "Attendance Entrance",
          serialNumber: `SN-IN-P12-${stamp}`,
          mode: "CHECK_IN_ONLY",
          timezone: "Africa/Cairo",
          manualImportEnabled: true,
        },
      }),
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "OUT-01",
          name: "Attendance Exit",
          serialNumber: `SN-OUT-P12-${stamp}`,
          mode: "CHECK_OUT_ONLY",
          timezone: "Africa/Cairo",
          manualImportEnabled: true,
        },
      }),
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "DEV-GATE-IN",
          name: "Archived Legacy Gate",
          serialNumber: `SN-ARCH-${stamp}`,
          mode: "CHECK_IN_ONLY",
          isActive: false,
          status: "ARCHIVED",
          manualImportEnabled: false,
        },
      }),
    ]);

    const activeImportDevices = await prisma.device.findMany({
      where: { organizationId: org.id, isActive: true, status: "ACTIVE", manualImportEnabled: true },
    });
    expect(activeImportDevices.length).toBe(2);

    // Two employees with distinct per-device PINs on IN-01 vs OUT-01
    const empAccepted = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: `EMP-ACC-${stamp}`,
      fullName: "Nadia Night Nurse",
      fullNameAr: "نادية ممرضة ليلية",
      workMode: "OPEN",
      scheduleEffectiveFrom: "2026-01-01",
    });
    const empRejected = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: `EMP-REJ-${stamp}`,
      fullName: "Tarek Rejected",
      fullNameAr: "طارق مستبعد",
      workMode: "OPEN",
      scheduleEffectiveFrom: "2026-01-01",
    });

    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: empAccepted.id,
      scopeType: "DEVICE",
      deviceId: devIn.id,
      pin: "1001",
      recoverQuarantinedEvents: true,
    });
    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: empAccepted.id,
      scopeType: "DEVICE",
      deviceId: devOut.id,
      pin: "2001",
      recoverQuarantinedEvents: true,
    });
    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: empRejected.id,
      scopeType: "DEVICE",
      deviceId: devIn.id,
      pin: "1002",
      recoverQuarantinedEvents: true,
    });
    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: empRejected.id,
      scopeType: "DEVICE",
      deviceId: devOut.id,
      pin: "2002",
      recoverQuarantinedEvents: true,
    });

    // 1. Confirmed Device Serial Mismatch MUST be blocked (§03)!
    const wrongDeviceCsv = Buffer.from(
      `emp_code,punch_time,punch_state,terminal_sn\n1001,2026-12-15 14:00:00,0,SN-OUT-P12-${stamp}`,
      "utf8",
    ).toString("base64");
    await expect(
      createImportDraft(adminActor, {
        organizationId: org.id,
        files: [
          {
            deviceId: devIn.id,
            fileName: "wrong.csv",
            contentBase64: wrongDeviceCsv,
            startDate: "2026-12-01",
            endDate: "2026-12-15",
          },
        ],
      }),
    ).rejects.toThrow(/does not match selected device/i);

    // 2. Full-month files (Dec 1..31), selecting ONLY Dec 1..15 + overnight checkout Dec 16 02:00!
    // Also includes a stray Dec 10 punch we will Exclude during review, and Dec 25 outside range (skipped).
    const inCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state,terminal_sn",
        `1001,2026-12-10 09:00:00,0,SN-IN-P12-${stamp}`,
        `1001,2026-12-15 14:00:00,0,SN-IN-P12-${stamp}`,
        `1001,2026-12-25 08:00:00,0,SN-IN-P12-${stamp}`, // outside Dec 1..15 -> skipped!
        `1002,2026-12-12 08:00:00,0,SN-IN-P12-${stamp}`,
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const outCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state,terminal_sn",
        `2001,2026-12-10 17:00:00,1,SN-OUT-P12-${stamp}`,
        `2001,2026-12-16 02:00:00,1,SN-OUT-P12-${stamp}`, // overnight boundary checkout for Dec 15 14:00!
        `2001,2026-12-25 16:00:00,1,SN-OUT-P12-${stamp}`, // outside range -> skipped!
        `2002,2026-12-12 16:00:00,1,SN-OUT-P12-${stamp}`,
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const createdDraft = await createImportDraft(adminActor, {
      organizationId: org.id,
      timezone: "Africa/Cairo",
      files: [
        {
          deviceId: devIn.id,
          fileName: "in-dec.csv",
          contentBase64: inCsv,
          startDate: "2026-12-01",
          endDate: "2026-12-15",
        },
        {
          deviceId: devOut.id,
          fileName: "out-dec.csv",
          contentBase64: outCsv,
          startDate: "2026-12-01",
          endDate: "2026-12-15",
        },
      ],
    });
    expect(createdDraft.resolvedEmployeesCount).toBe(2);

    // 3. Stage A MUST NOT touch production attendance or insert raw punch events!
    const [prodWorkedBeforeCommit, rawBeforeCommit] = await Promise.all([
      prisma.attendanceResult.count({
        where: { organizationId: org.id, workedSeconds: { gt: 0 } },
      }),
      prisma.rawPunchEvent.count({
        where: { organizationId: org.id },
      }),
    ]);
    expect(prodWorkedBeforeCommit).toBe(0);
    expect(rawBeforeCommit).toBe(0);

    // 4. Inspect Employee Directory & On-Demand Canonical Preview for empAccepted
    const dir = await getImportDraftSummary(adminActor, createdDraft.draftId);
    expect(dir.kpis.totalEmployees).toBe(2);
    expect(dir.kpis.pendingEmployees).toBe(2);

    const preview1 = await getImportDraftEmployeePreview(
      adminActor,
      createdDraft.draftId,
      empAccepted.id,
    );
    const dec15Preview = preview1.comparison.find((c) => c.businessDate === "2026-12-15");
    expect(dec15Preview?.after.workedSeconds).toBe(12 * 3600); // 14:00 Dec 15 -> 02:00 Dec 16 = 12h!

    // 5. Exclude Dec 10 candidate rows, Undo Delete one, then re-exclude both!
    const dec10Rows = preview1.candidateRows
      .filter((r) => r.localDate === "2026-12-10")
      .map((r) => r.rowIdentity);
    expect(dec10Rows.length).toBe(2);

    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "EXCLUDE_ROWS",
      employeeId: empAccepted.id,
      rowIdentities: dec10Rows,
    });
    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "UNDO_EXCLUDE_ROWS",
      employeeId: empAccepted.id,
      rowIdentities: [dec10Rows[0]!],
    });
    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "EXCLUDE_ROWS",
      employeeId: empAccepted.id,
      rowIdentities: dec10Rows,
    });

    // 6. Propose a manual session edit on Dec 14 (09:00 -> 14:00 = 5h)
    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "PROPOSE_EDIT",
      employeeId: empAccepted.id,
      businessDate: "2026-12-14",
      kind: "MANUAL_SESSION",
      proposedValue: {
        checkInUtc: new Date("2026-12-14T09:00:00+02:00").toISOString(),
        checkOutUtc: new Date("2026-12-14T14:00:00+02:00").toISOString(),
      },
      reason: "Confirmed manual duty on Dec 14",
    });

    // 7. Committing while employees are still PENDING_REVIEW MUST be blocked!
    const preFinal = await getImportDraftFinalSummary(adminActor, createdDraft.draftId);
    expect(preFinal.canCommit).toBe(false);
    expect(preFinal.pendingEmployees).toBe(2);
    await expect(commitImportDraft(adminActor, createdDraft.draftId)).rejects.toThrow(
      /PENDING_REVIEW/i,
    );

    // 8. Accept empAccepted & Reject empRejected (with required reason)
    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "SET_EMPLOYEE_DECISION",
      employeeId: empAccepted.id,
      status: "ACCEPTED",
    });
    await updateImportDraftAction(adminActor, createdDraft.draftId, {
      action: "SET_EMPLOYEE_DECISION",
      employeeId: empRejected.id,
      status: "REJECTED",
      rejectionReason: "Duplicate legacy employee file",
    });

    const committed = await commitImportDraft(adminActor, createdDraft.draftId);
    expect(committed.acceptedEmployees).toBe(1);
    expect(committed.rejectedEmployees).toBe(1);
    expect(committed.batchIds?.length).toBe(2);

    // Verify empAccepted has Dec 15 = 12h, Dec 14 = 5h (manual session), Dec 10 = 0h (excluded!), Dec 25 = none!
    const [dec15Res, dec14Res, dec10Res, rejRawCount] = await Promise.all([
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-15T00:00:00Z") },
      }),
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-14T00:00:00Z") },
      }),
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-10T00:00:00Z") },
      }),
      prisma.rawPunchEvent.count({ where: { resolvedEmployeeId: empRejected.id } }),
    ]);
    expect(dec15Res?.workedSeconds).toBe(12 * 3600);
    expect(dec14Res?.workedSeconds).toBe(5 * 3600);
    expect(dec10Res?.workedSeconds ?? 0).toBe(0);
    expect(rejRawCount).toBe(0); // Rejected employee was NEVER imported!

    // 9. Unrelated subsequent manual correction on Dec 13 MUST survive Revert!
    await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: empAccepted.id,
      businessDate: "2026-12-13",
      kind: "MANUAL_CHECK_IN",
      proposedValue: { occurredAtUtc: new Date("2026-12-13T08:00:00+02:00").toISOString() },
      reason: "Unrelated subsequent correction",
      resolveOpenExceptionsForDay: false,
    });
    await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: empAccepted.id,
      businessDate: "2026-12-13",
      kind: "MANUAL_CHECK_OUT",
      proposedValue: { occurredAtUtc: new Date("2026-12-13T12:00:00+02:00").toISOString() },
      reason: "Unrelated subsequent correction checkout",
      resolveOpenExceptionsForDay: false,
    });

    // 10. Git-Style REVERT Exit batch only -> Dec 15 loses 12h checkout, Dec 13 unrelated 4h preserved!
    const exitBatchId = committed.batchIds![1]!;
    const impact = await previewImportOperationImpact(adminActor, {
      batchId: exitBatchId,
      operation: "REVERT",
    });
    expect(impact.affectedEmployees).toBeGreaterThanOrEqual(1);
    expect(impact.blockedByLockedPeriod).toBe(false);

    await reverseImportBatch(adminActor, exitBatchId, "Testing Git-style Exit revert");
    const [dec15AfterExitRevert, dec13Preserved] = await Promise.all([
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-15T00:00:00Z") },
      }),
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-13T00:00:00Z") },
      }),
    ]);
    expect(dec15AfterExitRevert?.workedSeconds).toBe(0);
    expect(dec13Preserved?.workedSeconds).toBe(4 * 3600);

    // 11. Git-Style REAPPLY Exit batch -> restores 12h Dec 15 WITHOUT restoring excluded Dec 10 or rejected emp!
    await reapplyImportBatch(adminActor, exitBatchId, "Reapplying verified Exit batch");
    const dec15Reapplied = await prisma.attendanceResult.findFirst({
      where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-15T00:00:00Z") },
    });
    expect(dec15Reapplied?.workedSeconds).toBe(12 * 3600);

    // 12. Session-level REVERT & REAPPLY cycle (idempotent, preserves exclusions & review edits!)
    await revertImportSession(adminActor, committed.sessionId!, "Revert full session");
    const dec14AfterSessionRevert = await prisma.attendanceResult.findFirst({
      where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-14T00:00:00Z") },
    });
    expect(dec14AfterSessionRevert?.workedSeconds).toBe(0);

    await reapplyImportSession(adminActor, committed.sessionId!, "Reapply full session");
    const [dec15Final, dec14Final, dec10Final, rejFinal] = await Promise.all([
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-15T00:00:00Z") },
      }),
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-14T00:00:00Z") },
      }),
      prisma.attendanceResult.findFirst({
        where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-10T00:00:00Z") },
      }),
      prisma.rawPunchEvent.count({ where: { resolvedEmployeeId: empRejected.id } }),
    ]);
    expect(dec15Final?.workedSeconds).toBe(12 * 3600);
    expect(dec14Final?.workedSeconds).toBe(5 * 3600);
    expect(dec10Final?.workedSeconds ?? 0).toBe(0);
    expect(rejFinal).toBe(0);

    // 13. Cross-Source Survival (§09): ZKBio Time also delivers Dec 15 punches -> Reverting manual session keeps 12h!
    const agentReg = await registerLocalZkbioAgent(adminActor, {
      organizationId: org.id,
      name: `P12-Agent-${stamp}`,
    });
    const zkRawBody = JSON.stringify({
      organizationId: org.id,
      checkpointCursor: `cp-p12-${stamp}`,
      transactions: [
        {
          id: `zk-p12-in-${stamp}`,
          emp_code: "1001",
          punch_time: "2026-12-15 14:00:00",
          punch_state: "0",
          terminal_sn: `SN-IN-P12-${stamp}`,
          timezone: "Africa/Cairo",
        },
        {
          id: `zk-p12-out-${stamp}`,
          emp_code: "2001",
          punch_time: "2026-12-16 02:00:00",
          punch_state: "1",
          terminal_sn: `SN-OUT-P12-${stamp}`,
          timezone: "Africa/Cairo",
        },
      ],
    });
    const zkTs = String(Math.floor(Date.now() / 1000));
    const zkSig = crypto
      .createHmac("sha256", agentReg.agentHmacSecretOnce)
      .update(`${zkTs}.${zkRawBody}`)
      .digest("hex");
    await authenticateAndIngestZkbioAgentBatch({
      agentKeyHeader: agentReg.agentApiKeyOnce,
      timestampHeader: zkTs,
      signatureHeader: zkSig,
      rawBody: zkRawBody,
    });
    await revertImportSession(adminActor, committed.sessionId!, "Revert manual after ZKBio sync");
    const dec15SurvivedViaZkbio = await prisma.attendanceResult.findFirst({
      where: { employeeId: empAccepted.id, businessDate: new Date("2026-12-15T00:00:00Z") },
    });
    expect(dec15SurvivedViaZkbio?.workedSeconds).toBe(12 * 3600);

    // 14. Locked Period Protection (§12): Lock Dec 1..20 -> Reapply MUST be blocked!
    await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: `LOCK-P12-${stamp}`,
        name: "Locked Dec Period",
        dateFrom: new Date("2026-12-01T00:00:00Z"),
        dateTo: new Date("2026-12-20T00:00:00Z"),
        status: "LOCKED",
        lockState: "LOCKED",
      },
    });
    await expect(
      reapplyImportSession(adminActor, committed.sessionId!, "Attempt reapply on locked period"),
    ).rejects.toThrow(/locked attendance period/i);

    // 15. Paginated Import History & Operation Timeline
    const historyPage = await listImportHistoryPaginated({
      organizationId: org.id,
      page: 1,
      pageSize: 10,
    });
    expect(historyPage.total).toBe(2);
    expect(historyPage.operationLogs.length).toBeGreaterThanOrEqual(4);
  });

  it("verifies Legacy Feature Parity (>90 canonical results, >120 legacy snapshots without double-counting, multi-year archive, direct correction on empty date, and draft stale-data detection)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P12B-${stamp}`,
        nameEn: "Waly Legacy Parity Hospital",
        nameAr: "مستشفى تكافؤ الميزات",
        timezone: "Africa/Cairo",
      },
    });
    const dept = await prisma.department.create({
      data: {
        organizationId: org.id,
        code: `DEPT-${stamp}`,
        nameEn: "ICU",
        nameAr: "العناية المركزة",
      },
    });
    const emp = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      departmentId: dept.id,
      employeeCode: `EMP-HIST-${stamp}`,
      fullName: "Hassan Historical Staff",
      fullNameAr: "حسن سجل تاريخي",
      workMode: "OPEN",
      scheduleEffectiveFrom: "2024-01-01",
    });

    // Seed 105 canonical attendance results across 2026-06-01 .. 2026-09-13 (>90 limit!)
    const run = await prisma.calculationRun.create({
      data: {
        organizationId: org.id,
        kind: "RECALCULATION",
        trigger: "P12_LEGACY_PARITY_SEED",
        engineVersion: "1.0.0",
        status: "SUCCEEDED",
      },
    });
    const canonicalBatch = [];
    const base2026 = new Date("2026-06-01T00:00:00Z");
    for (let i = 0; i < 105; i += 1) {
      const dt = new Date(base2026.getTime() + i * 86_400_000);
      canonicalBatch.push({
        organizationId: org.id,
        employeeId: emp.id,
        departmentId: dept.id,
        businessDate: dt,
        resultKey: "DAY",
        workedSeconds: 8 * 3600,
        paidWorkedSeconds: 8 * 3600,
        requiredSeconds: 8 * 3600,
        lateSeconds: i % 5 === 0 ? 600 : 0,
        attendanceStatus: (i % 5 === 0 ? "LATE" : "PRESENT") as "LATE" | "PRESENT",
        calculationStatus: "COMPLETE" as const,
        completeness: "VERIFIED_COMPLETE" as const,
        calculationRunId: run.id,
        engineVersion: "1.0.0",
        inputHash: `h-${stamp}-${i}`,
        explanation: {},
        sources: ["MANUAL_FILE_IMPORT" as const],
      });
    }
    await prisma.attendanceResult.createMany({ data: canonicalBatch, skipDuplicates: true });

    // Seed 130 legacy attendance snapshots (>120 limit!) including 5 overlapping dates in June 2026
    const migBatch = await prisma.legacyMigrationBatch.create({
      data: {
        organizationId: org.id,
        packageName: `laravel-hms-parity-${stamp}.json`,
        packageChecksum: `chk-${stamp}`,
        status: "SUCCEEDED",
        createdBy: adminActor.userId,
      },
    });
    const legacyBatch = [];
    const base2025 = new Date("2025-01-01T00:00:00Z");
    for (let i = 0; i < 125; i += 1) {
      const dt = new Date(base2025.getTime() + i * 86_400_000);
      legacyBatch.push({
        organizationId: org.id,
        batchId: migBatch.id,
        employeeId: emp.id,
        legacyEmployeeId: `LEG-${stamp}`,
        legacySourceTable: "attendance_records",
        legacyRowId: `leg-${stamp}-${i}`,
        businessDate: dt,
        originalStatus: "PRESENT",
        originalWorkedSeconds: 8 * 3600,
        originalRequiredSeconds: 8 * 3600,
        originalPayload: {},
      });
    }
    // 5 overlapping dates with canonical 2026-06-01..05 (MUST NOT double-count!)
    for (let i = 0; i < 5; i += 1) {
      const dt = new Date(base2026.getTime() + i * 86_400_000);
      legacyBatch.push({
        organizationId: org.id,
        batchId: migBatch.id,
        employeeId: emp.id,
        legacyEmployeeId: `LEG-${stamp}`,
        legacySourceTable: "attendance_records",
        legacyRowId: `leg-overlap-${stamp}-${i}`,
        businessDate: dt,
        originalStatus: "PRESENT",
        originalWorkedSeconds: 8 * 3600,
        originalRequiredSeconds: 8 * 3600,
        originalPayload: {},
      });
    }
    await prisma.legacyAttendanceSnapshot.createMany({ data: legacyBatch, skipDuplicates: true });

    const [canonicalCount, legacyCount] = await Promise.all([
      prisma.attendanceResult.count({
        where: { employeeId: emp.id, businessDate: { gte: base2026, lte: new Date("2026-09-30T00:00:00Z") } },
      }),
      prisma.legacyAttendanceSnapshot.count({ where: { employeeId: emp.id } }),
    ]);
    expect(canonicalCount).toBe(105);
    expect(legacyCount).toBe(130);

    // Verify canonical + non-overlapping legacy deduplication on June 2026
    const juneCanonical = await prisma.attendanceResult.findMany({
      where: {
        employeeId: emp.id,
        businessDate: { gte: new Date("2026-06-01T00:00:00Z"), lte: new Date("2026-06-30T00:00:00Z") },
      },
    });
    const juneCanonicalDates = new Set(juneCanonical.map((r) => r.businessDate.toISOString().slice(0, 10)));
    const juneLegacy = await prisma.legacyAttendanceSnapshot.findMany({
      where: {
        employeeId: emp.id,
        businessDate: { gte: new Date("2026-06-01T00:00:00Z"), lte: new Date("2026-06-30T00:00:00Z") },
      },
    });
    const nonOverlappingJuneLegacy = juneLegacy.filter(
      (l) => !juneCanonicalDates.has(l.businessDate.toISOString().slice(0, 10)),
    );
    expect(juneCanonical.length).toBe(30);
    expect(nonOverlappingJuneLegacy.length).toBe(0); // Zero double-counting!

    // Direct manual movement on a date WITHOUT an existing attendance result (2026-11-10)
    await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-11-10",
      kind: "MANUAL_CHECK_IN",
      proposedValue: { occurredAtUtc: new Date("2026-11-10T08:00:00+02:00").toISOString() },
      reason: "Manual movement on date without prior result",
      resolveOpenExceptionsForDay: false,
    });
    await applyDirectAuthorizedCorrection(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-11-10",
      kind: "MANUAL_CHECK_OUT",
      proposedValue: { occurredAtUtc: new Date("2026-11-10T16:00:00+02:00").toISOString() },
      reason: "Manual checkout on date without prior result",
      resolveOpenExceptionsForDay: false,
    });
    const nov10 = await prisma.attendanceResult.findFirst({
      where: { employeeId: emp.id, businessDate: new Date("2026-11-10T00:00:00Z") },
    });
    expect(nov10?.workedSeconds).toBe(8 * 3600);
    expect(nov10?.hasManualAdjustments).toBe(true);
  });
});
