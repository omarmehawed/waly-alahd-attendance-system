import ExcelJS from "exceljs";
import Papa from "papaparse";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { processEmployeeAttendanceWindow } from "@/modules/attendance-engine/processor.service";
import { recordAudit } from "@/modules/audit/service";
import { HR_LOCKED_FIELDS } from "@/modules/employees/service";
import { computeEventFingerprint } from "@/modules/raw-events/ingestion.service";
import { sha256Hex } from "@/security/crypto";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION, type AttendanceStatusType } from "@/shared/contracts/attendance";
import {
  addDaysYmd,
  localDateAndHhMmToUtc,
  parseSourceTimestamp,
} from "@/shared/time/timezone";

// =============================================================================
// §§10–18 Legacy Data Migration Center, Dual-Layer Archive & Reconciliation
// =============================================================================

export const LEGACY_MIGRATION_STAGES = [
  { stage: 1, key: "SELECT_SOURCE", titleEn: "1. Select Package or API", titleAr: "1. اختيار حزمة التصدير أو الواجهة" },
  { stage: 2, key: "SELECT_RANGE", titleEn: "2. Select Date Scope", titleAr: "2. تحديد النطاق الزمني أو السجل الكامل" },
  { stage: 3, key: "VALIDATE_MANIFEST", titleEn: "3. Validate Version & Checksum", titleAr: "3. التحقق من الإصدار وبصمة الحزمة" },
  { stage: 4, key: "PREVIEW_DATA", titleEn: "4. Preview Available Data", titleAr: "4. معاينة البيانات المتاحة" },
  { stage: 5, key: "MAP_ORG_DEPTS", titleEn: "5. Map Organization & Departments", titleAr: "5. مطابقة المؤسسة والأقسام" },
  { stage: 6, key: "MAP_EMPLOYEES", titleEn: "6. Map Employees & Job Titles", titleAr: "6. مطابقة الموظفين والمسميات الوظيفية" },
  { stage: 7, key: "MAP_DEVICES_PINS", titleEn: "7. Map Devices & Candidate PINs", titleAr: "7. مطابقة الأجهزة وأرقام البصمة المرشحة" },
  { stage: 8, key: "MAP_WORK_MODES", titleEn: "8. Map Policies & Work Modes", titleAr: "8. مطابقة السياسات وأنماط الدوام" },
  { stage: 9, key: "IMPORT_TEMPLATES_GROUPS", titleEn: "9. Import Shift Templates & Roster Groups", titleAr: "9. استيراد قوالب الورديات ومجموعات الجداول" },
  { stage: 10, key: "IMPORT_SCHEDULES", titleEn: "10. Import Schedules & Parallel Shifts", titleAr: "10. استيراد الجداول والمناوبات المتوازية" },
  { stage: 11, key: "IMPORT_LEAVES_SETTINGS", titleEn: "11. Import Leaves & Historical Settings", titleAr: "11. استيراد الإجازات والإعدادات التاريخية" },
  { stage: 12, key: "IMPORT_RAW_PUNCHES", titleEn: "12. Layer A: Raw Biometric Punches", titleAr: "12. الطبقة (أ): حركات البصمة الخام الأصلية" },
  { stage: 13, key: "IMPORT_HISTORICAL_RESULTS", titleEn: "13. Layer B: Historical Attendance Archive", titleAr: "13. الطبقة (ب): أرشيف نتائج الحضور والتسويات" },
  { stage: 14, key: "RECONCILE_RECORDS", titleEn: "14. Source vs Destination Reconciliation", titleAr: "14. المطابقة الشاملة بين المصدر والوجهة" },
  { stage: 15, key: "REVIEW_CONFLICTS", titleEn: "15. Review Conflicts & Unmapped Items", titleAr: "15. مراجعة التعارضات والعناصر غير المربوطة" },
  { stage: 16, key: "VERIFICATION_REPORT", titleEn: "16. Migration Verification Report", titleAr: "16. تقرير التحقق النهائي من الترحيل" },
  { stage: 17, key: "APPROVE_MIGRATION", titleEn: "17. Final Migration Approval", titleAr: "17. الاعتماد النهائي للترحيل" },
] as const;

const FORBIDDEN_LEGACY_KEYS = new Set([
  "national_id",
  "ssn",
  "salary",
  "basic_salary",
  "net_salary",
  "iban",
  "bank_account",
  "patient_id",
  "patient_name",
  "medical_record",
  "clinical_appointment_id",
  "fingerprint_template",
  "face_template",
]);

function stripForbiddenLegacyFields<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!FORBIDDEN_LEGACY_KEYS.has(k.toLowerCase())) {
      out[k] = v;
    }
  }
  return out;
}

export interface LegacyPackageTables {
  departments?: Array<Record<string, unknown>>;
  hr_job_titles?: Array<Record<string, unknown>>;
  hr_roster_groups?: Array<Record<string, unknown>>;
  hr_shift_templates?: Array<Record<string, unknown>>;
  devices?: Array<Record<string, unknown>>;
  staff?: Array<Record<string, unknown>>;
  staff_schedules?: Array<Record<string, unknown>>;
  staff_schedule_parallel_shifts?: Array<Record<string, unknown>>;
  staff_duty_assignments?: Array<Record<string, unknown>>;
  leaves?: Array<Record<string, unknown>>;
  attendance_settings?: Record<string, unknown>;
  finalized_payroll_periods?: Array<Record<string, unknown>>;
  attendance_device_punches?: Array<Record<string, unknown>>;
  attendance_records?: Array<Record<string, unknown>>;
  attendance_logs?: Array<Record<string, unknown>>;
}

export interface LegacyExportPackage {
  package_version: string;
  organization_code?: string;
  exported_at?: string;
  period_from?: string;
  period_to?: string;
  is_complete_history?: boolean;
  checksum_sha256?: string;
  tables: LegacyPackageTables;
}

export const CreateMigrationBatchSchema = z.object({
  organizationId: z.string().uuid(),
  packageName: z.string().min(1).max(200),
  sourceMode: z.enum(["EXPORT_PACKAGE", "EXTERNAL_API"]).default("EXPORT_PACKAGE"),
  packageJson: z.string().min(2),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  isCompleteHistory: z.boolean().default(true),
  mappingConfig: z.record(z.string(), z.unknown()).optional(),
});

function mapLegacyStatus(raw: string): AttendanceStatusType | null {
  const s = raw.trim().toUpperCase();
  if (s === "PRESENT" || s === "ATTENDED" || s === "ON_TIME") return "PRESENT";
  if (s === "LATE") return "LATE";
  if (s === "EARLY" || s === "EARLY_LEAVE" || s === "EARLY_DEPARTURE") return "EARLY_DEPARTURE";
  if (s === "LATE_AND_EARLY") return "LATE_AND_EARLY";
  if (s === "ABSENT" || s === "NO_SHOW") return "ABSENT";
  if (s === "HALF_DAY") return "HALF_DAY";
  if (s === "LEAVE" || s === "ON_LEAVE" || s === "VACATION") return "ON_LEAVE";
  if (s === "HOLIDAY") return "HOLIDAY";
  if (s === "WEEKEND") return "WEEKEND";
  if (s === "OFF" || s === "DAY_OFF" || s === "OFF_DAY") return "OFF_DAY";
  if (s === "INCOMPLETE" || s === "MISSING_PUNCH") return "INCOMPLETE";
  return null;
}

function mapLegacyWorkMode(
  row: Record<string, unknown>,
): "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN" {
  const raw = String(
    row.work_schedule_mode ?? row.schedule_type ?? row.shift_system ?? "",
  )
    .trim()
    .toUpperCase();
  if (raw.includes("OPEN")) return "OPEN";
  if (raw.includes("FLEX")) return "FLEXIBLE";
  return "SCHEDULED_ROSTER";
}

function inSelectedRange(
  ymd: string | null | undefined,
  fromYmd: string | null,
  toYmd: string | null,
  isComplete: boolean,
): boolean {
  if (isComplete || (!fromYmd && !toYmd)) return true;
  if (!ymd) return true;
  const d = ymd.slice(0, 10);
  if (fromYmd && d < fromYmd) return false;
  if (toYmd && d > toYmd) return false;
  return true;
}

/**
 * Stages 1–4: Upload/Select Package, Validate Version & Checksum, and Build Full Preview
 */
