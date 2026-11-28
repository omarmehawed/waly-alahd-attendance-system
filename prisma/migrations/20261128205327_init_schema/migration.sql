-- CreateEnum
CREATE TYPE "SourceMode" AS ENUM ('DISABLED', 'ZKBIO_TIME', 'ADMS_PUSH', 'MANUAL_FILE_IMPORT');

-- CreateEnum
CREATE TYPE "SourceKind" AS ENUM ('ZKBIO_TIME', 'ADMS_PUSH', 'MANUAL_FILE_IMPORT', 'MANUAL_CORRECTION', 'SIMULATION');

-- CreateEnum
CREATE TYPE "SourceRuntimeState" AS ENUM ('INACTIVE', 'ACTIVE', 'DRAINING', 'PAUSED');

-- CreateEnum
CREATE TYPE "LifecycleStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "EmploymentStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED', 'RETIRED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "EmployeeOrigin" AS ENUM ('HOSPITAL_HR', 'STANDALONE', 'IMPORT');

-- CreateEnum
CREATE TYPE "ScopeType" AS ENUM ('SYSTEM', 'ORGANIZATION', 'BRANCH', 'DEPARTMENT', 'TEAM', 'EMPLOYEE_GROUP', 'EMPLOYEE', 'DEVICE', 'DEVICE_GROUP');

-- CreateEnum
CREATE TYPE "DeviceMode" AS ENUM ('CHECK_IN_ONLY', 'CHECK_OUT_ONLY', 'CHECK_IN_AND_OUT', 'AUTO_DIRECTION', 'RESPECT_DEVICE_STATUS', 'FIRST_IN_LAST_OUT', 'BREAK_START_ONLY', 'BREAK_END_ONLY', 'TEMPORARY_EXIT', 'TEMPORARY_RETURN', 'DEPARTMENT_ENTRY', 'DEPARTMENT_EXIT', 'INTERNAL_MOVEMENT', 'MONITORING_ONLY', 'IGNORE_FOR_ATTENDANCE', 'CUSTOM_MAPPING');

