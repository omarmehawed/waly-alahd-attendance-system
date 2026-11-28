-- =============================================================================
-- Database-level Invariants, Constraints, Partial Indexes & Triggers
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Singleton configuration tables
ALTER TABLE "active_source_configuration"
  ADD CONSTRAINT "active_source_singleton_chk" CHECK ("id" = 1);

ALTER TABLE "setup_state"
  ADD CONSTRAINT "setup_state_singleton_chk" CHECK ("id" = 1);

-- 2. Effective-date & validity-range sanity checks
ALTER TABLE "employee_device_mappings"
  ADD CONSTRAINT "edm_valid_range_chk"
  CHECK ("validTo" IS NULL OR "validTo" > "validFrom");

ALTER TABLE "device_configuration_versions"
  ADD CONSTRAINT "dcv_valid_range_chk"
  CHECK ("validTo" IS NULL OR "validTo" > "validFrom");

ALTER TABLE "rule_versions"
  ADD CONSTRAINT "rv_effective_range_chk"
  CHECK ("effectiveTo" IS NULL OR "effectiveTo" > "effectiveFrom");

ALTER TABLE "attendance_policy_versions"
  ADD CONSTRAINT "apv_effective_range_chk"
  CHECK ("effectiveTo" IS NULL OR "effectiveTo" >= "effectiveFrom");

ALTER TABLE "data_coverage_segments"
  ADD CONSTRAINT "dcs_range_chk"
  CHECK ("rangeEnd" > "rangeStart");

-- 3. Non-overlapping PIN mappings per (scopeKey, pin) using GiST exclusion
ALTER TABLE "employee_device_mappings"
  ADD CONSTRAINT "employee_device_mappings_no_overlap"
  EXCLUDE USING gist (
    "scopeKey" WITH =,
    "pin" WITH =,
    tstzrange("validFrom", COALESCE("validTo", 'infinity'::timestamptz), '[)') WITH &&
  );

-- 4. Authoritative delivery deduplication & import row idempotency (§06, §23.3)
-- Note: fingerprint is intentionally NON-UNIQUE so distinct physical punches at
-- the same timestamp or across sources are NEVER silently discarded!
CREATE UNIQUE INDEX "raw_punch_events_source_ext_uidx"
  ON "raw_punch_events" ("integrationSourceId", "externalEventId")
  WHERE "externalEventId" IS NOT NULL;

CREATE UNIQUE INDEX "raw_punch_events_import_row_uidx"
  ON "raw_punch_events" ("importBatchId", "importRowIdentity")
  WHERE "importRowIdentity" IS NOT NULL;

-- Partial index for fast crash-recovery sweeper scan of pending/failed events
CREATE INDEX "raw_punch_events_unprocessed_idx"
  ON "raw_punch_events" ("receivedAt")
  WHERE "processingStatus" IN ('PENDING', 'FAILED');

-- 5. Exclusive Active Source Guard on raw_punch_events (§05, §08, §23.4)
CREATE OR REPLACE FUNCTION enforce_active_source_on_raw_event()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cur_mode text;
  cur_ver  integer;
  switching boolean;
BEGIN
  -- Manual HR corrections and sandbox simulations are independent operations
  IF NEW."sourceKind"::text IN ('MANUAL_CORRECTION', 'SIMULATION') THEN
    RETURN NEW;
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

CREATE TRIGGER trg_enforce_source_mode_on_raw_events
  BEFORE INSERT ON "raw_punch_events"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_active_source_on_raw_event();

-- 6. Immutability of raw biometric transactions (§17)
CREATE OR REPLACE FUNCTION enforce_raw_punch_events_immutability()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('waly.authorized_retention_purge', true) = 'true' THEN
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

CREATE TRIGGER trg_raw_punch_events_immutable
  BEFORE UPDATE OR DELETE ON "raw_punch_events"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_raw_punch_events_immutability();

-- 7. Append-only Audit Logs (§16, §23)
CREATE OR REPLACE FUNCTION enforce_audit_logs_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('waly.authorized_retention_purge', true) = 'true' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'AUDIT_LOG_IMMUTABLE: Audit logs are append-only and cannot be modified or deleted'
    USING ERRCODE = 'P0003';
END;
$$;

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_audit_logs_append_only();
