import { z } from "zod";

// =============================================================================
// §18 Canonical Attendance Contracts (shared across ALL sources, the Attendance
// Engine, Rule Simulator, Recalculation Preview, and Correction Impact Analysis)
// =============================================================================

export const SourceKindSchema = z.enum([
  "ZKBIO_TIME",
  "ADMS_PUSH",
  "MANUAL_FILE_IMPORT",
  "MANUAL_CORRECTION",
  "SIMULATION",
  "LEGACY_MIGRATION",
]);
export type SourceKindType = z.infer<typeof SourceKindSchema>;

export const SourceModeSchema = z.enum([
  "DISABLED",
  "ZKBIO_TIME",
  "ADMS_PUSH",
  "MANUAL_FILE_IMPORT",
]);
export type SourceModeType = z.infer<typeof SourceModeSchema>;

export const PunchDirectionSchema = z.enum([
  "IN",
  "OUT",
  "BREAK_START",
  "BREAK_END",
  "TEMP_EXIT",
  "TEMP_RETURN",
  "NEUTRAL",
  "UNKNOWN",
]);
export type PunchDirectionType = z.infer<typeof PunchDirectionSchema>;

export const DeviceModeSchema = z.enum([
  "CHECK_IN_ONLY",
  "CHECK_OUT_ONLY",
  "CHECK_IN_AND_OUT",
  "AUTO_DIRECTION",
  "RESPECT_DEVICE_STATUS",
  "FIRST_IN_LAST_OUT",
  "BREAK_START_ONLY",
  "BREAK_END_ONLY",
  "TEMPORARY_EXIT",
  "TEMPORARY_RETURN",
  "DEPARTMENT_ENTRY",
  "DEPARTMENT_EXIT",
  "INTERNAL_MOVEMENT",
  "MONITORING_ONLY",
  "IGNORE_FOR_ATTENDANCE",
  "CUSTOM_MAPPING",
]);
export type DeviceModeType = z.infer<typeof DeviceModeSchema>;

export const CoverageCompletenessSchema = z.enum([
  "NOT_RECEIVED",
  "PARTIAL",
  "RECEIVED",
  "VERIFIED_COMPLETE",
]);
export type CoverageCompletenessType = z.infer<typeof CoverageCompletenessSchema>;

export const PresenceStateSchema = z.enum([
  "OUT",
  "IN",
  "ON_BREAK",
  "TEMPORARY_EXIT",
  "INCOMPLETE",
  "UNKNOWN",
  "REVIEW_REQUIRED",
]);
export type PresenceStateType = z.infer<typeof PresenceStateSchema>;

export const AttendanceStatusSchema = z.enum([
  "PRESENT",
  "LATE",
  "EARLY_DEPARTURE",
  "LATE_AND_EARLY",
  "ABSENT",
  "HALF_DAY",
  "ON_LEAVE",
  "HOLIDAY",
  "WEEKEND",
  "OFF_DAY",
  "INCOMPLETE",
  "PENDING_DATA",
  "AWAITING_SHIFT",
  "UNSCHEDULED_WORK",
  "NOT_EVALUATED",
]);
export type AttendanceStatusType = z.infer<typeof AttendanceStatusSchema>;

export const CalculationStatusSchema = z.enum([
  "PROVISIONAL",
  "COMPLETE",
  "ESTIMATED",
  "REVIEW_REQUIRED",
  "FAILED",
]);
export type CalculationStatusType = z.infer<typeof CalculationStatusSchema>;

export const ApprovalStateSchema = z.enum([
  "UNREVIEWED",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
]);
export type ApprovalStateType = z.infer<typeof ApprovalStateSchema>;

export const LockStateSchema = z.enum(["OPEN", "LOCKED", "REOPENED"]);
export type LockStateType = z.infer<typeof LockStateSchema>;

export const RuleStageSchema = z.enum([
  "EVENT_VALIDATION",
  "IDENTITY_RESOLUTION",
  "DEVICE_DIRECTION",
  "DUPLICATE_HANDLING",
  "SHIFT_RESOLUTION",
  "SESSION_CREATION",
  "BREAK_PROCESSING",
  "ATTENDANCE_CLASSIFICATION",
  "OVERTIME_CALCULATION",
  "APPROVAL_REQUIREMENTS",
]);
export type RuleStageType = z.infer<typeof RuleStageSchema>;