export async function createAndPreviewLegacyMigrationBatch(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateMigrationBatchSchema>,
) {
  assertPermission(actor, "migration:execute", {
    organizationId: input.organizationId,
  });

  let parsed: LegacyExportPackage;
  try {
    parsed = JSON.parse(input.packageJson) as LegacyExportPackage;
  } catch {
    throw new AppError(
      "INVALID_MIGRATION_JSON",
      "Migration export package is not valid JSON",
      422,
    );
  }

  if (!parsed || typeof parsed !== "object" || !parsed.tables) {
    throw new AppError(
      "INVALID_PACKAGE_SCHEMA",
      "Migration package must contain `package_version` and `tables` object",
      422,
    );
  }

  const version = String(parsed.package_version ?? "1.0");
  if (!["1.0", "1.1"].includes(version)) {
    throw new AppError(
      "UNSUPPORTED_PACKAGE_VERSION",
      `Unsupported legacy package version '${version}' (expected 1.0 or 1.1)`,
      422,
    );
  }

  const computedTablesHash = sha256Hex(JSON.stringify(parsed.tables));
  if (
    parsed.checksum_sha256 &&
    parsed.checksum_sha256 !== computedTablesHash &&
    parsed.checksum_sha256 !== sha256Hex(input.packageJson)
  ) {
    throw new AppError(
      "PACKAGE_CHECKSUM_MISMATCH",
      "Package SHA-256 checksum validation failed",
      422,
    );
  }

  const packageChecksum = sha256Hex(input.packageJson);
  const env = getEnv();
  const migDir = path.resolve(env.STORAGE_DIR, "migrations");
  await mkdir(migDir, { recursive: true });
  const storagePath = path.join(
    migDir,
    `${Date.now()}-${packageChecksum.slice(0, 12)}-${path.basename(input.packageName)}`,
  );
  await writeFile(storagePath, input.packageJson, "utf8");

  const t = parsed.tables;
  const fromYmd = input.dateFrom ?? parsed.period_from ?? null;
  const toYmd = input.dateTo ?? parsed.period_to ?? null;
  const isComplete = input.isCompleteHistory && !input.dateFrom && !input.dateTo;

  const filteredPunches = (t.attendance_device_punches ?? []).filter((p) =>
    inSelectedRange(
      String(p.punch_time ?? p.timestamp ?? ""),
      fromYmd,
      toYmd,
      isComplete,
    ),
  );
  const filteredRecords = (t.attendance_records ?? []).filter((r) =>
    inSelectedRange(String(r.date ?? ""), fromYmd, toYmd, isComplete),
  );
  const filteredLogs = (t.attendance_logs ?? []).filter((l) =>
    inSelectedRange(String(l.date ?? ""), fromYmd, toYmd, isComplete),
  );
  const filteredSchedules = (t.staff_schedules ?? []).filter((s) =>
    inSelectedRange(String(s.date ?? ""), fromYmd, toYmd, isComplete),
  );

  const previewSummary = {
    packageVersion: version,
    checksumValid: true,
    packageChecksum,
    periodFrom: fromYmd,
    periodTo: toYmd,
    isCompleteHistory: isComplete,
    sourceCounts: {
      departments: (t.departments ?? []).length,
      jobTitles: (t.hr_job_titles ?? []).length,
      rosterGroups: (t.hr_roster_groups ?? []).length,
      shiftTemplates: (t.hr_shift_templates ?? []).length,
      devices: (t.devices ?? []).length,
      staff: (t.staff ?? []).length,
      schedules: filteredSchedules.length,
      parallelShifts: (t.staff_schedule_parallel_shifts ?? []).length,
      dutyAssignments: (t.staff_duty_assignments ?? []).length,
      leaves: (t.leaves ?? []).length,
      finalizedPayrollPeriods: (t.finalized_payroll_periods ?? []).length,
      rawPunches: filteredPunches.length,
      attendanceRecords: filteredRecords.length,
      attendanceLogs: filteredLogs.length,
    },
  };

  const prisma = getPrisma();
  const batch = await prisma.legacyMigrationBatch.create({
    data: {
      organizationId: input.organizationId,
      packageName: input.packageName,
      packageVersion: version,
      packageChecksum,
      sourceMode: input.sourceMode,
      storagePath,
      dateFrom: fromYmd ? new Date(`${fromYmd}T00:00:00.000Z`) : null,
      dateTo: toYmd ? new Date(`${toYmd}T00:00:00.000Z`) : null,
      isCompleteHistory: isComplete,
      currentStage: 4,
      stageStatus: "PREVIEWED",
      status: "QUEUED",
      manifest: {
        exportedAt: parsed.exported_at ?? null,
        organizationCode: parsed.organization_code ?? null,
        tablesHash: computedTablesHash,
      } as Prisma.InputJsonValue,
      previewSummary: previewSummary as Prisma.InputJsonValue,
      mappingConfig: (input.mappingConfig ?? {}) as Prisma.InputJsonValue,
      checkpoint: { lastCompletedStage: 4 } as Prisma.InputJsonValue,
      createdBy: actor.userId,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "legacy_migration.preview",
    entityType: "LegacyMigrationBatch",
    entityId: batch.id,
    after: previewSummary,
  });

  return { batch, previewSummary };
}

async function loadBatchPackage(storagePath: string | null): Promise<LegacyExportPackage> {
  if (!storagePath) {
    throw new AppError("STORAGE_MISSING", "Migration package file path missing", 404);
  }
  const raw = await readFile(storagePath, "utf8");
  return JSON.parse(raw) as LegacyExportPackage;
}

async function recordMigrationItemIdempotent(
  tx: Prisma.TransactionClient,
  params: {
    batchId: string;
    organizationId: string;
    stage: number;
    legacyTable: string;
    legacyId: string;
    entityKind: string;
    targetId: string | null;
    status: string;
    wasCreated: boolean;
    reason?: string | null;
    payloadHash: string;
  },
) {
  await tx.legacyMigrationItem.upsert({
    where: {
      batchId_legacyTable_legacyId: {
        batchId: params.batchId,
        legacyTable: params.legacyTable,
        legacyId: params.legacyId,
      },
    },
    update: {
      targetId: params.targetId,
      status: params.status,
      reason: params.reason ?? null,
    },
    create: {
      batchId: params.batchId,
      organizationId: params.organizationId,
      stage: params.stage,
      legacyTable: params.legacyTable,
      legacyId: params.legacyId,
      entityKind: params.entityKind,
      targetId: params.targetId,
      status: params.status,
      wasCreated: params.wasCreated,
      reason: params.reason ?? null,
      payloadHash: params.payloadHash,
    },
  });

  if (params.targetId && (params.status === "CREATED" || params.status === "MAPPED_EXISTING")) {
    await tx.legacyEntityMapping.upsert({
      where: {
        organizationId_legacyTable_legacyId: {
          organizationId: params.organizationId,
          legacyTable: params.legacyTable,
          legacyId: params.legacyId,
        },
      },
      update: { targetId: params.targetId },
      create: {
        organizationId: params.organizationId,
        batchId: params.batchId,
        legacyTable: params.legacyTable,
        legacyId: params.legacyId,
        targetEntity: params.entityKind,
        targetId: params.targetId,
      },
    });
  }
}

/**
 * Executes Stages 5..16 (or a bounded sub-range `stopAfterStage` for resumable
 * checkpointing & partial recovery testing!). Completely idempotent on retry!
 */
export async function executeLegacyMigrationBatch(
  actor: AuthenticatedActor,
  params: {
    batchId: string;
    stopAfterStage?: number; // default 16 (leaves Stage 17 explicit approval to admin!)
    mappingOverrides?: Record<string, unknown>;
  },
) {
  const prisma = getPrisma();
  const batch = await prisma.legacyMigrationBatch.findUnique({
    where: { id: params.batchId },
  });
  if (!batch) throw new AppError("NOT_FOUND", "Migration batch not found", 404);
  if (batch.stageStatus === "ROLLED_BACK") {
    throw new AppError("BATCH_ROLLED_BACK", "Cannot execute a rolled-back batch", 409);
  }

  assertPermission(actor, "migration:execute", {
    organizationId: batch.organizationId,
  });

  const pkg = await loadBatchPackage(batch.storagePath);
  const t = pkg.tables;
  const orgId = batch.organizationId;
  const org = await prisma.organization.findUnique({ where: { id: orgId } });
  if (!org) throw new AppError("ORG_NOT_FOUND", "Organization not found", 404);
  const tz = org.timezone || "Africa/Cairo";

  const fromYmd = batch.dateFrom ? batch.dateFrom.toISOString().slice(0, 10) : null;
  const toYmd = batch.dateTo ? batch.dateTo.toISOString().slice(0, 10) : null;
  const isComplete = batch.isCompleteHistory;
  const stopStage = Math.min(16, Math.max(5, params.stopAfterStage ?? 16));

  const cp = ((batch.checkpoint ?? {}) as { lastCompletedStage?: number }) ?? {};
  const resumeFromStage = Math.max(5, (cp.lastCompletedStage ?? 4) + 1);

  await prisma.legacyMigrationBatch.update({
    where: { id: batch.id },
    data: {
      status: "RUNNING",
      stageStatus: "RUNNING",
      ...(params.mappingOverrides
        ? {
            mappingConfig: {
              ...((batch.mappingConfig as Record<string, unknown>) ?? {}),
              ...params.mappingOverrides,
            } as Prisma.InputJsonValue,
          }
        : {}),
    },
  });

  const prevStats = (batch.stats as Record<string, number> | null) ?? {};
  const stats = {
    departmentsImported: Number(prevStats.departmentsImported ?? 0),
    jobTitlesImported: Number(prevStats.jobTitlesImported ?? 0),
    employeesCreated: Number(prevStats.employeesCreated ?? 0),
    employeesMappedExisting: Number(prevStats.employeesMappedExisting ?? 0),
    devicesMapped: Number(prevStats.devicesMapped ?? 0),
    candidatePinsFlagged: Number(prevStats.candidatePinsFlagged ?? 0),
    verifiedPinMappingsCreated: Number(prevStats.verifiedPinMappingsCreated ?? 0),
    rosterGroupsImported: Number(prevStats.rosterGroupsImported ?? 0),
    shiftTemplatesImported: Number(prevStats.shiftTemplatesImported ?? 0),
    schedulesImported: Number(prevStats.schedulesImported ?? 0),
    parallelShiftsImported: Number(prevStats.parallelShiftsImported ?? 0),
    leavesImported: Number(prevStats.leavesImported ?? 0),
    rawPunchesInserted: Number(prevStats.rawPunchesInserted ?? 0),
    rawPunchesSkippedDuplicate: Number(prevStats.rawPunchesSkippedDuplicate ?? 0),
    crossSourceDuplicatesDetected: Number(prevStats.crossSourceDuplicatesDetected ?? 0),
    historicalSnapshotsInserted: Number(prevStats.historicalSnapshotsInserted ?? 0),
    historicalSnapshotsSkippedDuplicate: Number(prevStats.historicalSnapshotsSkippedDuplicate ?? 0),
    manualCorrectionsPreserved: Number(prevStats.manualCorrectionsPreserved ?? 0),
    deletedHistoricalPreserved: Number(prevStats.deletedHistoricalPreserved ?? 0),
    finalizedPayrollPeriodsLocked: Number(prevStats.finalizedPayrollPeriodsLocked ?? 0),
    unmappedRecordsCount: Number(prevStats.unmappedRecordsCount ?? 0),
    rejectedRecordsCount: Number(prevStats.rejectedRecordsCount ?? 0),
  };

  const saveStageCheckpoint = async (completedStage: number) => {
    await prisma.legacyMigrationBatch.update({
      where: { id: batch.id },
      data: {
        currentStage: completedStage,
        checkpoint: { lastCompletedStage: completedStage } as Prisma.InputJsonValue,
        stats: stats as Prisma.InputJsonValue,
      },
    });
  };

  // Helper to look up mapped entity IDs
  const resolveMappedTargetId = async (legacyTable: string, legacyId: string) => {
    const m = await prisma.legacyEntityMapping.findUnique({
      where: {
        organizationId_legacyTable_legacyId: {
          organizationId: orgId,
          legacyTable,
          legacyId,
        },
      },
    });
    return m?.targetId ?? null;
  };

  // ---------------------------------------------------------------------------
  // STAGE 5: Organization & Departments (`departments`)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 5 && stopStage >= 5) {
    for (const rawDep of t.departments ?? []) {
      const d = stripForbiddenLegacyFields(rawDep);
      const legId = String(d.id ?? d.department_id ?? "").trim();
      if (!legId) continue;
      const code = String(d.code ?? `LEG-DEP-${legId}`).trim().toUpperCase();
      const existing = await prisma.department.findFirst({
        where: {
          organizationId: orgId,
          OR: [{ externalId: legId }, { code }],
        },
      });
      const dept = existing
        ? await prisma.department.update({
            where: { id: existing.id },
            data: { externalId: existing.externalId ?? legId },
          })
        : await prisma.department.create({
            data: {
              organizationId: orgId,
              code,
              nameEn: String(d.name_en ?? d.name ?? code),
              nameAr: String(d.name_ar ?? d.name ?? code),
              externalId: legId,
              hrOwned: true,
            },
          });
      if (!existing) stats.departmentsImported += 1;

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 5,
        legacyTable: "departments",
        legacyId: legId,
        entityKind: "Department",
        targetId: dept.id,
        status: existing ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existing,
        payloadHash: sha256Hex(JSON.stringify(d)),
      });
    }

    // Also import `hr_job_titles` before Staff
    for (const rawJt of t.hr_job_titles ?? []) {
      const jt = stripForbiddenLegacyFields(rawJt);
      const legId = String(jt.id ?? jt.hr_job_title_id ?? "").trim();
      if (!legId) continue;
      const code = String(jt.code ?? `LEG-JT-${legId}`).trim().toUpperCase();
      const existing = await prisma.jobTitle.findFirst({
        where: {
          organizationId: orgId,
          OR: [{ externalId: legId }, { code }],
        },
      });
      const saved = existing
        ? existing
        : await prisma.jobTitle.create({
            data: {
              organizationId: orgId,
              code,
              nameEn: String(jt.name_en ?? jt.name ?? code),
              nameAr: String(jt.name_ar ?? jt.name ?? code),
              externalId: legId,
              hrOwned: true,
            },
          });
      if (!existing) stats.jobTitlesImported += 1;
      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 5,
        legacyTable: "hr_job_titles",
        legacyId: legId,
        entityKind: "JobTitle",
        targetId: saved.id,
        status: existing ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existing,
        payloadHash: sha256Hex(JSON.stringify(jt)),
      });
    }

    await saveStageCheckpoint(5);
  }

  // ---------------------------------------------------------------------------
  // STAGE 6 & STAGE 9 PRE-REQUISITE: Roster Groups (`hr_roster_groups`) + Staff (`staff`)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 6 && stopStage >= 6) {
    // Ensure roster groups exist first so staff.roster_group_id links cleanly
    for (const rawRg of t.hr_roster_groups ?? []) {
      const rg = stripForbiddenLegacyFields(rawRg);
      const legId = String(rg.id ?? "").trim();
      if (!legId) continue;
      const code = String(rg.code ?? `LEG-RG-${legId}`).trim().toUpperCase();
      const depTarget = rg.department_id
        ? await resolveMappedTargetId("departments", String(rg.department_id))
        : null;
      const existing = await prisma.rosterGroup.findFirst({
        where: {
          organizationId: orgId,
          OR: [{ externalId: legId }, { code }],
        },
      });
      const saved = existing
        ? existing
        : await prisma.rosterGroup.create({
            data: {
              organizationId: orgId,
              code,
              nameEn: String(rg.name_en ?? rg.name ?? code),
              nameAr: String(rg.name_ar ?? rg.name ?? code),
              departmentId: depTarget,
              color: String(rg.color ?? "#0f766e"),
              externalId: legId,
            },
          });
      if (!existing) stats.rosterGroupsImported += 1;
      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 6,
        legacyTable: "hr_roster_groups",
        legacyId: legId,
        entityKind: "RosterGroup",
        targetId: saved.id,
        status: existing ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existing,
        payloadHash: sha256Hex(JSON.stringify(rg)),
      });
    }

    for (const rawSt of t.staff ?? []) {
      const st = stripForbiddenLegacyFields(rawSt);
      const legId = String(st.id ?? st.hospital_staff_id ?? "").trim();
      const empCode = String(st.employee_code ?? "").trim();
      const fullName = String(st.full_name ?? "").trim();
      if (!legId || !empCode || !fullName) {
        stats.rejectedRecordsCount += 1;
        continue;
      }

      const depTarget = st.department_id
        ? await resolveMappedTargetId("departments", String(st.department_id))
        : null;
      const jtTarget = st.hr_job_title_id
        ? await resolveMappedTargetId("hr_job_titles", String(st.hr_job_title_id))
        : null;
      const rgTarget = st.roster_group_id
        ? await resolveMappedTargetId("hr_roster_groups", String(st.roster_group_id))
        : null;

      const workMode = mapLegacyWorkMode(st);
      const monthlyHours = Number(st.expected_hours_per_month ?? 0);
      const reqMonthlySec = monthlyHours > 0 ? Math.round(monthlyHours * 3600) : null;
      const effFromStr = st.schedule_effective_from
        ? String(st.schedule_effective_from).slice(0, 10)
        : st.hire_date
          ? String(st.hire_date).slice(0, 10)
          : "2025-01-01";
      const effFromDate = new Date(`${effFromStr}T00:00:00.000Z`);

      const statusRaw = String(st.status ?? "active").toLowerCase();
      const isInactive = statusRaw === "inactive" || statusRaw === "terminated";

      const existingEmp = await prisma.employee.findFirst({
        where: {
          organizationId: orgId,
          OR: [{ hospitalStaffId: legId }, { employeeCode: empCode }],
        },
      });

      const emp = existingEmp
        ? await prisma.employee.update({
            where: { id: existingEmp.id },
            data: {
              hospitalStaffId: existingEmp.hospitalStaffId ?? legId,
              departmentId: existingEmp.departmentId ?? depTarget,
              jobTitleId: existingEmp.jobTitleId ?? jtTarget,
              rosterGroupId: existingEmp.rosterGroupId ?? rgTarget,
            },
          })
        : await prisma.employee.create({
            data: {
              organizationId: orgId,
              hospitalStaffId: legId,
              employeeCode: empCode,
              fullName,
              fullNameAr: st.full_name_ar ? String(st.full_name_ar) : null,
              departmentId: depTarget,
              jobTitleId: jtTarget,
              rosterGroupId: rgTarget,
              workMode,
              scheduleEffectiveFrom: effFromDate,
              requiredMonthlySeconds: reqMonthlySec,
              hireDate: st.hire_date
                ? new Date(`${String(st.hire_date).slice(0, 10)}T00:00:00.000Z`)
                : null,
              isActive: !isInactive,
              employmentStatus: isInactive ? "TERMINATED" : "ACTIVE",
              origin: "HOSPITAL_HR",
              hrOwnedFields: [...HR_LOCKED_FIELDS],
            },
          });

      await prisma.employeeExternalIdentity.upsert({
        where: {
          system_externalId: { system: "HOSPITAL_HR", externalId: legId },
        },
        update: { employeeId: emp.id },
        create: {
          employeeId: emp.id,
          system: "HOSPITAL_HR",
          externalId: legId,
        },
      });

      if (!existingEmp) stats.employeesCreated += 1;
      else stats.employeesMappedExisting += 1;

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 6,
        legacyTable: "staff",
        legacyId: legId,
        entityKind: "Employee",
        targetId: emp.id,
        status: existingEmp ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existingEmp,
        payloadHash: sha256Hex(JSON.stringify(st)),
      });
    }
    await saveStageCheckpoint(6);
  }

  // ---------------------------------------------------------------------------
  // STAGE 7: Devices & Candidate Biometric PIN Mappings (§12)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 7 && stopStage >= 7) {
    for (const rawDev of t.devices ?? []) {
      const dv = stripForbiddenLegacyFields(rawDev);
      const legId = String(dv.id ?? dv.device_id ?? "").trim();
      if (!legId) continue;
      const code = String(dv.code ?? `LEG-DEV-${legId}`).trim().toUpperCase();
      const sn = dv.serial_number ? String(dv.serial_number).trim() : null;

      const existing = await prisma.device.findFirst({
        where: {
          organizationId: orgId,
          OR: [
            ...(sn ? [{ serialNumber: sn }] : []),
            { externalSourceId: legId },
            { code },
          ],
        },
      });
      const dev = existing
        ? existing
        : await prisma.device.create({
            data: {
              organizationId: orgId,
              code,
              name: String(dv.name ?? code),
              serialNumber: sn,
              externalSourceId: legId,
              timezone: String(dv.timezone ?? tz),
            },
          });
      if (!existing) stats.devicesMapped += 1;

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 7,
        legacyTable: "devices",
        legacyId: legId,
        entityKind: "Device",
        targetId: dev.id,
        status: existing ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existing,
        payloadHash: sha256Hex(JSON.stringify(dv)),
      });
    }

    // Evaluate legacy staff biometric_pin + biometric_device_id (§12: NEVER assume
    // identical PINs on different devices represent the same employee!)
    const pinDeviceRegistry = new Map<string, string[]>();
    for (const st of t.staff ?? []) {
      const pin = st.biometric_pin ? String(st.biometric_pin).trim() : "";
      const devLegId = st.biometric_device_id
        ? String(st.biometric_device_id).trim()
        : "";
      const legStaffId = String(st.id ?? st.hospital_staff_id ?? "").trim();
      if (!pin || !legStaffId) continue;

      if (!devLegId) {
        // Candidate PIN without verified device identity -> record conflict for review!
        stats.candidatePinsFlagged += 1;
        await prisma.legacyMigrationConflict.create({
          data: {
            organizationId: orgId,
            batchId: batch.id,
            conflictType: "CANDIDATE_PIN_AMBIGUOUS",
            severity: "MEDIUM",
            legacyTable: "staff",
            legacyRowId: legStaffId,
            details: {
              biometricPin: pin,
              reason:
                "Legacy staff record contains biometric_pin without an explicit verified biometric_device_id",
            } as Prisma.InputJsonValue,
          },
        });
        continue;
      }

      const key = `${devLegId}|${pin}`;
      const owners = pinDeviceRegistry.get(key) ?? [];
      owners.push(legStaffId);
      pinDeviceRegistry.set(key, owners);
    }

    for (const st of t.staff ?? []) {
      const pin = st.biometric_pin ? String(st.biometric_pin).trim() : "";
      const devLegId = st.biometric_device_id
        ? String(st.biometric_device_id).trim()
        : "";
      const legStaffId = String(st.id ?? st.hospital_staff_id ?? "").trim();
      if (!pin || !devLegId || !legStaffId) continue;

      const owners = pinDeviceRegistry.get(`${devLegId}|${pin}`) ?? [];
      if (owners.length > 1) {
        stats.candidatePinsFlagged += 1;
        await prisma.legacyMigrationConflict.create({
          data: {
            organizationId: orgId,
            batchId: batch.id,
            conflictType: "CANDIDATE_PIN_AMBIGUOUS",
            severity: "HIGH",
            legacyTable: "staff",
            legacyRowId: legStaffId,
            details: {
              biometricPin: pin,
              legacyDeviceId: devLegId,
              collidingStaffIds: owners,
            } as Prisma.InputJsonValue,
          },
        });
        continue;
      }

      const [empTargetId, devTargetId] = await Promise.all([
        resolveMappedTargetId("staff", legStaffId),
        resolveMappedTargetId("devices", devLegId),
      ]);
      if (!empTargetId || !devTargetId) continue;

      const scopeKey = `D:${devTargetId}`;
      const existingMap = await prisma.employeeDeviceMapping.findFirst({
        where: { scopeKey, pin, validTo: null },
      });
      if (!existingMap) {
        await prisma.employeeDeviceMapping.create({
          data: {
            organizationId: orgId,
            employeeId: empTargetId,
            scopeType: "DEVICE",
            deviceId: devTargetId,
            scopeKey,
            pin,
            validFrom: new Date("2020-01-01T00:00:00.000Z"),
            reason: `Verified legacy migration batch ${batch.id}`,
            createdBy: actor.userId,
          },
        });
        stats.verifiedPinMappingsCreated += 1;
      }
    }

    await saveStageCheckpoint(7);
  }

  // ---------------------------------------------------------------------------
  // STAGE 8: Map Policies & Legacy Working Modes (`EmployeeWorkArrangement`)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 8 && stopStage >= 8) {
    // Ensure default Flexible and Scheduled policies exist in organization
    const flexPol = await prisma.attendancePolicy.findFirst({
      where: { organizationId: orgId, attendanceType: "FLEXIBLE" },
    });
    const schedPol = await prisma.attendancePolicy.findFirst({
      where: { organizationId: orgId, attendanceType: "SHIFT_BASED" },
    });

    for (const rawSt of t.staff ?? []) {
      const legStaffId = String(rawSt.id ?? rawSt.hospital_staff_id ?? "").trim();
      const empId = await resolveMappedTargetId("staff", legStaffId);
      if (!empId) continue;

      const workMode = mapLegacyWorkMode(rawSt);
      const effFromStr = rawSt.schedule_effective_from
        ? String(rawSt.schedule_effective_from).slice(0, 10)
        : "2025-01-01";
      const effFromDate = new Date(`${effFromStr}T00:00:00.000Z`);
      const monthlyHours = Number(rawSt.expected_hours_per_month ?? 0);
      const reqMonthlySec = monthlyHours > 0 ? Math.round(monthlyHours * 3600) : null;
      const rgId = rawSt.roster_group_id
        ? await resolveMappedTargetId("hr_roster_groups", String(rawSt.roster_group_id))
        : null;

      const existingArr = await prisma.employeeWorkArrangement.findFirst({
        where: { employeeId: empId, effectiveFrom: effFromDate },
      });
      if (!existingArr) {
        await prisma.employeeWorkArrangement.create({
          data: {
            organizationId: orgId,
            employeeId: empId,
            workMode,
            policyId:
              workMode === "FLEXIBLE"
                ? flexPol?.id ?? null
                : schedPol?.id ?? null,
            rosterGroupId: rgId,
            requiredMonthlySeconds: reqMonthlySec,
            effectiveFrom: effFromDate,
            source: "LEGACY_MIGRATION",
            reason: `Migrated legacy work_schedule_mode (${String(rawSt.work_schedule_mode ?? workMode)})`,
            createdBy: actor.userId,
          },
        });
      }
    }
    await saveStageCheckpoint(8);
  }

  // ---------------------------------------------------------------------------
  // STAGE 9: Import Shift Templates (`hr_shift_templates`)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 9 && stopStage >= 9) {
    for (const rawTpl of t.hr_shift_templates ?? []) {
      const tp = stripForbiddenLegacyFields(rawTpl);
      const legId = String(tp.id ?? "").trim();
      if (!legId) continue;
      const code = String(tp.code ?? `LEG-SH-${legId}`).trim().toUpperCase();
      const startTime = String(tp.start_time ?? "08:00").slice(0, 5);
      const endTime = String(tp.end_time ?? "16:00").slice(0, 5);
      const durSec = Math.max(
        600,
        Number(tp.duration_minutes ?? 480) * 60,
      );
      const crossesMidnight = Boolean(tp.crosses_midnight);

      const existing = await prisma.shiftTemplate.findFirst({
        where: {
          organizationId: orgId,
          OR: [{ externalId: legId }, { code }],
        },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });

      let savedId = existing?.id;
      if (!existing) {
        const created = await prisma.shiftTemplate.create({
          data: {
            organizationId: orgId,
            code,
            name: String(tp.name ?? code),
            nameAr: tp.name_ar ? String(tp.name_ar) : null,
            color: String(tp.color ?? "#059669"),
            externalId: legId,
            currentVersion: 1,
            versions: {
              create: {
                version: 1,
                startTime,
                endTime,
                durationSeconds: durSec,
                crossesMidnight,
                graceInSec: Number(tp.grace_in_minutes ?? 15) * 60,
                graceOutSec: Number(tp.grace_out_minutes ?? 0) * 60,
                effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
                createdBy: actor.userId,
              },
            },
          },
        });
        savedId = created.id;
        stats.shiftTemplatesImported += 1;
      }

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 9,
        legacyTable: "hr_shift_templates",
        legacyId: legId,
        entityKind: "ShiftTemplate",
        targetId: savedId ?? null,
        status: existing ? "MAPPED_EXISTING" : "CREATED",
        wasCreated: !existing,
        payloadHash: sha256Hex(JSON.stringify(tp)),
      });
    }
    await saveStageCheckpoint(9);
  }

  // ---------------------------------------------------------------------------
  // STAGE 10: Schedules (`staff_schedules`), Duty (`staff_duty_assignments`),
  //           and Parallel Shifts (`staff_schedule_parallel_shifts`)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 10 && stopStage >= 10) {
    const allTemplates = await prisma.shiftTemplate.findMany({
      where: { organizationId: orgId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    });
    const tplById = new Map(allTemplates.map((x) => [x.id, x]));

    const importScheduleRow = async (
      legacyTable: string,
      rawRow: Record<string, unknown>,
      isParallel: boolean,
    ) => {
      const legId = String(rawRow.id ?? "").trim();
      const ymd = String(rawRow.date ?? "").slice(0, 10);
      if (!legId || !ymd || !inSelectedRange(ymd, fromYmd, toYmd, isComplete)) {
        return;
      }

      const already = await prisma.rosterAssignment.findFirst({
        where: {
          organizationId: orgId,
          legacySourceTable: legacyTable,
          legacySourceId: legId,
        },
      });
      if (already) return;

      const empId = await resolveMappedTargetId(
        "staff",
        String(rawRow.staff_id ?? ""),
      );
      if (!empId) {
        stats.unmappedRecordsCount += 1;
        await prisma.legacyMigrationConflict.create({
          data: {
            organizationId: orgId,
            batchId: batch.id,
            conflictType: "UNMAPPED_EMPLOYEE",
            severity: "MEDIUM",
            legacyTable,
            legacyRowId: legId,
            details: { staff_id: rawRow.staff_id, date: ymd } as Prisma.InputJsonValue,
          },
        });
        return;
      }

      const rawType = String(rawRow.cell_type ?? "SHIFT").toUpperCase();
      const busDateObj = new Date(`${ymd}T00:00:00.000Z`);

      if (rawType === "OFF" || rawType === "DAY_OFF") {
        const created = await prisma.rosterAssignment.create({
          data: {
            organizationId: orgId,
            employeeId: empId,
            businessDate: busDateObj,
            cellType: "DAY_OFF",
            shiftCode: "OFF",
            startAt: null,
            endAt: null,
            requiredSeconds: 0,
            status: "PUBLISHED",
            legacySourceTable: legacyTable,
            legacySourceId: legId,
            note: rawRow.notes ? String(rawRow.notes) : null,
            createdBy: actor.userId,
          },
        });
        stats.schedulesImported += 1;
        await recordMigrationItemIdempotent(prisma, {
          batchId: batch.id,
          organizationId: orgId,
          stage: 10,
          legacyTable,
          legacyId: legId,
          entityKind: "RosterAssignment",
          targetId: created.id,
          status: "CREATED",
          wasCreated: true,
          payloadHash: sha256Hex(JSON.stringify(rawRow)),
        });
        return;
      }

      if (rawType === "FLEX" || rawType === "FLEXIBLE") {
        const reqSec = Number(rawRow.required_minutes ?? 480) * 60;
        const created = await prisma.rosterAssignment.create({
          data: {
            organizationId: orgId,
            employeeId: empId,
            businessDate: busDateObj,
            cellType: "FLEXIBLE_DAY",
            shiftCode: "FLEX",
            startAt: null,
            endAt: null,
            requiredSeconds: reqSec,
            status: "PUBLISHED",
            legacySourceTable: legacyTable,
            legacySourceId: legId,
            createdBy: actor.userId,
          },
        });
        stats.schedulesImported += 1;
        await recordMigrationItemIdempotent(prisma, {
          batchId: batch.id,
          organizationId: orgId,
          stage: 10,
          legacyTable,
          legacyId: legId,
          entityKind: "RosterAssignment",
          targetId: created.id,
          status: "CREATED",
          wasCreated: true,
          payloadHash: sha256Hex(JSON.stringify(rawRow)),
        });
        return;
      }

      const tplTargetId = rawRow.shift_template_id
        ? await resolveMappedTargetId(
            "hr_shift_templates",
            String(rawRow.shift_template_id),
          )
        : null;
      const tpl = tplTargetId ? tplById.get(tplTargetId) : undefined;
      const ver = tpl?.versions[0];

      const startLocal = String(
        rawRow.custom_start ?? rawRow.start_time ?? ver?.startTime ?? "08:00",
      ).slice(0, 5);
      const endLocal = String(
        rawRow.custom_end ?? rawRow.end_time ?? ver?.endTime ?? "16:00",
      ).slice(0, 5);
      const durSec = rawRow.required_minutes
        ? Number(rawRow.required_minutes) * 60
        : ver?.durationSeconds ?? 28_800;

      const startAt = localDateAndHhMmToUtc(ymd, startLocal, tz);
      const crosses = ver?.crossesMidnight ?? endLocal <= startLocal;
      const endYmd = crosses ? addDaysYmd(ymd, 1) : ymd;
      let endAt = localDateAndHhMmToUtc(endYmd, endLocal, tz);
      if (endAt.getTime() <= startAt.getTime()) {
        endAt = new Date(startAt.getTime() + durSec * 1000);
      }

      const created = await prisma.rosterAssignment.create({
        data: {
          organizationId: orgId,
          employeeId: empId,
          businessDate: busDateObj,
          cellType: "SCHEDULED_SHIFT",
          shiftTemplateVersionId: ver?.id ?? null,
          shiftCode: tpl?.code ?? String(rawRow.kind ?? "LEGACY"),
          startAt,
          endAt,
          customStartLocal: rawRow.custom_start ? startLocal : null,
          customEndLocal: rawRow.custom_end ? endLocal : null,
          isCustomHours: Boolean(rawRow.custom_start),
          requiredSeconds: durSec,
          kind: String(rawRow.kind ?? "REGULAR"),
          isParallel,
          overlapAuthorized: isParallel,
          status:
            String(rawRow.status ?? "PUBLISHED").toUpperCase() === "DRAFT"
              ? "DRAFT"
              : "PUBLISHED",
          legacySourceTable: legacyTable,
          legacySourceId: legId,
          note: rawRow.notes ? String(rawRow.notes) : null,
          createdBy: actor.userId,
        },
      });
      if (isParallel) stats.parallelShiftsImported += 1;
      else stats.schedulesImported += 1;

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 10,
        legacyTable,
        legacyId: legId,
        entityKind: "RosterAssignment",
        targetId: created.id,
        status: "CREATED",
        wasCreated: true,
        payloadHash: sha256Hex(JSON.stringify(rawRow)),
      });
    };

    for (const s of t.staff_schedules ?? []) {
      await importScheduleRow("staff_schedules", stripForbiddenLegacyFields(s), false);
    }
    for (const d of t.staff_duty_assignments ?? []) {
      await importScheduleRow("staff_duty_assignments", stripForbiddenLegacyFields(d), false);
    }
    for (const p of t.staff_schedule_parallel_shifts ?? []) {
      await importScheduleRow(
        "staff_schedule_parallel_shifts",
        stripForbiddenLegacyFields(p),
        true,
      );
    }

    await saveStageCheckpoint(10);
  }

  // ---------------------------------------------------------------------------
  // STAGE 11: Leaves & Finalized Payroll Period Protection (§14)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 11 && stopStage >= 11) {
    let defaultLeaveType = await prisma.leaveType.findFirst({
      where: { organizationId: orgId },
    });
    if (!defaultLeaveType && (t.leaves ?? []).length > 0) {
      defaultLeaveType = await prisma.leaveType.create({
        data: {
          organizationId: orgId,
          code: "LEG-LEAVE",
          nameEn: "Legacy Approved Leave",
          nameAr: "إجازة مرحلة من النظام السابق",
          isPaid: true,
        },
      });
    }

    for (const rawLv of t.leaves ?? []) {
      const lv = stripForbiddenLegacyFields(rawLv);
      const legId = String(lv.id ?? "").trim();
      if (!legId || !defaultLeaveType) continue;

      const existingMap = await resolveMappedTargetId("leaves", legId);
      if (existingMap) continue;

      const empId = await resolveMappedTargetId("staff", String(lv.staff_id ?? ""));
      if (!empId) continue;

      const dFrom = String(lv.date_from ?? lv.date ?? "").slice(0, 10);
      const dTo = String(lv.date_to ?? dFrom).slice(0, 10);
      if (!dFrom) continue;

      const created = await prisma.employeeLeave.create({
        data: {
          organizationId: orgId,
          employeeId: empId,
          leaveTypeId: defaultLeaveType.id,
          dateFrom: new Date(`${dFrom}T00:00:00.000Z`),
          dateTo: new Date(`${dTo}T00:00:00.000Z`),
          status: "APPROVED",
          reason: lv.reason ? String(lv.reason) : "Legacy migrated leave",
          createdBy: actor.userId,
        },
      });
      stats.leavesImported += 1;

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 11,
        legacyTable: "leaves",
        legacyId: legId,
        entityKind: "EmployeeLeave",
        targetId: created.id,
        status: "CREATED",
        wasCreated: true,
        payloadHash: sha256Hex(JSON.stringify(lv)),
      });
    }

    // Preserve finalized historical payroll periods as LOCKED (§14)
    for (const rawPer of t.finalized_payroll_periods ?? []) {
      const code = String(rawPer.code ?? rawPer.period_code ?? "").trim();
      const pFrom = String(rawPer.date_from ?? "").slice(0, 10);
      const pTo = String(rawPer.date_to ?? "").slice(0, 10);
      if (!code || !pFrom || !pTo || !rawPer.verified_approval) continue;

      const existing = await prisma.attendancePeriod.findUnique({
        where: { organizationId_code: { organizationId: orgId, code } },
      });
      if (!existing) {
        const created = await prisma.attendancePeriod.create({
          data: {
            organizationId: orgId,
            code,
            name: String(rawPer.name ?? `Legacy Finalized ${code}`),
            dateFrom: new Date(`${pFrom}T00:00:00.000Z`),
            dateTo: new Date(`${pTo}T00:00:00.000Z`),
            status: "LOCKED",
            lockState: "LOCKED",
            lockedAt: new Date(),
            lockedBy: actor.userId,
            validation: {
              legacyVerifiedEvidence: rawPer.approval_evidence ?? true,
            } as Prisma.InputJsonValue,
          },
        });
        stats.finalizedPayrollPeriodsLocked += 1;
        await recordMigrationItemIdempotent(prisma, {
          batchId: batch.id,
          organizationId: orgId,
          stage: 11,
          legacyTable: "finalized_payroll_periods",
          legacyId: code,
          entityKind: "AttendancePeriod",
          targetId: created.id,
          status: "CREATED",
          wasCreated: true,
          payloadHash: sha256Hex(JSON.stringify(rawPer)),
        });
      }
    }

    await saveStageCheckpoint(11);
  }

  // ---------------------------------------------------------------------------
  // STAGE 12: Layer A — Original Biometric Events (`attendance_device_punches`)
  //           Strict `LEGACY_MIGRATION` Transaction (`processingStatus = PROCESSED`
  //           => ZERO automatic live calculation! Never weakens SourceGuard!)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 12 && stopStage >= 12) {
    const rawPunches = (t.attendance_device_punches ?? []).filter((p) =>
      inSelectedRange(
        String(p.punch_time ?? p.timestamp ?? ""),
        fromYmd,
        toYmd,
        isComplete,
      ),
    );

    for (let offset = 0; offset < rawPunches.length; offset += 250) {
      const chunk = rawPunches.slice(offset, offset + 250);
      await prisma.$transaction(async (tx) => {
        // Explicit transaction-local authorization required by `enforce_active_source_on_raw_event`!
        await tx.$executeRaw`SELECT set_config('waly.authorized_legacy_migration', 'true', true)`;

        for (const rawP of chunk) {
          const p = stripForbiddenLegacyFields(rawP);
          const legId = String(p.id ?? "").trim();
          const rawTs = String(p.punch_time ?? p.timestamp ?? "").trim();
          const pin = String(p.biometric_pin ?? p.pin ?? "").trim();
          if (!legId || !rawTs || !pin) {
            stats.rejectedRecordsCount += 1;
            continue;
          }

          const existingByLegId = await tx.rawPunchEvent.findFirst({
            where: {
              organizationId: orgId,
              legacySourceTable: "attendance_device_punches",
              legacySourceId: legId,
            },
            select: { id: true },
          });
          if (existingByLegId) {
            stats.rawPunchesSkippedDuplicate += 1;
            continue;
          }

          const punchTz = String(p.timezone ?? tz);
          let parsedTs: ReturnType<typeof parseSourceTimestamp>;
          try {
            parsedTs = parseSourceTimestamp(rawTs, punchTz);
          } catch {
            stats.rejectedRecordsCount += 1;
            await tx.legacyMigrationConflict.create({
              data: {
                organizationId: orgId,
                batchId: batch.id,
                conflictType: "INVALID_TIMESTAMP",
                severity: "HIGH",
                legacyTable: "attendance_device_punches",
                legacyRowId: legId,
                details: { rawTs } as Prisma.InputJsonValue,
              },
            });
            continue;
          }

          const devTargetId = p.device_id
            ? await resolveMappedTargetId("devices", String(p.device_id))
            : null;
          const empTargetId = p.staff_id
            ? await resolveMappedTargetId("staff", String(p.staff_id))
            : null;

          const fp = computeEventFingerprint({
            deviceId: devTargetId,
            deviceSerial: p.device_serial
              ? String(p.device_serial)
              : "UNSPECIFIED_LEGACY_DEVICE",
            devicePin: pin,
            occurredAtUtc: parsedTs.utc,
            rawStatus: p.raw_status ? String(p.raw_status) : null,
          });

          // Cross-source duplicate check against pre-existing non-legacy punches (§13 & §22)
          const priorSameFp = await tx.rawPunchEvent.findFirst({
            where: {
              organizationId: orgId,
              fingerprint: fp,
            },
            select: { id: true, sourceKind: true },
          });

          const isDeleted = Boolean(p.is_deleted || p.deleted_at);
          if (isDeleted) stats.deletedHistoricalPreserved += 1;

          const createdPunch = await tx.rawPunchEvent.create({
            data: {
              organizationId: orgId,
              sourceKind: "LEGACY_MIGRATION",
              sourceConfigVersion: 0,
              externalEventId: `legacy_punch:${legId}`,
              deviceId: devTargetId,
              deviceSerial: p.device_serial ? String(p.device_serial) : null,
              deviceExternalId: p.device_id ? String(p.device_id) : null,
              devicePin: pin,
              originalTimestamp: rawTs,
              occurredAt: parsedTs.utc,
              sourceTimezone: punchTz,
              rawStatus: p.raw_status ? String(p.raw_status) : null,
              verifyMethod: p.verify_method ? String(p.verify_method) : null,
              workCode: p.work_code ? String(p.work_code) : null,
              payload: p as Prisma.InputJsonValue,
              legacyMigrationBatchId: batch.id,
              legacySourceTable: "attendance_device_punches",
              legacySourceId: legId,
              fingerprint: fp,
              qualityFlags: [
                ...parsedTs.qualityFlags,
                "LEGACY_MIGRATED",
                ...(isDeleted ? ["LEGACY_DELETED"] : []),
              ],
              // CRITICAL (§15 & §18): PROCESSED / EXCLUDED so crash-recovery sweeper
              // NEVER automatically triggers live Attendance Engine calculation!
              processingStatus: isDeleted || priorSameFp ? "EXCLUDED" : "PROCESSED",
              resolvedEmployeeId: empTargetId,
            },
          });

          stats.rawPunchesInserted += 1;

          if (priorSameFp) {
            stats.crossSourceDuplicatesDetected += 1;
            await tx.eventDuplicateLink.create({
              data: {
                primaryEventId: priorSameFp.id,
                duplicateEventId: createdPunch.id,
                kind: "CROSS_SOURCE",
                status: "CONFIRMED_DUPLICATE",
                reason: `Legacy punch ${legId} matches pre-existing ${priorSameFp.sourceKind} fingerprint`,
              },
            });
            await tx.legacyMigrationConflict.create({
              data: {
                organizationId: orgId,
                batchId: batch.id,
                conflictType: "CROSS_SOURCE_DUPLICATE",
                severity: "LOW",
                legacyTable: "attendance_device_punches",
                legacyRowId: legId,
                details: {
                  primaryEventId: priorSameFp.id,
                  duplicateEventId: createdPunch.id,
                } as Prisma.InputJsonValue,
              },
            });
          }

          await recordMigrationItemIdempotent(tx, {
            batchId: batch.id,
            organizationId: orgId,
            stage: 12,
            legacyTable: "attendance_device_punches",
            legacyId: legId,
            entityKind: "RawPunchEvent",
            targetId: createdPunch.id,
            status: "CREATED",
            wasCreated: true,
            payloadHash: sha256Hex(JSON.stringify(p)),
          });
        }
      });
    }

    await saveStageCheckpoint(12);
  }

  // ---------------------------------------------------------------------------
  // STAGE 13: Layer B — Historical Attendance Results & Corrections
  //           (`attendance_records` + `attendance_logs` -> Immutable Snapshots)
  //           Reconciles overlaps between both tables without double-counting!
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 13 && stopStage >= 13) {
    const records = (t.attendance_records ?? []).filter((r) =>
      inSelectedRange(String(r.date ?? ""), fromYmd, toYmd, isComplete),
    );
    const logs = (t.attendance_logs ?? []).filter((l) =>
      inSelectedRange(String(l.date ?? ""), fromYmd, toYmd, isComplete),
    );

    // Index `attendance_logs` by `(staff_id|date)` so overlapping rows reconcile cleanly!
    const logsByStaffDate = new Map<string, Array<Record<string, unknown>>>();
    for (const rawLog of logs) {
      const l = stripForbiddenLegacyFields(rawLog);
      const key = `${String(l.staff_id ?? "")}|${String(l.date ?? "").slice(0, 10)}`;
      const arr = logsByStaffDate.get(key) ?? [];
      arr.push(l);
      logsByStaffDate.set(key, arr);
    }
    const consumedLogKeys = new Set<string>();

    const persistHistoricalSnapshot = async (
      sourceTable: string,
      row: Record<string, unknown>,
      secondaryLog?: Record<string, unknown> | null,
    ) => {
      const legRowId = String(row.id ?? "").trim();
      const legStaffId = String(row.staff_id ?? "").trim();
      const ymd = String(row.date ?? "").slice(0, 10);
      if (!legRowId || !legStaffId || !ymd) {
        stats.rejectedRecordsCount += 1;
        return;
      }

      const existingSnap = await prisma.legacyAttendanceSnapshot.findUnique({
        where: {
          organizationId_legacySourceTable_legacyRowId: {
            organizationId: orgId,
            legacySourceTable: sourceTable,
            legacyRowId: legRowId,
          },
        },
      });
      if (existingSnap) {
        stats.historicalSnapshotsSkippedDuplicate += 1;
        return;
      }

      const empId = await resolveMappedTargetId("staff", legStaffId);
      const devId = row.device_id
        ? await resolveMappedTargetId("devices", String(row.device_id))
        : null;

      if (!empId) {
        stats.unmappedRecordsCount += 1;
        await prisma.legacyMigrationConflict.create({
          data: {
            organizationId: orgId,
            batchId: batch.id,
            conflictType: "UNMAPPED_EMPLOYEE",
            severity: "HIGH",
            legacyTable: sourceTable,
            legacyRowId: legRowId,
            details: { staff_id: legStaffId, date: ymd } as Prisma.InputJsonValue,
          },
        });
      }

      let overlapNote: string | null = null;
      if (secondaryLog) {
        const recMin = Number(row.worked_minutes ?? 0);
        const logMin = Number(secondaryLog.worked_minutes ?? recMin);
        overlapNote = `Reconciled against attendance_logs#${String(secondaryLog.id)} (record=${recMin}m, log=${logMin}m; single snapshot retained without double-counting)`;
        if (Math.abs(recMin - logMin) > 1) {
          await prisma.legacyMigrationConflict.create({
            data: {
              organizationId: orgId,
              batchId: batch.id,
              conflictType: "RECORD_LOG_OVERLAP",
              severity: "MEDIUM",
              legacyTable: sourceTable,
              legacyRowId: legRowId,
              details: {
                attendanceRecordMinutes: recMin,
                attendanceLogMinutes: logMin,
                attendanceLogId: secondaryLog.id,
                date: ymd,
              } as Prisma.InputJsonValue,
            },
          });
        }
      }

      const isManual = Boolean(row.is_manual_correction || row.manual_correction);
      const manualReason = row.correction_reason
        ? String(row.correction_reason)
        : null;
      if (isManual) stats.manualCorrectionsPreserved += 1;

      const isDeleted = Boolean(
        row.deleted_at ||
          row.is_deleted ||
          String(row.status ?? "").toUpperCase() === "CANCELLED",
      );
      if (isDeleted) stats.deletedHistoricalPreserved += 1;

      const payrollFinalized = Boolean(row.payroll_finalized && row.approval_evidence);
      const protectionState = payrollFinalized
        ? "VERIFIED_LOCKED"
        : "LEGACY_UNVERIFIED";

      const checkInUtc = row.check_in
        ? (() => {
            try {
              return parseSourceTimestamp(String(row.check_in), tz).utc;
            } catch {
              return null;
            }
          })()
        : null;
      const checkOutUtc = row.check_out
        ? (() => {
            try {
              return parseSourceTimestamp(String(row.check_out), tz).utc;
            } catch {
              return null;
            }
          })()
        : null;

      const workedSec =
        row.worked_seconds !== undefined
          ? Number(row.worked_seconds)
          : Math.round(Number(row.worked_minutes ?? 0) * 60);
      const reqSec =
        row.required_seconds !== undefined
          ? Number(row.required_seconds)
          : Math.round(Number(row.required_minutes ?? 0) * 60);
      const otSec =
        row.overtime_seconds !== undefined
          ? Number(row.overtime_seconds)
          : Math.round(Number(row.overtime_minutes ?? 0) * 60);
      const lateSec =
        row.late_seconds !== undefined
          ? Number(row.late_seconds)
          : Math.round(Number(row.late_minutes ?? 0) * 60);
      const earlySec =
        row.early_departure_seconds !== undefined
          ? Number(row.early_departure_seconds)
          : Math.round(Number(row.early_departure_minutes ?? 0) * 60);

      const snap = await prisma.legacyAttendanceSnapshot.create({
        data: {
          organizationId: orgId,
          batchId: batch.id,
          employeeId: empId,
          legacyEmployeeId: legStaffId,
          legacyEmployeeCode: row.employee_code
            ? String(row.employee_code)
            : null,
          legacySourceTable: sourceTable,
          legacyRowId: legRowId,
          secondaryLegacyRowId: secondaryLog?.id
            ? String(secondaryLog.id)
            : null,
          deviceId: devId,
          legacyDeviceId: row.device_id ? String(row.device_id) : null,
          businessDate: new Date(`${ymd}T00:00:00.000Z`),
          originalCheckIn: checkInUtc,
          originalCheckOut: checkOutUtc,
          originalScheduledStart: row.scheduled_start
            ? String(row.scheduled_start)
            : null,
          originalScheduledEnd: row.scheduled_end
            ? String(row.scheduled_end)
            : null,
          originalStatus: String(row.status ?? "UNKNOWN"),
          mappedStatus: mapLegacyStatus(String(row.status ?? "")),
          originalRequiredSeconds: reqSec,
          originalWorkedSeconds: workedSec,
          originalOvertimeSeconds: otSec,
          originalLateSeconds: lateSec,
          originalEarlyDepartureSeconds: earlySec,
          isManualCorrection: isManual,
          manualCorrectionReason: manualReason,
          isDeletedOrCancelled: isDeleted,
          legacyPayrollFinalized: payrollFinalized,
          approvalEvidence: row.approval_evidence
            ? (row.approval_evidence as Prisma.InputJsonValue)
            : undefined,
          approvalProtectionState: protectionState,
          originalAuditMeta: row.audit_meta
            ? (row.audit_meta as Prisma.InputJsonValue)
            : undefined,
          originalPayload: (secondaryLog
            ? { record: row, reconciledLog: secondaryLog }
            : row) as Prisma.InputJsonValue,
          reconciledOverlapNote: overlapNote,
        },
      });

      stats.historicalSnapshotsInserted += 1;

      // Preserve manual correction audit trail in `AttendanceAdjustment` when employee is mapped
      if (isManual && empId && !isDeleted) {
        await prisma.attendanceAdjustment.create({
          data: {
            organizationId: orgId,
            employeeId: empId,
            kind: "TIME_CORRECTION",
            businessDate: new Date(`${ymd}T00:00:00.000Z`),
            status: "APPLIED",
            proposedValue: {
              legacySnapshotId: snap.id,
              workedSeconds: workedSec,
              status: String(row.status ?? ""),
            } as Prisma.InputJsonValue,
            finalValue: {
              legacySnapshotId: snap.id,
              workedSeconds: workedSec,
            } as Prisma.InputJsonValue,
            reason: manualReason ?? "Migrated legacy manual attendance correction",
            requestedBy: actor.userId,
            appliedAt: new Date(),
          },
        });
      }

      await recordMigrationItemIdempotent(prisma, {
        batchId: batch.id,
        organizationId: orgId,
        stage: 13,
        legacyTable: sourceTable,
        legacyId: legRowId,
        entityKind: "LegacyAttendanceSnapshot",
        targetId: snap.id,
        status: "CREATED",
        wasCreated: true,
        payloadHash: sha256Hex(JSON.stringify(row)),
      });
    };

    for (const rawRec of records) {
      const r = stripForbiddenLegacyFields(rawRec);
      const key = `${String(r.staff_id ?? "")}|${String(r.date ?? "").slice(0, 10)}`;
      const matchingLogs = logsByStaffDate.get(key);
      if (matchingLogs && matchingLogs.length > 0) {
        consumedLogKeys.add(key);
      }
      await persistHistoricalSnapshot(
        "attendance_records",
        r,
        matchingLogs?.[0] ?? null,
      );
    }

    // Import remaining `attendance_logs` rows that had no overlapping `attendance_records` row
    for (const rawLog of logs) {
      const l = stripForbiddenLegacyFields(rawLog);
      const key = `${String(l.staff_id ?? "")}|${String(l.date ?? "").slice(0, 10)}`;
      if (consumedLogKeys.has(key)) continue;
      await persistHistoricalSnapshot("attendance_logs", l, null);
    }

    await saveStageCheckpoint(13);
  }

  // ---------------------------------------------------------------------------
  // STAGES 14–16: Reconcile Source vs Destination, Review Conflicts, and
  //               Build Detailed Migration Verification Report (§16–§17)
  // ---------------------------------------------------------------------------
  if (resumeFromStage <= 16 && stopStage >= 14) {
    const [allSnapshots, openConflictsCount, rawPunchDestCount] =
      await Promise.all([
        prisma.legacyAttendanceSnapshot.findMany({
          where: { batchId: batch.id },
        }),
        prisma.legacyMigrationConflict.count({
          where: { batchId: batch.id, status: "OPEN" },
        }),
        prisma.rawPunchEvent.count({
          where: { legacyMigrationBatchId: batch.id },
        }),
      ]);

    const statusTotals: Record<string, number> = {};
    const empHourComp = new Map<
      string,
      {
        legacyEmployeeId: string;
        employeeId: string | null;
        days: number;
        workedHours: number;
        overtimeHours: number;
        lateMinutes: number;
      }
    >();

    for (const s of allSnapshots) {
      if (s.isDeletedOrCancelled) continue;
      const stKey = s.mappedStatus ?? s.originalStatus;
      statusTotals[stKey] = (statusTotals[stKey] ?? 0) + 1;

      const cur = empHourComp.get(s.legacyEmployeeId) ?? {
        legacyEmployeeId: s.legacyEmployeeId,
        employeeId: s.employeeId,
        days: 0,
        workedHours: 0,
        overtimeHours: 0,
        lateMinutes: 0,
      };
      cur.days += 1;
      cur.workedHours += s.originalWorkedSeconds / 3600;
      cur.overtimeHours += s.originalOvertimeSeconds / 3600;
      cur.lateMinutes += Math.round(s.originalLateSeconds / 60);
      empHourComp.set(s.legacyEmployeeId, cur);
    }

    const preview = (batch.previewSummary ?? {}) as {
      sourceCounts?: Record<string, number>;
    };
    const srcCounts = preview.sourceCounts ?? {};

    const sourceVsDestination = {
      departments: {
        source: srcCounts.departments ?? 0,
        destinationMappedOrCreated: await prisma.legacyMigrationItem.count({
          where: { batchId: batch.id, legacyTable: "departments" },
        }),
      },
      employees: {
        source: srcCounts.staff ?? 0,
        destinationMappedOrCreated: await prisma.legacyMigrationItem.count({
          where: { batchId: batch.id, legacyTable: "staff" },
        }),
      },
      shiftTemplates: {
        source: srcCounts.shiftTemplates ?? 0,
        destinationMappedOrCreated: await prisma.legacyMigrationItem.count({
          where: { batchId: batch.id, legacyTable: "hr_shift_templates" },
        }),
      },
      rawPunches: {
        source: srcCounts.rawPunches ?? 0,
        destinationInserted: rawPunchDestCount,
        skippedExactDuplicates: stats.rawPunchesSkippedDuplicate,
      },
      historicalResults: {
        sourceRecords: srcCounts.attendanceRecords ?? 0,
        sourceLogs: srcCounts.attendanceLogs ?? 0,
        destinationSnapshots: allSnapshots.length,
      },
    };

    const reconciled =
      stats.rejectedRecordsCount === 0 &&
      stats.unmappedRecordsCount === 0 &&
      sourceVsDestination.employees.source ===
        sourceVsDestination.employees.destinationMappedOrCreated;

    await prisma.legacyReconciliationReport.upsert({
      where: { batchId: batch.id },
      update: {
        counts: { ...stats, openConflictsCount } as Prisma.InputJsonValue,
        statusTotals: statusTotals as Prisma.InputJsonValue,
        employeeHourComparisons: [...empHourComp.values()].map((e) => ({
          ...e,
          workedHours: Number(e.workedHours.toFixed(2)),
          overtimeHours: Number(e.overtimeHours.toFixed(2)),
        })) as Prisma.InputJsonValue,
        sourceVsDestination: sourceVsDestination as Prisma.InputJsonValue,
        reconciled,
        generatedBy: actor.userId,
      },
      create: {
        organizationId: orgId,
        batchId: batch.id,
        sourcePeriodFrom: batch.dateFrom,
        sourcePeriodTo: batch.dateTo,
        counts: { ...stats, openConflictsCount } as Prisma.InputJsonValue,
        statusTotals: statusTotals as Prisma.InputJsonValue,
        employeeHourComparisons: [...empHourComp.values()].map((e) => ({
          ...e,
          workedHours: Number(e.workedHours.toFixed(2)),
          overtimeHours: Number(e.overtimeHours.toFixed(2)),
        })) as Prisma.InputJsonValue,
        sourceVsDestination: sourceVsDestination as Prisma.InputJsonValue,
        reconciled,
        generatedBy: actor.userId,
      },
    });

    await prisma.legacyMigrationBatch.update({
      where: { id: batch.id },
      data: {
        currentStage: stopStage,
        stageStatus: "RECONCILED",
        status: reconciled ? "SUCCEEDED" : "PARTIAL",
        checkpoint: { lastCompletedStage: stopStage } as Prisma.InputJsonValue,
        stats: stats as Prisma.InputJsonValue,
      },
    });
  } else {
    // Paused intentionally at `stopStage` (for resumable batch execution!)
    await prisma.legacyMigrationBatch.update({
      where: { id: batch.id },
      data: {
        currentStage: stopStage,
        stageStatus: "PAUSED_RESUMABLE",
        status: "PARTIAL",
      },
    });
  }

  await recordAudit({
    organizationId: orgId,
    actorId: actor.userId,
    action: "legacy_migration.execute",
    entityType: "LegacyMigrationBatch",
    entityId: batch.id,
    after: { stopStage, stats },
  });

  return prisma.legacyMigrationBatch.findUnique({
    where: { id: batch.id },
    include: {
      report: true,
      conflicts: { orderBy: { createdAt: "desc" }, take: 100 },
    },
  });
}

