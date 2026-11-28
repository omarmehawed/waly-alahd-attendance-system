import { z } from "zod";
import {
  RuleStageSchema,
  PunchDirectionSchema,
  type RuleStageType,
} from "@/shared/contracts/attendance";

// =============================================================================
// §10, §11 & §14 Ten-Stage Web-Configurable Rule Engine
// -----------------------------------------------------------------------------
//  - Nested AND / OR / NOT condition trees over an explicit stage-typed field
//    catalog. Zero arbitrary SQL/JavaScript execution!
//  - Deterministic precedence (1=Override .. 7=System) + priority ordering.
//  - Static conflict detection rejecting rules at equal (stage, precedence,
//    priority) with incompatible actions.
// =============================================================================

export const RULE_FIELD_CATALOG: Record<
  RuleStageType,
  Record<string, "string" | "number" | "boolean" | "string[]">
> = {
  EVENT_VALIDATION: {
    "event.sourceKind": "string",
    "event.rawStatus": "string",
    "event.verifyMethod": "string",
    "event.clockDriftSeconds": "number",
    "event.isFuture": "boolean",
    "event.localTime": "string", // HH:mm
    "device.code": "string",
    "device.mode": "string",
  },
  IDENTITY_RESOLUTION: {
    "event.devicePin": "string",
    "event.sourceKind": "string",
    "device.code": "string",
    "employee.isResolved": "boolean",
    "employee.isActive": "boolean",
  },
  DEVICE_DIRECTION: {
    "device.code": "string",
    "device.mode": "string",
    "event.rawStatus": "string",
    "event.verifyMethod": "string",
    "event.workCode": "string",
    "event.localTime": "string",
    "employee.currentPresence": "string",
    "shift.code": "string",
  },
  DUPLICATE_HANDLING: {
    "device.code": "string",
    "duplicate.secondsSincePrevious": "number",
    "duplicate.sameDevice": "boolean",
    "duplicate.sameDirection": "boolean",
    "event.direction": "string",
  },
  SHIFT_RESOLUTION: {
    "employee.departmentId": "string",
    "employee.branchId": "string",
    "employee.groupIds": "string[]",
    "event.localTime": "string",
    "day.dayOfWeek": "number",
    "day.isHoliday": "boolean",
  },
  SESSION_CREATION: {
    "session.durationSeconds": "number",
    "session.crossDevice": "boolean",
    "session.crossMidnight": "boolean",
    "shift.code": "string",
  },
  BREAK_PROCESSING: {
    "session.durationSeconds": "number",
    "break.durationSeconds": "number",
    "shift.code": "string",
  },
  ATTENDANCE_CLASSIFICATION: {
    "result.workedSeconds": "number",
    "result.requiredSeconds": "number",
    "result.lateSeconds": "number",
    "result.earlyDepartureSeconds": "number",
    "day.isHoliday": "boolean",
    "day.isWeekend": "boolean",
    "day.isOnLeave": "boolean",
  },
  OVERTIME_CALCULATION: {
    "result.overtimeSeconds": "number",
    "result.workedSeconds": "number",
    "day.isHoliday": "boolean",
    "day.isWeekend": "boolean",
    "shift.code": "string",
  },
  APPROVAL_REQUIREMENTS: {
    "result.overtimeSeconds": "number",
    "result.lateSeconds": "number",
    "result.isEstimated": "boolean",
    "result.hasManualAdjustments": "boolean",
    "result.attendanceStatus": "string",
  },
};

export const LeafConditionSchema = z.object({
  kind: z.literal("LEAF"),
  field: z.string().min(1),
  operator: z.enum([
    "eq",
    "neq",
    "in",
    "notIn",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "timeBetween",
    "contains",
    "isTrue",
    "isFalse",
  ]),
  value: z.unknown().optional(),
  valueTo: z.unknown().optional(),
});

