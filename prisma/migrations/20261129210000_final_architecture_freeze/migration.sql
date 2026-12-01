-- =============================================================================
-- Final Architecture Freeze & System Restructuring Migration (§01–§25)
-- Non-Destructive, Additive & Backward-Compatible
-- =============================================================================

-- 1. Additive Enum Evolutions
ALTER TYPE "WorkArrangementMode" ADD VALUE IF NOT EXISTS 'FIXED_HOURS';
ALTER TYPE "AttendanceStatus" ADD VALUE IF NOT EXISTS 'AWAITING_SHIFT';

-- 2. Complementary Acquisition Authorization Model (§02 & §03)
ALTER TABLE "active_source_configuration"
  ADD COLUMN IF NOT EXISTS "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "manualImportEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "admsRetired" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "maintenanceLocked" BOOLEAN NOT NULL DEFAULT false;

-- Preserve any existing ZKBIO_TIME state while keeping Manual Import always available
UPDATE "active_source_configuration"
   SET "autoSyncEnabled" = CASE WHEN "mode"::text = 'ZKBIO_TIME' THEN true ELSE "autoSyncEnabled" END,
       "manualImportEnabled" = true,
       "admsRetired" = true,
       "mode" = CASE WHEN "mode"::text = 'ADMS_PUSH' THEN 'MANUAL_FILE_IMPORT'::"SourceMode" ELSE "mode" END
 WHERE "id" = 1;

-- Mark any legacy ADMS integration_sources row INACTIVE without deleting historical records
UPDATE "integration_sources"
   SET "runtimeState" = 'INACTIVE',
       "healthStatus" = 'RETIRED'
 WHERE "kind"::text = 'ADMS_PUSH';

-- 3. Simplified 4-Mode Employee Work Arrangement Extensions (§14)
ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "fixedStartLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "fixedEndLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "workingDays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN IF NOT EXISTS "graceInMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "graceOutMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxSessionHours" INTEGER,
  ADD COLUMN IF NOT EXISTS "rollingWindowHours" INTEGER;

ALTER TABLE "employee_work_arrangements"
  ADD COLUMN IF NOT EXISTS "fixedStartLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "fixedEndLocal" TEXT,
  ADD COLUMN IF NOT EXISTS "workingDays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN IF NOT EXISTS "graceInMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "graceOutMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "maxSessionHours" INTEGER,
  ADD COLUMN IF NOT EXISTS "rollingWindowHours" INTEGER;

-- 4. Device Import Profiles & Multi-Device Session Grouping (§04 & §05)
ALTER TABLE "devices"
  ADD COLUMN IF NOT EXISTS "defaultImportTemplateId" UUID,
  ADD COLUMN IF NOT EXISTS "importProfile" JSONB;

ALTER TABLE "import_batches"
  ADD COLUMN IF NOT EXISTS "importSessionGroupId" UUID,
  ADD COLUMN IF NOT EXISTS "outOfPeriodCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lockedConflictCount" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "import_batches_importSessionGroupId_idx"
  ON "import_batches"("importSessionGroupId");

-- 5. Replace Exclusive SourceGuard with Complementary Acquisition Authorization Trigger (§02 & §03)
--    * MANUAL_FILE_IMPORT and ZKBIO_TIME operate side-by-side without source-mode switching!
--    * Direct cloud ADMS_PUSH is retired for new ingestion while preserving historical rows!
--    * Device & Agent authorization + Maintenance restrictions + Legacy Migration guard enforced at DB level!
CREATE OR REPLACE FUNCTION enforce_active_source_on_raw_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  auto_enabled boolean;
  manual_enabled boolean;
  maint_locked boolean;
  dev_active boolean;
  dev_paused boolean;
  dev_status text;
  agent_status text;
BEGIN
  -- 1. Manual time adjustments & zero-write sandbox simulations
  IF NEW."sourceKind"::text = 'MANUAL_CORRECTION' AND NEW."isManual" = true THEN
    RETURN NEW;
  END IF;
  IF NEW."sourceKind"::text = 'SIMULATION' THEN
    RETURN NEW;
  END IF;

  -- 2. Authorized Historical Legacy Migration (Layer A)
  IF NEW."sourceKind"::text = 'LEGACY_MIGRATION' THEN
    IF current_setting('waly.authorized_legacy_migration', true) = 'true'
       AND NEW."legacyMigrationBatchId" IS NOT NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'LEGACY_MIGRATION_UNAUTHORIZED: Historical raw punches can only be inserted through an authorized migration batch'
      USING ERRCODE = 'P0001';
  END IF;

  -- 3. Direct Cloud ADMS is retired (§03) — historical rows remain preserved
  IF NEW."sourceKind"::text = 'ADMS_PUSH' THEN
    RAISE EXCEPTION 'ADMS_RETIRED: Direct cloud ADMS acquisition is retired (§03). Use Local ZKBio Time Sync Agent or Manual File Import.'
      USING ERRCODE = 'P0001';
  END IF;

  -- 4. Load Acquisition Authorization state
  SELECT "autoSyncEnabled", "manualImportEnabled", "maintenanceLocked"
    INTO auto_enabled, manual_enabled, maint_locked
    FROM "active_source_configuration"
   WHERE "id" = 1;

  IF COALESCE(maint_locked, false) THEN
    RAISE EXCEPTION 'MAINTENANCE_LOCKED: Attendance acquisition is temporarily paused for maintenance'
      USING ERRCODE = 'P0001';
  END IF;

  -- 5. Method B: Manual File Import (independent of automatic sync!)
  IF NEW."sourceKind"::text = 'MANUAL_FILE_IMPORT' THEN
    IF NOT COALESCE(manual_enabled, true) THEN
      RAISE EXCEPTION 'MANUAL_IMPORT_DISABLED: Manual file import is currently disabled by administrator policy'
        USING ERRCODE = 'P0001';
    END IF;
  -- 6. Method A: Automatic ZKBio Time Synchronization
  ELSIF NEW."sourceKind"::text = 'ZKBIO_TIME' THEN
    IF NOT COALESCE(auto_enabled, false) THEN
      RAISE EXCEPTION 'AUTO_SYNC_DISABLED: Automatic ZKBio Time synchronization is currently disabled'
        USING ERRCODE = 'P0001';
    END IF;
    IF NEW."agentId" IS NOT NULL THEN
      SELECT "status"::text INTO agent_status FROM "local_agents" WHERE "id" = NEW."agentId";
      IF agent_status IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'AGENT_UNAUTHORIZED: Local sync agent % is not active', NEW."agentId"
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'UNSUPPORTED_SOURCE_KIND: Unsupported acquisition source %', NEW."sourceKind"
      USING ERRCODE = 'P0001';
  END IF;

  -- 7. Device authorization check when deviceId is bound
  IF NEW."deviceId" IS NOT NULL THEN
    SELECT "isActive", "acquisitionPaused", "status"::text
      INTO dev_active, dev_paused, dev_status
      FROM "devices"
     WHERE "id" = NEW."deviceId";
    IF dev_status IS DISTINCT FROM 'ACTIVE' OR NOT COALESCE(dev_active, false) OR COALESCE(dev_paused, false) THEN
      RAISE EXCEPTION 'DEVICE_ACQUISITION_PAUSED: Device % is inactive or paused for acquisition', NEW."deviceId"
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