// -----------------------------------------------------------------------------
// 1. CanonicalRawEvent
// -----------------------------------------------------------------------------
export const CanonicalRawEventSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  sourceKind: SourceKindSchema,
  sourceConfigVersion: z.number().int(),
  externalEventId: z.string().nullable(),
  deviceId: z.string().nullable(),
  deviceSerial: z.string().nullable(),
  deviceExternalId: z.string().nullable(),
  devicePin: z.string().min(1),
  originalTimestamp: z.string(),
  occurredAtUtc: z.string().datetime({ offset: true }),
  sourceTimezone: z.string(),
  receivedAtUtc: z.string().datetime({ offset: true }),
  rawStatus: z.string().nullable(),
  verifyMethod: z.string().nullable(),
  workCode: z.string().nullable(),
  fingerprint: z.string(),
  importBatchId: z.string().nullable().optional(),
  isManual: z.boolean().default(false),
  adjustmentId: z.string().nullable().optional(),
  excludedManually: z.boolean().default(false),
  qualityFlags: z.array(z.string()).default([]),
});
export type CanonicalRawEvent = z.infer<typeof CanonicalRawEventSchema>;

// -----------------------------------------------------------------------------
// 2. ResolvedEmployeeIdentity
// -----------------------------------------------------------------------------
export const ResolvedEmployeeIdentitySchema = z.object({
  employeeId: z.string(),
  employeeCode: z.string(),
  hospitalStaffId: z.string().nullable(),
  organizationId: z.string(),
  branchId: z.string().nullable(),
  departmentId: z.string().nullable(),
  teamId: z.string().nullable(),
  groupIds: z.array(z.string()).default([]),
  employmentStatus: z.enum([
    "ACTIVE",
    "ON_LEAVE",
    "SUSPENDED",
    "TERMINATED",
    "RETIRED",
    "UNKNOWN",
  ]),
  isActive: z.boolean(),
  workMode: z
    .enum(["FIXED_HOURS", "SCHEDULED_ROSTER", "FLEXIBLE", "OPEN"])
    .optional(),
  hireDate: z.string().nullable(), // YYYY-MM-DD
  terminationDate: z.string().nullable(),
  mappingVersionId: z.string().nullable(),
  resolvedVia: z.enum([
    "DEVICE_MAPPING",
    "DEVICE_GROUP_MAPPING",
    "NAMESPACE_MAPPING",
    "EXACT_EMPLOYEE_CODE",
    "MANUAL_ADJUSTMENT",
    "SIMULATION",
  ]),
});
export type ResolvedEmployeeIdentity = z.infer<typeof ResolvedEmployeeIdentitySchema>;

// -----------------------------------------------------------------------------
// 3. ResolvedDeviceConfiguration
// -----------------------------------------------------------------------------
export const ResolvedDeviceConfigurationSchema = z.object({
  deviceId: z.string(),
  deviceCode: z.string(),
  serialNumber: z.string().nullable(),
  branchId: z.string().nullable(),
  groupIds: z.array(z.string()).default([]),
  timezone: z.string(),
  mode: DeviceModeSchema,
  statusMapping: z.record(z.string(), PunchDirectionSchema).default({}),
  configVersionId: z.string(),
  configVersion: z.number().int(),
  isActive: z.boolean(),
  allowedBranchIds: z.array(z.string()).nullable().optional(),
  allowedDepartmentIds: z.array(z.string()).nullable().optional(),
  allowedGroupIds: z.array(z.string()).nullable().optional(),
  allowedEmployeeIds: z.array(z.string()).nullable().optional(),
  maxClockDriftSeconds: z.number().int().default(300),
});
export type ResolvedDeviceConfiguration = z.infer<typeof ResolvedDeviceConfigurationSchema>;

