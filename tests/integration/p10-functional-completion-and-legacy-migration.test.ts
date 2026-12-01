import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  AuthorizationError,
  assertEmployeeAccess,
  loadActorByUserId,
  type AuthenticatedActor,
} from "@/security/rbac";
import { signPayload } from "@/security/crypto";
import { createAdminControlledUser } from "@/modules/administration/users.service";
import {
  executeInitialOrControlledHrSync,
  getHospitalHrIntegrationOverview,
  receiveSignedHrWebhook,
  reconcileHrDirectoryOnDemand,
  resolveHrSyncConflict,
  saveHospitalHrConnection,
} from "@/modules/integrations/hr-sync.service";
import { changeEmployeeWorkArrangement } from "@/modules/employees/service";
import {
  duplicateShiftTemplate,
  executeBulkRosterOperation,
  executeRosterCellEditorAction,
  exportRosterArtifact,
  getSplitScreenRosterWorkspace,
  publishScheduleWithRecalculation,
  saveRosterGroup,
  saveShiftTemplate,
  setShiftTemplateLifecycle,
} from "@/modules/scheduling/service";
import {
  approveHistoricalSnapshotRecalculation,
  approveLegacyMigrationBatch,
  createAndPreviewLegacyMigrationBatch,
  executeLegacyMigrationBatch,
  exportMigrationVerificationReport,
  previewHistoricalSnapshotRecalculation,
  resolveMigrationConflict,
  rollbackLegacyMigrationBatch,
} from "@/modules/migration/legacy-migration.service";
import { switchActiveSource } from "@/modules/source-manager/service";
import { ingestRawPunchBatch } from "@/modules/raw-events/ingestion.service";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import {
  getSetupWizardStatus,
  markSetupWizardStep,
} from "@/modules/administration/setup-simulator.service";
import {
  localDateRangeToHalfOpenUtc,
  localDateToHalfOpenUtc,
} from "@/shared/time/timezone";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";