export type ConditionNode =
  | z.infer<typeof LeafConditionSchema>
  | { kind: "AND"; children: ConditionNode[] }
  | { kind: "OR"; children: ConditionNode[] }
  | { kind: "NOT"; child: ConditionNode };

export const ConditionNodeSchema: z.ZodType<ConditionNode> = z.lazy(() =>
  z.discriminatedUnion("kind", [
    LeafConditionSchema,
    z.object({ kind: z.literal("AND"), children: z.array(ConditionNodeSchema).min(1) }),
    z.object({ kind: z.literal("OR"), children: z.array(ConditionNodeSchema).min(1) }),
    z.object({ kind: z.literal("NOT"), child: ConditionNodeSchema }),
  ]),
);

export const RuleActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SET_DIRECTION"), direction: PunchDirectionSchema }),
  z.object({ type: z.literal("EXCLUDE_AS_DUPLICATE"), reason: z.string().default("Matched duplicate rule") }),
  z.object({ type: z.literal("QUARANTINE_EVENT"), reason: z.string() }),
  z.object({ type: z.literal("REJECT_FROM_CALCULATION"), reason: z.string() }),
  z.object({
    type: z.literal("RAISE_EXCEPTION"),
    exceptionType: z.string(),
    severity: z.enum(["INFO", "LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
    message: z.string(),
  }),
  z.object({
    type: z.literal("SET_ATTENDANCE_STATUS"),
    status: z.enum([
      "PRESENT",
      "LATE",
      "EARLY_DEPARTURE",
      "ABSENT",
      "HALF_DAY",
      "INCOMPLETE",
      "PENDING_DATA",
      "UNSCHEDULED_WORK",
    ]),
  }),
  z.object({ type: z.literal("CAP_OVERTIME_SECONDS"), maxSeconds: z.number().int().min(0) }),
  z.object({ type: z.literal("ADD_BREAK_DEDUCTION_SECONDS"), seconds: z.number().int().min(0) }),
  z.object({ type: z.literal("REQUIRE_APPROVAL"), reason: z.string() }),
  z.object({ type: z.literal("FLAG_FOR_REVIEW"), reason: z.string() }),
]);
export type RuleAction = z.infer<typeof RuleActionSchema>;

export function validateConditionAgainstStage(
  stage: RuleStageType,
  node: ConditionNode,
): string[] {
  const catalog = RULE_FIELD_CATALOG[stage];
  const errors: string[] = [];

  const visit = (n: ConditionNode) => {
    if (n.kind === "LEAF") {
      if (!(n.field in catalog)) {
        errors.push(`Field '${n.field}' is not permitted in stage '${stage}'`);
      }
      return;
    }
    if (n.kind === "NOT") {
      visit(n.child);
      return;
    }
    for (const c of n.children) visit(c);
  };

  visit(node);
  return errors;
}