/**
 * Stage 17: Explicit Administrator Approval of Verified Migration (§16–§17)
 */
export async function approveLegacyMigrationBatch(
  actor: AuthenticatedActor,
  params: { batchId: string; note?: string },
) {
  const prisma = getPrisma();
  const batch = await prisma.legacyMigrationBatch.findUnique({
    where: { id: params.batchId },
    include: { report: true },
  });
  if (!batch) throw new AppError("NOT_FOUND", "Migration batch not found", 404);

  assertPermission(actor, "migration:approve", {
    organizationId: batch.organizationId,
  });

  if (!batch.report) {
    throw new AppError(
      "RECONCILIATION_REQUIRED",
      "Migration verification report (Stage 16) must be generated before approval",
      409,
    );
  }

  const updated = await prisma.legacyMigrationBatch.update({
    where: { id: batch.id },
    data: {
      currentStage: 17,
      stageStatus: "APPROVED",
      status: "SUCCEEDED",
      approvedBy: actor.userId,
      approvedAt: new Date(),
      checkpoint: { lastCompletedStage: 17 } as Prisma.InputJsonValue,
    },
  });

  await recordAudit({
    organizationId: batch.organizationId,
    actorId: actor.userId,
    action: "legacy_migration.approve",
    entityType: "LegacyMigrationBatch",
    entityId: batch.id,
    after: { approvedAt: updated.approvedAt, note: params.note },
  });

  return updated;
}

