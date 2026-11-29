-- =============================================================================
-- Non-Destructive Additive Migration:
-- Workforce Scheduling Expansion, Hospital HR Connection & Legacy Migration Center
-- =============================================================================

-- 1. Additive Enum Evolutions
ALTER TYPE "SourceKind" ADD VALUE IF NOT EXISTS 'LEGACY_MIGRATION';

DO $$ BEGIN
  CREATE TYPE "RosterCellType" AS ENUM ('SCHEDULED_SHIFT', 'DAY_OFF', 'LEAVE', 'FLEXIBLE_DAY');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "WorkArrangementMode" AS ENUM ('SCHEDULED_ROSTER', 'FLEXIBLE', 'OPEN');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LegacyApprovalProtectionState" AS ENUM (
    'VERIFIED_LOCKED',
    'LEGACY_UNVERIFIED',
    'REVIEWED_UNLOCKED',
    'REPLACED_BY_APPROVED_RECALC'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Employee Work Arrangement Columns & Indexes
ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "workMode" "WorkArrangementMode" NOT NULL DEFAULT 'SCHEDULED_ROSTER',
  ADD COLUMN IF NOT EXISTS "rosterGroupId" UUID,
  ADD COLUMN IF NOT EXISTS "scheduleEffectiveFrom" DATE,
  ADD COLUMN IF NOT EXISTS "requiredDailySeconds" INTEGER,
  ADD COLUMN IF NOT EXISTS "requiredWeeklySeconds" INTEGER,
  ADD COLUMN IF NOT EXISTS "requiredMonthlySeconds" INTEGER;

CREATE INDEX IF NOT EXISTS "employees_organizationId_workMode_idx"
  ON "employees"("organizationId", "workMode");

CREATE INDEX IF NOT EXISTS "employees_rosterGroupId_idx"
  ON "employees"("rosterGroupId");

-- 3. Roster Groups & Effective-Dated Employee Work Arrangements
CREATE TABLE IF NOT EXISTS "roster_groups" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "branchId" UUID,
  "departmentId" UUID,
  "code" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  "nameAr" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#0f766e',
  "description" TEXT,
  "externalId" TEXT,
  "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "roster_groups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "roster_groups_organizationId_code_key"
  ON "roster_groups"("organizationId", "code");

CREATE UNIQUE INDEX IF NOT EXISTS "roster_groups_organizationId_externalId_key"
  ON "roster_groups"("organizationId", "externalId");

CREATE INDEX IF NOT EXISTS "roster_groups_organizationId_status_idx"
  ON "roster_groups"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "employee_work_arrangements" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "employeeId" UUID NOT NULL,
  "workMode" "WorkArrangementMode" NOT NULL,
  "policyId" UUID,
  "rosterGroupId" UUID,
  "calendarId" UUID,
  "requiredDailySeconds" INTEGER,
  "requiredWeeklySeconds" INTEGER,
  "requiredMonthlySeconds" INTEGER,
  "effectiveFrom" DATE NOT NULL,
  "effectiveTo" DATE,
  "reason" TEXT,
  "source" TEXT NOT NULL DEFAULT 'MANUAL',
  "createdBy" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_work_arrangements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ewa_effective_range_chk" CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom"),
  CONSTRAINT "employee_work_arrangements_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "employee_work_arrangements_employeeId_effectiveFrom_idx"
  ON "employee_work_arrangements"("employeeId", "effectiveFrom");

CREATE INDEX IF NOT EXISTS "employee_work_arrangements_organizationId_workMode_idx"
  ON "employee_work_arrangements"("organizationId", "workMode");

-- 4. Shift Template & Roster Assignment Non-Destructive Extensions
ALTER TABLE "shift_templates"
  ADD COLUMN IF NOT EXISTS "notes" TEXT,
  ADD COLUMN IF NOT EXISTS "externalId" TEXT,
  ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX IF NOT EXISTS "shift_templates_organizationId_externalId_key"
  ON "shift_templates"("organizationId", "externalId");

ALTER TABLE "shift_template_versions"
  ADD COLUMN IF NOT EXISTS "notes" TEXT;