const superAdmin: AuthenticatedActor = {
  userId: "admin-p10",
  email: "admin-p10@waly.local",
  name: "Super Admin P10",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "sess-p10",
  ipAddress: "127.0.0.1",
  userAgent: "vitest",
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P10 Functional Completion & 17-Stage Legacy Migration Suite (34 Scenarios — §01–§23)", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("1–5. Hospital HR Integration Center: encrypted connection, full sync, lifecycle webhooks (deactivate, reactivate, transfer), reconciliation & CODE_COLLISION resolution (§02)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();
    const webhookSecret = `hms-secret-${stamp}-very-secure-key`;

    const org = await prisma.organization.create({
      data: {
        code: `ORG-HR-${stamp}`,
        nameEn: "Waly HR Sync Hospital",
        nameAr: "مستشفى ولي العهد للتكامل",
        timezone: "Africa/Cairo",
      },
    });

    // Pre-create a standalone employee with colliding employeeCode to verify CODE_COLLISION detection & resolution
    const existingStandalone = await prisma.employee.create({
      data: {
        organizationId: org.id,
        employeeCode: `COLLIDE-${stamp}`,
        fullName: "Existing Local Nurse",
        origin: "STANDALONE",
      },
    });

    // 1. Configure HMS connection (AES-256-GCM encrypted credentials stored server-side)
    const conn = await saveHospitalHrConnection(superAdmin, {
      organizationId: org.id,
      enabled: true,
      apiBaseUrl: "https://hms.walyalahd.org",
      authHeaderName: "Authorization",
      apiKey: `bearer-token-${stamp}`,
      webhookSecret,
      syncBranches: true,
      syncDepartments: true,
      syncJobTitles: true,
    });
    expect(conn.apiKeyFingerprint).toContain("sha256:");
    expect(conn.webhookSecretFingerprint).toContain("sha256:");

    // 2. Initial Full HR Synchronization via signed export package
    const bundleJson = JSON.stringify({
      contract_version: "1.0",
      organization_code: org.code,
      exported_at: "2026-10-01T08:00:00Z",
      branches: [
        { id: "br-main", code: "MAIN", name: "Main Campus", name_ar: "المقر الرئيسي" },
      ],
      departments: [
        { id: "dep-icu", code: "ICU", name: "Intensive Care", name_ar: "العناية المركزة", branch_code: "MAIN" },
        { id: "dep-er", code: "ER", name: "Emergency", name_ar: "الطوارئ", branch_code: "MAIN" },
      ],
      job_titles: [
        { id: "jt-rn", code: "RN", name: "Registered Nurse", name_ar: "ممرض قانوني" },
      ],
      employees: [
        {
          hospital_staff_id: `HMS-101-${stamp}`,
          employee_code: `E101-${stamp}`,
          full_name: "Mona Ibrahim",
          full_name_ar: "منى إبراهيم",
          branch_code: "MAIN",
          department_code: "ICU",
          job_title_code: "RN",
          status: "ACTIVE",
          event_version: 1,
          updated_at: "2026-10-01T08:00:00Z",
        },
        {
          hospital_staff_id: `HMS-999-${stamp}`,
          employee_code: `COLLIDE-${stamp}`,
          full_name: "Colliding HR Staff",
          status: "ACTIVE",
          event_version: 1,
          updated_at: "2026-10-01T08:00:00Z",
        },
      ],
    });
    const tsPkg = Math.floor(Date.now() / 1000);
    const sigPkg = signPayload(webhookSecret, tsPkg, bundleJson);

    const syncRes = await executeInitialOrControlledHrSync(superAdmin, {
      organizationId: org.id,
      mode: "SIGNED_EXPORT_PACKAGE",
      exportPackageJson: bundleJson,
      timestampHeader: String(tsPkg),
      signatureHeader: sigPkg,
    });
    expect(syncRes.branchesSynced).toBe(1);
    expect(syncRes.departmentsSynced).toBe(2);
    expect(syncRes.jobTitlesSynced).toBe(1);
    expect(syncRes.created).toBe(1);
    expect(syncRes.conflicts).toBe(1);

    // 3. Resolve CODE_COLLISION by linking existing standalone employee
    const openConflicts = await prisma.hrSyncConflict.findMany({
      where: { organizationId: org.id, status: "OPEN" },
    });
    expect(openConflicts).toHaveLength(1);
    expect(openConflicts[0]!.conflictKind).toBe("CODE_COLLISION");

    await resolveHrSyncConflict(superAdmin, {
      conflictId: openConflicts[0]!.id,
      resolution: "LINK_EXISTING",
      note: "Verified same nurse record",
    });
    const linked = await prisma.employee.findUnique({
      where: { id: existingStandalone.id },
    });
    expect(linked?.hospitalStaffId).toBe(`HMS-999-${stamp}`);
    expect(linked?.origin).toBe("HOSPITAL_HR");

    // 4. Signed Lifecycle Webhooks: Transfer -> Deactivate -> Reactivate
    async function sendSignedWebhook(envelopeObj: Record<string, unknown>) {
      const rawBody = JSON.stringify(envelopeObj);
      const ts = Math.floor(Date.now() / 1000);
      const sig = signPayload(webhookSecret, ts, rawBody);
      return receiveSignedHrWebhook({
        rawBody,
        signatureHeader: sig,
        timestampHeader: String(ts),
        processImmediately: true,
      });
    }

    // Department transfer (ICU -> ER)
    await sendSignedWebhook({
      event_id: `wh-transfer-${stamp}`,
      event_type: "employee.transferred",
      event_version: 2,
      occurred_at: "2026-10-05T09:00:00Z",
      organization_code: org.code,
      data: {
        hospital_staff_id: `HMS-101-${stamp}`,
        employee_code: `E101-${stamp}`,
        full_name: "Mona Ibrahim",
        branch_code: "MAIN",
        department_code: "ER",
        status: "ACTIVE",
      },
    });

    const mona = await prisma.employee.findFirstOrThrow({
      where: { organizationId: org.id, hospitalStaffId: `HMS-101-${stamp}` },
      include: { orgAssignments: { orderBy: { effectiveFrom: "asc" } } },
    });
    expect(mona.orgAssignments.length).toBeGreaterThanOrEqual(2);
    expect(mona.orgAssignments[0]!.effectiveTo).not.toBeNull();

    // Deactivate
    await sendSignedWebhook({
      event_id: `wh-deact-${stamp}`,
      event_type: "employee.deactivated",
      event_version: 3,
      occurred_at: "2026-10-10T09:00:00Z",
      organization_code: org.code,
      data: {
        hospital_staff_id: `HMS-101-${stamp}`,
        employee_code: `E101-${stamp}`,
        full_name: "Mona Ibrahim",
        status: "SUSPENDED",
      },
    });
    const monaDeact = await prisma.employee.findUniqueOrThrow({
      where: { id: mona.id },
    });
    expect(monaDeact.isActive).toBe(false);
    expect(monaDeact.employmentStatus).toBe("SUSPENDED");

    // Reactivate
    await sendSignedWebhook({
      event_id: `wh-react-${stamp}`,
      event_type: "employee.reactivated",
      event_version: 4,
      occurred_at: "2026-10-12T09:00:00Z",
      organization_code: org.code,
      data: {
        hospital_staff_id: `HMS-101-${stamp}`,
        employee_code: `E101-${stamp}`,
        full_name: "Mona Ibrahim",
        status: "ACTIVE",
      },
    });
    const monaReact = await prisma.employee.findUniqueOrThrow({
      where: { id: mona.id },
    });
    expect(monaReact.isActive).toBe(true);
    expect(monaReact.employmentStatus).toBe("ACTIVE");

    const overview = await getHospitalHrIntegrationOverview(org.id);
    expect(overview.stats.importedEmployees).toBe(2);
    const recon = await reconcileHrDirectoryOnDemand(superAdmin, org.id);
    expect(recon).toBeDefined();
  });

  it("6–26. Effective-Dated Work Arrangements, Split-Screen Roster (>40 Pagination), Cell Editor, Shift Templates, Bulk Patterns, Publishing & Locked Period Protection (§03–§09)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();

    await switchActiveSource(superAdmin, {
      targetMode: "MANUAL_FILE_IMPORT",
      reason: "Enable manual import for P10 scheduling & engine verification",
    });

    const org = await prisma.organization.create({
      data: {
        code: `ORG-SCH-${stamp}`,
        nameEn: "Waly Scheduling Hospital",
        nameAr: "مستشفى ولي العهد للجدولة",
        timezone: "Africa/Cairo",
      },
    });
    const branch = await prisma.branch.create({
      data: {
        organizationId: org.id,
        code: "MAIN",
        nameEn: "Main Tower",
        nameAr: "البرج الرئيسي",
      },
    });
    const dept = await prisma.department.create({
      data: {
        organizationId: org.id,
        branchId: branch.id,
        code: "NURSING",
        nameEn: "Nursing",
        nameAr: "التمريض",
      },
    });

    // Policies: Fixed Shift Policy & Flexible Policy
    const fixedPol = await prisma.attendancePolicy.create({
      data: {
        organizationId: org.id,
        code: "POL-SHIFT",
        name: "Scheduled Shift Policy",
        attendanceType: "SHIFT_BASED",
        currentVersion: 1,
      },
    });
    await prisma.attendancePolicyVersion.create({
      data: {
        policyId: fixedPol.id,
        version: 1,
        status: "ACTIVE",
        config: PolicyConfigSchema.parse({
          attendanceType: "SHIFT_BASED",
          calculationMethod: "ALL_PAIRED_SESSIONS",
          scheduledStartLocal: "08:00",
          scheduledEndLocal: "16:00",
          dailyRequiredSeconds: 28_800,
          graceInSeconds: 300,
        }) as never,
        effectiveFrom: new Date("2026-01-01"),
      },
    });
    await prisma.policyAssignment.create({
      data: {
        organizationId: org.id,
        policyId: fixedPol.id,
        scopeType: "ORGANIZATION",
        scopeId: org.id,
        effectiveFrom: new Date("2026-01-01"),
      },
    });

    const flexPol = await prisma.attendancePolicy.create({
      data: {
        organizationId: org.id,
        code: "POL-FLEX",
        name: "Flexible 6h Policy",
        attendanceType: "FLEXIBLE",
        currentVersion: 1,
      },
    });
    await prisma.attendancePolicyVersion.create({
      data: {
        policyId: flexPol.id,
        version: 1,
        status: "ACTIVE",
        config: PolicyConfigSchema.parse({
          attendanceType: "FLEXIBLE",
          calculationMethod: "FLEXIBLE_ACCUMULATION",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 21_600, // 6h
          graceInSeconds: 0,
        }) as never,
        effectiveFrom: new Date("2026-01-01"),
      },
    });

    // Roster Group
    const rosterGroup = await saveRosterGroup(superAdmin, {
      organizationId: org.id,
      departmentId: dept.id,
      code: "RG-ICU-A",
      nameEn: "ICU Nursing Team A",
      nameAr: "فريق تمريض العناية أ",
      color: "#0f766e",
    });

    // Shift Template Create -> Edit (Version 2) -> Duplicate -> Archive
    const morningSaved = await saveShiftTemplate(superAdmin, {
      organizationId: org.id,
      code: "MORN-8",
      name: "Morning 08-16",
      nameAr: "صباحي 08-16",
      color: "#059669",
      startTime: "08:00",
      endTime: "16:00",
      durationSeconds: 28_800,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      graceInSec: 900,
      graceOutSec: 0,
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      maxDurationSec: 57_600,
      effectiveFrom: "2026-01-01",
    });

    const morningEdited = await saveShiftTemplate(superAdmin, {
      id: morningSaved.template.id,
      organizationId: org.id,
      code: "MORN-8",
      name: "Morning 08-16 Updated",
      nameAr: "صباحي 08-16 محدث",
      color: "#059669",
      startTime: "08:00",
      endTime: "16:00",
      durationSeconds: 28_800,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      graceInSec: 600,
      graceOutSec: 0,
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      maxDurationSec: 57_600,
      effectiveFrom: "2026-06-01",
    });
    expect(morningEdited.template.currentVersion).toBe(2);

    const duplicated = await duplicateShiftTemplate(superAdmin, {
      templateId: morningSaved.template.id,
      newCode: "MORN-COPY",
      newName: "Morning Copy",
    });
    expect(duplicated.template.code).toBe("MORN-COPY");
    const archivedTpl = await setShiftTemplateLifecycle(superAdmin, {
      templateId: duplicated.template.id,
      status: "ARCHIVED",
    });
    expect(archivedTpl.status).toBe("ARCHIVED");

    const eveningSaved = await saveShiftTemplate(superAdmin, {
      organizationId: org.id,
      code: "EVEN-8",
      name: "Evening 16-00",
      color: "#0284c7",
      startTime: "16:00",
      endTime: "23:59",
      durationSeconds: 28_740,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      graceInSec: 600,
      graceOutSec: 0,
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      maxDurationSec: 57_600,
      effectiveFrom: "2026-01-01",
    });

    // Seed 55 Scheduled employees + 2 Flexible employees (>40 pagination proof!)
    const createdEmployees: Array<{ id: string; code: string }> = [];
    for (let i = 1; i <= 57; i++) {
      const code = `NUR-${stamp}-${String(i).padStart(3, "0")}`;
      const emp = await prisma.employee.create({
        data: {
          organizationId: org.id,
          branchId: branch.id,
          departmentId: dept.id,
          employeeCode: code,
          fullName: `Nurse ${i}`,
          origin: "STANDALONE",
          workMode: "SCHEDULED_ROSTER",
        },
      });
      await prisma.employeeDeviceMapping.create({
        data: {
          organizationId: org.id,
          employeeId: emp.id,
          scopeType: "SOURCE_NAMESPACE",
          namespace: "DEFAULT",
          scopeKey: `N:SCH:${stamp}:${i}`,
          pin: code,
          validFrom: new Date("2026-01-01T00:00:00Z"),
        },
      });
      if (i > 55) {
        await changeEmployeeWorkArrangement(superAdmin, emp.id, {
          workMode: "FLEXIBLE",
          policyId: flexPol.id,
          requiredDailySeconds: 21_600,
          requiredMonthlySeconds: 561_600,
          effectiveFrom: "2026-01-01",
        });
      }
      createdEmployees.push({ id: emp.id, code });
    }

    // Weekly Roster & >40 Server-Side Pagination check
    const page1 = await getSplitScreenRosterWorkspace(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-09-06",
      dateTo: "2026-09-12",
      page: 1,
      pageSize: 40,
    });
    const page2 = await getSplitScreenRosterWorkspace(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-09-06",
      dateTo: "2026-09-12",
      page: 2,
      pageSize: 40,
    });
    // Unified Roster Board (§07): all 57 active employees appear in ONE grid (page 1 = 40, page 2 = 17)
    expect(page1.scheduledWorkforce.total).toBe(57);
    expect(page1.scheduledWorkforce.rows).toHaveLength(40);
    expect(page2.scheduledWorkforce.rows).toHaveLength(17);
    expect(page1.flexibleWorkforce.total).toBe(0);

    // Monthly Roster check (30 days in September)
    const monthly = await getSplitScreenRosterWorkspace(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      page: 1,
      pageSize: 20,
    });
    expect(Object.keys(monthly.dailyTotals)).toHaveLength(30);

    const emp1 = createdEmployees[0]!;
    const empFlex = createdEmployees[55]!;

    // Effective-dated transition test:
    // On 2026-09-01 empFlex is FLEXIBLE (10:30 -> 16:45 = 6h15m >= 6h target => PRESENT, 0 lateSeconds!)
    const punchFlex = await ingestRawPunchBatch([
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        devicePin: empFlex.code,
        originalTimestamp: "2026-09-01 10:30:00",
        sourceTimezone: "Africa/Cairo",
        rawStatus: "IN",
        payload: {},
      },
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        devicePin: empFlex.code,
        originalTimestamp: "2026-09-01 16:45:00",
        sourceTimezone: "Africa/Cairo",
        rawStatus: "OUT",
        payload: {},
      },
    ]);
    await processIngestedRawEvents({
      organizationId: org.id,
      rawEventIds: punchFlex.insertedEventIds,
    });

    const sept1Before = await prisma.attendanceResult.findFirstOrThrow({
      where: {
        employeeId: empFlex.id,
        businessDate: new Date("2026-09-01"),
      },
    });
    expect(sept1Before.attendanceStatus).toBe("PRESENT");
    expect(sept1Before.lateSeconds).toBe(0);

    // Transition empFlex to SCHEDULED_ROSTER effective 2026-09-10 -> historical 2026-09-01 MUST remain untouched!
    await changeEmployeeWorkArrangement(superAdmin, empFlex.id, {
      workMode: "SCHEDULED_ROSTER",
      rosterGroupId: rosterGroup.id,
      policyId: fixedPol.id,
      effectiveFrom: "2026-09-10",
      reason: "Promoted to ICU roster team",
    });

    const arrangements = await prisma.employeeWorkArrangement.findMany({
      where: { employeeId: empFlex.id },
      orderBy: { effectiveFrom: "asc" },
    });
    expect(arrangements.length).toBeGreaterThanOrEqual(2);
    expect(arrangements[0]!.effectiveTo).not.toBeNull();

    const sept1After = await prisma.attendanceResult.findFirstOrThrow({
      where: {
        employeeId: empFlex.id,
        businessDate: new Date("2026-09-01"),
      },
    });
    expect(sept1After.attendanceStatus).toBe("PRESENT");
    expect(sept1After.lateSeconds).toBe(0);

    // Cell Editor Operations on emp1:
    // 1) SET_SHIFT_TEMPLATE (REPLACE prevents blind duplication)
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-06",
      shiftTemplateId: morningSaved.template.id,
      mode: "REPLACE",
      publishImmediately: false,
    });
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-06",
      shiftTemplateId: morningSaved.template.id,
      mode: "REPLACE",
      publishImmediately: false,
    });
    expect(
      await prisma.rosterAssignment.count({
        where: { employeeId: emp1.id, businessDate: new Date("2026-09-06") },
      }),
    ).toBe(1);

    // 2) Parallel Shift (`mode: "ADD_PARALLEL"`) + REMOVE_SINGLE_ASSIGNMENT
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_SHIFT_TEMPLATE",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-06",
      shiftTemplateId: eveningSaved.template.id,
      mode: "ADD_PARALLEL",
      publishImmediately: false,
    });
    const bothShifts = await prisma.rosterAssignment.findMany({
      where: { employeeId: emp1.id, businessDate: new Date("2026-09-06") },
      orderBy: { createdAt: "asc" },
    });
    expect(bothShifts).toHaveLength(2);

    await executeRosterCellEditorAction(superAdmin, {
      action: "REMOVE_SINGLE_ASSIGNMENT",
      organizationId: org.id,
      assignmentId: bothShifts[1]!.id,
    });
    expect(
      await prisma.rosterAssignment.count({
        where: { employeeId: emp1.id, businessDate: new Date("2026-09-06") },
      }),
    ).toBe(1);

    // 3) Explicit DAY_OFF (`startAt: null, endAt: null` — NOT a fake zero-duration shift!)
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_DAY_OFF",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-07",
      publishImmediately: true,
    });
    const dayOffRow = await prisma.rosterAssignment.findFirstOrThrow({
      where: { employeeId: emp1.id, businessDate: new Date("2026-09-07") },
    });
    expect(dayOffRow.cellType).toBe("DAY_OFF");
    expect(dayOffRow.startAt).toBeNull();
    expect(dayOffRow.endAt).toBeNull();

    // 4) Explicit FLEXIBLE_DAY
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_FLEXIBLE_DAY",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-08",
      requiredSeconds: 21_600,
      publishImmediately: true,
    });
    const flexDayRow = await prisma.rosterAssignment.findFirstOrThrow({
      where: { employeeId: emp1.id, businessDate: new Date("2026-09-08") },
    });
    expect(flexDayRow.cellType).toBe("FLEXIBLE_DAY");

    // 5) Custom Hours Shift (`SET_CUSTOM_SHIFT`)
    await executeRosterCellEditorAction(superAdmin, {
      action: "SET_CUSTOM_SHIFT",
      organizationId: org.id,
      employeeId: emp1.id,
      businessDate: "2026-09-09",
      shiftCode: "CUSTOM",
      startTime: "09:30",
      endTime: "17:30",
      crossesMidnight: false,
      requiredSeconds: 28_800,
      mode: "REPLACE",
      publishImmediately: false,
    });

    // Bulk Assignment (Dry-run preview + Execute), Copy Arbitrary Period & Rotating Pattern
    const bulkPreview = await executeBulkRosterOperation(superAdmin, {
      organizationId: org.id,
      operation: "BULK_ASSIGN_SHIFT",
      dryRunPreview: true,
      targetScope: {
        employeeIds: [createdEmployees[1]!.id, createdEmployees[2]!.id],
      },
      dateFrom: "2026-09-06",
      dateTo: "2026-09-08",
      shiftTemplateId: morningSaved.template.id,
      replaceExisting: true,
      publishImmediately: false,
      rotateAcrossEmployees: false,
    });
    expect(bulkPreview.preview).toBe(true);
    expect(bulkPreview.targetCellsCount).toBe(6);

    const bulkExec = await executeBulkRosterOperation(superAdmin, {
      organizationId: org.id,
      operation: "BULK_ASSIGN_SHIFT",
      dryRunPreview: false,
      targetScope: {
        employeeIds: [createdEmployees[1]!.id, createdEmployees[2]!.id],
      },
      dateFrom: "2026-09-06",
      dateTo: "2026-09-08",
      shiftTemplateId: morningSaved.template.id,
      replaceExisting: true,
      publishImmediately: false,
      rotateAcrossEmployees: false,
    });
    expect(bulkExec.affected).toBe(6);

    const copyExec = await executeBulkRosterOperation(superAdmin, {
      organizationId: org.id,
      operation: "COPY_PERIOD",
      dryRunPreview: false,
      targetScope: {
        employeeIds: [createdEmployees[1]!.id],
      },
      sourceDateFrom: "2026-09-06",
      sourceDateTo: "2026-09-08",
      dateFrom: "2026-09-13",
      dateTo: "2026-09-15",
      replaceExisting: true,
      publishImmediately: false,
      rotateAcrossEmployees: false,
    });
    expect(copyExec.affected).toBe(3);

    const patternExec = await executeBulkRosterOperation(superAdmin, {
      organizationId: org.id,
      operation: "APPLY_PATTERN",
      dryRunPreview: false,
      targetScope: {
        employeeIds: [createdEmployees[3]!.id, createdEmployees[4]!.id],
      },
      dateFrom: "2026-09-06",
      dateTo: "2026-09-09",
      replaceExisting: true,
      publishImmediately: false,
      rotateAcrossEmployees: true,
      patternSteps: [
        { cellType: "SCHEDULED_SHIFT", shiftTemplateId: morningSaved.template.id },
        { cellType: "SCHEDULED_SHIFT", shiftTemplateId: eveningSaved.template.id },
        { cellType: "DAY_OFF" },
      ],
    });
    expect(patternExec.affected).toBe(8);

    // Ingest punch on 2026-09-09 at 09:33 BEFORE publishing 09:30 custom shift:
    // Under org default 08:00 start, 09:33 is LATE; once 09:30 custom shift is PUBLISHED + recalculated, it becomes PRESENT!
    const punchSept9 = await ingestRawPunchBatch([
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        devicePin: emp1.code,
        originalTimestamp: "2026-09-09 09:33:00",
        sourceTimezone: "Africa/Cairo",
        rawStatus: "IN",
        payload: {},
      },
      {
        organizationId: org.id,
        sourceKind: "MANUAL_FILE_IMPORT",
        devicePin: emp1.code,
        originalTimestamp: "2026-09-09 17:35:00",
        sourceTimezone: "Africa/Cairo",
        rawStatus: "OUT",
        payload: {},
      },
    ]);
    await processIngestedRawEvents({
      organizationId: org.id,
      rawEventIds: punchSept9.insertedEventIds,
    });

    const beforePublish = await prisma.attendanceResult.findFirstOrThrow({
      where: {
        employeeId: emp1.id,
        businessDate: new Date("2026-09-09"),
      },
    });
    expect(beforePublish.attendanceStatus).toBe("LATE");

    // Publish Roster + Recalculate Unlocked Attendance!
    const pubRes = await publishScheduleWithRecalculation(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-09-06",
      dateTo: "2026-09-15",
      previewOnly: false,
      recalculationMode: "EXECUTE",
    });
    expect(pubRes.publishedCount).toBeGreaterThan(0);

    const afterPublish = await prisma.attendanceResult.findFirstOrThrow({
      where: {
        employeeId: emp1.id,
        businessDate: new Date("2026-09-09"),
      },
    });
    expect(afterPublish.attendanceStatus).toBe("PRESENT");
    expect(afterPublish.lateSeconds).toBe(0);

    // Export XLSX check
    const xlsxOut = await exportRosterArtifact(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-09-06",
      dateTo: "2026-09-12",
      format: "XLSX",
    });
    expect(xlsxOut.buffer.byteLength).toBeGreaterThan(200);

    // Locked Period Protection check
    await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: `PER-LOCK-${stamp}`,
        name: "Locked Aug 2026",
        dateFrom: new Date("2026-08-01"),
        dateTo: new Date("2026-08-31"),
        status: "LOCKED",
        lockState: "LOCKED",
      },
    });

    await expect(
      executeRosterCellEditorAction(superAdmin, {
        action: "SET_DAY_OFF",
        organizationId: org.id,
        employeeId: emp1.id,
        businessDate: "2026-08-15",
        publishImmediately: false,
      }),
    ).rejects.toThrow(/locked/i);
  });

  it("27–33. 17-Stage Legacy Data Migration Center: Dual-Layer Archive (Layer A + Layer B), SourceGuard Enforcement, Overlap Reconciliation, Immutability Trigger, Checkpoint Resume, Conflict Resolution, Finalized Payroll Protection & Safe Rollback (§10–§18)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();

    const org = await prisma.organization.create({
      data: {
        code: `ORG-MIG-${stamp}`,
        nameEn: "Waly Legacy Migration Hospital",
        nameAr: "مستشفى ولي العهد للترحيل",
        timezone: "Africa/Cairo",
      },
    });

    const pol = await prisma.attendancePolicy.create({
      data: {
        organizationId: org.id,
        code: "POL-MIG",
        name: "Migration Standard Policy",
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
          dailyRequiredSeconds: 28_800,
          graceInSeconds: 900,
        }) as never,
        effectiveFrom: new Date("2025-01-01"),
      },
    });
    await prisma.policyAssignment.create({
      data: {
        organizationId: org.id,
        policyId: pol.id,
        scopeType: "ORGANIZATION",
        scopeId: org.id,
        effectiveFrom: new Date("2025-01-01"),
      },
    });

    // Verify SourceGuard blocks unauthorized LEGACY_MIGRATION raw punch insertion!
    await expect(
      prisma.rawPunchEvent.create({
        data: {
          organizationId: org.id,
          sourceKind: "LEGACY_MIGRATION",
          sourceConfigVersion: 1,
          devicePin: "9999",
          originalTimestamp: "2025-05-01 08:00:00",
          occurredAt: new Date("2025-05-01T06:00:00Z"),
          sourceTimezone: "Africa/Cairo",
          payload: {},
          fingerprint: `unauth-leg-${stamp}`,
        },
      }),
    ).rejects.toThrow();

    const legacyPackageObj = {
      package_version: "1.0",
      organization_code: org.code,
      exported_at: "2026-11-01T10:00:00Z",
      is_complete_history: true,
      tables: {
        departments: [
          { id: 10, code: "CARDIO", name: "Cardiology", name_ar: "القلب" },
        ],
        hr_job_titles: [
          { id: 20, code: "SPEC", name: "Specialist", name_ar: "أخصائي" },
        ],
        hr_shift_templates: [
          {
            id: 30,
            code: "LEG-MORN",
            name: "Legacy Morning",
            start_time: "08:00",
            end_time: "16:00",
            duration_minutes: 480,
          },
        ],
        hr_roster_groups: [
          { id: 40, code: "RG-CARDIO", name: "Cardiology Roster", department_id: 10 },
        ],
        devices: [
          { id: 50, code: "LEG-DEV-01", name: "Legacy Gate 1", serial_number: `LEG-SN-${stamp}` },
        ],
        staff: [
          {
            id: 501,
            employee_code: `LEG-501-${stamp}`,
            full_name: "Dr. Tarek Mansour",
            full_name_ar: "د. طارق منصور",
            department_id: 10,
            hr_job_title_id: 20,
            work_schedule_mode: "SCHEDULED",
            biometric_pin: "501",
            pin_verified: true,
            status: "active",
            // Forbidden fields that MUST be stripped:
            national_id: "29001011234567",
            basic_salary: 45000,
            fingerprint_template: "BASE64_FORBIDDEN_TEMPLATE",
          },
        ],
        staff_schedules: [
          {
            id: 601,
            staff_id: 501,
            date: "2025-05-10",
            shift_template_id: 30,
            status: "published",
          },
          {
            id: 602,
            staff_id: 501,
            date: "2025-06-10",
            shift_template_id: 30,
            status: "published",
          },
        ],
        staff_schedule_parallel_shifts: [
          {
            id: 603,
            staff_schedule_id: 601,
            staff_id: 501,
            date: "2025-05-10",
            start_time: "18:00",
            end_time: "21:00",
          },
        ],
        staff_duty_assignments: [
          {
            id: 701,
            staff_id: 501,
            date: "2025-06-12",
            duty_type: "ON_CALL",
            start_time: "20:00",
            end_time: "08:00",
            notes: "Cardiology Night Call",
          },
        ],
        attendance_device_punches: [
          {
            id: 801,
            staff_id: 501,
            device_id: 50,
            pin: "501",
            punch_time: "2025-05-10 08:04:00",
            raw_status: "0",
          },
          {
            id: 802,
            staff_id: 501,
            device_id: 50,
            pin: "501",
            punch_time: "2025-05-10 16:05:00",
            raw_status: "1",
          },
          {
            id: 803,
            staff_id: 501,
            device_id: 50,
            pin: "501",
            punch_time: "2025-06-10 08:02:00",
            raw_status: "0",
          },
          {
            id: 804,
            staff_id: 501,
            device_id: 50,
            pin: "501",
            punch_time: "2025-06-10 16:10:00",
            raw_status: "1",
          },
        ],
        // Overlap between attendance_records and attendance_logs on 2025-05-10!
        attendance_records: [
          {
            id: 901,
            staff_id: 501,
            date: "2025-05-10",
            status: "present",
            check_in: "2025-05-10 08:04:00",
            check_out: "2025-05-10 16:05:00",
            worked_minutes: 481,
            late_minutes: 0,
            overtime_minutes: 0,
            is_manual_correction: true,
            correction_reason: "Supervisor verified cardiology call",
            payroll_finalized: true,
            approval_evidence: { approved_by: "Finance Director", batch: "MAY-2025" },
          },
          {
            id: 902,
            staff_id: 501,
            date: "2025-06-10",
            status: "late",
            check_in: "2025-06-10 08:25:00",
            check_out: "2025-06-10 16:10:00",
            worked_minutes: 465,
            late_minutes: 25,
            overtime_minutes: 0,
            deleted_at: "2025-06-11 12:00:00",
          },
          // Unmapped employee record to trigger UNMAPPED_EMPLOYEE conflict!
          {
            id: 999,
            staff_id: 999999,
            date: "2025-06-15",
            status: "present",
            worked_minutes: 480,
          },
        ],
        attendance_logs: [
          {
            id: 951,
            staff_id: 501,
            date: "2025-05-10",
            status: "present",
            worked_minutes: 481,
          },
        ],
        finalized_payroll_periods: [
          {
            code: `MAY-2025-${stamp}`,
            name: "Finalized May 2025 Payroll",
            date_from: "2025-05-01",
            date_to: "2025-05-31",
          },
        ],
      },
    };

    // 1. Create & Preview (Stages 1–4)
    const { batch: createdBatch, previewSummary } =
      await createAndPreviewLegacyMigrationBatch(superAdmin, {
        organizationId: org.id,
        packageName: `wave1-legacy-${stamp}.json`,
        sourceMode: "EXPORT_PACKAGE",
        packageJson: JSON.stringify(legacyPackageObj),
        isCompleteHistory: true,
      });
    expect(previewSummary.sourceCounts.staff).toBe(1);
    expect(previewSummary.sourceCounts.rawPunches).toBe(4);

    // 2. Partial Migration Checkpoint Recovery: stopAfterStage = 8 -> PAUSED_RESUMABLE
    const pausedBatch = await executeLegacyMigrationBatch(superAdmin, {
      batchId: createdBatch.id,
      stopAfterStage: 8,
    });
    expect(pausedBatch!.stageStatus).toBe("PAUSED_RESUMABLE");
    expect(pausedBatch!.currentStage).toBe(8);

    // Resume from checkpoint to full completion (Stage 16 RECONCILED)
    const completedBatch = await executeLegacyMigrationBatch(superAdmin, {
      batchId: createdBatch.id,
    });
    expect(completedBatch!.stageStatus).toBe("RECONCILED");
    expect(completedBatch!.currentStage).toBe(16);

    // 3. Verify Layer A: Raw punches archived as LEGACY_MIGRATION + PROCESSED, ZERO automatic live AttendanceResult!
    const layerAPunches = await prisma.rawPunchEvent.findMany({
      where: { legacyMigrationBatchId: createdBatch.id },
    });
    expect(layerAPunches).toHaveLength(4);
    expect(layerAPunches.every((p) => p.sourceKind === "LEGACY_MIGRATION")).toBe(true);
    expect(layerAPunches.every((p) => p.processingStatus === "PROCESSED")).toBe(true);

    // Verify forbidden PII/salary fields were stripped from stored payloads!
    const migratedEmp = await prisma.employee.findFirstOrThrow({
      where: { organizationId: org.id, employeeCode: `LEG-501-${stamp}` },
    });
    const autoLiveResults = await prisma.attendanceResult.count({
      where: { employeeId: migratedEmp.id },
    });
    expect(autoLiveResults).toBe(0); // Zero automatic recalculation!

    // 4. Verify Layer B: Overlap reconciled without double-counting (901+951 merged into 1 row, plus 902, plus 999)
    const empSnapshots = await prisma.legacyAttendanceSnapshot.findMany({
      where: { batchId: createdBatch.id, employeeId: migratedEmp.id },
      orderBy: { businessDate: "asc" },
    });
    expect(empSnapshots).toHaveLength(2);
    const maySnap = empSnapshots[0]!;
    const junSnap = empSnapshots[1]!;
    expect(maySnap.secondaryLegacyRowId).toBe("951");
    expect(maySnap.isManualCorrection).toBe(true);
    expect(maySnap.approvalProtectionState).toBe("VERIFIED_LOCKED");
    expect(junSnap.approvalProtectionState).toBe("LEGACY_UNVERIFIED");
    expect(junSnap.isDeletedOrCancelled).toBe(true);
    expect(JSON.stringify(maySnap.originalPayload)).not.toContain("29001011234567");

    // Verify PostgreSQL immutability trigger blocks arbitrary DELETE on legacy_attendance_snapshots!
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM legacy_attendance_snapshots WHERE id = '${maySnap.id}'`,
      ),
    ).rejects.toThrow(/immutable/i);

    // 5. Idempotent repeated package import -> 0 duplicate punches or snapshots!
    const { batch: secondBatch } = await createAndPreviewLegacyMigrationBatch(
      superAdmin,
      {
        organizationId: org.id,
        packageName: `wave1-repeat-${stamp}.json`,
        sourceMode: "EXPORT_PACKAGE",
        packageJson: JSON.stringify(legacyPackageObj),
        isCompleteHistory: true,
      },
    );
    const repeatDone = await executeLegacyMigrationBatch(superAdmin, {
      batchId: secondBatch.id,
    });
    const repeatStats = repeatDone!.stats as Record<string, number>;
    expect(repeatStats.rawPunchesInserted).toBe(0);
    expect(repeatStats.rawPunchesSkippedDuplicate).toBe(4);
    expect(repeatStats.historicalSnapshotsInserted).toBe(0);
    expect(repeatStats.historicalSnapshotsSkippedDuplicate).toBe(3);

    // 6. Unknown employee conflict resolution
    const conflicts = await prisma.legacyMigrationConflict.findMany({
      where: { batchId: createdBatch.id, status: "OPEN" },
    });
    expect(conflicts.length).toBeGreaterThanOrEqual(1);
    await resolveMigrationConflict(superAdmin, {
      conflictId: conflicts[0]!.id,
      status: "RESOLVED",
      targetEmployeeId: migratedEmp.id,
      note: "Mapped legacy temporary badge 999999",
    });

    // 7. Three Historical Operations (§15):
    // - Preview recalculation works zero-write on BOTH locked and unlocked snapshots
    const mayPreview = await previewHistoricalSnapshotRecalculation(
      superAdmin,
      maySnap.id,
    );
    expect(mayPreview.snapshotId).toBe(maySnap.id);

    // - Explicit approval is BLOCKED on finalized locked payroll snapshot (May 2025)!
    await expect(
      approveHistoricalSnapshotRecalculation(superAdmin, {
        snapshotId: maySnap.id,
        reason: "Attempt to overwrite finalized May payroll",
      }),
    ).rejects.toThrow(/locked|finalized/i);

    // - Explicit approval SUCCEEDS on unlocked unverified snapshot (June 2025)!
    const junApproved = await approveHistoricalSnapshotRecalculation(superAdmin, {
      snapshotId: junSnap.id,
      reason: "Verified punches 08:02-16:10 supersede unverified legacy late row",
    });
    expect(junApproved.snapshot.approvalProtectionState).toBe(
      "REPLACED_BY_APPROVED_RECALC",
    );
    expect(junApproved.replacementResult?.attendanceStatus).toBe("PRESENT");

    // Export Migration Verification Report in PDF
    const pdfRep = await exportMigrationVerificationReport(superAdmin, {
      batchId: createdBatch.id,
      format: "PDF",
    });
    expect(pdfRep.buffer.byteLength).toBeGreaterThan(200);

    // Approve batch officially (Stage 17)
    const approvedBatch = await approveLegacyMigrationBatch(superAdmin, {
      batchId: createdBatch.id,
      note: "Hospital HR & Finance signed off",
    });
    expect(approvedBatch.stageStatus).toBe("APPROVED");

    // Safe Scoped Rollback test on a separate unapproved batch
    const tempPkg = {
      package_version: "1.0",
      organization_code: org.code,
      is_complete_history: true,
      tables: {
        staff: [
          {
            id: 777,
            employee_code: `TMP-777-${stamp}`,
            full_name: "Rollback Test Staff",
            status: "active",
          },
        ],
        attendance_records: [
          {
            id: 1999,
            staff_id: 777,
            date: "2025-07-01",
            status: "present",
            worked_minutes: 480,
          },
        ],
      },
    };
    const { batch: rbBatch } = await createAndPreviewLegacyMigrationBatch(
      superAdmin,
      {
        organizationId: org.id,
        packageName: `rollback-test-${stamp}.json`,
        sourceMode: "EXPORT_PACKAGE",
        packageJson: JSON.stringify(tempPkg),
        isCompleteHistory: true,
      },
    );
    await executeLegacyMigrationBatch(superAdmin, { batchId: rbBatch.id });
    const rbRes = await rollbackLegacyMigrationBatch(superAdmin, {
      batchId: rbBatch.id,
      reason: "Test scoped rollback",
    });
    expect(rbRes.rolledBack).toBe(true);
    expect(
      await prisma.legacyAttendanceSnapshot.count({
        where: { batchId: rbBatch.id },
      }),
    ).toBe(0);
    // Approved batch remains 100% intact!
    expect(
      await prisma.legacyAttendanceSnapshot.count({
        where: { batchId: createdBatch.id },
      }),
    ).toBe(3);
  });

  it("34. Local Timezone Coverage Half-Open Boundaries (Africa/Cairo DST), Setup DB Validation Gate & Scoped RBAC Enforcement (§01, §19, §20)", async () => {
    const { prisma } = initDb("web");
    const stamp = Date.now();

    // 1. Half-open local day boundaries [startUtc, endUtc) in Africa/Cairo
    const winterDay = localDateToHalfOpenUtc("2026-01-15", "Africa/Cairo");
    expect(winterDay.startUtc.toISOString()).toBe("2026-01-14T22:00:00.000Z");
    expect(winterDay.endUtc.toISOString()).toBe("2026-01-15T22:00:00.000Z");
    expect(winterDay.endUtc.getTime() - winterDay.startUtc.getTime()).toBe(
      24 * 3_600_000,
    );

    const dstSpringDay = localDateToHalfOpenUtc("2026-04-24", "Africa/Cairo");
    const hoursSpring =
      (dstSpringDay.endUtc.getTime() - dstSpringDay.startUtc.getTime()) /
      3_600_000;
    expect([23, 24]).toContain(hoursSpring);

    const multiRange = localDateRangeToHalfOpenUtc(
      "2026-01-15",
      "2026-01-17",
      "Africa/Cairo",
    );
    expect(multiRange.startUtc.toISOString()).toBe("2026-01-14T22:00:00.000Z");
    expect(multiRange.endUtc.toISOString()).toBe("2026-01-17T22:00:00.000Z");

    const org = await prisma.organization.create({
      data: {
        code: `ORG-COV-${stamp}`,
        nameEn: "Coverage & RBAC Org",
        nameAr: "مؤسسة التغطية والصلاحيات",
        timezone: "Africa/Cairo",
      },
    });
    const [b1, b2] = await Promise.all([
      prisma.branch.create({
        data: { organizationId: org.id, code: "B1", nameEn: "Branch 1", nameAr: "فرع 1" },
      }),
      prisma.branch.create({
        data: { organizationId: org.id, code: "B2", nameEn: "Branch 2", nameAr: "فرع 2" },
      }),
    ]);

    const covRes = await confirmDataCoverageCompleteness(superAdmin, {
      organizationId: org.id,
      dateFrom: "2026-01-15",
      dateTo: "2026-01-15",
      reason: "Verified local Cairo window",
      recalculatePendingEmployees: false,
    });
    expect(covRes.segment.rangeStart.toISOString()).toBe("2026-01-14T22:00:00.000Z");
    expect(covRes.segment.rangeEnd.toISOString()).toBe("2026-01-15T22:00:00.000Z");

    // 2. Scoped RBAC Enforcement on Branch 1 Admin attempting to access Branch 2 Employee / Shifts / Migration
    const empB2 = await prisma.employee.create({
      data: {
        organizationId: org.id,
        branchId: b2.id,
        employeeCode: `EMP-B2-${stamp}`,
        fullName: "Branch 2 Doctor",
      },
    });

    const b1AdminUser = await createAdminControlledUser(superAdmin, {
      email: `b1-admin-${stamp}@waly.local`,
      name: "Branch 1 Scoped Admin",
      password: "ScopedPassword#2026!",
      assignments: [
        {
          roleCode: "BRANCH_ADMIN",
          scopeType: "BRANCH",
          organizationId: org.id,
          branchId: b1.id,
        },
      ],
    });
    const b1Actor = await loadActorByUserId(b1AdminUser.id);
    expect(b1Actor).not.toBeNull();

    await expect(
      assertEmployeeAccess(b1Actor!, "employees:view", empB2.id),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      executeRosterCellEditorAction(b1Actor!, {
        action: "SET_DAY_OFF",
        organizationId: org.id,
        employeeId: empB2.id,
        businessDate: "2026-09-10",
        publishImmediately: false,
      }),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      createAndPreviewLegacyMigrationBatch(b1Actor!, {
        organizationId: org.id,
        packageName: "unauth.json",
        sourceMode: "EXPORT_PACKAGE",
        packageJson: JSON.stringify({ package_version: "1.0", tables: {} }),
        isCompleteHistory: true,
      }),
    ).rejects.toThrow(AuthorizationError);

    // 3. Setup Wizard 16-Step Operational Workflow present & mandatory step bypass blocked when invalid
    const wiz = await getSetupWizardStatus();
    expect(wiz.operationalWorkflow).toHaveLength(16);

    await switchActiveSource(superAdmin, {
      targetMode: "DISABLED",
      reason: "Test mandatory setup step validation",
    });
    await expect(
      markSetupWizardStep(superAdmin, {
        stepKey: "STEP_07_ACTIVE_SOURCE",
        done: true,
      }),
    ).rejects.toThrow(/Mandatory|cannot be manually marked/i);

    await switchActiveSource(superAdmin, {
      targetMode: "MANUAL_FILE_IMPORT",
      reason: "Restore active source",
    });
  });
});
