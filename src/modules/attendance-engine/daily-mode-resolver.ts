import { z } from "zod";

// =============================================================================
// Centralized Daily Attendance Mode Resolver (§02)
// -----------------------------------------------------------------------------
// Fundamental Business Rule (§01):
//   ALL EMPLOYEES ARE FLEXIBLE BY DEFAULT.
//   Effective daily attendance mode is determined dynamically per (employee, date):
//     1. APPROVED_LEAVE   — an approved leave covers this business date
//     2. DAY_OFF          — an explicit DAY_OFF roster classification exists
//     3. SCHEDULED_SHIFT  — an effective (PUBLISHED) shift assignment exists
//     4. FLEXIBLE         — default whenever no shift / day-off / leave applies
//
//   Empty roster cells NEVER mean absence, awaiting shift, or invalid config!
//   Conflicting combinations (e.g., approved leave + published shift) are
//   explicitly detected and surfaced rather than silently combined.
// =============================================================================

export const EffectiveDailyModeSchema = z.enum([
  "SCHEDULED_SHIFT",
  "FLEXIBLE",
  "DAY_OFF",
  "APPROVED_LEAVE",
]);

export type EffectiveDailyMode = z.infer<typeof EffectiveDailyModeSchema>;

export interface DailyModeResolutionInput {
  businessDate: string;
  hasApprovedLeave: boolean;
  hasExplicitDayOff: boolean;
  hasPublishedShift: boolean;
  /** Optional explicit legacy override for pre-cutover locked/fixed evaluations */
  legacyFixedPolicyActive?: boolean;
}

export interface DailyModeResolutionResult {
  effectiveDailyMode: EffectiveDailyMode;
  latenessApplicable: boolean;
  earlyDepartureApplicable: boolean;
  requiredHoursApplicable: boolean;
  shiftBasedAbsenceApplicable: boolean;
  conflicts: string[];
}

export function resolveDailyAttendanceMode(
  input: DailyModeResolutionInput,
): DailyModeResolutionResult {
  const conflicts: string[] = [];

  if (input.hasApprovedLeave && input.hasPublishedShift) {
    conflicts.push(
      `Conflict on ${input.businessDate}: both APPROVED_LEAVE and PUBLISHED SHIFT exist; leave takes precedence.`,
    );
  }
  if (input.hasApprovedLeave && input.hasExplicitDayOff) {
    conflicts.push(
      `Conflict on ${input.businessDate}: both APPROVED_LEAVE and explicit DAY_OFF exist; leave takes precedence.`,
    );
  }
  if (input.hasExplicitDayOff && input.hasPublishedShift) {
    conflicts.push(
      `Conflict on ${input.businessDate}: both explicit DAY_OFF and PUBLISHED SHIFT exist; day off takes precedence.`,
    );
  }

  // 1. Approved Leave
  if (input.hasApprovedLeave) {
    return {
      effectiveDailyMode: "APPROVED_LEAVE",
      latenessApplicable: false,
      earlyDepartureApplicable: false,
      requiredHoursApplicable: false,
      shiftBasedAbsenceApplicable: false,
      conflicts,
    };
  }

  // 2. Explicit Day Off
  if (input.hasExplicitDayOff) {
    return {
      effectiveDailyMode: "DAY_OFF",
      latenessApplicable: false,
      earlyDepartureApplicable: false,
      requiredHoursApplicable: false,
      shiftBasedAbsenceApplicable: false,
      conflicts,
    };
  }

  // 3. Effective Published Shift (or explicit pre-cutover fixed schedule override)
  if (input.hasPublishedShift || input.legacyFixedPolicyActive) {
    return {
      effectiveDailyMode: "SCHEDULED_SHIFT",
      latenessApplicable: true,
      earlyDepartureApplicable: true,
      requiredHoursApplicable: true,
      shiftBasedAbsenceApplicable: true,
      conflicts,
    };
  }

  // 4. Default: FLEXIBLE BY DEFAULT (§01, §02, §03)
  return {
    effectiveDailyMode: "FLEXIBLE",
    latenessApplicable: false,
    earlyDepartureApplicable: false,
    requiredHoursApplicable: false,
    shiftBasedAbsenceApplicable: false,
    conflicts,
  };
}