/**
 * §16 Safe Scoped Migration Rollback:
 * Removes ONLY records created by `batchId` (`wasCreated = true`), NEVER
 * deleting pre-existing employees, shifts, devices, or production attendance!
 */
export async function rollbackLegacyMigrationBatch(
  actor: AuthenticatedActor,
  params: { batchId: string; reason: string },
) {
  const prisma = getPrisma();
  const batch = await prisma.legacyMigrationBatch.findUnique({
    where: { id: params.batchId },
  });
  if (!batch) throw new AppError("NOT_FOUND", "Migration batch not found", 404);

  assertPermission(actor, "migration:rollback", {
    organizationId: batch.organizationId,
  });

  const createdItems = await prisma.legacyMigrationItem.findMany({
    where: { batchId: batch.id, wasCreated: true },
    orderBy: { stage: "desc" },
  });

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('waly.authorized_migration_rollback', 'true', true)`;

    // Remove duplicate links pointing to this batch's migrated punches
    const batchPunchIds = (
      await tx.rawPunchEvent.findMany({
        where: { legacyMigrationBatchId: batch.id },
        select: { id: true },
      })
    ).map((r) => r.id);

    if (batchPunchIds.length > 0) {
      await tx.eventDuplicateLink.deleteMany({
        where: {
          OR: [
            { duplicateEventId: { in: batchPunchIds } },
            { primaryEventId: { in: batchPunchIds } },
          ],
        },
      });
      await tx.rawPunchEvent.deleteMany({
        where: { legacyMigrationBatchId: batch.id },
      });
    }

    await tx.legacyAttendanceSnapshot.deleteMany({
      where: { batchId: batch.id },
    });
    await tx.legacyMigrationConflict.deleteMany({
      where: { batchId: batch.id },
    });
    await tx.legacyReconciliationReport.deleteMany({
      where: { batchId: batch.id },
    });
    await tx.legacyEntityMapping.deleteMany({
      where: { batchId: batch.id },
    });

    // Remove ONLY newly created schedules / leaves from this batch
    const createdScheduleIds = createdItems
      .filter((i) => i.entityKind === "RosterAssignment" && i.targetId)
      .map((i) => i.targetId!);
    if (createdScheduleIds.length > 0) {
      await tx.rosterAssignment.deleteMany({
        where: { id: { in: createdScheduleIds } },
      });
    }

    const createdLeaveIds = createdItems
      .filter((i) => i.entityKind === "EmployeeLeave" && i.targetId)
      .map((i) => i.targetId!);
    if (createdLeaveIds.length > 0) {
      await tx.employeeLeave.deleteMany({
        where: { id: { in: createdLeaveIds } },
      });
    }

    await tx.legacyMigrationItem.updateMany({
      where: { batchId: batch.id },
      data: { status: "ROLLED_BACK" },
    });

    await tx.legacyMigrationBatch.update({
      where: { id: batch.id },
      data: {
        status: "ROLLED_BACK",
        stageStatus: "ROLLED_BACK",
        rolledBackBy: actor.userId,
        rolledBackAt: new Date(),
        rollbackReason: params.reason,
      },
    });
  });

  await recordAudit({
    organizationId: batch.organizationId,
    actorId: actor.userId,
    action: "legacy_migration.rollback",
    entityType: "LegacyMigrationBatch",
    entityId: batch.id,
    after: { reason: params.reason },
  });

  return { rolledBack: true, batchId: batch.id };
}

// =============================================================================
// §15 Three Distinct Historical Operations (Zero Automatic Recalculation!)
//  1. View Original Historical Result (`getLegacyAttendanceSnapshots`)
//  2. Preview Recalculation via Canonical Engine (`previewHistoricalSnapshotRecalculation`)
//  3. Explicitly Approve Eligible Recalculated Result (`approveHistoricalSnapshotRecalculation`)
// =============================================================================

export async function previewHistoricalSnapshotRecalculation(
  actor: AuthenticatedActor,
  snapshotId: string,
) {
  const prisma = getPrisma();
  const snap = await prisma.legacyAttendanceSnapshot.findUnique({
    where: { id: snapshotId },
  });
  if (!snap) throw new AppError("NOT_FOUND", "Historical snapshot not found", 404);

  assertPermission(actor, "migration:view", {
    organizationId: snap.organizationId,
  });

  if (!snap.employeeId) {
    throw new AppError(
      "UNMAPPED_EMPLOYEE",
      "Map legacy employee identity before running recalculation preview",
      409,
    );
  }

  const ymd = snap.businessDate.toISOString().slice(0, 10);
  const previewRun = await prisma.calculationRun.create({
    data: {
      organizationId: snap.organizationId,
      kind: "PREVIEW",
      trigger: `LEGACY_SNAPSHOT_PREVIEW:${snap.id}`,
      isPreview: true,
      engineVersion: ENGINE_VERSION,
      employeesTotal: 1,
      requestedBy: actor.userId,
    },
  });

  const { output } = await processEmployeeAttendanceWindow({
    organizationId: snap.organizationId,
    employeeId: snap.employeeId,
    dateFrom: ymd,
    dateTo: ymd,
    calculationRunId: previewRun.id,
    preview: true,
  });

  const proposed = output.results[0] ?? null;

  const sideBySideDiff = {
    snapshotId: snap.id,
    businessDate: ymd,
    original: {
      status: snap.mappedStatus ?? snap.originalStatus,
      rawLegacyStatus: snap.originalStatus,
      workedSeconds: snap.originalWorkedSeconds,
      overtimeSeconds: snap.originalOvertimeSeconds,
      lateSeconds: snap.originalLateSeconds,
      earlyDepartureSeconds: snap.originalEarlyDepartureSeconds,
      requiredSeconds: snap.originalRequiredSeconds,
      isAbsent:
        (snap.mappedStatus ?? snap.originalStatus.toUpperCase()) === "ABSENT",
    },
    recalculated: proposed
      ? {
          status: proposed.attendanceStatus,
          workedSeconds: proposed.workedSeconds,
          overtimeSeconds: proposed.overtimeSeconds,
          lateSeconds: proposed.lateSeconds,
          earlyDepartureSeconds: proposed.earlyDepartureSeconds,
          requiredSeconds: proposed.requiredSeconds,
          isAbsent: proposed.attendanceStatus === "ABSENT",
          exceptionCount: output.exceptions.length,
          exceptions: output.exceptions.map((e) => e.type),
        }
      : null,
    deltas: proposed
      ? {
          statusChanged:
            (snap.mappedStatus ?? snap.originalStatus) !==
            proposed.attendanceStatus,
          workedSecondsDelta:
            proposed.workedSeconds - snap.originalWorkedSeconds,
          overtimeSecondsDelta:
            proposed.overtimeSeconds - snap.originalOvertimeSeconds,
          lateSecondsDelta: proposed.lateSeconds - snap.originalLateSeconds,
          earlyDepartureSecondsDelta:
            proposed.earlyDepartureSeconds - snap.originalEarlyDepartureSeconds,
          requiredSecondsDelta:
            proposed.requiredSeconds - snap.originalRequiredSeconds,
        }
      : null,
  };

  // Only updates `latestPreviewDiff` & `latestPreviewAt` — original legacy fields stay 100% immutable!
  await prisma.legacyAttendanceSnapshot.update({
    where: { id: snap.id },
    data: {
      latestPreviewDiff: sideBySideDiff as Prisma.InputJsonValue,
      latestPreviewAt: new Date(),
    },
  });

  return sideBySideDiff;
}

export async function approveHistoricalSnapshotRecalculation(
  actor: AuthenticatedActor,
  params: { snapshotId: string; reason: string },
) {
  const prisma = getPrisma();
  const snap = await prisma.legacyAttendanceSnapshot.findUnique({
    where: { id: params.snapshotId },
  });
  if (!snap) throw new AppError("NOT_FOUND", "Historical snapshot not found", 404);

  assertPermission(actor, "migration:approve", {
    organizationId: snap.organizationId,
  });

  if (
    snap.legacyPayrollFinalized ||
    snap.approvalProtectionState === "VERIFIED_LOCKED"
  ) {
    throw new AppError(
      "LOCKED_HISTORICAL_PAYROLL_PROTECTED",
      "Finalized legacy payroll records are locked and cannot be overwritten",
      409,
    );
  }
  if (!snap.employeeId) {
    throw new AppError("UNMAPPED_EMPLOYEE", "Employee is not mapped", 409);
  }

  const ymd = snap.businessDate.toISOString().slice(0, 10);
  const lockedPeriod = await prisma.attendancePeriod.findFirst({
    where: {
      organizationId: snap.organizationId,
      lockState: "LOCKED",
      dateFrom: { lte: snap.businessDate },
      dateTo: { gte: snap.businessDate },
    },
  });
  if (lockedPeriod) {
    throw new AppError(
      "LOCKED_PERIOD_PROTECTED",
      `Date ${ymd} belongs to locked attendance period '${lockedPeriod.code}'`,
      409,
    );
  }

  const run = await prisma.calculationRun.create({
    data: {
      organizationId: snap.organizationId,
      kind: "RECALCULATION",
      trigger: `LEGACY_SNAPSHOT_APPROVED:${snap.id}`,
      isPreview: false,
      engineVersion: ENGINE_VERSION,
      employeesTotal: 1,
      requestedBy: actor.userId,
    },
  });

  await processEmployeeAttendanceWindow({
    organizationId: snap.organizationId,
    employeeId: snap.employeeId,
    dateFrom: ymd,
    dateTo: ymd,
    calculationRunId: run.id,
    preview: false,
  });

  const committedResult = await prisma.attendanceResult.findFirst({
    where: { employeeId: snap.employeeId, businessDate: snap.businessDate },
  });

  // Original snapshot remains preserved in `legacy_attendance_snapshots`!
  const updatedSnap = await prisma.legacyAttendanceSnapshot.update({
    where: { id: snap.id },
    data: {
      approvalProtectionState: "REPLACED_BY_APPROVED_RECALC",
      approvedReplacementResultId: committedResult?.id ?? null,
      reviewedBy: actor.userId,
      reviewedAt: new Date(),
      reviewNote: params.reason,
    },
  });

  await recordAudit({
    organizationId: snap.organizationId,
    actorId: actor.userId,
    action: "legacy_snapshot.approve_recalculated",
    entityType: "LegacyAttendanceSnapshot",
    entityId: snap.id,
    after: {
      approvedReplacementResultId: committedResult?.id ?? null,
      reason: params.reason,
    },
  });

  return { snapshot: updatedSnap, replacementResult: committedResult };
}

export async function resolveMigrationConflict(
  actor: AuthenticatedActor,
  params: {
    conflictId: string;
    status: "RESOLVED" | "ACCEPTED_AS_IS" | "EXCLUDED";
    targetEmployeeId?: string;
    note?: string;
  },
) {
  const prisma = getPrisma();
  const conflict = await prisma.legacyMigrationConflict.findUnique({
    where: { id: params.conflictId },
  });
  if (!conflict) throw new AppError("NOT_FOUND", "Conflict not found", 404);

  assertPermission(actor, "migration:execute", {
    organizationId: conflict.organizationId,
  });

  if (
    params.targetEmployeeId &&
    conflict.conflictType === "UNMAPPED_EMPLOYEE" &&
    conflict.legacyRowId
  ) {
    const details = conflict.details as { staff_id?: string };
    if (details.staff_id) {
      await prisma.legacyEntityMapping.upsert({
        where: {
          organizationId_legacyTable_legacyId: {
            organizationId: conflict.organizationId,
            legacyTable: "staff",
            legacyId: String(details.staff_id),
          },
        },
        update: { targetId: params.targetEmployeeId },
        create: {
          organizationId: conflict.organizationId,
          batchId: conflict.batchId,
          legacyTable: "staff",
          legacyId: String(details.staff_id),
          targetEntity: "Employee",
          targetId: params.targetEmployeeId,
        },
      });
      await prisma.legacyAttendanceSnapshot.updateMany({
        where: {
          batchId: conflict.batchId,
          legacyEmployeeId: String(details.staff_id),
          employeeId: null,
        },
        data: { employeeId: params.targetEmployeeId },
      });
    }
  }

  const updated = await prisma.legacyMigrationConflict.update({
    where: { id: conflict.id },
    data: {
      status: params.status,
      resolution: {
        targetEmployeeId: params.targetEmployeeId ?? null,
        note: params.note ?? null,
      } as Prisma.InputJsonValue,
      resolvedBy: actor.userId,
      resolvedAt: new Date(),
    },
  });

  await recordAudit({
    organizationId: conflict.organizationId,
    actorId: actor.userId,
    action: "legacy_migration.resolve_conflict",
    entityType: "LegacyMigrationConflict",
    entityId: conflict.id,
    after: updated,
  });

  return updated;
}

// =============================================================================
// §17 Historical Migration Report Export (CSV, XLSX, PDF)
// =============================================================================
export async function exportMigrationVerificationReport(
  actor: AuthenticatedActor,
  params: { batchId: string; format: "CSV" | "XLSX" | "PDF" },
): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
  const prisma = getPrisma();
  const batch = await prisma.legacyMigrationBatch.findUnique({
    where: { id: params.batchId },
    include: { report: true },
  });
  if (!batch || !batch.report) {
    throw new AppError(
      "REPORT_NOT_FOUND",
      "Migration reconciliation report has not been generated yet",
      404,
    );
  }
  assertPermission(actor, "migration:view", {
    organizationId: batch.organizationId,
  });

  const org = await prisma.organization.findUnique({
    where: { id: batch.organizationId },
  });
  const counts = batch.report.counts as Record<string, number>;
  const empComp = (batch.report.employeeHourComparisons ?? []) as Array<
    Record<string, unknown>
  >;

  if (params.format === "CSV") {
    const csv =
      "\uFEFF" +
      Papa.unparse(empComp, {
        columns: [
          "legacyEmployeeId",
          "employeeId",
          "days",
          "workedHours",
          "overtimeHours",
          "lateMinutes",
        ],
      });
    return {
      buffer: Buffer.from(csv, "utf8"),
      contentType: "text/csv; charset=utf-8",
      fileName: `migration-report-${batch.id.slice(0, 8)}.csv`,
    };
  }

  if (params.format === "XLSX") {
    const wb = new ExcelJS.Workbook();
    const summaryWs = wb.addWorksheet("Summary");
    summaryWs.addRow(["Organization", org?.nameEn ?? batch.organizationId]);
    summaryWs.addRow(["Package", batch.packageName]);
    summaryWs.addRow(["Stage Status", batch.stageStatus]);
    summaryWs.addRow(["Reconciled", batch.report.reconciled ? "YES" : "NO"]);
    summaryWs.addRow([]);
    summaryWs.addRow(["Metric", "Count"]);
    for (const [k, v] of Object.entries(counts)) {
      summaryWs.addRow([k, v]);
    }

    const empWs = wb.addWorksheet("Employee Hour Comparisons");
    empWs.addRow([
      "Legacy Employee ID",
      "Target Employee UUID",
      "Days",
      "Worked Hours",
      "Overtime Hours",
      "Late Minutes",
    ]);
    for (const r of empComp) {
      empWs.addRow([
        r.legacyEmployeeId,
        r.employeeId ?? "",
        r.days,
        r.workedHours,
        r.overtimeHours,
        r.lateMinutes,
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileName: `migration-report-${batch.id.slice(0, 8)}.xlsx`,
    };
  }

  // Minimal self-contained valid PDF 1.4 summary report (works without spawning browser!)
  const lines = [
    `Waly Al Ahd - Historical Migration Verification Report`,
    `Package: ${batch.packageName} (v${batch.packageVersion})`,
    `Status: ${batch.stageStatus} | Reconciled: ${batch.report.reconciled ? "YES" : "NO"}`,
    `Employees Created: ${counts.employeesCreated ?? 0} | Mapped: ${counts.employeesMappedExisting ?? 0}`,
    `Raw Punches Inserted: ${counts.rawPunchesInserted ?? 0} | Snapshots: ${counts.historicalSnapshotsInserted ?? 0}`,
    `Manual Corrections: ${counts.manualCorrectionsPreserved ?? 0} | Unmapped: ${counts.unmappedRecordsCount ?? 0}`,
  ];
  const streamText = [
    "BT",
    "/F1 11 Tf",
    "50 760 Td",
    ...lines.map((l, idx) =>
      `${idx === 0 ? "" : "0 -20 Td "}(${l.replace(/[()\\]/g, "")}) Tj`,
    ),
    "ET",
  ].join("\n");
  const pdfContent = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${streamText.length} >> stream
${streamText}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
${310 + streamText.length}
%%EOF`;

  return {
    buffer: Buffer.from(pdfContent, "utf8"),
    contentType: "application/pdf",
    fileName: `migration-report-${batch.id.slice(0, 8)}.pdf`,
  };
}