// -----------------------------------------------------------------------------
// 4. Policy Configuration & ResolvedAttendancePolicy
// -----------------------------------------------------------------------------
export const CalculationMethodSchema = z.enum([
  "FIRST_IN_LAST_OUT",
  "ALL_PAIRED_SESSIONS",
  "SCHEDULED_SHIFT",
  "MIN_MAX_WINDOW",
  "EXPLICIT_DEVICE_STATUS",
  "CONFIRMED_STATE_MACHINE",
  "FLEXIBLE_ACCUMULATION",
  "DAILY_REQUIRED_HOURS",
  "PERIOD_REQUIRED_HOURS",
]);
export type CalculationMethod = z.infer<typeof CalculationMethodSchema>;

export const MissingPunchHandlingSchema = z.enum([
  "KEEP_INCOMPLETE",
  "REQUIRE_MANUAL_REVIEW",
  "REQUEST_EMPLOYEE_CORRECTION",
  "REQUEST_MANAGER_APPROVAL",
  "ESTIMATE_FROM_SCHEDULE",
  "AUTO_CLOSE_SESSION",
]);

export const RoundingRuleSchema = z.object({
  mode: z.enum(["NONE", "NEAREST", "UP", "DOWN"]).default("NONE"),
  intervalSeconds: z.number().int().min(1).default(60),
});

export const BreakPolicyConfigSchema = z.object({
  mode: z
    .enum(["NONE", "AUTO_DEDUCT", "FIXED_WINDOW", "FLEXIBLE", "PUNCH_BASED"])
    .default("NONE"),
  paid: z.boolean().default(false),
  durationSeconds: z.number().int().min(0).default(0),
  minSessionSecondsForAutoBreak: z.number().int().min(0).default(18_000),
  minBreakSeconds: z.number().int().min(0).default(0),
  maxBreakSeconds: z.number().int().min(0).default(7200),
  windowStartLocal: z.string().nullable().default(null), // HH:mm
  windowEndLocal: z.string().nullable().default(null),
  allowMultiple: z.boolean().default(true),
  missedBreakAction: z
    .enum(["IGNORE", "DEDUCT_ANYWAY", "FLAG_EXCEPTION", "REQUIRE_APPROVAL"])
    .default("IGNORE"),
  requiresApproval: z.boolean().default(false),
});
export type BreakPolicyConfig = z.infer<typeof BreakPolicyConfigSchema>;

export const OvertimePolicyConfigSchema = z.object({
  enabled: z.boolean().default(true),
  allowBeforeShift: z.boolean().default(false),
  allowAfterShift: z.boolean().default(true),
  dailyThresholdSeconds: z.number().int().min(0).nullable().default(null),
  weeklyThresholdSeconds: z.number().int().min(0).nullable().default(null),
  holidayAsOvertime: z.boolean().default(true),
  weekendAsOvertime: z.boolean().default(true),
  minOvertimeSeconds: z.number().int().min(0).default(900), // 15m
  maxDailyOvertimeSeconds: z.number().int().min(0).default(28_800), // 8h
  requiresApproval: z.boolean().default(true),
  rounding: RoundingRuleSchema.default({ mode: "NONE", intervalSeconds: 60 }),
  payrollCodeWeekday: z.string().default("OT_REGULAR"),
  payrollCodeWeekend: z.string().default("OT_WEEKEND"),
  payrollCodeHoliday: z.string().default("OT_HOLIDAY"),
  payrollCodeNight: z.string().default("OT_NIGHT"),
});
export type OvertimePolicyConfig = z.infer<typeof OvertimePolicyConfigSchema>;

