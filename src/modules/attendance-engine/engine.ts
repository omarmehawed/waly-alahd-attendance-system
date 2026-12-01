import { sha256Hex } from "@/security/crypto";
import { resolveDailyAttendanceMode } from "@/modules/attendance-engine/daily-mode-resolver";
import {
  ENGINE_VERSION,
  PolicyConfigSchema,
  type CanonicalAttendanceResult,
  type CanonicalEngineInput,
  type CanonicalEngineOutput,
  type CanonicalException,
  type CanonicalInterpretedPunch,
  type CanonicalRawEvent,
  type CanonicalShiftInstance,
  type CanonicalWorkSession,
  type CoverageCompletenessType,
  type CoverageWindow,
  type PolicyConfig,
  type PresenceStateType,
  type ProvenanceRef,
  type PunchDirectionType,
  type ResolvedAttendancePolicy,
  type ResolvedDeviceConfiguration,
  type RuleTraceEntry,
} from "@/shared/contracts/attendance";
import {
  ConditionNodeSchema,
  RuleActionSchema,
  evaluateStageRules,
  type EvaluableRule,
} from "@/modules/policy-engine/rule-evaluator";
import {
  addDaysYmd,
  dayOfWeekForYmd,
  enumerateDatesInclusive,
  localDateAndHhMmToUtc,
  localDateToHalfOpenUtc,
  resolveBusinessDate,
  utcToLocalParts,
} from "@/shared/time/timezone";

// =============================================================================
// §09 & §16 Canonical Deterministic Attendance Engine
// -----------------------------------------------------------------------------
// Powers ALL modes with ONE pure deterministic implementation:
//   - Live attendance processing (ADMS / ZKBio Time)
//   - Manual file import processing
//   - Historical recalculation & Recalculation Preview
//   - Rule Simulator sandbox & side-by-side policy comparison
//   - Manual Correction impact analysis
// =============================================================================

function applyRounding(
  seconds: number,
  mode: "NONE" | "NEAREST" | "UP" | "DOWN",
  intervalSeconds: number,
): number {
  if (mode === "NONE" || intervalSeconds <= 1 || seconds <= 0) return seconds;
  switch (mode) {
    case "NEAREST":
      return Math.round(seconds / intervalSeconds) * intervalSeconds;
    case "UP":
      return Math.ceil(seconds / intervalSeconds) * intervalSeconds;
    case "DOWN":
      return Math.floor(seconds / intervalSeconds) * intervalSeconds;
  }
}

