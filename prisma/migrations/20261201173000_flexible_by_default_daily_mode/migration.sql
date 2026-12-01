-- =============================================================================
-- Additive Migration: Flexible-by-Default Daily Attendance Mode (§01–§16)
-- =============================================================================

ALTER TABLE "organizations"
  ADD COLUMN IF NOT EXISTS "flexibleByDefaultCutoverDate" TEXT NOT NULL DEFAULT '2026-12-01';

ALTER TABLE "attendance_results"
  ADD COLUMN IF NOT EXISTS "effectiveDailyMode" TEXT;

-- Non-destructive backfill of effectiveDailyMode on existing attendance_results
UPDATE "attendance_results"
SET "effectiveDailyMode" = CASE
  WHEN "attendanceStatus" = 'ON_LEAVE' THEN 'APPROVED_LEAVE'
  WHEN "attendanceStatus" IN ('OFF_DAY', 'WEEKEND') AND "shiftCode" IS NULL AND "workedSeconds" = 0 THEN 'FLEXIBLE'
  WHEN "shiftCode" IS NOT NULL OR "rosterAssignmentId" IS NOT NULL THEN 'SCHEDULED_SHIFT'
  ELSE 'FLEXIBLE'
END
WHERE "effectiveDailyMode" IS NULL;