ALTER TABLE "roster_assignments"
  ALTER COLUMN "startAt" DROP NOT NULL,
  ALTER COLUMN "endAt" DROP NOT NULL,
  ALTER COLUMN "requiredSeconds" SET DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cellType" "RosterCellType" NOT NULL DEFAULT 'SCHEDULED_SHIFT',
  ADD COLUMN IF NOT EXISTS "customStartLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "customEndLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "isCustomHours" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "isParallel" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "parentAssignmentId" UUID,
  ADD COLUMN IF NOT EXISTS "leaveId" UUID,
  ADD COLUMN IF NOT EXISTS "leaveTypeId" UUID,
  ADD COLUMN IF NOT EXISTS "rosterGroupId" UUID,
  ADD COLUMN IF NOT EXISTS "legacySourceTable" TEXT,
  ADD COLUMN IF NOT EXISTS "legacySourceId" TEXT;

CREATE INDEX IF NOT EXISTS "roster_assignments_employeeId_businessDate_idx"
  ON "roster_assignments"("employeeId", "businessDate");

-- 5. Raw Punch Events Legacy Provenance Columns & Idempotent Index
ALTER TABLE "raw_punch_events"
  ADD COLUMN IF NOT EXISTS "legacyMigrationBatchId" UUID,
  ADD COLUMN IF NOT EXISTS "legacySourceTable" TEXT,
  ADD COLUMN IF NOT EXISTS "legacySourceId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "raw_punch_events_legacy_uidx"
  ON "raw_punch_events" ("organizationId", "legacySourceTable", "legacySourceId")
  WHERE "legacySourceId" IS NOT NULL;

-- 6. Hospital HR Connection & Sync Conflict Resolution Tables
CREATE TABLE IF NOT EXISTS "hospital_hr_connections" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "apiBaseUrl" TEXT,
  "authHeaderName" TEXT NOT NULL DEFAULT 'Authorization',
  "apiKeyEncrypted" TEXT,
  "apiKeyFingerprint" TEXT,
  "webhookSecretEncrypted" TEXT,
  "webhookSecretFingerprint" TEXT,
  "syncBranches" BOOLEAN NOT NULL DEFAULT true,
  "syncDepartments" BOOLEAN NOT NULL DEFAULT true,
  "syncJobTitles" BOOLEAN NOT NULL DEFAULT true,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "lastTestedAt" TIMESTAMPTZ(3),
  "lastTestStatus" TEXT,
  "lastTestMessage" TEXT,
  "lastSyncAt" TIMESTAMPTZ(3),
  "lastSyncSummary" JSONB,
  "updatedBy" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hospital_hr_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "hospital_hr_connections_organizationId_key"
  ON "hospital_hr_connections"("organizationId");

CREATE TABLE IF NOT EXISTS "hr_sync_conflicts" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "syncRunId" UUID,
  "hospitalStaffId" TEXT NOT NULL,
  "employeeCode" TEXT NOT NULL,
  "existingEmployeeId" UUID,
  "incomingPayload" JSONB NOT NULL,
  "conflictKind" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "resolutionNote" TEXT,
  "resolvedBy" TEXT,
  "resolvedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hr_sync_conflicts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "hr_sync_conflicts_organizationId_status_idx"
  ON "hr_sync_conflicts"("organizationId", "status");

