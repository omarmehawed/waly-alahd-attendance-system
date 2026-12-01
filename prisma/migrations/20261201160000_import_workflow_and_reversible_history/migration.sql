-- =============================================================================
-- Additive Migration: Reversible Git-Style Import Operations, Multi-Device
-- Import Sessions, Two-Stage Import Drafts & Employee-Centered Review Workflow
-- =============================================================================

-- 1. Extend ImportStage enum additively
ALTER TYPE "ImportStage" ADD VALUE IF NOT EXISTS 'REVERTING';
ALTER TYPE "ImportStage" ADD VALUE IF NOT EXISTS 'REAPPLYING';
ALTER TYPE "ImportStage" ADD VALUE IF NOT EXISTS 'REVIEW_REQUIRED';

-- 2. Device: explicit manualImportEnabled flag (existing devices default true)
ALTER TABLE "devices"
  ADD COLUMN IF NOT EXISTS "manualImportEnabled" BOOLEAN NOT NULL DEFAULT true;

-- 3. ImportBatch: reversible lifecycle, independent period metadata & replay snapshot
ALTER TABLE "import_batches"
  ADD COLUMN IF NOT EXISTS "importDraftId" UUID,
  ADD COLUMN IF NOT EXISTS "parentBatchId" UUID,
  ADD COLUMN IF NOT EXISTS "declaredStartDate" TEXT,
  ADD COLUMN IF NOT EXISTS "declaredEndDate" TEXT,
  ADD COLUMN IF NOT EXISTS "detectedMinTimestamp" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "detectedMaxTimestamp" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "detectedDeviceSerial" TEXT,
  ADD COLUMN IF NOT EXISTS "deviceVerificationStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "operationState" TEXT,
  ADD COLUMN IF NOT EXISTS "replayPayload" JSONB,
  ADD COLUMN IF NOT EXISTS "lastOperationAt" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "revertCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reapplyCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "activeJobId" TEXT;

-- 4. AttendanceAdjustment: optional link to committed import batch/session & revert marker
ALTER TABLE "attendance_adjustments"
  ADD COLUMN IF NOT EXISTS "importBatchId" UUID,
  ADD COLUMN IF NOT EXISTS "importSessionId" UUID,
  ADD COLUMN IF NOT EXISTS "revertedAt" TIMESTAMPTZ(3);

CREATE INDEX IF NOT EXISTS "attendance_adjustments_importBatchId_idx"
  ON "attendance_adjustments" ("importBatchId");

-- 5. Parent multi-device import sessions
CREATE TABLE IF NOT EXISTS "import_sessions" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "importDraftId" UUID,
  "title" TEXT,
  "status" TEXT NOT NULL DEFAULT 'APPLIED',
  "createdBy" TEXT,
  "confirmedBy" TEXT,
  "confirmedAt" TIMESTAMPTZ(3),
  "lastOperationAt" TIMESTAMPTZ(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "import_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "import_sessions_organizationId_createdAt_idx"
  ON "import_sessions" ("organizationId", "createdAt");

-- 6. Many-to-many batch <-> raw event contribution provenance
CREATE TABLE IF NOT EXISTS "import_batch_event_contributions" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "importBatchId" UUID NOT NULL,
  "rawEventId" UUID NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sourceKind" "SourceKind" NOT NULL DEFAULT 'MANUAL_FILE_IMPORT',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "import_batch_event_contributions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "import_batch_event_contributions_importBatchId_rawEventId_key"
  ON "import_batch_event_contributions" ("importBatchId", "rawEventId");

CREATE INDEX IF NOT EXISTS "import_batch_event_contributions_rawEventId_isActive_idx"
  ON "import_batch_event_contributions" ("rawEventId", "isActive");

CREATE INDEX IF NOT EXISTS "import_batch_event_contributions_importBatchId_isActive_idx"
  ON "import_batch_event_contributions" ("importBatchId", "isActive");

-- Backfill existing raw_punch_events with importBatchId into contribution provenance safely
INSERT INTO "import_batch_event_contributions" (
  "id",
  "organizationId",
  "importBatchId",
  "rawEventId",
  "isActive",
  "sourceKind",
  "createdAt",
  "updatedAt"
)
SELECT
  gen_random_uuid(),
  r."organizationId",
  r."importBatchId",
  r."id",
  CASE WHEN b."stage" = 'REVERSED' THEN false ELSE true END,
  r."sourceKind",
  r."receivedAt",
  CURRENT_TIMESTAMP
FROM "raw_punch_events" r
JOIN "import_batches" b ON b."id" = r."importBatchId"
WHERE r."importBatchId" IS NOT NULL
ON CONFLICT ("importBatchId", "rawEventId") DO NOTHING;

-- 7. Append-only Git-style operation timeline
CREATE TABLE IF NOT EXISTS "import_operation_logs" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "importSessionId" UUID,
  "importBatchId" UUID,
  "operation" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'SUCCEEDED',
  "actorId" TEXT,
  "reason" TEXT,
  "affectedEmployees" INTEGER NOT NULL DEFAULT 0,
  "affectedTransactions" INTEGER NOT NULL DEFAULT 0,
  "affectedDates" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "summary" JSONB,
  "errorMessage" TEXT,
  "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "import_operation_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "import_operation_logs_organizationId_createdAt_idx"
  ON "import_operation_logs" ("organizationId", "createdAt");

CREATE INDEX IF NOT EXISTS "import_operation_logs_importBatchId_createdAt_idx"
  ON "import_operation_logs" ("importBatchId", "createdAt");

CREATE INDEX IF NOT EXISTS "import_operation_logs_importSessionId_createdAt_idx"
  ON "import_operation_logs" ("importSessionId", "createdAt");

-- 8. Stage A / Stage B isolated Import Review Drafts
CREATE TABLE IF NOT EXISTS "import_drafts" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'REVIEWING',
  "title" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'Africa/Cairo',
  "files" JSONB NOT NULL,
  "employeeDecisions" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "proposedEdits" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "excludedRowIdentities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "includedBoundaryRowIdentities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "activeEmployeeId" TEXT,
  "summary" JSONB,
  "committedSessionId" UUID,
  "createdBy" TEXT,
  "updatedBy" TEXT,
  "committedBy" TEXT,
  "committedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "import_drafts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "import_drafts_organizationId_status_updatedAt_idx"
  ON "import_drafts" ("organizationId", "status", "updatedAt");