export const PolicyConfigSchema = z.object({
  attendanceType: z
    .enum([
      "FIXED",
      "FLEXIBLE",
      "OPEN",
      "HOURLY",
      "DAILY",
      "WEEKLY_HOURS",
      "MONTHLY_HOURS",
      "SHIFT_BASED",
      "ON_CALL",
    ])
    .default("SHIFT_BASED"),
  calculationMethod: CalculationMethodSchema.default("ALL_PAIRED_SESSIONS"),
  workingDays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4]),
  businessDayBoundaryLocal: z.string().default("00:00"), // HH:mm
  timezone: z.string().default("Africa/Cairo"),

  // Standard working hours (used when no shift template overrides them)
  scheduledStartLocal: z.string().nullable().default("08:00"),
  scheduledEndLocal: z.string().nullable().default("16:00"),
  dailyRequiredSeconds: z.number().int().min(0).default(28_800), // 8h
  weeklyRequiredSeconds: z.number().int().min(0).nullable().default(null),
  monthlyRequiredSeconds: z.number().int().min(0).nullable().default(null),
  minDailySecondsForPresent: z.number().int().min(0).default(3600),
  halfDayThresholdSeconds: z.number().int().min(0).default(14_400),
  maxSessionSeconds: z.number().int().min(60).default(57_600), // 16h (up to 90_000+ for 24h shifts)
  maxDailySeconds: z.number().int().min(60).default(86_400),
  rollingWorkdayWindowSeconds: z.number().int().min(3600).default(86_400), // 24h employee rolling workday (§09)
  maxInterSessionGapSeconds: z.number().int().min(0).default(14_400), // 4h max gap within same rolling workday (§09)
  requireExplicitShiftForRoster: z.boolean().default(false), // true for SCHEDULED_ROSTER employees (§12 AWAITING_SHIFT)

  // Check-in rules
  earliestCheckInBeforeSec: z.number().int().min(0).default(7200),
  latestCheckInAfterSec: z.number().int().min(0).default(21_600),
  earlyArrivalTreatment: z
    .enum(["CLAMP_TO_SCHEDULE", "COUNT_AS_WORK", "OVERTIME_IF_ELIGIBLE"])
    .default("CLAMP_TO_SCHEDULE"),
  graceInSeconds: z.number().int().min(0).default(900), // 15m
  deductGraceWhenLate: z.boolean().default(true), // true => full lateness from scheduled start
  maxAcceptableLateSeconds: z.number().int().min(0).nullable().default(null),
  convertExcessiveLateToAbsence: z.boolean().default(false),
  missingCheckInHandling: MissingPunchHandlingSchema.default("KEEP_INCOMPLETE"),

  // Check-out rules
  earliestCheckOutBeforeSec: z.number().int().min(0).default(21_600),
  latestCheckOutAfterSec: z.number().int().min(0).default(21_600),
  graceOutSeconds: z.number().int().min(0).default(0),
  earlyDepartureHandling: z
    .enum(["DEDUCT_MISSING", "IGNORE_WITHIN_GRACE", "FLAG_EXCEPTION"])
    .default("DEDUCT_MISSING"),
  lateDepartureTreatment: z
    .enum(["CLAMP_TO_SCHEDULE", "COUNT_AS_WORK", "OVERTIME_IF_ELIGIBLE"])
    .default("OVERTIME_IF_ELIGIBLE"),
  missingCheckOutHandling: MissingPunchHandlingSchema.default("KEEP_INCOMPLETE"),
  autoCloseAfterSeconds: z.number().int().min(60).nullable().default(null),

  // Absence evaluation
  absenceEvaluationDelaySeconds: z.number().int().min(0).default(14_400), // 4h after scheduled end
  allowUnscheduledWork: z.boolean().default(true),

  // Duplicate physical punch window (seconds)
  duplicateIntervalSeconds: z.number().int().min(0).default(120),
  crossDeviceDuplicateDetection: z.boolean().default(true),
  sameDirectionOnlyDuplicate: z.boolean().default(false),

  // Rounding, breaks, overtime
  workRounding: RoundingRuleSchema.default({ mode: "NONE", intervalSeconds: 60 }),
  breaks: BreakPolicyConfigSchema.default({
    mode: "NONE",
    paid: false,
    durationSeconds: 0,
    minSessionSecondsForAutoBreak: 18_000,
    minBreakSeconds: 0,
    maxBreakSeconds: 7200,
    windowStartLocal: null,
    windowEndLocal: null,
    allowMultiple: true,
    missedBreakAction: "IGNORE",
    requiresApproval: false,
  }),
  overtime: OvertimePolicyConfigSchema.default({
    enabled: true,
    allowBeforeShift: false,
    allowAfterShift: true,
    dailyThresholdSeconds: null,
    weeklyThresholdSeconds: null,
    holidayAsOvertime: true,
    weekendAsOvertime: true,
    minOvertimeSeconds: 900,
    maxDailyOvertimeSeconds: 28_800,
    requiresApproval: true,
    rounding: { mode: "NONE", intervalSeconds: 60 },
    payrollCodeWeekday: "OT_REGULAR",
    payrollCodeWeekend: "OT_WEEKEND",
    payrollCodeHoliday: "OT_HOLIDAY",
    payrollCodeNight: "OT_NIGHT",
  }),

  excludeUnapprovedEstimatesFromPayroll: z.boolean().default(true),
});
export type PolicyConfig = z.infer<typeof PolicyConfigSchema>;