-- CreateEnum
CREATE TYPE "ConnectionState" AS ENUM ('UNKNOWN', 'ONLINE', 'OFFLINE', 'NEVER_CONNECTED', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "CapabilityStatus" AS ENUM ('SUPPORTED', 'UNSUPPORTED', 'UNKNOWN', 'REQUIRES_CONFIGURATION', 'REQUIRES_LOCAL_ACCESS', 'UNAVAILABLE_IN_MODE');

-- CreateEnum
CREATE TYPE "CommandStatus" AS ENUM ('QUEUED', 'SENT', 'ACKNOWLEDGED', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'CANCELLED', 'REJECTED_UNSUPPORTED');

-- CreateEnum
CREATE TYPE "MappingScopeType" AS ENUM ('DEVICE', 'DEVICE_GROUP', 'SOURCE_NAMESPACE');

-- CreateEnum
CREATE TYPE "PunchDirection" AS ENUM ('IN', 'OUT', 'BREAK_START', 'BREAK_END', 'TEMP_EXIT', 'TEMP_RETURN', 'NEUTRAL', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "RawEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'QUARANTINED', 'FAILED', 'EXCLUDED');

-- CreateEnum
CREATE TYPE "DuplicateLinkKind" AS ENUM ('SAME_DELIVERY', 'REPEATED_PHYSICAL', 'CROSS_SOURCE', 'CROSS_BATCH', 'IDENTICAL_TIMESTAMP_CONFLICT');

-- CreateEnum
CREATE TYPE "DuplicateLinkStatus" AS ENUM ('SUSPECTED', 'CONFIRMED_DUPLICATE', 'CONFIRMED_DISTINCT');

-- CreateEnum
CREATE TYPE "InterpretationStatus" AS ENUM ('ACCEPTED', 'EXCLUDED_DUPLICATE', 'EXCLUDED_RULE', 'EXCLUDED_MANUAL', 'UNRESOLVED_IDENTITY', 'UNRESOLVED_DIRECTION', 'QUARANTINED', 'REVIEW_REQUIRED');

-- CreateEnum
CREATE TYPE "PresenceState" AS ENUM ('OUT', 'IN', 'ON_BREAK', 'TEMPORARY_EXIT', 'INCOMPLETE', 'UNKNOWN', 'REVIEW_REQUIRED');

-- CreateEnum
CREATE TYPE "SessionKind" AS ENUM ('WORK', 'BREAK', 'TEMPORARY_EXIT');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('CLOSED', 'OPEN', 'INCOMPLETE_MISSING_IN', 'INCOMPLETE_MISSING_OUT', 'ESTIMATED');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'EARLY_DEPARTURE', 'LATE_AND_EARLY', 'ABSENT', 'HALF_DAY', 'ON_LEAVE', 'HOLIDAY', 'WEEKEND', 'OFF_DAY', 'INCOMPLETE', 'PENDING_DATA', 'UNSCHEDULED_WORK', 'NOT_EVALUATED');

-- CreateEnum
CREATE TYPE "CalculationStatus" AS ENUM ('PROVISIONAL', 'COMPLETE', 'ESTIMATED', 'REVIEW_REQUIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "CoverageCompleteness" AS ENUM ('NOT_RECEIVED', 'PARTIAL', 'RECEIVED', 'VERIFIED_COMPLETE');

-- CreateEnum
CREATE TYPE "ProcessingState" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "ApprovalState" AS ENUM ('UNREVIEWED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "LockState" AS ENUM ('OPEN', 'LOCKED', 'REOPENED');

-- CreateEnum
CREATE TYPE "PeriodStatus" AS ENUM ('OPEN', 'PROCESSING', 'REVIEW', 'APPROVED', 'LOCKED', 'EXPORTED', 'REOPENED');

-- CreateEnum
CREATE TYPE "ExceptionSeverity" AS ENUM ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ExceptionStatus" AS ENUM ('OPEN', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'IGNORED', 'AUTO_RESOLVED');

-- CreateEnum
CREATE TYPE "AdjustmentKind" AS ENUM ('MANUAL_CHECK_IN', 'MANUAL_CHECK_OUT', 'MANUAL_SESSION', 'TIME_CORRECTION', 'MISSING_PUNCH', 'APPROVED_OVERTIME', 'ABSENCE_ADJUSTMENT', 'APPROVED_LATE', 'APPROVED_EARLY_DEPARTURE', 'LEAVE_CORRECTION', 'MAPPING_CORRECTION', 'EXCLUDE_EVENT', 'INCLUDE_EVENT', 'POST_LOCK_ADJUSTMENT');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'APPLIED');

-- CreateEnum
CREATE TYPE "RuleStage" AS ENUM ('EVENT_VALIDATION', 'IDENTITY_RESOLUTION', 'DEVICE_DIRECTION', 'DUPLICATE_HANDLING', 'SHIFT_RESOLUTION', 'SESSION_CREATION', 'BREAK_PROCESSING', 'ATTENDANCE_CLASSIFICATION', 'OVERTIME_CALCULATION', 'APPROVAL_REQUIREMENTS');

-- CreateEnum
CREATE TYPE "VersionStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'SUPERSEDED', 'RETIRED');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'PARTIAL', 'ROLLED_BACK');

-- CreateEnum
CREATE TYPE "ImportStage" AS ENUM ('UPLOADED', 'DETECTED', 'MAPPED', 'VALIDATED', 'PREVIEWED', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'FAILED', 'REVERSED');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SettingApplyMode" AS ENUM ('IMMEDIATE', 'RESTART_REQUIRED', 'INFRASTRUCTURE');

-- CreateEnum
CREATE TYPE "PerformanceProfileKind" AS ENUM ('RESOURCE_SAVER', 'BALANCED', 'HIGH_PERFORMANCE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'TELEGRAM');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "role" TEXT,
    "banned" BOOLEAN DEFAULT false,
    "banReason" TEXT,
    "banExpires" TIMESTAMPTZ(3),
    "twoFactorEnabled" BOOLEAN DEFAULT false,
    "username" TEXT,
    "displayNameAr" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'ar',
    "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false,
    "employeeId" UUID,
    "lastLoginAt" TIMESTAMPTZ(3),
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,
    "impersonatedBy" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMPTZ(3),
    "refreshTokenExpiresAt" TIMESTAMPTZ(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verifications" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "two_factors" (
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "backupCodes" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verified" BOOLEAN DEFAULT true,

    CONSTRAINT "two_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_limits" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lastRequest" BIGINT NOT NULL,

    CONSTRAINT "rate_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "description" TEXT,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "user_role_assignments" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "roleId" UUID NOT NULL,
    "scopeType" "ScopeType" NOT NULL DEFAULT 'ORGANIZATION',
    "organizationId" UUID,
    "branchId" UUID,
    "departmentId" UUID,
    "validFrom" TIMESTAMPTZ(3),
    "validTo" TIMESTAMPTZ(3),
    "delegatedFromUserId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "user_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_credentials" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "secretEncrypted" TEXT,
    "scopes" TEXT[],
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMPTZ(3),
    "lastUsedAt" TIMESTAMPTZ(3),
    "rotatedFromId" UUID,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "api_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "logoPath" TEXT,
    "legalName" TEXT,
    "commercialRegNo" TEXT,
    "taxNo" TEXT,
    "address" TEXT,
    "city" TEXT,
    "country" TEXT NOT NULL DEFAULT 'EG',
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Cairo',
    "defaultLocale" TEXT NOT NULL DEFAULT 'ar',
    "dateFormat" TEXT NOT NULL DEFAULT 'dd/MM/yyyy',
    "timeFormat" TEXT NOT NULL DEFAULT 'HH:mm',
    "weekStartsOn" INTEGER NOT NULL DEFAULT 6,
    "workingDays" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4]::INTEGER[],
    "defaultWorkStart" TEXT,
    "defaultWorkEnd" TEXT,
    "defaultPolicyId" UUID,
    "defaultCalendarId" UUID,
    "attendancePeriodType" TEXT NOT NULL DEFAULT 'MONTHLY',
    "attendancePeriodStartDay" INTEGER NOT NULL DEFAULT 1,
    "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 1,
    "businessDayBoundary" TEXT NOT NULL DEFAULT '00:00',
    "reportHeader" TEXT,
    "reportFooter" TEXT,
    "reportBranding" JSONB,
    "preferences" JSONB,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branches" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "address" TEXT,
    "managerEmployeeId" UUID,
    "timezone" TEXT,
    "phone" TEXT,
    "defaultPolicyId" UUID,
    "calendarId" UUID,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "externalId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "parentId" UUID,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DEPARTMENT',
    "managerEmployeeId" UUID,
    "defaultPolicyId" UUID,
    "externalId" TEXT,
    "hrOwned" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "departmentId" UUID,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "leaderEmployeeId" UUID,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_titles" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "externalId" TEXT,
    "hrOwned" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "job_titles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employment_categories" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employment_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_groups" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "description" TEXT,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_group_members" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_group_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "hospitalStaffId" TEXT,
    "employeeCode" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "fullNameAr" TEXT,
    "branchId" UUID,
    "departmentId" UUID,
    "teamId" UUID,
    "jobTitleId" UUID,
    "employmentCategoryId" UUID,
    "staffType" TEXT,
    "managerEmployeeId" UUID,
    "employmentStatus" "EmploymentStatus" NOT NULL DEFAULT 'ACTIVE',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "hireDate" DATE,
    "terminationDate" DATE,
    "origin" "EmployeeOrigin" NOT NULL DEFAULT 'STANDALONE',
    "hrOwnedFields" TEXT[],
    "attendanceNotes" TEXT,
    "calendarId" UUID,
    "hrEventVersion" BIGINT,
    "hrUpdatedAt" TIMESTAMPTZ(3),
    "lastSyncedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_external_identities" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "system" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_external_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_status_history" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "fromStatus" "EmploymentStatus",
    "toStatus" "EmploymentStatus" NOT NULL,
    "isActive" BOOLEAN NOT NULL,
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "hrEventId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "employee_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_org_assignments" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID,
    "departmentId" UUID,
    "teamId" UUID,
    "jobTitleId" UUID,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_org_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_device_mappings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "scopeType" "MappingScopeType" NOT NULL,
    "deviceId" UUID,
    "deviceGroupId" UUID,
    "namespace" TEXT,
    "scopeKey" TEXT NOT NULL,
    "pin" TEXT NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "previousId" UUID,
    "reason" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedBy" TEXT,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "employee_device_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_access_assignments" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "deviceId" UUID,
    "deviceGroupId" UUID,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "employee_access_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_sources" (
    "id" UUID NOT NULL,
    "kind" "SourceKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "configured" BOOLEAN NOT NULL DEFAULT false,
    "runtimeState" "SourceRuntimeState" NOT NULL DEFAULT 'INACTIVE',
    "config" JSONB NOT NULL DEFAULT '{}',
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "lastSuccessAt" TIMESTAMPTZ(3),
    "lastErrorAt" TIMESTAMPTZ(3),
    "lastError" TEXT,
    "receivedCount" BIGINT NOT NULL DEFAULT 0,
    "errorCount" BIGINT NOT NULL DEFAULT 0,
    "healthStatus" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integration_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "active_source_configuration" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "mode" "SourceMode" NOT NULL DEFAULT 'DISABLED',
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "activatedAt" TIMESTAMPTZ(3),
    "activatedBy" TEXT,
    "switchInProgress" BOOLEAN NOT NULL DEFAULT false,
    "productionProcessingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "active_source_configuration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_configuration_versions" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "changedBy" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_configuration_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_activation_history" (
    "id" UUID NOT NULL,
    "fromMode" "SourceMode" NOT NULL,
    "toMode" "SourceMode" NOT NULL,
    "fromConfigVersion" INTEGER NOT NULL,
    "toConfigVersion" INTEGER,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "requestedBy" TEXT,
    "reason" TEXT,
    "cutoverAt" TIMESTAMPTZ(3),
    "finalCheckpoints" JSONB,
    "drainedJobs" INTEGER NOT NULL DEFAULT 0,
    "cancelledJobs" INTEGER NOT NULL DEFAULT 0,
    "reconciliationRunId" UUID,
    "report" JSONB,
    "error" TEXT,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "source_activation_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_credentials" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "valueEncrypted" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "rotatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "source_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "local_agents" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "name" TEXT NOT NULL,
    "agentKeyPrefix" TEXT NOT NULL,
    "agentKeyHash" TEXT NOT NULL,
    "hmacSecretEncrypted" TEXT NOT NULL,
    "version" TEXT,
    "hostname" TEXT,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastSeenAt" TIMESTAMPTZ(3),
    "lastUploadAt" TIMESTAMPTZ(3),
    "lastHealth" JSONB,
    "bufferedCount" INTEGER NOT NULL DEFAULT 0,
    "syncIntervalSeconds" INTEGER NOT NULL DEFAULT 300,
    "healthIntervalSeconds" INTEGER NOT NULL DEFAULT 900,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "local_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" UUID NOT NULL,
    "sourceKind" "SourceKind" NOT NULL,
    "sourceConfigVersion" INTEGER NOT NULL,
    "trigger" TEXT NOT NULL,
    "agentId" UUID,
    "deviceId" UUID,
    "status" "RunStatus" NOT NULL DEFAULT 'RUNNING',
    "rangeFrom" TIMESTAMPTZ(3),
    "rangeTo" TIMESTAMPTZ(3),
    "receivedCount" INTEGER NOT NULL DEFAULT 0,
    "insertedCount" INTEGER NOT NULL DEFAULT 0,
    "redeliveredCount" INTEGER NOT NULL DEFAULT 0,
    "rejectedCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "bytesIn" BIGINT NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "details" JSONB,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_checkpoints" (
    "id" UUID NOT NULL,
    "sourceKind" "SourceKind" NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "cursor" TEXT NOT NULL,
    "cursorTime" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "isFinal" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "sync_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_errors" (
    "id" UUID NOT NULL,
    "syncRunId" UUID,
    "sourceKind" "SourceKind" NOT NULL,
    "code" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "context" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_errors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "name" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ATTENDANCE',
    "delimiter" TEXT,
    "hasHeader" BOOLEAN NOT NULL DEFAULT true,
    "encoding" TEXT NOT NULL DEFAULT 'utf-8',
    "columnMapping" JSONB NOT NULL,
    "timestampFormat" TEXT,
    "timezone" TEXT,
    "statusMapping" JSONB,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "import_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'ATTENDANCE',
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileHash" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "detectedFormat" TEXT,
    "templateId" UUID,
    "mapping" JSONB,
    "timezone" TEXT,
    "defaultDeviceId" UUID,
    "coverageFrom" TIMESTAMPTZ(3),
    "coverageTo" TIMESTAMPTZ(3),
    "coverageDeviceIds" UUID[],
    "stage" "ImportStage" NOT NULL DEFAULT 'UPLOADED',
    "isPreviewOnly" BOOLEAN NOT NULL DEFAULT true,
    "sourceConfigVersion" INTEGER,
    "stats" JSONB,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "validRows" INTEGER NOT NULL DEFAULT 0,
    "invalidRows" INTEGER NOT NULL DEFAULT 0,
    "duplicateRows" INTEGER NOT NULL DEFAULT 0,
    "insertedEvents" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "uploadedBy" TEXT,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMPTZ(3),
    "reversedBy" TEXT,
    "reversedAt" TIMESTAMPTZ(3),
    "reverseReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_batch_rows" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "rowIdentity" TEXT NOT NULL,
    "raw" TEXT NOT NULL,
    "parsed" JSONB,
    "status" TEXT NOT NULL,
    "errors" TEXT[],
    "rawEventId" UUID,
    "fingerprint" TEXT,

    CONSTRAINT "import_batch_rows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_inbox" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "eventVersion" BIGINT,
    "signatureValid" BOOLEAN NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_outbox" (
    "id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),

    CONSTRAINT "integration_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceKind" "SourceKind",
    "rangeFrom" TIMESTAMPTZ(3),
    "rangeTo" TIMESTAMPTZ(3),
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "summary" JSONB,
    "requestedBy" TEXT,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "failed_events" (
    "id" UUID NOT NULL,
    "sourceKind" "SourceKind" NOT NULL,
    "deviceSerial" TEXT,
    "payload" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "failed_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_field_mappings" (
    "id" UUID NOT NULL,
    "entity" TEXT NOT NULL,
    "externalField" TEXT NOT NULL,
    "internalField" TEXT NOT NULL,
    "transform" TEXT,
    "transformConfig" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "hr_field_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL DEFAULT 'ZKTeco',
    "model" TEXT,
    "serialNumber" TEXT,
    "firmwareVersion" TEXT,
    "ipAddress" TEXT,
    "port" INTEGER,
    "location" TEXT,
    "externalSourceId" TEXT,
    "timezone" TEXT,
    "mode" "DeviceMode" NOT NULL DEFAULT 'CHECK_IN_AND_OUT',
    "statusMapping" JSONB,
    "connectionState" "ConnectionState" NOT NULL DEFAULT 'UNKNOWN',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "acquisitionPaused" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastHeartbeatAt" TIMESTAMPTZ(3),
    "lastTransactionAt" TIMESTAMPTZ(3),
    "lastSyncAt" TIMESTAMPTZ(3),
    "lastClockDriftSeconds" INTEGER,
    "userCapacity" INTEGER,
    "transactionCapacity" INTEGER,
    "userCount" INTEGER,
    "transactionCount" INTEGER,
    "installationInfo" JSONB,
    "notes" TEXT,
    "currentConfigVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_groups" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_group_members" (
    "groupId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "addedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_group_members_pkey" PRIMARY KEY ("groupId","deviceId")
);

-- CreateTable
CREATE TABLE "device_configuration_versions" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "mode" "DeviceMode" NOT NULL,
    "timezone" TEXT,
    "statusMapping" JSONB,
    "branchId" UUID,
    "snapshot" JSONB NOT NULL,
    "validFrom" TIMESTAMPTZ(3) NOT NULL,
    "validTo" TIMESTAMPTZ(3),
    "changedBy" TEXT,
    "changeReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_configuration_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_capabilities" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "capability" TEXT NOT NULL,
    "status" "CapabilityStatus" NOT NULL DEFAULT 'UNKNOWN',
    "source" TEXT NOT NULL DEFAULT 'DEFAULT',
    "detail" TEXT,
    "verifiedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_capabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_users" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "pin" TEXT NOT NULL,
    "name" TEXT,
    "privilege" TEXT,
    "cardNumber" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "hasFingerprint" BOOLEAN,
    "hasFace" BOOLEAN,
    "source" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_health_logs" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "fromState" "ConnectionState",
    "toState" "ConnectionState",
    "heartbeats" INTEGER,
    "requests" INTEGER,
    "clockDriftSeconds" INTEGER,
    "details" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_health_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_commands" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "sourceKind" "SourceKind" NOT NULL,
    "sourceConfigVersion" INTEGER NOT NULL,
    "command" TEXT NOT NULL,
    "payload" JSONB,
    "protocolCommand" TEXT,
    "status" "CommandStatus" NOT NULL DEFAULT 'QUEUED',
    "requiresConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "requestedBy" TEXT,
    "reason" TEXT,
    "sequence" SERIAL NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "acknowledgedAt" TIMESTAMPTZ(3),
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_command_events" (
    "id" UUID NOT NULL,
    "commandId" UUID NOT NULL,
    "status" "CommandStatus" NOT NULL,
    "detail" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_command_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_definitions" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "stage" "RuleStage" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "templateId" UUID,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "archivedAt" TIMESTAMPTZ(3),

    CONSTRAINT "rule_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_versions" (
    "id" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "VersionStatus" NOT NULL DEFAULT 'DRAFT',
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(3),
    "changeNote" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedAt" TIMESTAMPTZ(3),
    "activatedBy" TEXT,

    CONSTRAINT "rule_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_assignments" (
    "id" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "scopeType" "ScopeType" NOT NULL,
    "scopeId" UUID,
    "effectiveFrom" TIMESTAMPTZ(3) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_templates" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "stage" "RuleStage",
    "description" TEXT,
    "definition" JSONB NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rule_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rule_execution_logs" (
    "id" UUID NOT NULL,
    "calculationRunId" UUID,
    "ruleVersionId" UUID NOT NULL,
    "employeeId" UUID,
    "rawEventId" UUID,
    "stage" "RuleStage" NOT NULL,
    "matched" BOOLEAN NOT NULL,
    "actions" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_execution_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_punch_events" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourceKind" "SourceKind" NOT NULL,
    "integrationSourceId" UUID,
    "sourceConfigVersion" INTEGER NOT NULL,
    "externalEventId" TEXT,
    "deviceId" UUID,
    "deviceSerial" TEXT,
    "deviceExternalId" TEXT,
    "devicePin" TEXT NOT NULL,
    "originalTimestamp" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "sourceTimezone" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rawStatus" TEXT,
    "verifyMethod" TEXT,
    "workCode" TEXT,
    "payload" JSONB NOT NULL,
    "importBatchId" UUID,
    "importRowIdentity" TEXT,
    "agentId" UUID,
    "syncRunId" UUID,
    "fingerprint" TEXT NOT NULL,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "adjustmentId" UUID,
    "qualityFlags" TEXT[],
    "processingStatus" "RawEventStatus" NOT NULL DEFAULT 'PENDING',
    "processingAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastProcessedAt" TIMESTAMPTZ(3),
    "resolvedEmployeeId" UUID,
    "lastError" TEXT,

    CONSTRAINT "raw_punch_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_duplicate_links" (
    "id" UUID NOT NULL,
    "primaryEventId" UUID NOT NULL,
    "duplicateEventId" UUID NOT NULL,
    "kind" "DuplicateLinkKind" NOT NULL,
    "status" "DuplicateLinkStatus" NOT NULL DEFAULT 'SUSPECTED',
    "reason" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_duplicate_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interpreted_punches" (
    "id" UUID NOT NULL,
    "rawEventId" UUID NOT NULL,
    "employeeId" UUID,
    "calculationRunId" UUID NOT NULL,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "businessDate" DATE,
    "direction" "PunchDirection" NOT NULL,
    "status" "InterpretationStatus" NOT NULL,
    "deviceConfigVersionId" UUID,
    "mappingId" UUID,
    "appliedRuleVersionIds" UUID[],
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interpreted_punches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "punch_processing_logs" (
    "id" UUID NOT NULL,
    "rawEventId" UUID NOT NULL,
    "attempt" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "message" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punch_processing_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_sessions" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "resultId" UUID NOT NULL,
    "calculationRunId" UUID NOT NULL,
    "businessDate" DATE NOT NULL,
    "kind" "SessionKind" NOT NULL,
    "status" "SessionStatus" NOT NULL,
    "startAt" TIMESTAMPTZ(3),
    "endAt" TIMESTAMPTZ(3),
    "startPunchId" UUID,
    "endPunchId" UUID,
    "startEstimated" BOOLEAN NOT NULL DEFAULT false,
    "endEstimated" BOOLEAN NOT NULL DEFAULT false,
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "startDeviceId" UUID,
    "endDeviceId" UUID,

    CONSTRAINT "work_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_policies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "description" TEXT,
    "attendanceType" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "templateCode" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_policy_versions" (
    "id" UUID NOT NULL,
    "policyId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "VersionStatus" NOT NULL DEFAULT 'DRAFT',
    "config" JSONB NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "changeNote" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activatedBy" TEXT,
    "activatedAt" TIMESTAMPTZ(3),

    CONSTRAINT "attendance_policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "policy_assignments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "policyId" UUID NOT NULL,
    "scopeType" "ScopeType" NOT NULL,
    "scopeId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedBy" TEXT,

    CONSTRAINT "policy_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "temporary_policy_overrides" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "policyId" UUID,
    "overrides" JSONB,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "approvalRequestId" UUID,
    "createdBy" TEXT,
    "approvedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "temporary_policy_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "break_policies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "break_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_policies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "overtime_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "color" TEXT NOT NULL DEFAULT '#059669',
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shift_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_template_versions" (
    "id" UUID NOT NULL,
    "shiftTemplateId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "crossesMidnight" BOOLEAN NOT NULL,
    "businessDateRule" TEXT NOT NULL DEFAULT 'START_DATE',
    "checkInWindowBeforeSec" INTEGER NOT NULL DEFAULT 7200,
    "checkInWindowAfterSec" INTEGER NOT NULL DEFAULT 14400,
    "checkOutWindowBeforeSec" INTEGER NOT NULL DEFAULT 14400,
    "checkOutWindowAfterSec" INTEGER NOT NULL DEFAULT 14400,
    "graceInSec" INTEGER NOT NULL DEFAULT 0,
    "graceOutSec" INTEGER NOT NULL DEFAULT 0,
    "maxDurationSec" INTEGER NOT NULL DEFAULT 57600,
    "breakConfig" JSONB,
    "policyId" UUID,
    "eligibility" JSONB,
    "config" JSONB,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roster_assignments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "businessDate" DATE NOT NULL,
    "shiftTemplateVersionId" UUID,
    "shiftCode" TEXT,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "requiredSeconds" INTEGER NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'REGULAR',
    "status" "ScheduleStatus" NOT NULL DEFAULT 'DRAFT',
    "overlapAuthorized" BOOLEAN NOT NULL DEFAULT false,
    "overlapReason" TEXT,
    "publishedAt" TIMESTAMPTZ(3),
    "publishedBy" TEXT,
    "note" TEXT,
    "batchId" UUID,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "roster_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_patterns" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "cycleDays" INTEGER NOT NULL,
    "pattern" JSONB NOT NULL,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_patterns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_calendars" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "workingDays" INTEGER[],
    "timezone" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "work_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_days" (
    "id" UUID NOT NULL,
    "calendarId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "dayType" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "calendar_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "calendarId" UUID,
    "branchId" UUID,
    "name" TEXT NOT NULL,
    "nameAr" TEXT,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "recurring" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameAr" TEXT NOT NULL,
    "isPaid" BOOLEAN NOT NULL DEFAULT true,
    "allowPartialDay" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "color" TEXT NOT NULL DEFAULT '#0ea5e9',
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_leaves" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "leaveTypeId" UUID NOT NULL,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    "partialStart" TEXT,
    "partialEnd" TEXT,
    "status" "LeaveStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" TEXT,
    "approvalRequestId" UUID,
    "createdBy" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_leaves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_coverage_segments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "deviceId" UUID,
    "sourceKind" "SourceKind" NOT NULL,
    "rangeStart" TIMESTAMPTZ(3) NOT NULL,
    "rangeEnd" TIMESTAMPTZ(3) NOT NULL,
    "completeness" "CoverageCompleteness" NOT NULL,
    "evidence" JSONB,
    "importBatchId" UUID,
    "syncRunId" UUID,
    "declaredBy" TEXT,
    "supersededById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_coverage_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coverage_confirmations" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "deviceId" UUID,
    "rangeStart" TIMESTAMPTZ(3) NOT NULL,
    "rangeEnd" TIMESTAMPTZ(3) NOT NULL,
    "evidenceSummary" JSONB NOT NULL,
    "confirmedBy" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coverage_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coverage_overrides" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "periodId" UUID,
    "scope" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "impact" JSONB NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coverage_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calculation_runs" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "kind" TEXT NOT NULL,
    "trigger" TEXT,
    "scope" JSONB,
    "status" "RunStatus" NOT NULL DEFAULT 'RUNNING',
    "engineVersion" TEXT NOT NULL,
    "isPreview" BOOLEAN NOT NULL DEFAULT false,
    "employeesTotal" INTEGER NOT NULL DEFAULT 0,
    "employeesDone" INTEGER NOT NULL DEFAULT 0,
    "resultsChanged" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB,
    "error" TEXT,
    "requestedBy" TEXT,
    "rolledBackById" UUID,
    "scheduledFor" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "calculation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_results" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "businessDate" DATE NOT NULL,
    "resultKey" TEXT NOT NULL,
    "rosterAssignmentId" UUID,
    "branchId" UUID,
    "departmentId" UUID,
    "shiftCode" TEXT,
    "scheduledStart" TIMESTAMPTZ(3),
    "scheduledEnd" TIMESTAMPTZ(3),
    "actualFirstIn" TIMESTAMPTZ(3),
    "actualLastOut" TIMESTAMPTZ(3),
    "requiredSeconds" INTEGER NOT NULL DEFAULT 0,
    "workedSeconds" INTEGER NOT NULL DEFAULT 0,
    "paidWorkedSeconds" INTEGER NOT NULL DEFAULT 0,
    "breakSeconds" INTEGER NOT NULL DEFAULT 0,
    "unpaidBreakSeconds" INTEGER NOT NULL DEFAULT 0,
    "lateSeconds" INTEGER NOT NULL DEFAULT 0,
    "earlyDepartureSeconds" INTEGER NOT NULL DEFAULT 0,
    "overtimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "approvedOvertimeSeconds" INTEGER NOT NULL DEFAULT 0,
    "missingSeconds" INTEGER NOT NULL DEFAULT 0,
    "attendanceStatus" "AttendanceStatus" NOT NULL,
    "calculationStatus" "CalculationStatus" NOT NULL,
    "completeness" "CoverageCompleteness" NOT NULL DEFAULT 'NOT_RECEIVED',
    "approvalState" "ApprovalState" NOT NULL DEFAULT 'UNREVIEWED',
    "lockState" "LockState" NOT NULL DEFAULT 'OPEN',
    "presenceState" "PresenceState" NOT NULL DEFAULT 'UNKNOWN',
    "isEstimated" BOOLEAN NOT NULL DEFAULT false,
    "hasManualAdjustments" BOOLEAN NOT NULL DEFAULT false,
    "exceptionCount" INTEGER NOT NULL DEFAULT 0,
    "sources" "SourceKind"[],
    "policyVersionId" UUID,
    "calculationRunId" UUID NOT NULL,
    "engineVersion" TEXT NOT NULL,
    "inputHash" TEXT NOT NULL,
    "explanation" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "computedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_result_provenance" (
    "id" UUID NOT NULL,
    "resultId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,

    CONSTRAINT "attendance_result_provenance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calculation_snapshots" (
    "id" UUID NOT NULL,
    "calculationRunId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "businessDate" DATE NOT NULL,
    "resultKey" TEXT NOT NULL,
    "previous" JSONB,
    "next" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "calculation_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_periods" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "dateFrom" DATE NOT NULL,
    "dateTo" DATE NOT NULL,
    "status" "PeriodStatus" NOT NULL DEFAULT 'OPEN',
    "lockState" "LockState" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "validation" JSONB,
    "lockedAt" TIMESTAMPTZ(3),
    "lockedBy" TEXT,
    "approvedAt" TIMESTAMPTZ(3),
    "approvedBy" TEXT,
    "exportedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_period_locks" (
    "id" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" "PeriodStatus",
    "toStatus" "PeriodStatus" NOT NULL,
    "reason" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_period_locks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_exceptions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "ExceptionSeverity" NOT NULL,
    "status" "ExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "dedupKey" TEXT NOT NULL,
    "employeeId" UUID,
    "deviceId" UUID,
    "sourceKind" "SourceKind",
    "rawEventId" UUID,
    "resultId" UUID,
    "branchId" UUID,
    "departmentId" UUID,
    "businessDate" DATE,
    "explanation" TEXT NOT NULL,
    "suggestedResolution" TEXT,
    "details" JSONB,
    "assignedTo" TEXT,
    "escalationLevel" INTEGER NOT NULL DEFAULT 0,
    "detectedByRunId" UUID,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exception_events" (
    "id" UUID NOT NULL,
    "exceptionId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exception_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_adjustments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "kind" "AdjustmentKind" NOT NULL,
    "businessDate" DATE NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "previousValue" JSONB,
    "proposedValue" JSONB NOT NULL,
    "finalValue" JSONB,
    "reason" TEXT NOT NULL,
    "evidence" JSONB,
    "targetRawEventId" UUID,
    "targetResultId" UUID,
    "approvalRequestId" UUID,
    "requestedBy" TEXT NOT NULL,
    "appliedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_workflows" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "conditions" JSONB,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "status" "LifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_workflows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "workflowId" UUID,
    "subjectType" TEXT NOT NULL,
    "subjectId" UUID NOT NULL,
    "employeeId" UUID,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "currentLevel" INTEGER NOT NULL DEFAULT 1,
    "requestedBy" TEXT NOT NULL,
    "summary" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_steps" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "approverType" TEXT NOT NULL,
    "approverRoleCode" TEXT,
    "approverUserId" TEXT,
    "delegatedTo" TEXT,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "comment" TEXT,

    CONSTRAINT "approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_export_batches" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "periodId" UUID NOT NULL,
    "periodVersion" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PREPARED',
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "contractVersion" TEXT NOT NULL DEFAULT 'v1',
    "checksum" TEXT,
    "response" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),

    CONSTRAINT "payroll_export_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_export_items" (
    "id" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "hospitalStaffId" TEXT,
    "summary" JSONB NOT NULL,

    CONSTRAINT "payroll_export_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "branchId" UUID,
    "actorId" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'USER',
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "prevHash" TEXT,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "ExceptionSeverity" NOT NULL DEFAULT 'INFO',
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "groupKey" TEXT,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastOccurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cooldownSeconds" INTEGER NOT NULL DEFAULT 900,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_jobs" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "queue" TEXT NOT NULL,
    "cron" TEXT NOT NULL,
    "justification" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "requiresSource" "SourceMode",
    "lastRunAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "scheduled_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "background_job_runs" (
    "id" UUID NOT NULL,
    "queue" TEXT NOT NULL,
    "jobId" TEXT,
    "kind" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    "payload" JSONB,
    "result" JSONB,
    "error" TEXT,
    "requestedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "background_job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "category" TEXT NOT NULL,
    "applyMode" "SettingApplyMode" NOT NULL DEFAULT 'IMMEDIATE',
    "description" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "setting_change_history" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "oldValue" JSONB,
    "newValue" JSONB NOT NULL,
    "changedBy" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "setting_change_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "performance_profiles" (
    "id" UUID NOT NULL,
    "kind" "PerformanceProfileKind" NOT NULL,
    "name" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "performance_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resource_metric_rollups" (
    "id" UUID NOT NULL,
    "process" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,
    "windowSeconds" INTEGER NOT NULL,
    "metrics" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_metric_rollups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dashboard_snapshots" (
    "key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "computedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dashboard_snapshots_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "report_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "reportKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isShared" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_report_filters" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "reportKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "filters" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_report_filters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_executions" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "reportKey" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "rowCount" INTEGER,
    "filePath" TEXT,
    "fileSize" INTEGER,
    "dataState" TEXT,
    "error" TEXT,
    "requestedBy" TEXT NOT NULL,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3),

    CONSTRAINT "report_executions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_history" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "filePath" TEXT,
    "fileSize" BIGINT,
    "checksum" TEXT,
    "encrypted" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "requestedBy" TEXT,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "restoredAt" TIMESTAMPTZ(3),

    CONSTRAINT "backup_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_retention_policies" (
    "id" UUID NOT NULL,
    "dataset" TEXT NOT NULL,
    "retainDays" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMPTZ(3),
    "lastPurged" INTEGER,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "data_retention_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setup_state" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "steps" JSONB NOT NULL DEFAULT '{}',
    "completedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "setup_state_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE INDEX "accounts_userId_idx" ON "accounts"("userId");

-- CreateIndex
CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");

-- CreateIndex
CREATE INDEX "two_factors_userId_idx" ON "two_factors"("userId");

-- CreateIndex
CREATE INDEX "two_factors_secret_idx" ON "two_factors"("secret");

-- CreateIndex
CREATE UNIQUE INDEX "rate_limits_key_key" ON "rate_limits"("key");

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");

-- CreateIndex
CREATE INDEX "user_role_assignments_userId_idx" ON "user_role_assignments"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "api_credentials_keyPrefix_key" ON "api_credentials"("keyPrefix");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_code_key" ON "organizations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "branches_organizationId_code_key" ON "branches"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "branches_organizationId_externalId_key" ON "branches"("organizationId", "externalId");

-- CreateIndex
CREATE INDEX "departments_parentId_idx" ON "departments"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "departments_organizationId_code_key" ON "departments"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "departments_organizationId_externalId_key" ON "departments"("organizationId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "teams_organizationId_code_key" ON "teams"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "job_titles_organizationId_code_key" ON "job_titles"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "job_titles_organizationId_externalId_key" ON "job_titles"("organizationId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "employment_categories_organizationId_code_key" ON "employment_categories"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "employee_groups_organizationId_code_key" ON "employee_groups"("organizationId", "code");

-- CreateIndex
CREATE INDEX "employee_group_members_employeeId_idx" ON "employee_group_members"("employeeId");

-- CreateIndex
CREATE INDEX "employee_group_members_groupId_idx" ON "employee_group_members"("groupId");

-- CreateIndex
CREATE INDEX "employees_organizationId_isActive_departmentId_idx" ON "employees"("organizationId", "isActive", "departmentId");

-- CreateIndex
CREATE INDEX "employees_branchId_idx" ON "employees"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "employees_organizationId_employeeCode_key" ON "employees"("organizationId", "employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "employees_organizationId_hospitalStaffId_key" ON "employees"("organizationId", "hospitalStaffId");

-- CreateIndex
CREATE UNIQUE INDEX "employee_external_identities_system_externalId_key" ON "employee_external_identities"("system", "externalId");

-- CreateIndex
CREATE INDEX "employee_status_history_employeeId_effectiveAt_idx" ON "employee_status_history"("employeeId", "effectiveAt");

-- CreateIndex
CREATE INDEX "employee_org_assignments_employeeId_effectiveFrom_idx" ON "employee_org_assignments"("employeeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "employee_device_mappings_scopeKey_pin_validFrom_idx" ON "employee_device_mappings"("scopeKey", "pin", "validFrom");

-- CreateIndex
CREATE INDEX "employee_device_mappings_employeeId_idx" ON "employee_device_mappings"("employeeId");

-- CreateIndex
CREATE INDEX "employee_access_assignments_employeeId_idx" ON "employee_access_assignments"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "integration_sources_kind_key" ON "integration_sources"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "source_configuration_versions_sourceId_version_key" ON "source_configuration_versions"("sourceId", "version");

-- CreateIndex
CREATE INDEX "source_activation_history_startedAt_idx" ON "source_activation_history"("startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "source_credentials_sourceId_name_key" ON "source_credentials"("sourceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "local_agents_agentKeyPrefix_key" ON "local_agents"("agentKeyPrefix");

-- CreateIndex
CREATE INDEX "sync_runs_sourceKind_startedAt_idx" ON "sync_runs"("sourceKind", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sync_checkpoints_sourceKind_scopeKey_key" ON "sync_checkpoints"("sourceKind", "scopeKey");

-- CreateIndex
CREATE INDEX "sync_errors_sourceKind_createdAt_idx" ON "sync_errors"("sourceKind", "createdAt");

-- CreateIndex
CREATE INDEX "import_batches_organizationId_createdAt_idx" ON "import_batches"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "import_batches_fileHash_idx" ON "import_batches"("fileHash");

-- CreateIndex
CREATE INDEX "import_batch_rows_batchId_status_idx" ON "import_batch_rows"("batchId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "import_batch_rows_batchId_rowNumber_key" ON "import_batch_rows"("batchId", "rowNumber");

-- CreateIndex
CREATE INDEX "webhook_inbox_status_receivedAt_idx" ON "webhook_inbox"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_inbox_provider_eventId_key" ON "webhook_inbox"("provider", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "integration_outbox_idempotencyKey_key" ON "integration_outbox"("idempotencyKey");

-- CreateIndex
CREATE INDEX "integration_outbox_status_nextAttemptAt_idx" ON "integration_outbox"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "failed_events_status_createdAt_idx" ON "failed_events"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "hr_field_mappings_entity_externalField_key" ON "hr_field_mappings"("entity", "externalField");

-- CreateIndex
CREATE INDEX "devices_branchId_idx" ON "devices"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "devices_organizationId_code_key" ON "devices"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "devices_serialNumber_key" ON "devices"("serialNumber");

-- CreateIndex
CREATE UNIQUE INDEX "device_groups_organizationId_code_key" ON "device_groups"("organizationId", "code");

-- CreateIndex
CREATE INDEX "device_group_members_deviceId_idx" ON "device_group_members"("deviceId");

-- CreateIndex
CREATE INDEX "device_configuration_versions_deviceId_validFrom_idx" ON "device_configuration_versions"("deviceId", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "device_configuration_versions_deviceId_version_key" ON "device_configuration_versions"("deviceId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "device_capabilities_deviceId_capability_key" ON "device_capabilities"("deviceId", "capability");

-- CreateIndex
CREATE UNIQUE INDEX "device_users_deviceId_pin_key" ON "device_users"("deviceId", "pin");

-- CreateIndex
CREATE INDEX "device_health_logs_deviceId_createdAt_idx" ON "device_health_logs"("deviceId", "createdAt");

-- CreateIndex
CREATE INDEX "device_commands_deviceId_status_idx" ON "device_commands"("deviceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "device_commands_sequence_key" ON "device_commands"("sequence");

-- CreateIndex
CREATE INDEX "device_command_events_commandId_idx" ON "device_command_events"("commandId");

-- CreateIndex
CREATE INDEX "rule_definitions_stage_enabled_idx" ON "rule_definitions"("stage", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "rule_definitions_organizationId_code_key" ON "rule_definitions"("organizationId", "code");

-- CreateIndex
CREATE INDEX "rule_versions_ruleId_status_effectiveFrom_idx" ON "rule_versions"("ruleId", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "rule_versions_ruleId_version_key" ON "rule_versions"("ruleId", "version");

-- CreateIndex
CREATE INDEX "rule_assignments_scopeType_scopeId_idx" ON "rule_assignments"("scopeType", "scopeId");

-- CreateIndex
CREATE INDEX "rule_assignments_ruleId_idx" ON "rule_assignments"("ruleId");

-- CreateIndex
CREATE UNIQUE INDEX "rule_templates_code_key" ON "rule_templates"("code");

-- CreateIndex
CREATE INDEX "rule_execution_logs_ruleVersionId_createdAt_idx" ON "rule_execution_logs"("ruleVersionId", "createdAt");

-- CreateIndex
CREATE INDEX "raw_punch_events_resolvedEmployeeId_occurredAt_idx" ON "raw_punch_events"("resolvedEmployeeId", "occurredAt");

-- CreateIndex
CREATE INDEX "raw_punch_events_deviceId_occurredAt_idx" ON "raw_punch_events"("deviceId", "occurredAt");

-- CreateIndex
CREATE INDEX "raw_punch_events_fingerprint_idx" ON "raw_punch_events"("fingerprint");

-- CreateIndex
CREATE INDEX "raw_punch_events_importBatchId_idx" ON "raw_punch_events"("importBatchId");

-- CreateIndex
CREATE INDEX "raw_punch_events_occurredAt_idx" ON "raw_punch_events"("occurredAt");

-- CreateIndex
CREATE INDEX "event_duplicate_links_status_idx" ON "event_duplicate_links"("status");

-- CreateIndex
CREATE INDEX "event_duplicate_links_duplicateEventId_idx" ON "event_duplicate_links"("duplicateEventId");

-- CreateIndex
CREATE UNIQUE INDEX "event_duplicate_links_primaryEventId_duplicateEventId_key" ON "event_duplicate_links"("primaryEventId", "duplicateEventId");

-- CreateIndex
CREATE INDEX "interpreted_punches_employeeId_occurredAt_idx" ON "interpreted_punches"("employeeId", "occurredAt");

-- CreateIndex
CREATE INDEX "interpreted_punches_rawEventId_isCurrent_idx" ON "interpreted_punches"("rawEventId", "isCurrent");

-- CreateIndex
CREATE INDEX "punch_processing_logs_rawEventId_idx" ON "punch_processing_logs"("rawEventId");

-- CreateIndex
CREATE INDEX "work_sessions_employeeId_businessDate_idx" ON "work_sessions"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "work_sessions_resultId_idx" ON "work_sessions"("resultId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_policies_organizationId_code_key" ON "attendance_policies"("organizationId", "code");

-- CreateIndex
CREATE INDEX "attendance_policy_versions_policyId_status_effectiveFrom_idx" ON "attendance_policy_versions"("policyId", "status", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_policy_versions_policyId_version_key" ON "attendance_policy_versions"("policyId", "version");

-- CreateIndex
CREATE INDEX "policy_assignments_scopeType_scopeId_effectiveFrom_idx" ON "policy_assignments"("scopeType", "scopeId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "temporary_policy_overrides_employeeId_dateFrom_idx" ON "temporary_policy_overrides"("employeeId", "dateFrom");

-- CreateIndex
CREATE UNIQUE INDEX "break_policies_organizationId_code_key" ON "break_policies"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "overtime_policies_organizationId_code_key" ON "overtime_policies"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "shift_templates_organizationId_code_key" ON "shift_templates"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "shift_template_versions_shiftTemplateId_version_key" ON "shift_template_versions"("shiftTemplateId", "version");

-- CreateIndex
CREATE INDEX "roster_assignments_employeeId_startAt_idx" ON "roster_assignments"("employeeId", "startAt");

-- CreateIndex
CREATE INDEX "roster_assignments_organizationId_businessDate_idx" ON "roster_assignments"("organizationId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "work_calendars_organizationId_code_key" ON "work_calendars"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_days_calendarId_date_key" ON "calendar_days"("calendarId", "date");

-- CreateIndex
CREATE INDEX "holidays_organizationId_dateFrom_idx" ON "holidays"("organizationId", "dateFrom");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_organizationId_code_key" ON "leave_types"("organizationId", "code");

-- CreateIndex
CREATE INDEX "employee_leaves_employeeId_dateFrom_idx" ON "employee_leaves"("employeeId", "dateFrom");

-- CreateIndex
CREATE INDEX "data_coverage_segments_deviceId_rangeStart_idx" ON "data_coverage_segments"("deviceId", "rangeStart");

-- CreateIndex
CREATE INDEX "data_coverage_segments_organizationId_rangeStart_idx" ON "data_coverage_segments"("organizationId", "rangeStart");

-- CreateIndex
CREATE INDEX "coverage_confirmations_deviceId_rangeStart_idx" ON "coverage_confirmations"("deviceId", "rangeStart");

-- CreateIndex
CREATE INDEX "calculation_runs_startedAt_idx" ON "calculation_runs"("startedAt");

-- CreateIndex
CREATE INDEX "attendance_results_organizationId_businessDate_idx" ON "attendance_results"("organizationId", "businessDate");

-- CreateIndex
CREATE INDEX "attendance_results_departmentId_businessDate_idx" ON "attendance_results"("departmentId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_results_employeeId_businessDate_resultKey_key" ON "attendance_results"("employeeId", "businessDate", "resultKey");

-- CreateIndex
CREATE INDEX "attendance_result_provenance_kind_refId_idx" ON "attendance_result_provenance"("kind", "refId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_result_provenance_resultId_kind_refId_key" ON "attendance_result_provenance"("resultId", "kind", "refId");

-- CreateIndex
CREATE INDEX "calculation_snapshots_calculationRunId_idx" ON "calculation_snapshots"("calculationRunId");

-- CreateIndex
CREATE INDEX "calculation_snapshots_employeeId_businessDate_idx" ON "calculation_snapshots"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "attendance_periods_organizationId_dateFrom_idx" ON "attendance_periods"("organizationId", "dateFrom");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_periods_organizationId_code_key" ON "attendance_periods"("organizationId", "code");

-- CreateIndex
CREATE INDEX "attendance_period_locks_periodId_idx" ON "attendance_period_locks"("periodId");

-- CreateIndex
CREATE INDEX "attendance_exceptions_organizationId_status_businessDate_idx" ON "attendance_exceptions"("organizationId", "status", "businessDate");

-- CreateIndex
CREATE INDEX "attendance_exceptions_employeeId_businessDate_idx" ON "attendance_exceptions"("employeeId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_exceptions_dedupKey_key" ON "attendance_exceptions"("dedupKey");

-- CreateIndex
CREATE INDEX "exception_events_exceptionId_idx" ON "exception_events"("exceptionId");

-- CreateIndex
CREATE INDEX "attendance_adjustments_employeeId_businessDate_idx" ON "attendance_adjustments"("employeeId", "businessDate");

-- CreateIndex
CREATE INDEX "attendance_adjustments_status_idx" ON "attendance_adjustments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflows_organizationId_code_key" ON "approval_workflows"("organizationId", "code");

-- CreateIndex
CREATE INDEX "approval_requests_organizationId_status_idx" ON "approval_requests"("organizationId", "status");

-- CreateIndex
CREATE INDEX "approval_requests_subjectType_subjectId_idx" ON "approval_requests"("subjectType", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_requestId_level_key" ON "approval_steps"("requestId", "level");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_export_batches_idempotencyKey_key" ON "payroll_export_batches"("idempotencyKey");

-- CreateIndex
CREATE INDEX "payroll_export_batches_periodId_idx" ON "payroll_export_batches"("periodId");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_export_items_batchId_employeeId_key" ON "payroll_export_items"("batchId", "employeeId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_createdAt_idx" ON "notifications"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "notifications_userId_groupKey_idx" ON "notifications"("userId", "groupKey");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_userId_type_channel_key" ON "notification_preferences"("userId", "type", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_jobs_name_key" ON "scheduled_jobs"("name");

-- CreateIndex
CREATE INDEX "background_job_runs_queue_createdAt_idx" ON "background_job_runs"("queue", "createdAt");

-- CreateIndex
CREATE INDEX "background_job_runs_requestedBy_createdAt_idx" ON "background_job_runs"("requestedBy", "createdAt");

-- CreateIndex
CREATE INDEX "setting_change_history_key_createdAt_idx" ON "setting_change_history"("key", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "performance_profiles_name_key" ON "performance_profiles"("name");

-- CreateIndex
CREATE INDEX "resource_metric_rollups_process_windowStart_idx" ON "resource_metric_rollups"("process", "windowStart");

-- CreateIndex
CREATE INDEX "resource_metric_rollups_windowStart_idx" ON "resource_metric_rollups"("windowStart");

-- CreateIndex
CREATE INDEX "saved_report_filters_userId_reportKey_idx" ON "saved_report_filters"("userId", "reportKey");

-- CreateIndex
CREATE INDEX "report_executions_requestedBy_createdAt_idx" ON "report_executions"("requestedBy", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "data_retention_policies_dataset_key" ON "data_retention_policies"("dataset");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_role_assignments" ADD CONSTRAINT "user_role_assignments_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_group_members" ADD CONSTRAINT "employee_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "employee_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_group_members" ADD CONSTRAINT "employee_group_members_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_external_identities" ADD CONSTRAINT "employee_external_identities_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_status_history" ADD CONSTRAINT "employee_status_history_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_org_assignments" ADD CONSTRAINT "employee_org_assignments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_device_mappings" ADD CONSTRAINT "employee_device_mappings_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_configuration_versions" ADD CONSTRAINT "source_configuration_versions_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "integration_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_credentials" ADD CONSTRAINT "source_credentials_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "integration_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_batch_rows" ADD CONSTRAINT "import_batch_rows_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_group_members" ADD CONSTRAINT "device_group_members_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "device_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_group_members" ADD CONSTRAINT "device_group_members_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_configuration_versions" ADD CONSTRAINT "device_configuration_versions_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_capabilities" ADD CONSTRAINT "device_capabilities_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_command_events" ADD CONSTRAINT "device_command_events_commandId_fkey" FOREIGN KEY ("commandId") REFERENCES "device_commands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "rule_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_assignments" ADD CONSTRAINT "rule_assignments_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "rule_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_policy_versions" ADD CONSTRAINT "attendance_policy_versions_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "attendance_policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy_assignments" ADD CONSTRAINT "policy_assignments_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "attendance_policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_template_versions" ADD CONSTRAINT "shift_template_versions_shiftTemplateId_fkey" FOREIGN KEY ("shiftTemplateId") REFERENCES "shift_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_days" ADD CONSTRAINT "calendar_days_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "work_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "work_calendars"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_result_provenance" ADD CONSTRAINT "attendance_result_provenance_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "attendance_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_period_locks" ADD CONSTRAINT "attendance_period_locks_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "attendance_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exception_events" ADD CONSTRAINT "exception_events_exceptionId_fkey" FOREIGN KEY ("exceptionId") REFERENCES "attendance_exceptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_export_items" ADD CONSTRAINT "payroll_export_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "payroll_export_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