function formatLocalHhMm(utcIso: string, tz: string): string {
  const p = utcToLocalParts(new Date(utcIso), tz);
  return `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

const DEFAULT_RAW_STATUS_MAP: Record<string, PunchDirectionType> = {
  "0": "IN",
  "1": "OUT",
  "2": "TEMP_EXIT",
  "3": "TEMP_RETURN",
  "4": "IN",
  "5": "OUT",
  IN: "IN",
  OUT: "OUT",
  I: "IN",
  O: "OUT",
  CHECK_IN: "IN",
  CHECK_OUT: "OUT",
  BREAK_START: "BREAK_START",
  BREAK_END: "BREAK_END",
};

function resolveDeviceDirection(params: {
  raw: CanonicalRawEvent;
  device: ResolvedDeviceConfiguration | undefined;
  currentState: PresenceStateType;
  matchingShift: CanonicalShiftInstance | undefined;
  calculationMethod: PolicyConfig["calculationMethod"];
}): { direction: PunchDirectionType; reason: string; ambiguous: boolean } {
  const { raw, device, currentState, matchingShift, calculationMethod } = params;
  const rawStatusKey = raw.rawStatus?.trim().toUpperCase() ?? "";

  if (!device) {
    // Logical punch with explicit status (e.g. manual correction or mapped import)
    if (rawStatusKey && rawStatusKey in DEFAULT_RAW_STATUS_MAP) {
      return {
        direction: DEFAULT_RAW_STATUS_MAP[rawStatusKey]!,
        reason: `Mapped explicit status '${raw.rawStatus}'`,
        ambiguous: false,
      };
    }
    if (calculationMethod === "FIRST_IN_LAST_OUT") {
      return {
        direction: "NEUTRAL",
        reason: "Neutral punch for FIRST_IN_LAST_OUT window calculation",
        ambiguous: false,
      };
    }
    return {
      direction: "UNKNOWN",
      reason: "Unknown device and no explicit punch direction",
      ambiguous: true,
    };
  }

  switch (device.mode) {
    case "CHECK_IN_ONLY":
    case "DEPARTMENT_ENTRY":
      return {
        direction: "IN",
        reason: `Device '${device.deviceCode}' operates in ${device.mode} mode`,
        ambiguous: false,
      };
    case "CHECK_OUT_ONLY":
    case "DEPARTMENT_EXIT":
      return {
        direction: "OUT",
        reason: `Device '${device.deviceCode}' operates in ${device.mode} mode`,
        ambiguous: false,
      };
    case "BREAK_START_ONLY":
      return {
        direction: "BREAK_START",
        reason: `Device '${device.deviceCode}' operates in BREAK_START_ONLY mode`,
        ambiguous: false,
      };
    case "BREAK_END_ONLY":
      return {
        direction: "BREAK_END",
        reason: `Device '${device.deviceCode}' operates in BREAK_END_ONLY mode`,
        ambiguous: false,
      };
    case "TEMPORARY_EXIT":
      return {
        direction: "TEMP_EXIT",
        reason: `Device '${device.deviceCode}' operates in TEMPORARY_EXIT mode`,
        ambiguous: false,
      };
    case "TEMPORARY_RETURN":
      return {
        direction: "TEMP_RETURN",
        reason: `Device '${device.deviceCode}' operates in TEMPORARY_RETURN mode`,
        ambiguous: false,
      };
    case "FIRST_IN_LAST_OUT":
      return {
        direction: "NEUTRAL",
        reason: `Device '${device.deviceCode}' operates in FIRST_IN_LAST_OUT mode`,
        ambiguous: false,
      };
    case "MONITORING_ONLY":
    case "IGNORE_FOR_ATTENDANCE":
    case "INTERNAL_MOVEMENT":
      return {
        direction: "NEUTRAL",
        reason: `Device '${device.deviceCode}' mode ${device.mode} excluded from work session pairing`,
        ambiguous: false,
      };
    case "CUSTOM_MAPPING": {
      const mapped =
        (raw.rawStatus && device.statusMapping[raw.rawStatus]) ??
        (rawStatusKey && device.statusMapping[rawStatusKey]);
      if (mapped) {
        return {
          direction: mapped,
          reason: `Custom device status map '${raw.rawStatus}' -> ${mapped}`,
          ambiguous: false,
        };
      }
      return {
        direction: "UNKNOWN",
        reason: `Custom mapping device '${device.deviceCode}' received unmapped status '${raw.rawStatus ?? "null"}'`,
        ambiguous: true,
      };
    }
    case "RESPECT_DEVICE_STATUS": {
      const mapped =
        (raw.rawStatus && device.statusMapping[raw.rawStatus]) ??
        (rawStatusKey ? DEFAULT_RAW_STATUS_MAP[rawStatusKey] : undefined);
      if (mapped) {
        return {
          direction: mapped,
          reason: `Device punch status '${raw.rawStatus}' -> ${mapped}`,
          ambiguous: false,
        };
      }
      return {
        direction: "UNKNOWN",
        reason: `Device '${device.deviceCode}' requires explicit punch status, received '${raw.rawStatus ?? "null"}'`,
        ambiguous: true,
      };
    }
    case "CHECK_IN_AND_OUT":
    case "AUTO_DIRECTION": {
      const mapped =
        (raw.rawStatus && device.statusMapping[raw.rawStatus]) ??
        (rawStatusKey ? DEFAULT_RAW_STATUS_MAP[rawStatusKey] : undefined);
      if (mapped) {
        return {
          direction: mapped,
          reason: `Bidirectional device '${device.deviceCode}' explicit status '${raw.rawStatus}' -> ${mapped}`,
          ambiguous: false,
        };
      }
      if (calculationMethod === "FIRST_IN_LAST_OUT") {
        return {
          direction: "NEUTRAL",
          reason: "Bidirectional punch evaluated under FIRST_IN_LAST_OUT",
          ambiguous: false,
        };
      }
      if (calculationMethod === "CONFIRMED_STATE_MACHINE") {
        if (currentState === "OUT") {
          return {
            direction: "IN",
            reason: "Confirmed state machine transition OUT -> IN",
            ambiguous: false,
          };
        }
        if (currentState === "IN") {
          return {
            direction: "OUT",
            reason: "Confirmed state machine transition IN -> OUT",
            ambiguous: false,
          };
        }
      }
      if (matchingShift) {
        const occMs = new Date(raw.occurredAtUtc).getTime();
        const startMs = new Date(matchingShift.startAtUtc).getTime();
        const endMs = new Date(matchingShift.endAtUtc).getTime();
        const inWinStart = startMs - matchingShift.checkInWindowBeforeSec * 1000;
        const inWinEnd = startMs + matchingShift.checkInWindowAfterSec * 1000;
        const outWinStart = endMs - matchingShift.checkOutWindowBeforeSec * 1000;
        const outWinEnd = endMs + matchingShift.checkOutWindowAfterSec * 1000;
        const inCheckInWin = occMs >= inWinStart && occMs <= inWinEnd;
        const inCheckOutWin = occMs >= outWinStart && occMs <= outWinEnd;
        if (inCheckInWin && !inCheckOutWin) {
          return {
            direction: "IN",
            reason: `Inferred IN from shift '${matchingShift.shiftCode}' check-in window`,
            ambiguous: false,
          };
        }
        if (inCheckOutWin && !inCheckInWin) {
          return {
            direction: "OUT",
            reason: `Inferred OUT from shift '${matchingShift.shiftCode}' check-out window`,
            ambiguous: false,
          };
        }
      }
      // §16 Never blindly alternate! Route ambiguous bidirectional punches without
      // status or clear shift window to Exceptions Center.
      return {
        direction: "UNKNOWN",
        reason: `Ambiguous direction on bidirectional device '${device.deviceCode}' without punch status or non-overlapping shift window`,
        ambiguous: true,
      };
    }
  }
}

/**
 * §08 & §23.1 Evaluates data coverage completeness for `[windowStartMs, windowEndMs]`.
 * Only returns `VERIFIED_COMPLETE` when `VERIFIED_COMPLETE` segments continuously
 * cover the window without gaps!
 */
export function evaluateWindowCompleteness(
  windows: CoverageWindow[],
  windowStartMs: number,
  windowEndMs: number,
  branchId: string | null,
): CoverageCompletenessType {
  if (windows.length === 0) return "NOT_RECEIVED";

  const applicable = windows.filter((w) => {
    if (w.branchId && branchId && w.branchId !== branchId) return false;
    const s = new Date(w.rangeStartUtc).getTime();
    const e = new Date(w.rangeEndUtc).getTime();
    return e > windowStartMs && s < windowEndMs;
  });

  if (applicable.length === 0) return "NOT_RECEIVED";

  // Check if VERIFIED_COMPLETE intervals cover [windowStartMs, windowEndMs]
  const coversFull = (allowed: CoverageCompletenessType[]): boolean => {
    const intervals = applicable
      .filter((w) => allowed.includes(w.completeness))
      .map((w) => [
        Math.max(windowStartMs, new Date(w.rangeStartUtc).getTime()),
        Math.min(windowEndMs, new Date(w.rangeEndUtc).getTime()),
      ] as const)
      .filter(([s, e]) => e > s)
      .sort((a, b) => a[0] - b[0]);

    if (intervals.length === 0) return false;
    let cursor = windowStartMs;
    for (const [s, e] of intervals) {
      if (s > cursor + 1000) return false; // gap > 1s
      if (e > cursor) cursor = e;
    }
    return cursor >= windowEndMs - 1000;
  };

  if (coversFull(["VERIFIED_COMPLETE"])) return "VERIFIED_COMPLETE";
  if (coversFull(["VERIFIED_COMPLETE", "RECEIVED"])) return "RECEIVED";
  return "PARTIAL";
}

function parseRules(input: CanonicalEngineInput): EvaluableRule[] {
  const out: EvaluableRule[] = [];
  for (const r of input.rules) {
    const condParsed = ConditionNodeSchema.safeParse(r.conditions);
    const actParsed = RuleActionSchema.array().safeParse(r.actions);
    if (condParsed.success && actParsed.success) {
      out.push({
        ruleId: r.ruleId,
        ruleCode: r.ruleCode,
        ruleVersionId: r.ruleVersionId,
        stage: r.stage,
        precedenceLevel: r.precedenceLevel,
        priority: r.priority,
        conditions: condParsed.data,
        actions: actParsed.data,
      });
    }
  }
  return out;
}

function defaultPolicy(): ResolvedAttendancePolicy {
  return {
    policyId: "00000000-0000-0000-0000-000000000000",
    policyCode: "SYSTEM_DEFAULT",
    policyVersionId: "00000000-0000-0000-0000-000000000000",
    policyVersion: 1,
    precedenceLevel: 7,
    resolvedFromScope: "SYSTEM_DEFAULT",
    overrideId: null,
    config: PolicyConfigSchema.parse({}),
  };
}

export function evaluateAttendanceWindow(
  input: CanonicalEngineInput,
): CanonicalEngineOutput {
  const evalNowMs = new Date(input.evaluationTimeUtc).getTime();
  const evaluableRules = parseRules(input);
  const exceptions: CanonicalException[] = [];
  const interpretedPunches: CanonicalInterpretedPunch[] = [];
  const lockedSet = new Set(input.lockedDates);
  const lockedPeriodConflicts: Array<{ businessDate: string; reason: string }> = [];

  const excludedRawIds = new Set<string>();
  for (const adj of input.approvedAdjustments) {
    if (adj.kind === "EXCLUDE_EVENT" && typeof adj.value.rawEventId === "string") {
      excludedRawIds.add(adj.value.rawEventId);
    }
  }

  // Sort raw events strictly by occurrence time (tie-break by id for determinism)
  const orderedEvents = [...input.rawEvents].sort((a, b) => {
    const da = new Date(a.occurredAtUtc).getTime();
    const db = new Date(b.occurredAtUtc).getTime();
    return da !== db ? da - db : a.id.localeCompare(b.id);
  });

  // Synthesize virtual punches from approved manual punch adjustments without
  // mutating raw biometric events (§17, §20)
  for (const adj of input.approvedAdjustments) {
    if (
      (adj.kind === "MANUAL_CHECK_IN" ||
        adj.kind === "MANUAL_CHECK_OUT" ||
        adj.kind === "MISSING_PUNCH") &&
      typeof adj.value.occurredAtUtc === "string"
    ) {
      const dir =
        adj.kind === "MANUAL_CHECK_IN"
          ? "IN"
          : adj.kind === "MANUAL_CHECK_OUT"
            ? "OUT"
            : String(adj.value.direction ?? "IN");
      orderedEvents.push({
        id: `manual:${adj.adjustmentId}`,
        organizationId: input.employee.organizationId,
        sourceKind: "MANUAL_CORRECTION",
        sourceConfigVersion: 1,
        externalEventId: adj.adjustmentId,
        deviceId: null,
        deviceSerial: null,
        deviceExternalId: null,
        devicePin: input.employee.employeeCode,
        originalTimestamp: String(adj.value.occurredAtUtc),
        occurredAtUtc: String(adj.value.occurredAtUtc),
        sourceTimezone: "UTC",
        receivedAtUtc: input.evaluationTimeUtc,
        rawStatus: dir,
        verifyMethod: "MANUAL_HR",
        workCode: null,
        fingerprint: sha256Hex(`manual|${adj.adjustmentId}`),
        isManual: true,
        adjustmentId: adj.adjustmentId,
        excludedManually: false,
        qualityFlags: [],
      });
    }
  }

  orderedEvents.sort((a, b) => {
    const da = new Date(a.occurredAtUtc).getTime();
    const db = new Date(b.occurredAtUtc).getTime();
    return da !== db ? da - db : a.id.localeCompare(b.id);
  });

  const pushException = (exc: CanonicalException) => {
    if (!exceptions.some((e) => e.dedupKey === exc.dedupKey)) {
      exceptions.push(exc);
    }
  };

  // Track accepted punches for session building
  interface AcceptedPunch {
    raw: CanonicalRawEvent;
    direction: PunchDirectionType;
    occurredMs: number;
    businessDate: string;
    deviceConfigVersionId: string | null;
    appliedRuleVersionIds: string[];
  }
  const acceptedPunches: AcceptedPunch[] = [];
  let runningPresence: PresenceStateType = "OUT";
  let lastAccepted: AcceptedPunch | null = null;

  const samplePolicy =
    Object.values(input.policiesByDate)[0] ?? defaultPolicy();

  // Stages 1–4 across ordered events
  for (const raw of orderedEvents) {
    const device = raw.deviceId ? input.devicesById[raw.deviceId] : undefined;
    const tz = device?.timezone ?? samplePolicy.config.timezone;
    const provisionalDate = resolveBusinessDate(
      new Date(raw.occurredAtUtc),
      tz,
      samplePolicy.config.businessDayBoundaryLocal,
    );
    const dayPolicy = input.policiesByDate[provisionalDate] ?? samplePolicy;
    const appliedRuleVersionIds: string[] = [];

    // Manual exclusion check
    if (raw.excludedManually || excludedRawIds.has(raw.id)) {
      interpretedPunches.push({
        rawEventId: raw.id,
        employeeId: input.employee.employeeId,
        occurredAtUtc: raw.occurredAtUtc,
        businessDate: provisionalDate,
        direction: "UNKNOWN",
        status: "EXCLUDED_MANUAL",
        deviceConfigVersionId: device?.configVersionId ?? null,
        mappingVersionId: input.employee.mappingVersionId,
        appliedRuleVersionIds: [],
        reason: "Excluded by authorized manual adjustment",
      });
      continue;
    }

    // Ignore / monitoring-only devices
    if (
      device &&
      (device.mode === "IGNORE_FOR_ATTENDANCE" ||
        device.mode === "MONITORING_ONLY" ||
        device.mode === "INTERNAL_MOVEMENT")
    ) {
      interpretedPunches.push({
        rawEventId: raw.id,
        employeeId: input.employee.employeeId,
        occurredAtUtc: raw.occurredAtUtc,
        businessDate: provisionalDate,
        direction: "NEUTRAL",
        status: "EXCLUDED_RULE",
        deviceConfigVersionId: device.configVersionId,
        mappingVersionId: input.employee.mappingVersionId,
        appliedRuleVersionIds: [],
        reason: `Device mode ${device.mode} excluded from attendance calculation`,
      });
      continue;
    }

    // Stage 1: Event Validation (timestamps, future events, device access eligibility)
    const isFuture = raw.qualityFlags.includes("FUTURE_TIMESTAMP");
    if (isFuture) {
      pushException({
        type: "FUTURE_TIMESTAMP",
        severity: "HIGH",
        dedupKey: `FUTURE_TIMESTAMP:${raw.id}`,
        employeeId: input.employee.employeeId,
        deviceId: raw.deviceId,
        sourceKind: raw.sourceKind,
        rawEventId: raw.id,
        businessDate: provisionalDate,
        explanation: `Transaction timestamp ${raw.originalTimestamp} is in the future`,
        suggestedResolution: "Verify device clock synchronization and timezone settings",
        details: { originalTimestamp: raw.originalTimestamp },
      });
    }
    if (
      raw.qualityFlags.includes("AMBIGUOUS_DST_FALLBACK") ||
      raw.qualityFlags.includes("NONEXISTENT_DST_GAP")
    ) {
      pushException({
        type: "INVALID_TIMESTAMP",
        severity: "MEDIUM",
        dedupKey: `DST_TIMESTAMP:${raw.id}`,
        employeeId: input.employee.employeeId,
        deviceId: raw.deviceId,
        sourceKind: raw.sourceKind,
        rawEventId: raw.id,
        businessDate: provisionalDate,
        explanation: `Source timestamp ${raw.originalTimestamp} fell inside a DST transition (${raw.qualityFlags.join(", ")})`,
        suggestedResolution: "Confirm exact UTC occurrence time around Africa/Cairo DST transition",
        details: { qualityFlags: raw.qualityFlags },
      });
    }

    // Device Access Eligibility Rules (§11)
    if (device) {
      if (
        device.allowedBranchIds &&
        device.allowedBranchIds.length > 0 &&
        input.employee.branchId &&
        !device.allowedBranchIds.includes(input.employee.branchId)
      ) {
        pushException({
          type: "UNAUTHORIZED_CROSS_BRANCH",
          severity: "MEDIUM",
          dedupKey: `CROSS_BRANCH:${raw.id}`,
          employeeId: input.employee.employeeId,
          deviceId: device.deviceId,
          sourceKind: raw.sourceKind,
          rawEventId: raw.id,
          businessDate: provisionalDate,
          explanation: `Employee branch is not in device '${device.deviceCode}' allowed branches`,
          suggestedResolution: "Approve cross-branch attendance or update device access rules",
          details: {},
        });
      }
      if (
        device.allowedDepartmentIds &&
        device.allowedDepartmentIds.length > 0 &&
        input.employee.departmentId &&
        !device.allowedDepartmentIds.includes(input.employee.departmentId)
      ) {
        pushException({
          type: "UNAUTHORIZED_DEVICE_USAGE",
          severity: "MEDIUM",
          dedupKey: `UNAUTH_DEV:${raw.id}`,
          employeeId: input.employee.employeeId,
          deviceId: device.deviceId,
          sourceKind: raw.sourceKind,
          rawEventId: raw.id,
          businessDate: provisionalDate,
          explanation: `Employee department is not permitted on device '${device.deviceCode}'`,
          suggestedResolution: "Review unauthorized device punch",
          details: {},
        });
      }
    }

    const localHhMm = formatLocalHhMm(raw.occurredAtUtc, tz);
    const valRuleMatches = evaluateStageRules("EVENT_VALIDATION", evaluableRules, {
      "event.sourceKind": raw.sourceKind,
      "event.rawStatus": raw.rawStatus ?? "",
      "event.verifyMethod": raw.verifyMethod ?? "",
      "event.clockDriftSeconds": 0,
      "event.isFuture": isFuture,
      "event.localTime": localHhMm,
      "device.code": device?.deviceCode ?? "",
      "device.mode": device?.mode ?? "",
    });

    let quarantinedReason: string | null = null;
    for (const m of valRuleMatches) {
      if (!m.matched) continue;
      appliedRuleVersionIds.push(m.rule.ruleVersionId);
      for (const a of m.actions) {
        if (a.type === "QUARANTINE_EVENT" || a.type === "REJECT_FROM_CALCULATION") {
          quarantinedReason = a.reason;
        }
      }
    }
    if (quarantinedReason) {
      interpretedPunches.push({
        rawEventId: raw.id,
        employeeId: input.employee.employeeId,
        occurredAtUtc: raw.occurredAtUtc,
        businessDate: provisionalDate,
        direction: "UNKNOWN",
        status: "QUARANTINED",
        deviceConfigVersionId: device?.configVersionId ?? null,
        mappingVersionId: input.employee.mappingVersionId,
        appliedRuleVersionIds,
        reason: quarantinedReason,
      });
      continue;
    }

    // Find candidate shift containing this punch
    const occMs = new Date(raw.occurredAtUtc).getTime();
    const matchingShift = input.shifts.find((sh) => {
      const s = new Date(sh.startAtUtc).getTime() - sh.checkInWindowBeforeSec * 1000;
      const e = new Date(sh.endAtUtc).getTime() + sh.checkOutWindowAfterSec * 1000;
      return occMs >= s && occMs <= e;
    });

    const businessDate = matchingShift
      ? matchingShift.businessDate
      : resolveBusinessDate(
          new Date(raw.occurredAtUtc),
          dayPolicy.config.timezone,
          dayPolicy.config.businessDayBoundaryLocal,
        );

    // Stage 3: Device Direction Resolution (rules first, then device mode)
    let resolvedDir: PunchDirectionType | null = null;
    let dirReason = "";
    let dirAmbiguous = false;

    const dirMatches = evaluateStageRules("DEVICE_DIRECTION", evaluableRules, {
      "device.code": device?.deviceCode ?? "",
      "device.mode": device?.mode ?? "",
      "event.rawStatus": raw.rawStatus ?? "",
      "event.verifyMethod": raw.verifyMethod ?? "",
      "event.workCode": raw.workCode ?? "",
      "event.localTime": localHhMm,
      "employee.currentPresence": runningPresence,
      "shift.code": matchingShift?.shiftCode ?? "",
    });
    for (const m of dirMatches) {
      if (!m.matched) continue;
      appliedRuleVersionIds.push(m.rule.ruleVersionId);
      for (const a of m.actions) {
        if (a.type === "SET_DIRECTION" && !resolvedDir) {
          resolvedDir = a.direction;
          dirReason = `Set by rule '${m.rule.ruleCode}'`;
        }
      }
    }

    // Note: IN_ONLY / OUT_ONLY physical device modes are hard constraints (§16):
    // repeated punches on IN_ONLY can NEVER become OUT, and OUT_ONLY can NEVER become IN!
    if (device?.mode === "CHECK_IN_ONLY" || device?.mode === "DEPARTMENT_ENTRY") {
      resolvedDir = "IN";
      dirReason = `Enforced by ${device.mode} device '${device.deviceCode}'`;
    } else if (device?.mode === "CHECK_OUT_ONLY" || device?.mode === "DEPARTMENT_EXIT") {
      resolvedDir = "OUT";
      dirReason = `Enforced by ${device.mode} device '${device.deviceCode}'`;
    } else if (!resolvedDir) {
      const fallback = resolveDeviceDirection({
        raw,
        device,
        currentState: runningPresence,
        matchingShift,
        calculationMethod: dayPolicy.config.calculationMethod,
      });
      resolvedDir = fallback.direction;
      dirReason = fallback.reason;
      dirAmbiguous = fallback.ambiguous;
    }

    if (dirAmbiguous || resolvedDir === "UNKNOWN") {
      interpretedPunches.push({
        rawEventId: raw.id,
        employeeId: input.employee.employeeId,
        occurredAtUtc: raw.occurredAtUtc,
        businessDate,
        direction: "UNKNOWN",
        status: "UNRESOLVED_DIRECTION",
        deviceConfigVersionId: device?.configVersionId ?? null,
        mappingVersionId: input.employee.mappingVersionId,
        appliedRuleVersionIds,
        reason: dirReason,
      });
      pushException({
        type: "INVALID_ATTENDANCE_DIRECTION",
        severity: "HIGH",
        dedupKey: `AMBIGUOUS_DIR:${raw.id}`,
        employeeId: input.employee.employeeId,
        deviceId: raw.deviceId,
        sourceKind: raw.sourceKind,
        rawEventId: raw.id,
        businessDate,
        explanation: dirReason,
        suggestedResolution: "Assign punch direction manually or configure device status/window rule",
        details: { rawStatus: raw.rawStatus },
      });
      continue;
    }

    // Stage 4: Physical Duplicate Punch Handling
    if (lastAccepted && !raw.isManual) {
      const deltaSec = Math.floor((occMs - lastAccepted.occurredMs) / 1000);
      const sameDevice = (lastAccepted.raw.deviceId ?? "") === (raw.deviceId ?? "");
      const sameDirection = lastAccepted.direction === resolvedDir;
      const dupWindow = dayPolicy.config.duplicateIntervalSeconds;

      let excludeAsDup = false;
      let dupReason = "";

      const exactSameInstantDup =
        deltaSec === 0 && sameDevice && sameDirection;

      if (
        exactSameInstantDup ||
        (dupWindow > 0 &&
          deltaSec >= 0 &&
          deltaSec <= dupWindow &&
          (sameDevice || dayPolicy.config.crossDeviceDuplicateDetection) &&
          (sameDirection ||
            (!dayPolicy.config.sameDirectionOnlyDuplicate && sameDevice && resolvedDir === "NEUTRAL")))
      ) {
        excludeAsDup = true;
        dupReason = exactSameInstantDup
          ? "Identical timestamp & direction on same device reconciled"
          : `Repeated punch within ${deltaSec}s duplicate threshold (${dupWindow}s)`;
      }

      const dupMatches = evaluateStageRules("DUPLICATE_HANDLING", evaluableRules, {
        "device.code": device?.deviceCode ?? "",
        "duplicate.secondsSincePrevious": deltaSec,
        "duplicate.sameDevice": sameDevice,
        "duplicate.sameDirection": sameDirection,
        "event.direction": resolvedDir,
      });
      for (const m of dupMatches) {
        if (!m.matched) continue;
        appliedRuleVersionIds.push(m.rule.ruleVersionId);
        for (const a of m.actions) {
          if (a.type === "EXCLUDE_AS_DUPLICATE") {
            excludeAsDup = true;
            dupReason = a.reason;
          }
        }
      }

      if (excludeAsDup) {
        interpretedPunches.push({
          rawEventId: raw.id,
          employeeId: input.employee.employeeId,
          occurredAtUtc: raw.occurredAtUtc,
          businessDate,
          direction: resolvedDir,
          status: "EXCLUDED_DUPLICATE",
          deviceConfigVersionId: device?.configVersionId ?? null,
          mappingVersionId: input.employee.mappingVersionId,
          appliedRuleVersionIds,
          reason: dupReason,
        });
        pushException({
          type: "DUPLICATE_PUNCH",
          severity: "LOW",
          dedupKey: `DUP_PUNCH:${raw.id}`,
          employeeId: input.employee.employeeId,
          deviceId: raw.deviceId,
          sourceKind: raw.sourceKind,
          rawEventId: raw.id,
          businessDate,
          explanation: dupReason,
          suggestedResolution: "Original event preserved; automatically excluded from duration calculation",
          details: { deltaSeconds: deltaSec, priorEventId: lastAccepted.raw.id },
        });
        continue;
      }
    }

    interpretedPunches.push({
      rawEventId: raw.id,
      employeeId: input.employee.employeeId,
      occurredAtUtc: raw.occurredAtUtc,
      businessDate,
      direction: resolvedDir,
      status: "ACCEPTED",
      deviceConfigVersionId: device?.configVersionId ?? null,
      mappingVersionId: input.employee.mappingVersionId,
      appliedRuleVersionIds,
      reason: dirReason,
    });

    const accepted: AcceptedPunch = {
      raw,
      direction: resolvedDir,
      occurredMs: occMs,
      businessDate,
      deviceConfigVersionId: device?.configVersionId ?? null,
      appliedRuleVersionIds,
    };
    acceptedPunches.push(accepted);
    lastAccepted = accepted;

    if (resolvedDir === "IN" || resolvedDir === "BREAK_END" || resolvedDir === "TEMP_RETURN") {
      runningPresence = "IN";
    } else if (resolvedDir === "OUT") {
      runningPresence = "OUT";
    } else if (resolvedDir === "BREAK_START") {
      runningPresence = "ON_BREAK";
    } else if (resolvedDir === "TEMP_EXIT") {
      runningPresence = "TEMPORARY_EXIT";
    }
  }

  // Track globally consumed intervals so overlapping shifts NEVER double-count
  // the same worked seconds (§15, §33.24)!
  const consumedIntervals: Array<[number, number]> = [];
  const subtractConsumed = (sMs: number, eMs: number): number => {
    let remaining: Array<[number, number]> = [[sMs, eMs]];
    for (const [cs, ce] of consumedIntervals) {
      const next: Array<[number, number]> = [];
      for (const [rs, re] of remaining) {
        if (ce <= rs || cs >= re) {
          next.push([rs, re]);
        } else {
          if (cs > rs) next.push([rs, cs]);
          if (ce < re) next.push([ce, re]);
        }
      }
      remaining = next;
    }
    for (const seg of remaining) consumedIntervals.push(seg);
    return remaining.reduce((acc, [a, b]) => acc + Math.floor((b - a) / 1000), 0);
  };

  const consumedPunchIds = new Set<string>();
  const results: CanonicalAttendanceResult[] = [];
  const requestedDates = enumerateDatesInclusive(input.dateFrom, input.dateTo);
  const warmupPrevYmd = addDaysYmd(input.dateFrom, -1);
  const hasPriorAnchorData =
    acceptedPunches.some((p) => p.businessDate === warmupPrevYmd) ||
    input.shifts.some((s) => s.businessDate === warmupPrevYmd);
  const allDates = hasPriorAnchorData
    ? [warmupPrevYmd, ...requestedDates]
    : requestedDates;

  // Detect unauthorized overlapping shifts on the same employee
  const sortedShifts = [...input.shifts].sort(
    (a, b) => new Date(a.startAtUtc).getTime() - new Date(b.startAtUtc).getTime(),
  );
  for (let i = 0; i < sortedShifts.length; i++) {
    for (let j = i + 1; j < sortedShifts.length; j++) {
      const sa = sortedShifts[i]!;
      const sb = sortedShifts[j]!;
      if (new Date(sb.startAtUtc).getTime() < new Date(sa.endAtUtc).getTime()) {
        if (!sa.overlapAuthorized && !sb.overlapAuthorized) {
          pushException({
            type: "SHIFT_OVERLAP",
            severity: "HIGH",
            dedupKey: `SHIFT_OVERLAP:${sa.rosterAssignmentId}:${sb.rosterAssignmentId}`,
            employeeId: input.employee.employeeId,
            deviceId: null,
            sourceKind: null,
            rawEventId: null,
            businessDate: sa.businessDate,
            explanation: `Overlapping shifts '${sa.shiftCode}' and '${sb.shiftCode}' without overlap authorization`,
            suggestedResolution: "Adjust schedule or authorize legitimate overlapping duty",
            details: {},
          });
        }
      }
    }
  }

  // Evaluate each business date in `[dateFrom, dateTo]` (plus optional prior-day warmup anchor)
  for (const dateYmd of allDates) {
    const isWarmupDate = dateYmd < input.dateFrom;
    const emitException = (exc: CanonicalException) => {
      if (!isWarmupDate) pushException(exc);
    };
    // Skip dates before hire or after termination unless punches exist
    const dateShifts = sortedShifts.filter((s) => s.businessDate === dateYmd);
    const dayPolicy = input.policiesByDate[dateYmd] ?? samplePolicy;
    const cfg = dayPolicy.config;

    // Build evaluation slots: one per shift on this businessDate, or one "DAY" slot
    const slots: Array<{
      resultKey: string;
      shift: CanonicalShiftInstance | null;
    }> =
      dateShifts.length > 0
        ? dateShifts.map((sh) => ({ resultKey: sh.rosterAssignmentId, shift: sh }))
        : [{ resultKey: "DAY", shift: null }];

    for (const slot of slots) {
      const trace: RuleTraceEntry[] = [];
      const narrative: string[] = [];
      const provenanceMap = new Map<string, ProvenanceRef>();
      const addProv = (kind: ProvenanceRef["kind"], refId: string | null | undefined) => {
        if (!refId || refId.startsWith("00000000-0000-0000")) return;
        provenanceMap.set(`${kind}:${refId}`, { kind, refId });
      };

      addProv("POLICY_VERSION", dayPolicy.policyVersionId);
      if (input.calendarId) addProv("CALENDAR", input.calendarId);
      if (input.employee.mappingVersionId) {
        addProv("MAPPING_VERSION", input.employee.mappingVersionId);
      }

      trace.push({
        stage: "SHIFT_RESOLUTION",
        step: "resolve_policy",
        ruleVersionId: null,
        ruleCode: dayPolicy.policyCode,
        matched: true,
        summary: `Resolved policy '${dayPolicy.policyCode}' v${dayPolicy.policyVersion} via ${dayPolicy.resolvedFromScope} (precedence ${dayPolicy.precedenceLevel})`,
      });
      narrative.push(
        `Policy '${dayPolicy.policyCode}' (v${dayPolicy.policyVersion}, ${dayPolicy.resolvedFromScope}) applied.`,
      );

      let scheduledStartMs: number | null = null;
      let scheduledEndMs: number | null = null;
      let requiredSeconds = 0;
      let graceInSec = cfg.graceInSeconds;
      let graceOutSec = cfg.graceOutSeconds;
      let maxSessionSec = cfg.maxSessionSeconds;

      const holiday = input.holidays.find(
        (h) => dateYmd >= h.dateFrom && dateYmd <= h.dateTo,
      );
      if (holiday) addProv("HOLIDAY", holiday.holidayId);

      const leave = input.leaves.find(
        (l) => dateYmd >= l.dateFrom && dateYmd <= l.dateTo,
      );
      if (leave) addProv("LEAVE", leave.leaveId);

      const calOverride = input.calendarDayOverrides[dateYmd];
      const rosterOverride = input.rosterDayOverrides?.[dateYmd];
      const isExplicitDayOff = rosterOverride === "DAY_OFF" && !slot.shift;
      const isExplicitFlexDay = rosterOverride === "FLEXIBLE_DAY" && !slot.shift;
      const dow = dayOfWeekForYmd(dateYmd);
      const isHoliday = Boolean(holiday) || calOverride === "HOLIDAY";

      const legacyFixedPolicyActive =
        !slot.shift &&
        !isExplicitDayOff &&
        !isExplicitFlexDay &&
        cfg.attendanceType === "FIXED" &&
        Boolean(cfg.scheduledStartLocal && cfg.scheduledEndLocal);

      // Centralized Daily Attendance Mode Resolver (§01–§03: FLEXIBLE BY DEFAULT!)
      const dailyMode = resolveDailyAttendanceMode({
        businessDate: dateYmd,
        hasApprovedLeave: Boolean(leave),
        hasExplicitDayOff: isExplicitDayOff,
        hasPublishedShift: Boolean(slot.shift),
        legacyFixedPolicyActive,
      });
      for (const cMsg of dailyMode.conflicts) {
        narrative.push(cMsg);
      }

      const isWeekend =
        dailyMode.effectiveDailyMode !== "FLEXIBLE" &&
        !isExplicitDayOff &&
        !isExplicitFlexDay &&
        (calOverride === "WEEKEND" ||
          (!calOverride && !cfg.workingDays.includes(dow) && !slot.shift));

      // Only legacy unit tests that explicitly opt into `requireExplicitShiftForRoster: true`
      // use AWAITING_SHIFT; under the new Flexible-by-Default model, empty cells are FLEXIBLE!
      const requiresExplicitShift =
        !slot.shift &&
        !isExplicitDayOff &&
        !isExplicitFlexDay &&
        Boolean(cfg.requireExplicitShiftForRoster);

      if (slot.shift) {
        addProv("SHIFT_VERSION", slot.shift.shiftTemplateVersionId);
        scheduledStartMs = new Date(slot.shift.startAtUtc).getTime();
        scheduledEndMs = new Date(slot.shift.endAtUtc).getTime();
        requiredSeconds = slot.shift.requiredSeconds;
        graceInSec = slot.shift.graceInSec;
        graceOutSec = slot.shift.graceOutSec;
        maxSessionSec = slot.shift.maxDurationSec;
        narrative.push(
          `Assigned shift '${slot.shift.shiftCode}' (${slot.shift.startAtUtc} -> ${slot.shift.endAtUtc}, required ${Math.round(requiredSeconds / 60)}m).`,
        );
      } else if (isExplicitDayOff) {
        requiredSeconds = 0;
        narrative.push(`Explicit roster day off assigned for ${dateYmd}.`);
      } else if (isExplicitFlexDay) {
        requiredSeconds =
          input.rosterFlexibleRequiredSec?.[dateYmd] ?? 0;
        narrative.push(
          `Explicit flexible workday assigned for ${dateYmd} (no fixed start/end).`,
        );
      } else if (requiresExplicitShift) {
        requiredSeconds = 0;
        narrative.push(
          `Employee requires scheduled shift on ${dateYmd}, but no published roster shift is assigned yet (Awaiting Shift Assignment).`,
        );
      } else if (
        !isWeekend &&
        !isHoliday &&
        legacyFixedPolicyActive &&
        cfg.scheduledStartLocal &&
        cfg.scheduledEndLocal
      ) {
        const sUtc = localDateAndHhMmToUtc(dateYmd, cfg.scheduledStartLocal, cfg.timezone);
        let eUtc = localDateAndHhMmToUtc(dateYmd, cfg.scheduledEndLocal, cfg.timezone);
        if (eUtc.getTime() <= sUtc.getTime()) {
          eUtc = new Date(eUtc.getTime() + 86_400_000);
        }
        scheduledStartMs = sUtc.getTime();
        scheduledEndMs = eUtc.getTime();
        requiredSeconds = cfg.dailyRequiredSeconds;
      } else {
        // Default: FLEXIBLE BY DEFAULT (§01, §03) — no required daily target, no scheduled start/end!
        requiredSeconds = 0;
        narrative.push(
          `Effective daily mode for ${dateYmd}: ${dailyMode.effectiveDailyMode} (no assigned shift; actual working hours only).`,
        );
      }

      // Candidate punches for this slot (§09 Employee Business Day & Rolling Workday Window)
      const slotPunches = acceptedPunches.filter((p) => {
        if (consumedPunchIds.has(p.raw.id)) return false;
        if (slot.shift) {
          const s = scheduledStartMs! - slot.shift.checkInWindowBeforeSec * 1000;
          const e = scheduledEndMs! + slot.shift.checkOutWindowAfterSec * 1000;
          return p.occurredMs >= s && p.occurredMs <= e;
        }
        // Do not steal a punch that falls inside a scheduled shift starting on a later business date (TEST H)
        const claimedByLaterShift = sortedShifts.some((sh) => {
          if (sh.businessDate <= dateYmd) return false;
          const s = new Date(sh.startAtUtc).getTime() - sh.checkInWindowBeforeSec * 1000;
          const e = new Date(sh.endAtUtc).getTime() + sh.checkOutWindowAfterSec * 1000;
          return p.occurredMs >= s && p.occurredMs <= e;
        });
        if (claimedByLaterShift) return false;
        return p.businessDate === dateYmd;
      });

      // Cross-midnight & rolling workday continuation (§09 & §10 TEST A, D, E, F, H):
      //  1. Pair any unclosed IN punch with its closing OUT punch across midnight (even for extended >24h checkouts — TEST D!),
      //     provided no intervening IN punch or later scheduled shift claims it.
      //  2. For rolling workday modes (OPEN / FLEXIBLE / multi-session), include post-midnight sessions whose IN starts
      //     within `rollingWorkdayWindowSeconds` of `firstIn` AND within `maxInterSessionGapSeconds` of the previous OUT,
      //     without ever merging distinct consecutive workdays (TEST H).
      if (!slot.shift && slotPunches.length > 0) {
        const firstInPunch = slotPunches.find((p) => p.direction === "IN" || p.direction === "NEUTRAL");
        const pairingHorizonSec = Math.max(
          maxSessionSec + cfg.latestCheckOutAfterSec,
          cfg.rollingWorkdayWindowSeconds + cfg.latestCheckOutAfterSec,
          36 * 3600,
        );

        let keepExtending = true;
        while (keepExtending) {
          keepExtending = false;
          const lastP = slotPunches[slotPunches.length - 1]!;

          if (lastP.direction === "IN" || lastP.direction === "NEUTRAL" || lastP.direction === "BREAK_START" || lastP.direction === "BREAK_END" || lastP.direction === "TEMP_EXIT" || lastP.direction === "TEMP_RETURN") {
            // Pull intervening break punches and the closing OUT punch across midnight
            for (const cand of acceptedPunches) {
              if (consumedPunchIds.has(cand.raw.id) || slotPunches.includes(cand)) continue;
              if (cand.occurredMs <= lastP.occurredMs) continue;
              if (cand.occurredMs - lastP.occurredMs > pairingHorizonSec * 1000) break;

              const claimedByLaterShift = sortedShifts.some((sh) => {
                if (sh.businessDate <= dateYmd) return false;
                const s = new Date(sh.startAtUtc).getTime() - sh.checkInWindowBeforeSec * 1000;
                const e = new Date(sh.endAtUtc).getTime() + sh.checkOutWindowAfterSec * 1000;
                return cand.occurredMs >= s && cand.occurredMs <= e;
              });
              if (claimedByLaterShift) break;

              if (cand.direction === "IN") {
                // Another IN before an OUT -> stop cross-midnight lookahead so next day's IN isn't stolen
                break;
              }
              slotPunches.push(cand);
              if (cand.direction === "OUT") {
                keepExtending = true;
                break;
              }
            }
          } else if (
            lastP.direction === "OUT" &&
            firstInPunch &&
            (cfg.attendanceType === "OPEN" || cfg.attendanceType === "FLEXIBLE") &&
            cfg.maxInterSessionGapSeconds > 0
          ) {
            // Check if a genuinely continuing post-midnight session starts within maxInterSessionGapSeconds & rollingWorkdayWindowSeconds
            const nextCand = acceptedPunches.find(
              (p) =>
                !consumedPunchIds.has(p.raw.id) &&
                !slotPunches.includes(p) &&
                p.occurredMs > lastP.occurredMs,
            );
            if (
              nextCand &&
              (nextCand.direction === "IN" || nextCand.direction === "NEUTRAL") &&
              nextCand.occurredMs - lastP.occurredMs <= cfg.maxInterSessionGapSeconds * 1000 &&
              nextCand.occurredMs - firstInPunch.occurredMs < cfg.rollingWorkdayWindowSeconds * 1000 &&
              !sortedShifts.some((sh) => {
                if (sh.businessDate <= dateYmd) return false;
                const s = new Date(sh.startAtUtc).getTime() - sh.checkInWindowBeforeSec * 1000;
                const e = new Date(sh.endAtUtc).getTime() + sh.checkOutWindowAfterSec * 1000;
                return nextCand.occurredMs >= s && nextCand.occurredMs <= e;
              })
            ) {
              slotPunches.push(nextCand);
              keepExtending = true;
            }
          }
        }
      }

      for (const sp of slotPunches) {
        consumedPunchIds.add(sp.raw.id);
        addProv("RAW_EVENT", sp.raw.id);
        addProv("DEVICE_CONFIG_VERSION", sp.deviceConfigVersionId);
        for (const rvId of sp.appliedRuleVersionIds) {
          addProv("RULE_VERSION", rvId);
        }
        if (sp.raw.adjustmentId) addProv("ADJUSTMENT", sp.raw.adjustmentId);
      }

      // Check punches outside scheduled window
      if (scheduledStartMs && scheduledEndMs) {
        const winStart = scheduledStartMs - cfg.earliestCheckInBeforeSec * 1000;
        const winEnd = scheduledEndMs + cfg.latestCheckOutAfterSec * 1000;
        for (const sp of slotPunches) {
          if (sp.occurredMs < winStart || sp.occurredMs > winEnd) {
            pushException({
              type: "PUNCH_OUTSIDE_WINDOW",
              severity: "LOW",
              dedupKey: `OUTSIDE_WIN:${sp.raw.id}`,
              employeeId: input.employee.employeeId,
              deviceId: sp.raw.deviceId,
              sourceKind: sp.raw.sourceKind,
              rawEventId: sp.raw.id,
              businessDate: dateYmd,
              explanation: `Punch at ${sp.raw.occurredAtUtc} fell outside configured check-in/out window`,
              suggestedResolution: "Verify shift assignment or overtime authorization",
              details: {},
            });
          }
        }
      }

      // Coverage window for this business day / shift (§19 half-open local interval)
      const { startUtc: dayStartObj, endUtc: dayEndObj } = localDateToHalfOpenUtc(
        dateYmd,
        cfg.timezone,
        cfg.businessDayBoundaryLocal,
      );
      const dayStartUtc = dayStartObj.getTime();
      const covStartMs = scheduledStartMs ?? dayStartUtc;
      const covEndMs = scheduledEndMs ?? dayEndObj.getTime();
      const completeness = evaluateWindowCompleteness(
        input.coverageWindows,
        covStartMs,
        covEndMs,
        input.employee.branchId,
      );

      // Stage 6: Build Work & Break Sessions
      const sessions: CanonicalWorkSession[] = [];
      let isEstimated = false;

      if (
        cfg.calculationMethod === "FIRST_IN_LAST_OUT" ||
        cfg.calculationMethod === "MIN_MAX_WINDOW"
      ) {
        if (slotPunches.length >= 2) {
          const first = slotPunches[0]!;
          const last = slotPunches[slotPunches.length - 1]!;
          if (first.direction === "OUT" && last.direction !== "OUT") {
            // Invalid ordering
          }
          const dur = subtractConsumed(first.occurredMs, last.occurredMs);
          sessions.push({
            id: `ses:${dateYmd}:0`,
            businessDate: dateYmd,
            kind: "WORK",
            status: "CLOSED",
            startAtUtc: first.raw.occurredAtUtc,
            endAtUtc: last.raw.occurredAtUtc,
            startRawEventId: first.raw.id,
            endRawEventId: last.raw.id,
            startDeviceId: first.raw.deviceId,
            endDeviceId: last.raw.deviceId,
            startEstimated: false,
            endEstimated: false,
            durationSeconds: dur,
            paid: true,
          });
        } else if (slotPunches.length === 1) {
          const only = slotPunches[0]!;
          const isOut = only.direction === "OUT";
          sessions.push({
            id: `ses:${dateYmd}:0`,
            businessDate: dateYmd,
            kind: "WORK",
            status: isOut ? "INCOMPLETE_MISSING_IN" : "INCOMPLETE_MISSING_OUT",
            startAtUtc: isOut ? null : only.raw.occurredAtUtc,
            endAtUtc: isOut ? only.raw.occurredAtUtc : null,
            startRawEventId: isOut ? null : only.raw.id,
            endRawEventId: isOut ? only.raw.id : null,
            startDeviceId: isOut ? null : only.raw.deviceId,
            endDeviceId: isOut ? only.raw.deviceId : null,
            startEstimated: false,
            endEstimated: false,
            durationSeconds: 0,
            paid: true,
          });
        }
      } else {
        // Paired session state machine (handles multiple sessions, breaks, consecutive IN/OUT, missing punches)
        let openIn: AcceptedPunch | null = null;
        let openBreak: AcceptedPunch | null = null;
        let idx = 0;

        for (const p of slotPunches) {
          if (p.direction === "IN" || p.direction === "NEUTRAL") {
            if (openIn) {
              // Consecutive check-in without intervening check-out!
              pushException({
                type: "CONSECUTIVE_CHECK_INS",
                severity: "HIGH",
                dedupKey: `CONSEC_IN:${openIn.raw.id}:${p.raw.id}`,
                employeeId: input.employee.employeeId,
                deviceId: p.raw.deviceId,
                sourceKind: p.raw.sourceKind,
                rawEventId: p.raw.id,
                businessDate: dateYmd,
                explanation: `Consecutive check-in at ${p.raw.occurredAtUtc} while previous session from ${openIn.raw.occurredAtUtc} had no check-out`,
                suggestedResolution: "Add missing check-out for the first session or mark repeated entry",
                details: { firstInEventId: openIn.raw.id },
              });
              sessions.push({
                id: `ses:${dateYmd}:${idx++}`,
                businessDate: dateYmd,
                kind: "WORK",
                status: "INCOMPLETE_MISSING_OUT",
                startAtUtc: openIn.raw.occurredAtUtc,
                endAtUtc: null,
                startRawEventId: openIn.raw.id,
                endRawEventId: null,
                startDeviceId: openIn.raw.deviceId,
                endDeviceId: null,
                startEstimated: false,
                endEstimated: false,
                durationSeconds: 0,
                paid: true,
              });
            }
            openIn = p;
          } else if (p.direction === "BREAK_START" || p.direction === "TEMP_EXIT") {
            if (openIn && !openBreak) {
              openBreak = p;
            }
          } else if (p.direction === "BREAK_END" || p.direction === "TEMP_RETURN") {
            if (openBreak) {
              const bDur = Math.max(0, Math.floor((p.occurredMs - openBreak.occurredMs) / 1000));
              sessions.push({
                id: `ses:${dateYmd}:${idx++}`,
                businessDate: dateYmd,
                kind: openBreak.direction === "TEMP_EXIT" ? "TEMPORARY_EXIT" : "BREAK",
                status: "CLOSED",
                startAtUtc: openBreak.raw.occurredAtUtc,
                endAtUtc: p.raw.occurredAtUtc,
                startRawEventId: openBreak.raw.id,
                endRawEventId: p.raw.id,
                startDeviceId: openBreak.raw.deviceId,
                endDeviceId: p.raw.deviceId,
                startEstimated: false,
                endEstimated: false,
                durationSeconds: bDur,
                paid: cfg.breaks.paid,
              });
              openBreak = null;
            }
          } else if (p.direction === "OUT") {
            if (!openIn) {
              // Check-out without prior check-in!
              const prevClosed = sessions.some((s) => s.kind === "WORK" && s.status === "CLOSED");
              pushException({
                type: prevClosed ? "CONSECUTIVE_CHECK_OUTS" : "MISSING_CHECK_IN",
                severity: "HIGH",
                dedupKey: `${prevClosed ? "CONSEC_OUT" : "MISS_IN"}:${p.raw.id}`,
                employeeId: input.employee.employeeId,
                deviceId: p.raw.deviceId,
                sourceKind: p.raw.sourceKind,
                rawEventId: p.raw.id,
                businessDate: dateYmd,
                explanation: prevClosed
                  ? `Consecutive check-out at ${p.raw.occurredAtUtc} without intervening check-in`
                  : `Check-out at ${p.raw.occurredAtUtc} has no preceding check-in`,
                suggestedResolution: "Add manual check-in correction or review device direction",
                details: {},
              });
              if (
                !prevClosed &&
                cfg.missingCheckInHandling === "ESTIMATE_FROM_SCHEDULE" &&
                scheduledStartMs &&
                scheduledStartMs < p.occurredMs
              ) {
                isEstimated = true;
                const dur = subtractConsumed(scheduledStartMs, p.occurredMs);
                sessions.push({
                  id: `ses:${dateYmd}:${idx++}`,
                  businessDate: dateYmd,
                  kind: "WORK",
                  status: "ESTIMATED",
                  startAtUtc: new Date(scheduledStartMs).toISOString(),
                  endAtUtc: p.raw.occurredAtUtc,
                  startRawEventId: null,
                  endRawEventId: p.raw.id,
                  startDeviceId: null,
                  endDeviceId: p.raw.deviceId,
                  startEstimated: true,
                  endEstimated: false,
                  durationSeconds: dur,
                  paid: true,
                });
              } else {
                sessions.push({
                  id: `ses:${dateYmd}:${idx++}`,
                  businessDate: dateYmd,
                  kind: "WORK",
                  status: "INCOMPLETE_MISSING_IN",
                  startAtUtc: null,
                  endAtUtc: p.raw.occurredAtUtc,
                  startRawEventId: null,
                  endRawEventId: p.raw.id,
                  startDeviceId: null,
                  endDeviceId: p.raw.deviceId,
                  startEstimated: false,
                  endEstimated: false,
                  durationSeconds: 0,
                  paid: true,
                });
              }
            } else {
              const dur = subtractConsumed(openIn.occurredMs, p.occurredMs);
              if (dur > maxSessionSec) {
                pushException({
                  type: "EXCESSIVE_WORK_DURATION",
                  severity: "HIGH",
                  dedupKey: `EXCESS_DUR:${openIn.raw.id}:${p.raw.id}`,
                  employeeId: input.employee.employeeId,
                  deviceId: p.raw.deviceId,
                  sourceKind: p.raw.sourceKind,
                  rawEventId: p.raw.id,
                  businessDate: dateYmd,
                  explanation: `Session duration ${Math.round(dur / 3600)}h exceeds maximum ${Math.round(maxSessionSec / 3600)}h`,
                  suggestedResolution: "Verify whether an intermediate check-out was missed",
                  details: { durationSeconds: dur, maxSessionSeconds: maxSessionSec },
                });
              }
              sessions.push({
                id: `ses:${dateYmd}:${idx++}`,
                businessDate: dateYmd,
                kind: "WORK",
                status: "CLOSED",
                startAtUtc: openIn.raw.occurredAtUtc,
                endAtUtc: p.raw.occurredAtUtc,
                startRawEventId: openIn.raw.id,
                endRawEventId: p.raw.id,
                startDeviceId: openIn.raw.deviceId,
                endDeviceId: p.raw.deviceId,
                startEstimated: false,
                endEstimated: false,
                durationSeconds: dur,
                paid: true,
              });
              openIn = null;
              openBreak = null;
            }
          }
        }

        // Handle trailing unclosed check-in (§09 & §10 TEST G: calendar midnight NEVER terminates an open session!)
        if (openIn) {
          const shiftStillActive = scheduledEndMs
            ? evalNowMs < scheduledEndMs + 1800_000
            : evalNowMs >= openIn.occurredMs &&
              evalNowMs - openIn.occurredMs < maxSessionSec * 1000;

          if (shiftStillActive) {
            sessions.push({
              id: `ses:${dateYmd}:${idx++}`,
              businessDate: dateYmd,
              kind: "WORK",
              status: "OPEN",
              startAtUtc: openIn.raw.occurredAtUtc,
              endAtUtc: null,
              startRawEventId: openIn.raw.id,
              endRawEventId: null,
              startDeviceId: openIn.raw.deviceId,
              endDeviceId: null,
              startEstimated: false,
              endEstimated: false,
              durationSeconds: 0,
              paid: true,
            });
          } else if (
            cfg.missingCheckOutHandling === "ESTIMATE_FROM_SCHEDULE" &&
            scheduledEndMs &&
            scheduledEndMs > openIn.occurredMs
          ) {
            isEstimated = true;
            const dur = subtractConsumed(openIn.occurredMs, scheduledEndMs);
            sessions.push({
              id: `ses:${dateYmd}:${idx++}`,
              businessDate: dateYmd,
              kind: "WORK",
              status: "ESTIMATED",
              startAtUtc: openIn.raw.occurredAtUtc,
              endAtUtc: new Date(scheduledEndMs).toISOString(),
              startRawEventId: openIn.raw.id,
              endRawEventId: null,
              startDeviceId: openIn.raw.deviceId,
              endDeviceId: null,
              startEstimated: false,
              endEstimated: true,
              durationSeconds: dur,
              paid: true,
            });
            pushException({
              type: "MISSING_CHECK_OUT",
              severity: "MEDIUM",
              dedupKey: `MISS_OUT:${openIn.raw.id}`,
              employeeId: input.employee.employeeId,
              deviceId: openIn.raw.deviceId,
              sourceKind: openIn.raw.sourceKind,
              rawEventId: openIn.raw.id,
              businessDate: dateYmd,
              explanation: `Missing check-out after ${openIn.raw.occurredAtUtc}; estimated from schedule pending approval`,
              suggestedResolution: "Approve estimated check-out or enter actual exit time",
              details: {},
            });
          } else if (
            cfg.missingCheckOutHandling === "AUTO_CLOSE_SESSION" &&
            cfg.autoCloseAfterSeconds
          ) {
            isEstimated = true;
            const estEndMs = openIn.occurredMs + cfg.autoCloseAfterSeconds * 1000;
            const dur = subtractConsumed(openIn.occurredMs, estEndMs);
            sessions.push({
              id: `ses:${dateYmd}:${idx++}`,
              businessDate: dateYmd,
              kind: "WORK",
              status: "ESTIMATED",
              startAtUtc: openIn.raw.occurredAtUtc,
              endAtUtc: new Date(estEndMs).toISOString(),
              startRawEventId: openIn.raw.id,
              endRawEventId: null,
              startDeviceId: openIn.raw.deviceId,
              endDeviceId: null,
              startEstimated: false,
              endEstimated: true,
              durationSeconds: dur,
              paid: true,
            });
          } else {
            sessions.push({
              id: `ses:${dateYmd}:${idx++}`,
              businessDate: dateYmd,
              kind: "WORK",
              status: "INCOMPLETE_MISSING_OUT",
              startAtUtc: openIn.raw.occurredAtUtc,
              endAtUtc: null,
              startRawEventId: openIn.raw.id,
              endRawEventId: null,
              startDeviceId: openIn.raw.deviceId,
              endDeviceId: null,
              startEstimated: false,
              endEstimated: false,
              durationSeconds: 0,
              paid: true,
            });
            pushException({
              type: "MISSING_CHECK_OUT",
              severity: completeness === "PARTIAL" ? "MEDIUM" : "HIGH",
              dedupKey: `MISS_OUT:${openIn.raw.id}`,
              employeeId: input.employee.employeeId,
              deviceId: openIn.raw.deviceId,
              sourceKind: openIn.raw.sourceKind,
              rawEventId: openIn.raw.id,
              businessDate: dateYmd,
              explanation:
                completeness === "PARTIAL"
                  ? `Check-in at ${openIn.raw.occurredAtUtc} awaiting exit device data (partial device coverage)`
                  : `Check-in at ${openIn.raw.occurredAtUtc} has no closing check-out`,
              suggestedResolution:
                completeness === "PARTIAL"
                  ? "Import or synchronize the exit device file for this period"
                  : "Submit manual check-out correction or wait for delayed device sync",
              details: { completeness },
            });
          }
        }
      }

      // Apply Manual Session adjustments if any
      for (const adj of input.approvedAdjustments) {
        if (
          adj.kind === "MANUAL_SESSION" &&
          adj.businessDate === dateYmd &&
          typeof adj.value.startAtUtc === "string" &&
          typeof adj.value.endAtUtc === "string"
        ) {
          addProv("ADJUSTMENT", adj.adjustmentId);
          const sMs = new Date(adj.value.startAtUtc).getTime();
          const eMs = new Date(adj.value.endAtUtc).getTime();
          if (eMs > sMs) {
            const dur = subtractConsumed(sMs, eMs);
            sessions.push({
              id: `ses:manual:${adj.adjustmentId}`,
              businessDate: dateYmd,
              kind: "WORK",
              status: "CLOSED",
              startAtUtc: adj.value.startAtUtc,
              endAtUtc: adj.value.endAtUtc,
              startRawEventId: null,
              endRawEventId: null,
              startDeviceId: null,
              endDeviceId: null,
              startEstimated: false,
              endEstimated: false,
              durationSeconds: dur,
              paid: true,
            });
          }
        }
      }

      // Stage 7: Break Processing & Worked Seconds Calculation
      const workSessions = sessions.filter(
        (s) => s.kind === "WORK" && (s.status === "CLOSED" || s.status === "ESTIMATED"),
      );
      const breakSessions = sessions.filter(
        (s) => s.kind === "BREAK" || s.kind === "TEMPORARY_EXIT",
      );

      let rawWorkedSeconds = workSessions.reduce((a, s) => a + s.durationSeconds, 0);
      let breakSeconds = breakSessions.reduce((a, s) => a + s.durationSeconds, 0);
      let unpaidBreakSeconds = breakSessions
        .filter((s) => !s.paid)
        .reduce((a, s) => a + s.durationSeconds, 0);

      // Subtract punch-based breaks that occurred inside a closed work session
      if (breakSeconds > 0 && rawWorkedSeconds > breakSeconds) {
        rawWorkedSeconds = Math.max(0, rawWorkedSeconds - unpaidBreakSeconds);
      } else if (
        cfg.breaks.mode === "AUTO_DEDUCT" &&
        cfg.breaks.durationSeconds > 0 &&
        rawWorkedSeconds >= cfg.breaks.minSessionSecondsForAutoBreak
      ) {
        breakSeconds += cfg.breaks.durationSeconds;
        if (!cfg.breaks.paid) {
          unpaidBreakSeconds += cfg.breaks.durationSeconds;
          rawWorkedSeconds = Math.max(0, rawWorkedSeconds - cfg.breaks.durationSeconds);
        }
        narrative.push(
          `Auto-deducted ${Math.round(cfg.breaks.durationSeconds / 60)}m ${cfg.breaks.paid ? "paid" : "unpaid"} break.`,
        );
      }

      const workedSeconds = applyRounding(
        rawWorkedSeconds,
        cfg.workRounding.mode,
        cfg.workRounding.intervalSeconds,
      );
      const paidWorkedSeconds = workedSeconds;

      // Actual first-in / last-out
      const closedStarts = workSessions
        .map((s) => s.startAtUtc)
        .filter((x): x is string => Boolean(x))
        .sort();
      const closedEnds = workSessions
        .map((s) => s.endAtUtc)
        .filter((x): x is string => Boolean(x))
        .sort();
      const openSession = sessions.find((s) => s.status === "OPEN" || s.status === "INCOMPLETE_MISSING_OUT");
      const actualFirstInUtc = closedStarts[0] ?? openSession?.startAtUtc ?? null;
      const actualLastOutUtc =
        closedEnds.length > 0 ? closedEnds[closedEnds.length - 1]! : null;

      // Lateness & Early Departure
      let lateSeconds = 0;
      let earlyDepartureSeconds = 0;

      if (scheduledStartMs && actualFirstInUtc) {
        const diffSec = Math.floor(
          (new Date(actualFirstInUtc).getTime() - scheduledStartMs) / 1000,
        );
        if (diffSec > graceInSec) {
          lateSeconds = cfg.deductGraceWhenLate ? diffSec : diffSec - graceInSec;
        }
      }

      if (scheduledEndMs && actualLastOutUtc) {
        const earlySec = Math.floor(
          (scheduledEndMs - new Date(actualLastOutUtc).getTime()) / 1000,
        );
        if (earlySec > graceOutSec) {
          earlyDepartureSeconds = earlySec;
        }
      }

      // Approved late/early adjustments
      for (const adj of input.approvedAdjustments) {
        if (adj.businessDate !== dateYmd) continue;
        if (adj.kind === "APPROVED_LATE") {
          addProv("ADJUSTMENT", adj.adjustmentId);
          lateSeconds = 0;
        }
        if (adj.kind === "APPROVED_EARLY_DEPARTURE") {
          addProv("ADJUSTMENT", adj.adjustmentId);
          earlyDepartureSeconds = 0;
        }
      }

      // Stage 9: Post-Shift Work & Overtime Calculation (§12)
      let postShiftSeconds = 0;
      if (scheduledEndMs && actualLastOutUtc) {
        const lastMs = new Date(actualLastOutUtc).getTime();
        if (lastMs > scheduledEndMs) {
          postShiftSeconds = Math.floor((lastMs - scheduledEndMs) / 1000);
        }
      }

      let overtimeSeconds = 0;
      if (cfg.overtime.enabled && workedSeconds > 0) {
        if (isHoliday && cfg.overtime.holidayAsOvertime) {
          overtimeSeconds = workedSeconds;
        } else if (isWeekend && cfg.overtime.weekendAsOvertime) {
          overtimeSeconds = workedSeconds;
        } else if (cfg.overtime.dailyThresholdSeconds !== null) {
          overtimeSeconds = Math.max(
            0,
            workedSeconds - cfg.overtime.dailyThresholdSeconds,
          );
        } else if (requiredSeconds > 0 && workedSeconds > requiredSeconds) {
          let candidateOt = 0;
          if (scheduledStartMs && scheduledEndMs && actualFirstInUtc && actualLastOutUtc) {
            const firstMs = new Date(actualFirstInUtc).getTime();
            const lastMs = new Date(actualLastOutUtc).getTime();
            if (cfg.overtime.allowBeforeShift && firstMs < scheduledStartMs) {
              candidateOt += Math.floor((scheduledStartMs - firstMs) / 1000);
            }
            if (cfg.overtime.allowAfterShift && lastMs > scheduledEndMs) {
              candidateOt += Math.floor((lastMs - scheduledEndMs) / 1000);
            }
          } else {
            candidateOt = workedSeconds - requiredSeconds;
          }
          overtimeSeconds = Math.min(candidateOt, workedSeconds - requiredSeconds);
        }

        if (overtimeSeconds < cfg.overtime.minOvertimeSeconds) {
          overtimeSeconds = 0;
        } else {
          overtimeSeconds = Math.min(
            overtimeSeconds,
            cfg.overtime.maxDailyOvertimeSeconds,
          );
          overtimeSeconds = applyRounding(
            overtimeSeconds,
            cfg.overtime.rounding.mode,
            cfg.overtime.rounding.intervalSeconds,
          );
        }
      }

      // Overtime stage rules
      const otRuleMatches = evaluateStageRules(
        "OVERTIME_CALCULATION",
        evaluableRules,
        {
          "result.overtimeSeconds": overtimeSeconds,
          "result.workedSeconds": workedSeconds,
          "day.isHoliday": isHoliday,
          "day.isWeekend": isWeekend,
          "shift.code": slot.shift?.shiftCode ?? "",
        },
      );
      for (const m of otRuleMatches) {
        if (!m.matched) continue;
        addProv("RULE_VERSION", m.rule.ruleVersionId);
        for (const a of m.actions) {
          if (a.type === "CAP_OVERTIME_SECONDS") {
            overtimeSeconds = Math.min(overtimeSeconds, a.maxSeconds);
          }
        }
      }

      let approvedOvertimeSeconds = cfg.overtime.requiresApproval
        ? 0
        : overtimeSeconds;
      for (const adj of input.approvedAdjustments) {
        if (adj.businessDate === dateYmd && adj.kind === "APPROVED_OVERTIME") {
          addProv("ADJUSTMENT", adj.adjustmentId);
          approvedOvertimeSeconds =
            typeof adj.value.seconds === "number"
              ? adj.value.seconds
              : overtimeSeconds;
        }
      }

      // Leave + physical attendance conflict detection (§19)
      if (leave && workedSeconds > 0 && !leave.partialStartLocal) {
        pushException({
          type: "LEAVE_AND_ATTENDANCE_CONFLICT",
          severity: "MEDIUM",
          dedupKey: `LEAVE_CONFLICT:${input.employee.employeeId}:${dateYmd}`,
          employeeId: input.employee.employeeId,
          deviceId: null,
          sourceKind: null,
          rawEventId: null,
          businessDate: dateYmd,
          explanation: `Employee recorded ${Math.round(workedSeconds / 60)}m of work on an approved leave day (${dateYmd})`,
          suggestedResolution: "Cancel/adjust leave day or review worked duty",
          details: { leaveId: leave.leaveId },
        });
      }

      // Stage 8: Attendance Status, Calculation Status & Missing Hours (§23.1!)
      const hasIncomplete = sessions.some(
        (s) =>
          s.status === "INCOMPLETE_MISSING_IN" ||
          s.status === "INCOMPLETE_MISSING_OUT",
      );
      const hasOpen = sessions.some((s) => s.status === "OPEN");

      const evalWindowClosed =
        (scheduledEndMs
          ? evalNowMs >= scheduledEndMs + cfg.absenceEvaluationDelaySeconds * 1000
          : evalNowMs >= covEndMs + cfg.absenceEvaluationDelaySeconds * 1000);

      let attendanceStatus: CanonicalAttendanceResult["attendanceStatus"] = "NOT_EVALUATED";
      let calculationStatus: CanonicalAttendanceResult["calculationStatus"] = "PROVISIONAL";
      let presenceState: PresenceStateType = "OUT";

      if (hasOpen) {
        presenceState = "IN";
      } else if (hasIncomplete) {
        presenceState = "INCOMPLETE";
      }

      if (!input.employee.isActive) {
        attendanceStatus = workedSeconds > 0 ? "UNSCHEDULED_WORK" : "OFF_DAY";
        calculationStatus = "COMPLETE";
      } else if (hasOpen) {
        attendanceStatus = requiresExplicitShift
          ? "AWAITING_SHIFT"
          : lateSeconds > 0
            ? "LATE"
            : "PRESENT";
        calculationStatus = "PROVISIONAL";
      } else if (hasIncomplete) {
        attendanceStatus = "INCOMPLETE";
        calculationStatus =
          completeness === "PARTIAL" || completeness === "NOT_RECEIVED"
            ? "PROVISIONAL"
            : "REVIEW_REQUIRED";
      } else if (workedSeconds > 0) {
        if (requiresExplicitShift) {
          attendanceStatus = "AWAITING_SHIFT";
          calculationStatus = "PROVISIONAL";
        } else if (isHoliday) {
          attendanceStatus = "HOLIDAY";
        } else if (dailyMode.effectiveDailyMode === "FLEXIBLE") {
          // §03 Flexible attendance: valid paired sessions = PRESENT (no scheduled lateness/absence)
          attendanceStatus = "PRESENT";
        } else if (
          isExplicitDayOff ||
          isWeekend ||
          (!slot.shift && !isExplicitFlexDay && requiredSeconds === 0 && cfg.attendanceType === "SHIFT_BASED")
        ) {
          attendanceStatus = "UNSCHEDULED_WORK";
        } else if (
          cfg.convertExcessiveLateToAbsence &&
          cfg.maxAcceptableLateSeconds !== null &&
          lateSeconds > cfg.maxAcceptableLateSeconds
        ) {
          attendanceStatus = "ABSENT";
        } else if (
          requiredSeconds > 0 &&
          workedSeconds < cfg.minDailySecondsForPresent
        ) {
          attendanceStatus = evalWindowClosed && completeness === "VERIFIED_COMPLETE"
            ? "ABSENT"
            : "INCOMPLETE";
        } else if (
          requiredSeconds > 0 &&
          cfg.halfDayThresholdSeconds > 0 &&
          workedSeconds < cfg.halfDayThresholdSeconds
        ) {
          attendanceStatus = "HALF_DAY";
        } else if (lateSeconds > 0 && earlyDepartureSeconds > 0) {
          attendanceStatus = "LATE_AND_EARLY";
        } else if (lateSeconds > 0) {
          attendanceStatus = "LATE";
        } else if (earlyDepartureSeconds > 0) {
          attendanceStatus = "EARLY_DEPARTURE";
        } else {
          attendanceStatus = "PRESENT";
        }

        if (!requiresExplicitShift) {
          calculationStatus = isEstimated
            ? "ESTIMATED"
            : completeness === "VERIFIED_COMPLETE"
              ? "COMPLETE"
              : "PROVISIONAL";
        }
      } else {
        // Zero worked seconds
        if (leave) {
          attendanceStatus = "ON_LEAVE";
          calculationStatus = "COMPLETE";
        } else if (isHoliday) {
          attendanceStatus = "HOLIDAY";
          calculationStatus = "COMPLETE";
        } else if (isWeekend || requiredSeconds === 0) {
          attendanceStatus = isWeekend ? "WEEKEND" : "OFF_DAY";
          calculationStatus = "COMPLETE";
        } else if (!evalWindowClosed) {
          // §13 Never mark employee absent before evaluation window closes!
          attendanceStatus = "PENDING_DATA";
          calculationStatus = "PROVISIONAL";
          presenceState = "UNKNOWN";
          narrative.push(
            "Absence evaluation window has not yet closed; keeping PENDING_DATA.",
          );
        } else if (completeness !== "VERIFIED_COMPLETE") {
          // §23.1 CRITICAL: RECEIVED/PARTIAL/NOT_RECEIVED does NOT finalize absence!
          attendanceStatus = "PENDING_DATA";
          calculationStatus = "PROVISIONAL";
          presenceState = "UNKNOWN";
          narrative.push(
            `Source coverage for ${dateYmd} is '${completeness}' (not VERIFIED_COMPLETE); holding PENDING_DATA instead of ABSENT.`,
          );
        } else {
          attendanceStatus = "ABSENT";
          calculationStatus = "COMPLETE";
          narrative.push(
            "Evaluation window closed and coverage VERIFIED_COMPLETE with zero attendance events -> ABSENT.",
          );
        }
      }

      // Approved absence adjustment
      for (const adj of input.approvedAdjustments) {
        if (adj.businessDate === dateYmd && adj.kind === "ABSENCE_ADJUSTMENT") {
          addProv("ADJUSTMENT", adj.adjustmentId);
          if (typeof adj.value.status === "string") {
            attendanceStatus = adj.value.status as CanonicalAttendanceResult["attendanceStatus"];
          }
        }
      }

      // Stage 8 custom classification rules
      const clsMatches = evaluateStageRules(
        "ATTENDANCE_CLASSIFICATION",
        evaluableRules,
        {
          "result.workedSeconds": workedSeconds,
          "result.requiredSeconds": requiredSeconds,
          "result.lateSeconds": lateSeconds,
          "result.earlyDepartureSeconds": earlyDepartureSeconds,
          "day.isHoliday": isHoliday,
          "day.isWeekend": isWeekend,
          "day.isOnLeave": Boolean(leave),
        },
      );
      for (const m of clsMatches) {
        if (!m.matched) continue;
        addProv("RULE_VERSION", m.rule.ruleVersionId);
        trace.push({
          stage: "ATTENDANCE_CLASSIFICATION",
          step: "custom_rule",
          ruleVersionId: m.rule.ruleVersionId,
          ruleCode: m.rule.ruleCode,
          matched: true,
          summary: `Matched classification rule '${m.rule.ruleCode}'`,
        });
        for (const a of m.actions) {
          if (a.type === "SET_ATTENDANCE_STATUS") {
            attendanceStatus = a.status;
          }
        }
      }

      const missingSeconds =
        leave || isHoliday || isWeekend || attendanceStatus === "PENDING_DATA"
          ? 0
          : Math.max(0, requiredSeconds - workedSeconds);

      // Stage 10: Approval Requirements
      let approvalState: CanonicalAttendanceResult["approvalState"] = "UNREVIEWED";
      if (
        isEstimated ||
        (overtimeSeconds > 0 && cfg.overtime.requiresApproval && approvedOvertimeSeconds === 0)
      ) {
        approvalState = "PENDING_APPROVAL";
      }
      const appMatches = evaluateStageRules(
        "APPROVAL_REQUIREMENTS",
        evaluableRules,
        {
          "result.overtimeSeconds": overtimeSeconds,
          "result.lateSeconds": lateSeconds,
          "result.isEstimated": isEstimated,
          "result.hasManualAdjustments": slotPunches.some((p) => p.raw.isManual),
          "result.attendanceStatus": attendanceStatus,
        },
      );
      for (const m of appMatches) {
        if (!m.matched) continue;
        addProv("RULE_VERSION", m.rule.ruleVersionId);
        for (const a of m.actions) {
          if (a.type === "REQUIRE_APPROVAL") {
            approvalState = "PENDING_APPROVAL";
          } else if (a.type === "FLAG_FOR_REVIEW") {
            calculationStatus = "REVIEW_REQUIRED";
          }
        }
      }

      const isLocked = lockedSet.has(dateYmd);
      if (isLocked && slotPunches.length > 0) {
        lockedPeriodConflicts.push({
          businessDate: dateYmd,
          reason: `Attendance period covering ${dateYmd} is LOCKED; late changes require post-lock adjustment review`,
        });
        pushException({
          type: "LOCKED_PERIOD_IMPACT",
          severity: "CRITICAL",
          dedupKey: `LOCKED_IMPACT:${input.employee.employeeId}:${dateYmd}`,
          employeeId: input.employee.employeeId,
          deviceId: null,
          sourceKind: null,
          rawEventId: null,
          businessDate: dateYmd,
          explanation: `New or reprocessed data affects locked business date ${dateYmd}`,
          suggestedResolution: "Review in Post-Lock Adjustments or authorize period reopening",
          details: {},
        });
      }

      const sourcesSet = new Set(slotPunches.map((p) => p.raw.sourceKind));
      const hasManualAdjustments =
        slotPunches.some((p) => p.raw.isManual) ||
        input.approvedAdjustments.some((a) => a.businessDate === dateYmd);

      const inputHash = sha256Hex(
        JSON.stringify({
          emp: input.employee.employeeId,
          dateYmd,
          key: slot.resultKey,
          policyVer: dayPolicy.policyVersionId,
          punches: slotPunches.map((p) => [p.raw.id, p.direction]),
          completeness,
          leave: leave?.leaveId ?? null,
          holiday: holiday?.holidayId ?? null,
          adjustments: input.approvedAdjustments
            .filter((a) => a.businessDate === dateYmd)
            .map((a) => a.adjustmentId),
        }),
      );

      if (isWarmupDate) {
        // Warmup prior-day evaluation exists solely to anchor cross-midnight sessions
        // into `consumedPunchIds` & `consumedIntervals` so `dateFrom` never sees false orphan checkouts!
        continue;
      }

      results.push({
        employeeId: input.employee.employeeId,
        organizationId: input.employee.organizationId,
        branchId: input.employee.branchId,
        departmentId: input.employee.departmentId,
        businessDate: dateYmd,
        resultKey: slot.resultKey,
        rosterAssignmentId: slot.shift?.rosterAssignmentId ?? null,
        shiftCode: slot.shift?.shiftCode ?? null,
        effectiveDailyMode: dailyMode.effectiveDailyMode,
        latenessApplicable: dailyMode.latenessApplicable,
        earlyDepartureApplicable: dailyMode.earlyDepartureApplicable,
        scheduledStartUtc: scheduledStartMs
          ? new Date(scheduledStartMs).toISOString()
          : null,
        scheduledEndUtc: scheduledEndMs
          ? new Date(scheduledEndMs).toISOString()
          : null,
        actualFirstInUtc,
        actualLastOutUtc,
        requiredSeconds,
        workedSeconds,
        paidWorkedSeconds,
        breakSeconds,
        unpaidBreakSeconds,
        lateSeconds,
        earlyDepartureSeconds,
        postShiftSeconds,
        overtimeSeconds,
        approvedOvertimeSeconds,
        missingSeconds,
        attendanceStatus,
        calculationStatus,
        completeness,
        approvalState,
        lockState: isLocked ? "LOCKED" : "OPEN",
        presenceState,
        isEstimated,
        hasManualAdjustments,
        sources: [...sourcesSet],
        policyVersionId: dayPolicy.policyVersionId,
        engineVersion: ENGINE_VERSION,
        inputHash,
        sessions,
        provenance: [...provenanceMap.values()],
        trace,
        narrative,
      });
    }
  }

  return {
    engineVersion: ENGINE_VERSION,
    interpretedPunches,
    results,
    exceptions: exceptions.filter(
      (e) => !e.businessDate || e.businessDate >= input.dateFrom,
    ),
    lockedPeriodConflicts,
  };
}

// =============================================================================
// §11 Calendar-Day vs Business-Day Reporting Allocation
// -----------------------------------------------------------------------------
// Splits continuous work sessions across local calendar midnights ONLY for
// calendar-day reporting allocations — NEVER mutating or dividing the underlying
// continuous work session or double-counting hours!
// Example: Nov 28 14:00 -> Nov 29 02:00 (Africa/Cairo) =>
//   - Business-day reporting: 12h (43,200s) on 2026-11-28
//   - Calendar-day reporting: 10h (36,000s) on 2026-11-28 + 2h (7,200s) on 2026-11-29
// =============================================================================

export interface CalendarDayAllocationSlice {
  calendarDate: string; // YYYY-MM-DD in local timezone
  allocatedSeconds: number;
  sourceBusinessDate: string;
  sessionId: string;
}

export function allocateSessionsByCalendarDay(
  sessions: Array<{
    id: string;
    businessDate: string;
    kind: string;
    status: string;
    startAtUtc: string | null;
    endAtUtc: string | null;
  }>,
  timezone = "Africa/Cairo",
): CalendarDayAllocationSlice[] {
  const slices: CalendarDayAllocationSlice[] = [];

  for (const ses of sessions) {
    if (
      ses.kind !== "WORK" ||
      (ses.status !== "CLOSED" && ses.status !== "ESTIMATED") ||
      !ses.startAtUtc ||
      !ses.endAtUtc
    ) {
      continue;
    }

    const startMs = new Date(ses.startAtUtc).getTime();
    const endMs = new Date(ses.endAtUtc).getTime();
    if (endMs <= startMs) continue;

    let cursorYmd = resolveBusinessDate(new Date(startMs), timezone, "00:00");
    let guard = 0;

    while (guard < 10) {
      guard += 1;
      const { startUtc: dayStart, endUtc: dayEnd } = localDateToHalfOpenUtc(
        cursorYmd,
        timezone,
        "00:00",
      );
      const overlapStart = Math.max(startMs, dayStart.getTime());
      const overlapEnd = Math.min(endMs, dayEnd.getTime());

      if (overlapEnd > overlapStart) {
        slices.push({
          calendarDate: cursorYmd,
          allocatedSeconds: Math.floor((overlapEnd - overlapStart) / 1000),
          sourceBusinessDate: ses.businessDate,
          sessionId: ses.id,
        });
      }

      if (endMs <= dayEnd.getTime()) break;
      cursorYmd = addDaysYmd(cursorYmd, 1);
    }
  }

  return slices;
}