-- 7. Legacy Migration Center & Immutable Historical Attendance Archive
CREATE TABLE IF NOT EXISTS "legacy_migration_batches" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "packageName" TEXT NOT NULL,
  "packageVersion" TEXT NOT NULL DEFAULT '1.0',
  "packageChecksum" TEXT NOT NULL,
  "sourceMode" TEXT NOT NULL DEFAULT 'EXPORT_PACKAGE',
  "storagePath" TEXT,
  "dateFrom" DATE,
  "dateTo" DATE,
  "isCompleteHistory" BOOLEAN NOT NULL DEFAULT false,
  "currentStage" INTEGER NOT NULL DEFAULT 1,
  "stageStatus" TEXT NOT NULL DEFAULT 'DRAFT',
  "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
  "manifest" JSONB,
  "previewSummary" JSONB,
  "mappingConfig" JSONB,
  "checkpoint" JSONB,
  "stats" JSONB,
  "errorMessage" TEXT,
  "approvedBy" TEXT,
  "approvedAt" TIMESTAMPTZ(3),
  "rolledBackBy" TEXT,
  "rolledBackAt" TIMESTAMPTZ(3),
  "rollbackReason" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_migration_batches_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "legacy_migration_batches_organizationId_createdAt_idx"
  ON "legacy_migration_batches"("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "legacy_migration_batches_packageChecksum_idx"
  ON "legacy_migration_batches"("packageChecksum");

CREATE TABLE IF NOT EXISTS "legacy_migration_items" (
  "id" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "stage" INTEGER NOT NULL,
  "legacyTable" TEXT NOT NULL,
  "legacyId" TEXT NOT NULL,
  "entityKind" TEXT NOT NULL,
  "targetId" TEXT,
  "status" TEXT NOT NULL,
  "wasCreated" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT,
  "payloadHash" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_migration_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "legacy_migration_items_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "legacy_migration_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "legacy_migration_items_batchId_legacyTable_legacyId_key"
  ON "legacy_migration_items"("batchId", "legacyTable", "legacyId");

CREATE INDEX IF NOT EXISTS "legacy_migration_items_organizationId_legacyTable_legacyId_idx"
  ON "legacy_migration_items"("organizationId", "legacyTable", "legacyId");

CREATE TABLE IF NOT EXISTS "legacy_entity_mappings" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "legacyTable" TEXT NOT NULL,
  "legacyId" TEXT NOT NULL,
  "targetEntity" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "verificationState" TEXT NOT NULL DEFAULT 'VERIFIED',
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_entity_mappings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "legacy_entity_mappings_organizationId_legacyTable_legacyId_key"
  ON "legacy_entity_mappings"("organizationId", "legacyTable", "legacyId");

CREATE INDEX IF NOT EXISTS "legacy_entity_mappings_organizationId_targetEntity_targetId_idx"
  ON "legacy_entity_mappings"("organizationId", "targetEntity", "targetId");

CREATE TABLE IF NOT EXISTS "legacy_attendance_snapshots" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "employeeId" UUID,
  "legacyEmployeeId" TEXT NOT NULL,
  "legacyEmployeeCode" TEXT,
  "legacySourceTable" TEXT NOT NULL,
  "legacyRowId" TEXT NOT NULL,
  "secondaryLegacyRowId" TEXT,
  "deviceId" UUID,
  "legacyDeviceId" TEXT,
  "businessDate" DATE NOT NULL,
  "originalCheckIn" TIMESTAMPTZ(3),
  "originalCheckOut" TIMESTAMPTZ(3),
  "originalScheduledStart" TEXT,
  "originalScheduledEnd" TEXT,
  "originalStatus" TEXT NOT NULL,
  "mappedStatus" "AttendanceStatus",
  "originalRequiredSeconds" INTEGER NOT NULL DEFAULT 0,
  "originalWorkedSeconds" INTEGER NOT NULL DEFAULT 0,
  "originalOvertimeSeconds" INTEGER NOT NULL DEFAULT 0,
  "originalLateSeconds" INTEGER NOT NULL DEFAULT 0,
  "originalEarlyDepartureSeconds" INTEGER NOT NULL DEFAULT 0,
  "isManualCorrection" BOOLEAN NOT NULL DEFAULT false,
  "manualCorrectionReason" TEXT,
  "isDeletedOrCancelled" BOOLEAN NOT NULL DEFAULT false,
  "legacyPayrollFinalized" BOOLEAN NOT NULL DEFAULT false,
  "approvalEvidence" JSONB,
  "approvalProtectionState" "LegacyApprovalProtectionState" NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
  "originalAuditMeta" JSONB,
  "originalPayload" JSONB NOT NULL,
  "reconciledOverlapNote" TEXT,
  "latestPreviewDiff" JSONB,
  "latestPreviewAt" TIMESTAMPTZ(3),
  "approvedReplacementResultId" UUID,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMPTZ(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_attendance_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "legacy_attendance_snapshots_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "legacy_migration_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "legacy_attendance_snapshots_organizationId_legacySourceTable_key"
  ON "legacy_attendance_snapshots"("organizationId", "legacySourceTable", "legacyRowId");

CREATE INDEX IF NOT EXISTS "legacy_attendance_snapshots_employeeId_businessDate_idx"
  ON "legacy_attendance_snapshots"("employeeId", "businessDate");

CREATE INDEX IF NOT EXISTS "legacy_attendance_snapshots_organizationId_businessDate_idx"
  ON "legacy_attendance_snapshots"("organizationId", "businessDate");

CREATE TABLE IF NOT EXISTS "legacy_migration_conflicts" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "conflictType" TEXT NOT NULL,
  "severity" "ExceptionSeverity" NOT NULL DEFAULT 'MEDIUM',
  "legacyTable" TEXT NOT NULL,
  "legacyRowId" TEXT,
  "details" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "resolution" JSONB,
  "resolvedBy" TEXT,
  "resolvedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_migration_conflicts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "legacy_migration_conflicts_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "legacy_migration_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "legacy_migration_conflicts_batchId_status_idx"
  ON "legacy_migration_conflicts"("batchId", "status");

CREATE INDEX IF NOT EXISTS "legacy_migration_conflicts_organizationId_status_idx"
  ON "legacy_migration_conflicts"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "legacy_reconciliation_reports" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "sourcePeriodFrom" DATE,
  "sourcePeriodTo" DATE,
  "counts" JSONB NOT NULL,
  "statusTotals" JSONB NOT NULL,
  "employeeHourComparisons" JSONB NOT NULL,
  "sourceVsDestination" JSONB NOT NULL,
  "reconciled" BOOLEAN NOT NULL DEFAULT false,
  "discrepancies" JSONB,
  "generatedBy" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "legacy_reconciliation_reports_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "legacy_reconciliation_reports_batchId_fkey"
    FOREIGN KEY ("batchId") REFERENCES "legacy_migration_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "legacy_reconciliation_reports_batchId_key"
  ON "legacy_reconciliation_reports"("batchId");

CREATE INDEX IF NOT EXISTS "legacy_reconciliation_reports_organizationId_createdAt_idx"
  ON "legacy_reconciliation_reports"("organizationId", "createdAt");

-- 8. Strict SourceGuard Separation for LEGACY_MIGRATION (§18)
CREATE OR REPLACE FUNCTION enforce_active_source_on_raw_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cur_mode text;
  cur_ver  integer;
  switching boolean;
BEGIN
  IF NEW."sourceKind"::text IN ('MANUAL_CORRECTION', 'SIMULATION') THEN
    RETURN NEW;
  END IF;

  IF NEW."sourceKind"::text = 'LEGACY_MIGRATION' THEN
    IF current_setting('waly.authorized_legacy_migration', true) = 'true'
       AND NEW."legacyMigrationBatchId" IS NOT NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'LEGACY_MIGRATION_UNAUTHORIZED: Historical raw punches require an authorized migration transaction and batch id'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT "mode"::text, "configVersion", "switchInProgress"
    INTO cur_mode, cur_ver, switching
    FROM "active_source_configuration"
   WHERE "id" = 1;

  IF cur_mode IS NULL OR cur_mode = 'DISABLED' THEN
    RAISE EXCEPTION 'SOURCE_DISABLED: Cannot persist acquisition events while active source is DISABLED'
      USING ERRCODE = 'P0001';
  END IF;

  IF switching THEN
    RAISE EXCEPTION 'SOURCE_SWITCH_IN_PROGRESS: Acquisition is temporarily paused during source cutover'
      USING ERRCODE = 'P0001';
  END IF;

  IF cur_mode <> NEW."sourceKind"::text THEN
    RAISE EXCEPTION 'INACTIVE_SOURCE_REJECTED: Source % is inactive (active mode: %)', NEW."sourceKind", cur_mode
      USING ERRCODE = 'P0001';
  END IF;

  IF cur_ver <> NEW."sourceConfigVersion" THEN
    RAISE EXCEPTION 'STALE_SOURCE_VERSION: Event configVersion % does not match active version %', NEW."sourceConfigVersion", cur_ver
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

-- 9. Preserve Immutability of Raw Events while allowing Scoped Migration Rollback
CREATE OR REPLACE FUNCTION enforce_raw_punch_events_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('waly.authorized_retention_purge', true) = 'true' THEN
      RETURN OLD;
    END IF;
    IF current_setting('waly.authorized_migration_rollback', true) = 'true'
       AND OLD."sourceKind"::text = 'LEGACY_MIGRATION'
       AND OLD."legacyMigrationBatchId" IS NOT NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'RAW_EVENT_IMMUTABLE: Deleting raw biometric events is prohibited outside authorized retention purge'
      USING ERRCODE = 'P0002';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id"
      OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
      OR NEW."sourceKind" IS DISTINCT FROM OLD."sourceKind"
      OR NEW."integrationSourceId" IS DISTINCT FROM OLD."integrationSourceId"
      OR NEW."sourceConfigVersion" IS DISTINCT FROM OLD."sourceConfigVersion"
      OR NEW."externalEventId" IS DISTINCT FROM OLD."externalEventId"
      OR NEW."deviceId" IS DISTINCT FROM OLD."deviceId"
      OR NEW."deviceSerial" IS DISTINCT FROM OLD."deviceSerial"
      OR NEW."deviceExternalId" IS DISTINCT FROM OLD."deviceExternalId"
      OR NEW."devicePin" IS DISTINCT FROM OLD."devicePin"
      OR NEW."originalTimestamp" IS DISTINCT FROM OLD."originalTimestamp"
      OR NEW."occurredAt" IS DISTINCT FROM OLD."occurredAt"
      OR NEW."sourceTimezone" IS DISTINCT FROM OLD."sourceTimezone"
      OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt"
      OR NEW."rawStatus" IS DISTINCT FROM OLD."rawStatus"
      OR NEW."verifyMethod" IS DISTINCT FROM OLD."verifyMethod"
      OR NEW."workCode" IS DISTINCT FROM OLD."workCode"
      OR NEW."payload"::text IS DISTINCT FROM OLD."payload"::text
      OR NEW."importBatchId" IS DISTINCT FROM OLD."importBatchId"
      OR NEW."importRowIdentity" IS DISTINCT FROM OLD."importRowIdentity"
      OR NEW."legacyMigrationBatchId" IS DISTINCT FROM OLD."legacyMigrationBatchId"
      OR NEW."legacySourceTable" IS DISTINCT FROM OLD."legacySourceTable"
      OR NEW."legacySourceId" IS DISTINCT FROM OLD."legacySourceId"
      OR NEW."fingerprint" IS DISTINCT FROM OLD."fingerprint"
      OR NEW."isManual" IS DISTINCT FROM OLD."isManual"
      OR NEW."adjustmentId" IS DISTINCT FROM OLD."adjustmentId"
    THEN
      RAISE EXCEPTION 'RAW_EVENT_IMMUTABLE: Raw biometric event payload fields cannot be modified'
        USING ERRCODE = 'P0002';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- 10. Immutability Trigger on Historical Legacy Attendance Snapshots (§14-§15)
CREATE OR REPLACE FUNCTION enforce_legacy_snapshots_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('waly.authorized_migration_rollback', true) = 'true' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'LEGACY_SNAPSHOT_IMMUTABLE: Historical attendance snapshots cannot be deleted outside authorized migration rollback'
      USING ERRCODE = 'P0004';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW."id" IS DISTINCT FROM OLD."id"
      OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
      OR NEW."batchId" IS DISTINCT FROM OLD."batchId"
      OR (OLD."employeeId" IS NOT NULL AND NEW."employeeId" IS DISTINCT FROM OLD."employeeId")
      OR NEW."legacyEmployeeId" IS DISTINCT FROM OLD."legacyEmployeeId"
      OR NEW."legacySourceTable" IS DISTINCT FROM OLD."legacySourceTable"
      OR NEW."legacyRowId" IS DISTINCT FROM OLD."legacyRowId"
      OR NEW."businessDate" IS DISTINCT FROM OLD."businessDate"
      OR NEW."originalCheckIn" IS DISTINCT FROM OLD."originalCheckIn"
      OR NEW."originalCheckOut" IS DISTINCT FROM OLD."originalCheckOut"
      OR NEW."originalScheduledStart" IS DISTINCT FROM OLD."originalScheduledStart"
      OR NEW."originalScheduledEnd" IS DISTINCT FROM OLD."originalScheduledEnd"
      OR NEW."originalStatus" IS DISTINCT FROM OLD."originalStatus"
      OR NEW."originalRequiredSeconds" IS DISTINCT FROM OLD."originalRequiredSeconds"
      OR NEW."originalWorkedSeconds" IS DISTINCT FROM OLD."originalWorkedSeconds"
      OR NEW."originalOvertimeSeconds" IS DISTINCT FROM OLD."originalOvertimeSeconds"
      OR NEW."originalLateSeconds" IS DISTINCT FROM OLD."originalLateSeconds"
      OR NEW."originalEarlyDepartureSeconds" IS DISTINCT FROM OLD."originalEarlyDepartureSeconds"
      OR NEW."isManualCorrection" IS DISTINCT FROM OLD."isManualCorrection"
      OR NEW."manualCorrectionReason" IS DISTINCT FROM OLD."manualCorrectionReason"
      OR NEW."isDeletedOrCancelled" IS DISTINCT FROM OLD."isDeletedOrCancelled"
      OR NEW."legacyPayrollFinalized" IS DISTINCT FROM OLD."legacyPayrollFinalized"
      OR NEW."originalPayload"::text IS DISTINCT FROM OLD."originalPayload"::text
    THEN
      RAISE EXCEPTION 'LEGACY_SNAPSHOT_IMMUTABLE: Original historical attendance values cannot be overwritten'
        USING ERRCODE = 'P0004';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_legacy_snapshots_immutable ON "legacy_attendance_snapshots";
CREATE TRIGGER trg_legacy_snapshots_immutable
  BEFORE UPDATE OR DELETE ON "legacy_attendance_snapshots"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_legacy_snapshots_immutability();
