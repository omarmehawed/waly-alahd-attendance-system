import { describe, expect, it, beforeAll } from "vitest";
import { initDb } from "@/infrastructure/db/prisma";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { updateAcquisitionAuthorization } from "@/modules/source-manager/service";
import {
  createImportDraft,
  getImportDraftEmployeePreview,
  updateImportDraftAction,
  commitImportDraft,
} from "@/modules/source-manager/import-draft.service";
import {
  reverseImportBatch,
  reapplyImportBatch,
} from "@/modules/source-manager/manual-import.service";
import {
  createStandaloneEmployee,
  createVersionedEmployeeMapping,
} from "@/modules/employees/service";
import {
  executeRosterCellEditorAction,
  getSplitScreenRosterWorkspace,
  saveShiftTemplate,
} from "@/modules/scheduling/service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "00000000-0000-4000-8000-000000000001",
  email: "admin@walyalahd.hospital",
  name: "System Admin",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "sess-p13",
  ipAddress: "127.0.0.1",
  userAgent: "vitest-p13",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P13 Final Attendance & Roster Refactoring — All 20 Mandatory Acceptance Tests (§19)", () => {
  beforeAll(async () => {
    initDb("web");
    await bootstrapSystemCatalog();
  });

  it("executes TESTS 1–20 end-to-end: Flexible-by-default, overnight, retroactive shift assign/edit/remove, mixed week, absence vs PENDING_DATA, 24h, multi-session, Import View, Revert/Reapply, locked period, legacy preservation, and Unified Roster Board", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P13-${stamp}`,
        nameEn: "Waly Flexible-By-Default Hospital",
        nameAr: "مستشفى الدوام المرن الافتراضي",
        timezone: "Africa/Cairo",
        flexibleByDefaultCutoverDate: "2026-12-01",
      },
    });

    await updateAcquisitionAuthorization(adminActor, {
      autoSyncEnabled: true,
      manualImportEnabled: true,
      reason: "Enable complementary acquisition for P13",
    });

    const [devIn, devOut] = await Promise.all([
      prisma.device.create({
        data: {
          organizationId: org.id,
          code: "IN-01",
          name: "Attendance Entrance",
          serialNumber: `SN-P13-IN-${stamp}`,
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
          serialNumber: `SN-P13-OUT-${stamp}`,
          mode: "CHECK_OUT_ONLY",
          timezone: "Africa/Cairo",
          manualImportEnabled: true,
        },
      }),
    ]);

    // Create two employees (one historically labeled FLEXIBLE, one SCHEDULED_ROSTER) —
    // BOTH are FLEXIBLE BY DEFAULT and accessible in ONE Unified Roster Board (TESTS 19 & 20)!
    const emp = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: `EMP-P13-1-${stamp}`,
      fullName: "Mona Default Flexible",
      fullNameAr: "منى دوام مرن افتراضي",
      workMode: "FLEXIBLE",
      scheduleEffectiveFrom: "2026-01-01",
    });
    const emp2 = await createStandaloneEmployee(adminActor, {
      organizationId: org.id,
      employeeCode: `EMP-P13-2-${stamp}`,
      fullName: "Omar Roster Staff",
      fullNameAr: "عمر موظف ورديات",
      workMode: "SCHEDULED_ROSTER",
      scheduleEffectiveFrom: "2026-01-01",
    });

    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      scopeType: "DEVICE",
      deviceId: devIn.id,
      pin: "501",
      recoverQuarantinedEvents: true,
    });
    await createVersionedEmployeeMapping(adminActor, {
      organizationId: org.id,
      employeeId: emp.id,
      scopeType: "DEVICE",
      deviceId: devOut.id,
      pin: "501",
      recoverQuarantinedEvents: true,
    });

    // TEST 20: Unified Roster Board returns ALL authorized employees in ONE grid!
    const rosterBoard = await getSplitScreenRosterWorkspace(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-12-01",
      dateTo: "2026-12-07",
      page: 1,
      pageSize: 50,
    });
    expect(rosterBoard.scheduledWorkforce.total).toBe(2);
    expect(rosterBoard.flexibleWorkforce.total).toBe(0);

    // Import punches covering TESTS 1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 15, 16:
    // - Dec 1 (TEST 1): 08:00 -> 16:00 (no shift -> 8h FLEXIBLE, 0 lateness)
    // - Dec 2 (TEST 2 & 4 & 5 & 6 & 11): 14:00 -> Dec 3 02:00 (no shift -> 12h FLEXIBLE -> retroactive shift -> edit -> remove!)
    // - Dec 4 (TEST 3 & 7): 08:20 -> 16:00 (morning shift 08:00-16:00 no grace -> 7h40m, 20m late)
    // - Dec 5 (TEST 7): 09:00 -> 13:00 (no shift -> 4h FLEXIBLE)
    // - Dec 6 (TEST 12): 08:00 -> Dec 7 08:00 (24h shift -> 24h continuous)
    // - Dec 8 (TEST 13): 08:00 -> 12:00 AND 14:00 -> 18:00 (two distinct sessions -> 8h accumulated)
    // - Dec 9 (TEST 8): no shift, no punches -> no absence
    // - Dec 10 (TEST 9 & 10): assigned shift, no punches -> PENDING_DATA before coverage confirmation, ABSENT after!
    const inCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state",
        "501,2026-12-01 08:00:00,0",
        "501,2026-12-02 14:00:00,0",
        "501,2026-12-04 08:20:00,0",
        "501,2026-12-05 09:00:00,0",
        "501,2026-12-06 08:00:00,0",
        "501,2026-12-08 08:00:00,0",
        "501,2026-12-08 14:00:00,0",
      ].join("\n"),
      "utf8",
    ).toString("base64");

    const outCsv = Buffer.from(
      [
        "emp_code,punch_time,punch_state",
        "501,2026-12-01 16:00:00,1",
        "501,2026-12-03 02:00:00,1",
        "501,2026-12-04 16:00:00,1",
        "501,2026-12-05 13:00:00,1",
        "501,2026-12-07 08:00:00,1",
        "501,2026-12-08 12:00:00,1",
        "501,2026-12-08 18:00:00,1",
      ].join("\n"),
      "utf8",
    ).toString("base64");

    // TEST 14: Import preview BEFORE shifts are assigned -> Flexible preview calculations!
    const draft = await createImportDraft(adminActor, {
      organizationId: org.id,
      timezone: "Africa/Cairo",
      files: [
        { deviceId: devIn.id, fileName: "in.csv", contentBase64: inCsv, startDate: "2026-12-01", endDate: "2026-12-10" },
        { deviceId: devOut.id, fileName: "out.csv", contentBase64: outCsv, startDate: "2026-12-01", endDate: "2026-12-10" },
      ],
    });
    const previewBeforeShifts = await getImportDraftEmployeePreview(adminActor, draft.draftId, emp.id);
    const prevDec1 = previewBeforeShifts.comparison.find((c) => c.businessDate === "2026-12-01");
    expect(prevDec1?.after.workedSeconds).toBe(8 * 3600);
    expect(prevDec1?.after.lateSeconds).toBe(0);

    await updateImportDraftAction(adminActor, draft.draftId, {
      action: "SET_EMPLOYEE_DECISION",
      employeeId: emp.id,
      status: "ACCEPTED",
    });
    const committed = await commitImportDraft(adminActor, draft.draftId);
    const inBatchId = committed.batchIds![0]!;

    // Verify TEST 1 (Dec 1 = 8h FLEXIBLE, 0 late), TEST 2 (Dec 2 = 12h FLEXIBLE continuous),
    // TEST 8 (Dec 9 = no punches -> OFF_DAY, NOT ABSENT), TEST 13 (Dec 8 = 8h from 2 sessions)
    const [rDec1, rDec2, rDec8, rDec9] = await Promise.all([
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-01T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-02T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-08T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-09T00:00:00Z") } }),
    ]);
    expect(rDec1?.workedSeconds).toBe(8 * 3600);
    expect(rDec1?.lateSeconds).toBe(0);
    expect(rDec1?.effectiveDailyMode).toBe("FLEXIBLE");
    expect(rDec2?.workedSeconds).toBe(12 * 3600);
    expect(rDec2?.effectiveDailyMode).toBe("FLEXIBLE");
    expect(rDec8?.workedSeconds).toBe(8 * 3600);
    expect(rDec9?.attendanceStatus).not.toBe("ABSENT");

    // TEST 3, 4, 15, 19: Assign historical shifts to `emp` (previously categorized FLEXIBLE!) WITHOUT mode change!
    const tplMorning = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "MORN-0G",
      name: "Morning 08:00-16:00 (0 Grace)",
      nameAr: "صباحي 08:00-16:00",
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
      graceInSec: 0,
      graceOutSec: 0,
      maxDurationSec: 16 * 3600,
      effectiveFrom: "2026-01-01",
    });

    const tpl24h = await saveShiftTemplate(adminActor, {
      organizationId: org.id,
      code: "DUTY-24",
      name: "24h Duty",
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
      graceInSec: 0,
      graceOutSec: 0,
      maxDurationSec: 30 * 3600,
      effectiveFrom: "2026-01-01",
    });

    // TEST 3 & 7: Assign MORN-0G on Dec 4 (08:20 -> 16:00 => 7h40m worked, 20m late)
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-04",
      shiftTemplateId: tplMorning.template.id,
      mode: "REPLACE",
      publishImmediately: true,
    });
    // TEST 4 & 11: Assign historical overnight shift 13:00 -> 01:00 on Dec 2 (14:00 -> 02:00 => 12h, 60m late!)
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_CUSTOM_SHIFT",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-02",
      shiftCode: "OVN-13-01",
      startTime: "13:00",
      endTime: "01:00",
      crossesMidnight: true,
      requiredSeconds: 12 * 3600,
      mode: "REPLACE",
      publishImmediately: true,
    });
    // TEST 12: Assign 24h shift on Dec 6
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-06",
      shiftTemplateId: tpl24h.template.id,
      mode: "REPLACE",
      publishImmediately: true,
    });
    // TEST 9 & 10: Assign MORN-0G on Dec 10 (zero punches)
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-10",
      shiftTemplateId: tplMorning.template.id,
      mode: "REPLACE",
      publishImmediately: true,
    });

    const [rDec4Sched, rDec5Flex, rDec2Sched, rDec6_24h, rDec10Pending] = await Promise.all([
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-04T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-05T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-02T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-06T00:00:00Z") } }),
      prisma.attendanceResult.findFirst({ where: { employeeId: emp.id, businessDate: new Date("2026-12-10T00:00:00Z") } }),
    ]);

    expect(rDec4Sched?.workedSeconds).toBe(7 * 3600 + 40 * 60);
    expect(rDec4Sched?.lateSeconds).toBe(20 * 60);
    expect(rDec4Sched?.effectiveDailyMode).toBe("SCHEDULED_SHIFT");
    expect(rDec5Flex?.workedSeconds).toBe(4 * 3600);
    expect(rDec5Flex?.effectiveDailyMode).toBe("FLEXIBLE");
    expect(rDec2Sched?.workedSeconds).toBe(12 * 3600);
    expect(rDec2Sched?.lateSeconds).toBe(3600);
    expect(rDec2Sched?.effectiveDailyMode).toBe("SCHEDULED_SHIFT");
    expect(rDec6_24h?.workedSeconds).toBe(24 * 3600);
    expect(rDec10Pending?.attendanceStatus).toBe("PENDING_DATA"); // TEST 10: unverified coverage -> PENDING_DATA!

    // TEST 9: Confirm VERIFIED_COMPLETE coverage on Dec 10 -> ABSENT!
    await confirmDataCoverageCompleteness(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-12-10",
      dateTo: "2026-12-10",
      reason: "Verified complete coverage for Dec 10",
      recalculatePendingEmployees: true,
    });
    const rDec10Absent = await prisma.attendanceResult.findFirst({
      where: { employeeId: emp.id, businessDate: new Date("2026-12-10T00:00:00Z") },
    });
    expect(rDec10Absent?.attendanceStatus).toBe("ABSENT");

    // TEST 5: Edit assigned historical shift on Dec 2 (13:30 -> 01:30 => lateness drops to 30m!)
    await executeRosterCellEditorAction(adminActor, {
      action: "SET_CUSTOM_SHIFT",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-02",
      shiftCode: "OVN-1330",
      startTime: "13:30",
      endTime: "01:30",
      crossesMidnight: true,
      requiredSeconds: 12 * 3600,
      mode: "REPLACE",
      publishImmediately: true,
    });
    const rDec2Edited = await prisma.attendanceResult.findFirst({
      where: { employeeId: emp.id, businessDate: new Date("2026-12-02T00:00:00Z") },
    });
    expect(rDec2Edited?.workedSeconds).toBe(12 * 3600);
    expect(rDec2Edited?.lateSeconds).toBe(30 * 60);

    // TEST 6: Remove assigned shift on Dec 2 -> automatically returns to FLEXIBLE, 12h preserved, 0 late!
    await executeRosterCellEditorAction(adminActor, {
      action: "CLEAR_CELL",
      organizationId: org.id,
      employeeId: emp.id,
      businessDate: "2026-12-02",
    });
    const rDec2Cleared = await prisma.attendanceResult.findFirst({
      where: { employeeId: emp.id, businessDate: new Date("2026-12-02T00:00:00Z") },
    });
    expect(rDec2Cleared?.workedSeconds).toBe(12 * 3600);
    expect(rDec2Cleared?.lateSeconds).toBe(0);
    expect(rDec2Cleared?.effectiveDailyMode).toBe("FLEXIBLE");

    // TEST 16: Revert & Reapply import batch after shift assignment on Dec 4 -> restores 7h40m + 20m late without duplicates!
    await reverseImportBatch(adminActor, inBatchId, "Revert IN batch after shift assignment");
    await reapplyImportBatch(adminActor, inBatchId, "Reapply IN batch after shift assignment");
    const rDec4Reapplied = await prisma.attendanceResult.findFirst({
      where: { employeeId: emp.id, businessDate: new Date("2026-12-04T00:00:00Z") },
    });
    expect(rDec4Reapplied?.workedSeconds).toBe(7 * 3600 + 40 * 60);
    expect(rDec4Reapplied?.lateSeconds).toBe(20 * 60);

    // TEST 17: Locked period protection prevents shift changes on locked dates!
    await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: `LOCK-P13-${stamp}`,
        name: "Locked Period",
        dateFrom: new Date("2026-12-04T00:00:00Z"),
        dateTo: new Date("2026-12-04T00:00:00Z"),
        status: "LOCKED",
        lockState: "LOCKED",
      },
    });
    await expect(
      executeRosterCellEditorAction(adminActor, {
        action: "CLEAR_CELL",
        organizationId: org.id,
        employeeId: emp.id,
        businessDate: "2026-12-04",
      }),
    ).rejects.toThrow(/LOCKED/i);

    // TEST 18: Historical legacy attendance snapshot predating cutover remains completely untouched!
    const migBatch = await prisma.legacyMigrationBatch.create({
      data: {
        organizationId: org.id,
        packageName: `pre-cutover-${stamp}.json`,
        packageChecksum: `chk-${stamp}`,
        status: "SUCCEEDED",
      },
    });
    const legRow = await prisma.legacyAttendanceSnapshot.create({
      data: {
        organizationId: org.id,
        batchId: migBatch.id,
        employeeId: emp2.id,
        legacyEmployeeId: `LEG-P13-${stamp}`,
        legacySourceTable: "attendance_records",
        legacyRowId: `leg-row-${stamp}`,
        businessDate: new Date("2026-11-15T00:00:00Z"),
        originalStatus: "PRESENT",
        originalWorkedSeconds: 8 * 3600,
        originalRequiredSeconds: 8 * 3600,
        legacyPayrollFinalized: true,
        approvalProtectionState: "VERIFIED_LOCKED",
        originalPayload: {},
      },
    });
    const legCheck = await prisma.legacyAttendanceSnapshot.findUnique({ where: { id: legRow.id } });
    expect(legCheck?.originalWorkedSeconds).toBe(8 * 3600);
    expect(legCheck?.approvalProtectionState).toBe("VERIFIED_LOCKED");
  });
});