function hhmmToMinutes(v: string): number {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function evaluateCondition(
  node: ConditionNode,
  facts: Record<string, unknown>,
): boolean {
  if (node.kind === "AND") {
    return node.children.every((c) => evaluateCondition(c, facts));
  }
  if (node.kind === "OR") {
    return node.children.some((c) => evaluateCondition(c, facts));
  }
  if (node.kind === "NOT") {
    return !evaluateCondition(node.child, facts);
  }

  const actual = facts[node.field];
  switch (node.operator) {
    case "eq":
      return actual === node.value;
    case "neq":
      return actual !== node.value;
    case "isTrue":
      return actual === true;
    case "isFalse":
      return actual === false;
    case "in":
      return Array.isArray(node.value) && node.value.includes(actual);
    case "notIn":
      return Array.isArray(node.value) && !node.value.includes(actual);
    case "contains":
      if (Array.isArray(actual)) return actual.includes(node.value);
      if (typeof actual === "string" && typeof node.value === "string") {
        return actual.includes(node.value);
      }
      return false;
    case "gt":
      return typeof actual === "number" && typeof node.value === "number" && actual > node.value;
    case "gte":
      return typeof actual === "number" && typeof node.value === "number" && actual >= node.value;
    case "lt":
      return typeof actual === "number" && typeof node.value === "number" && actual < node.value;
    case "lte":
      return typeof actual === "number" && typeof node.value === "number" && actual <= node.value;
    case "between":
      return (
        typeof actual === "number" &&
        typeof node.value === "number" &&
        typeof node.valueTo === "number" &&
        actual >= node.value &&
        actual <= node.valueTo
      );
    case "timeBetween": {
      if (
        typeof actual !== "string" ||
        typeof node.value !== "string" ||
        typeof node.valueTo !== "string"
      ) {
        return false;
      }
      const cur = hhmmToMinutes(actual);
      const start = hhmmToMinutes(node.value);
      const end = hhmmToMinutes(node.valueTo);
      if (start <= end) return cur >= start && cur <= end;
      // Cross-midnight window e.g. 22:00..02:00
      return cur >= start || cur <= end;
    }
    default:
      return false;
  }
}

export interface EvaluableRule {
  ruleId: string;
  ruleCode: string;
  ruleVersionId: string;
  stage: RuleStageType;
  precedenceLevel: number; // 1 (highest) .. 7 (lowest)
  priority: number; // lower runs first within precedence
  conditions: ConditionNode;
  actions: RuleAction[];
}

export interface RuleConflict {
  ruleA: string;
  ruleB: string;
  stage: RuleStageType;
  reason: string;
}

function actionsIncompatible(a: RuleAction, b: RuleAction): boolean {
  if (a.type === "SET_DIRECTION" && b.type === "SET_DIRECTION") {
    return a.direction !== b.direction;
  }
  if (a.type === "SET_ATTENDANCE_STATUS" && b.type === "SET_ATTENDANCE_STATUS") {
    return a.status !== b.status;
  }
  if (
    (a.type === "SET_DIRECTION" && b.type === "QUARANTINE_EVENT") ||
    (b.type === "SET_DIRECTION" && a.type === "QUARANTINE_EVENT")
  ) {
    return true;
  }
  return false;
}

/**
 * §14 Deterministic Conflict Detector: rejects rules at equal (stage,
 * precedenceLevel, priority) that emit incompatible actions.
 */
export function detectRuleConflicts(rules: EvaluableRule[]): RuleConflict[] {
  const conflicts: RuleConflict[] = [];
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const ra = rules[i]!;
      const rb = rules[j]!;
      if (
        ra.stage === rb.stage &&
        ra.precedenceLevel === rb.precedenceLevel &&
        ra.priority === rb.priority
      ) {
        for (const aa of ra.actions) {
          for (const ab of rb.actions) {
            if (actionsIncompatible(aa, ab)) {
              conflicts.push({
                ruleA: ra.ruleCode,
                ruleB: rb.ruleCode,
                stage: ra.stage,
                reason: `Equal precedence (${ra.precedenceLevel}) and priority (${ra.priority}) with incompatible actions (${aa.type} vs ${ab.type})`,
              });
            }
          }
        }
      }
    }
  }
  return conflicts;
}

export function sortRulesDeterministically(rules: EvaluableRule[]): EvaluableRule[] {
  return [...rules].sort((a, b) => {
    if (a.precedenceLevel !== b.precedenceLevel) {
      return a.precedenceLevel - b.precedenceLevel;
    }
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.ruleCode.localeCompare(b.ruleCode);
  });
}

export function evaluateStageRules(
  stage: RuleStageType,
  rules: EvaluableRule[],
  facts: Record<string, unknown>,
): Array<{ rule: EvaluableRule; matched: boolean; actions: RuleAction[] }> {
  const stageRules = sortRulesDeterministically(
    rules.filter((r) => r.stage === stage),
  );
  return stageRules.map((rule) => {
    const matched = evaluateCondition(rule.conditions, facts);
    return {
      rule,
      matched,
      actions: matched ? rule.actions : [],
    };
  });
}