export const ResolvedAttendancePolicySchema = z.object({
  policyId: z.string(),
  policyCode: z.string(),
  policyVersionId: z.string(),
  policyVersion: z.number().int(),
  precedenceLevel: z.number().int().min(1).max(7),
  resolvedFromScope: z.enum([
    "TEMPORARY_OVERRIDE",
    "EMPLOYEE",
    "EMPLOYEE_GROUP",
    "DEPARTMENT",
    "BRANCH",
    "ORGANIZATION",
    "SYSTEM_DEFAULT",
  ]),
  overrideId: z.string().nullable().default(null),
  config: PolicyConfigSchema,
});
export type ResolvedAttendancePolicy = z.infer<typeof ResolvedAttendancePolicySchema>;

// -----------------------------------------------------------------------------
// 5. RuleTraceEntry, CoverageWindow, WorkSession, AttendanceException, Result
// -----------------------------------------------------------------------------
export const RuleTraceEntrySchema = z.object({
  stage: RuleStageSchema,
  step: z.string(),
  ruleVersionId: z.string().nullable().default(null),
  ruleCode: z.string().nullable().default(null),
  matched: z.boolean(),
  summary: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type RuleTraceEntry = z.infer<typeof RuleTraceEntrySchema>;

export const CoverageWindowSchema = z.object({
  segmentId: z.string().optional(),
  deviceId: z.string().nullable(),
  branchId: z.string().nullable(),
  sourceKind: SourceKindSchema,
  rangeStartUtc: z.string().datetime({ offset: true }),
  rangeEndUtc: z.string().datetime({ offset: true }),
  completeness: CoverageCompletenessSchema,
});
export type CoverageWindow = z.infer<typeof CoverageWindowSchema>;

export const CanonicalShiftInstanceSchema = z.object({
  rosterAssignmentId: z.string(),
  shiftTemplateVersionId: z.string().nullable(),
  shiftCode: z.string(),
  businessDate: z.string(), // YYYY-MM-DD
  startAtUtc: z.string().datetime({ offset: true }),
  endAtUtc: z.string().datetime({ offset: true }),
  requiredSeconds: z.number().int().min(0),
  crossesMidnight: z.boolean(),
  checkInWindowBeforeSec: z.number().int().min(0),
  checkInWindowAfterSec: z.number().int().min(0),
  checkOutWindowBeforeSec: z.number().int().min(0),
  checkOutWindowAfterSec: z.number().int().min(0),
  graceInSec: z.number().int().min(0),
  graceOutSec: z.number().int().min(0),
  maxDurationSec: z.number().int().min(60),
  overlapAuthorized: z.boolean().default(false),
  policyOverrideId: z.string().nullable().default(null),
});
export type CanonicalShiftInstance = z.infer<typeof CanonicalShiftInstanceSchema>;

export const CanonicalWorkSessionSchema = z.object({
  id: z.string(),
  businessDate: z.string(),
  kind: z.enum(["WORK", "BREAK", "TEMPORARY_EXIT"]),
  status: z.enum([
    "CLOSED",
    "OPEN",
    "INCOMPLETE_MISSING_IN",
    "INCOMPLETE_MISSING_OUT",
    "ESTIMATED",
  ]),
  startAtUtc: z.string().datetime({ offset: true }).nullable(),
  endAtUtc: z.string().datetime({ offset: true }).nullable(),
  startRawEventId: z.string().nullable(),
  endRawEventId: z.string().nullable(),
  startDeviceId: z.string().nullable(),
  endDeviceId: z.string().nullable(),
  startEstimated: z.boolean().default(false),
  endEstimated: z.boolean().default(false),
  durationSeconds: z.number().int().min(0),
  paid: z.boolean(),
});
export type CanonicalWorkSession = z.infer<typeof CanonicalWorkSessionSchema>;

export const CanonicalExceptionSchema = z.object({
  type: z.string(),
  severity: z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  dedupKey: z.string(),
  employeeId: z.string().nullable(),
  deviceId: z.string().nullable(),
  sourceKind: SourceKindSchema.nullable(),
  rawEventId: z.string().nullable(),
  businessDate: z.string().nullable(),
  explanation: z.string(),
  suggestedResolution: z.string(),
  details: z.record(z.string(), z.unknown()).default({}),
});
export type CanonicalException = z.infer<typeof CanonicalExceptionSchema>;

export const CanonicalInterpretedPunchSchema = z.object({
  rawEventId: z.string(),
  employeeId: z.string().nullable(),
  occurredAtUtc: z.string().datetime({ offset: true }),
  businessDate: z.string().nullable(),
  direction: PunchDirectionSchema,
  status: z.enum([
    "ACCEPTED",
    "EXCLUDED_DUPLICATE",
    "EXCLUDED_RULE",
    "EXCLUDED_MANUAL",
    "UNRESOLVED_IDENTITY",
    "UNRESOLVED_DIRECTION",
    "QUARANTINED",
    "REVIEW_REQUIRED",
  ]),
  deviceConfigVersionId: z.string().nullable(),
  mappingVersionId: z.string().nullable(),
  appliedRuleVersionIds: z.array(z.string()).default([]),
  reason: z.string(),
});
export type CanonicalInterpretedPunch = z.infer<typeof CanonicalInterpretedPunchSchema>;

export const ProvenanceRefSchema = z.object({
  kind: z.enum([
    "RAW_EVENT",
    "INTERPRETED_PUNCH",
    "DEVICE_CONFIG_VERSION",
    "MAPPING_VERSION",
    "POLICY_VERSION",
    "RULE_VERSION",
    "SHIFT_VERSION",
    "CALENDAR",
    "ADJUSTMENT",
    "LEAVE",
    "HOLIDAY",
  ]),
  refId: z.string(),
});
export type ProvenanceRef = z.infer<typeof ProvenanceRefSchema>;

export const CanonicalAttendanceResultSchema = z.object({
  employeeId: z.string(),
  organizationId: z.string(),
  branchId: z.string().nullable(),
  departmentId: z.string().nullable(),
  businessDate: z.string(), // YYYY-MM-DD
  resultKey: z.string(), // rosterAssignmentId or "DAY"
  rosterAssignmentId: z.string().nullable(),
  shiftCode: z.string().nullable(),
  effectiveDailyMode: z
    .enum(["SCHEDULED_SHIFT", "FLEXIBLE", "DAY_OFF", "APPROVED_LEAVE"])
    .default("FLEXIBLE"),
  latenessApplicable: z.boolean().default(false),
  earlyDepartureApplicable: z.boolean().default(false),
  scheduledStartUtc: z.string().datetime({ offset: true }).nullable(),
  scheduledEndUtc: z.string().datetime({ offset: true }).nullable(),
  actualFirstInUtc: z.string().datetime({ offset: true }).nullable(),
  actualLastOutUtc: z.string().datetime({ offset: true }).nullable(),
  requiredSeconds: z.number().int().min(0),
  workedSeconds: z.number().int().min(0),
  paidWorkedSeconds: z.number().int().min(0),
  breakSeconds: z.number().int().min(0),
  unpaidBreakSeconds: z.number().int().min(0),
  lateSeconds: z.number().int().min(0),
  earlyDepartureSeconds: z.number().int().min(0),
  postShiftSeconds: z.number().int().min(0).default(0),
  overtimeSeconds: z.number().int().min(0),
  approvedOvertimeSeconds: z.number().int().min(0),
  missingSeconds: z.number().int().min(0),
  attendanceStatus: AttendanceStatusSchema,
  calculationStatus: CalculationStatusSchema,
  completeness: CoverageCompletenessSchema,
  approvalState: ApprovalStateSchema,
  lockState: LockStateSchema,
  presenceState: PresenceStateSchema,
  isEstimated: z.boolean(),
  hasManualAdjustments: z.boolean(),
  sources: z.array(SourceKindSchema),
  policyVersionId: z.string().nullable(),
  engineVersion: z.string(),
  inputHash: z.string(),
  sessions: z.array(CanonicalWorkSessionSchema),
  provenance: z.array(ProvenanceRefSchema),
  trace: z.array(RuleTraceEntrySchema),
  narrative: z.array(z.string()),
});
export type CanonicalAttendanceResult = z.infer<typeof CanonicalAttendanceResultSchema>;

// -----------------------------------------------------------------------------
// 6. CanonicalEngineInput & CanonicalEngineOutput
// -----------------------------------------------------------------------------
export const LeaveDayEntrySchema = z.object({
  leaveId: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  isPaid: z.boolean(),
  partialStartLocal: z.string().nullable().default(null),
  partialEndLocal: z.string().nullable().default(null),
});

export const HolidayEntrySchema = z.object({
  holidayId: z.string(),
  name: z.string(),
  dateFrom: z.string(),
  dateTo: z.string(),
  isPaid: z.boolean(),
});

export const ManualAdjustmentInputSchema = z.object({
  adjustmentId: z.string(),
  kind: z.enum([
    "MANUAL_CHECK_IN",
    "MANUAL_CHECK_OUT",
    "MANUAL_SESSION",
    "TIME_CORRECTION",
    "MISSING_PUNCH",
    "APPROVED_OVERTIME",
    "ABSENCE_ADJUSTMENT",
    "APPROVED_LATE",
    "APPROVED_EARLY_DEPARTURE",
    "EXCLUDE_EVENT",
    "INCLUDE_EVENT",
  ]),
  businessDate: z.string(),
  value: z.record(z.string(), z.unknown()),
});

export const CanonicalRuleEntrySchema = z.object({
  ruleId: z.string(),
  ruleCode: z.string(),
  ruleVersionId: z.string(),
  stage: RuleStageSchema,
  precedenceLevel: z.number().int(),
  priority: z.number().int(),
  conditions: z.unknown(),
  actions: z.array(z.record(z.string(), z.unknown())),
});

export const CanonicalEngineInputSchema = z.object({
  evaluationTimeUtc: z.string().datetime({ offset: true }),
  dateFrom: z.string(), // YYYY-MM-DD inclusive
  dateTo: z.string(), // YYYY-MM-DD inclusive
  employee: ResolvedEmployeeIdentitySchema,
  rawEvents: z.array(CanonicalRawEventSchema),
  devicesById: z.record(z.string(), ResolvedDeviceConfigurationSchema),
  policiesByDate: z.record(z.string(), ResolvedAttendancePolicySchema),
  shifts: z.array(CanonicalShiftInstanceSchema).default([]),
  holidays: z.array(HolidayEntrySchema).default([]),
  leaves: z.array(LeaveDayEntrySchema).default([]),
  coverageWindows: z.array(CoverageWindowSchema).default([]),
  lockedDates: z.array(z.string()).default([]),
  approvedAdjustments: z.array(ManualAdjustmentInputSchema).default([]),
  rules: z.array(CanonicalRuleEntrySchema).default([]),
  calendarId: z.string().nullable().default(null),
  calendarDayOverrides: z
    .record(z.string(), z.enum(["WORKING", "WEEKEND", "HOLIDAY", "SPECIAL"]))
    .default({}),
  rosterDayOverrides: z
    .record(z.string(), z.enum(["DAY_OFF", "FLEXIBLE_DAY"]))
    .optional(),
  rosterFlexibleRequiredSec: z
    .record(z.string(), z.number().int().min(0))
    .optional(),
});
export type CanonicalEngineInput = z.infer<typeof CanonicalEngineInputSchema>;

export const CanonicalEngineOutputSchema = z.object({
  engineVersion: z.string(),
  interpretedPunches: z.array(CanonicalInterpretedPunchSchema),
  results: z.array(CanonicalAttendanceResultSchema),
  exceptions: z.array(CanonicalExceptionSchema),
  lockedPeriodConflicts: z.array(
    z.object({
      businessDate: z.string(),
      reason: z.string(),
    }),
  ),
});
export type CanonicalEngineOutput = z.infer<typeof CanonicalEngineOutputSchema>;

export const ENGINE_VERSION = "1.0.0";
