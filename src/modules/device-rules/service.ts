import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import {
  ConditionNodeSchema,
  detectRuleConflicts,
  evaluateCondition,
  RULE_FIELD_CATALOG,
  RuleActionSchema,
  validateConditionAgainstStage,
  type EvaluableRule,
} from "@/modules/policy-engine/rule-evaluator";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { RuleStageSchema } from "@/shared/contracts/attendance";

// =============================================================================
// §10, §11 & §14 Rule Builder Persistence, Versioning, Conflict Check & Rollback
// =============================================================================

export const CreateOrVersionRuleSchema = z.object({
  ruleId: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  code: z.string().min(2).max(60),
  name: z.string().min(2).max(160),
  description: z.string().max(500).nullable().optional(),
  stage: RuleStageSchema,
  priority: z.number().int().min(1).max(10_000).default(100),
  enabled: z.boolean().default(true),
  conditions: ConditionNodeSchema,
  actions: z.array(RuleActionSchema).min(1),
  effectiveFrom: z.string().datetime({ offset: true }).optional(),
  effectiveTo: z.string().datetime({ offset: true }).nullable().optional(),
  activateImmediately: z.boolean().default(true),
  assignments: z
    .array(
      z.object({
        scopeType: z.enum([
          "SYSTEM",
          "ORGANIZATION",
          "BRANCH",
          "DEPARTMENT",
          "EMPLOYEE_GROUP",
          "EMPLOYEE",
          "DEVICE",
          "DEVICE_GROUP",
        ]),
        scopeId: z.string().uuid().nullable().optional(),
      }),
    )
    .default([]),
  changeNote: z.string().max(300).optional(),
});

function scopeToPrecedence(scopeType: string): number {
  switch (scopeType) {
    case "EMPLOYEE":
    case "DEVICE":
      return 2;
    case "EMPLOYEE_GROUP":
    case "DEVICE_GROUP":
      return 3;
    case "DEPARTMENT":
      return 4;
    case "BRANCH":
      return 5;
    case "ORGANIZATION":
      return 6;
    default:
      return 7;
  }
}

export async function saveAndValidateRule(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateOrVersionRuleSchema>,
) {
  const fieldErrors = validateConditionAgainstStage(input.stage, input.conditions);
  if (fieldErrors.length > 0) {
    throw new AppError(
      "INVALID_RULE_FIELDS",
      fieldErrors.join("; "),
      422,
    );
  }

  const prisma = getPrisma();

  // Check conflicts against active rules in the same organization + stage (§14)
  const existingActive = await prisma.ruleDefinition.findMany({
    where: {
      organizationId: input.organizationId,
      stage: input.stage,
      enabled: true,
      ...(input.ruleId ? { id: { not: input.ruleId } } : {}),
    },
    include: {
      versions: { where: { status: "ACTIVE" }, take: 1 },
      assignments: true,
    },
  });

  const candidateScopes =
    input.assignments.length > 0
      ? input.assignments
      : [{ scopeType: "ORGANIZATION", scopeId: input.organizationId }];

  const evalPool: EvaluableRule[] = [];
  for (const ex of existingActive) {
    const v = ex.versions[0];
    if (!v) continue;
    const cond = ConditionNodeSchema.safeParse(v.conditions);
    const acts = RuleActionSchema.array().safeParse(v.actions);
    if (!cond.success || !acts.success) continue;
    for (const asg of ex.assignments) {
      evalPool.push({
        ruleId: ex.id,
        ruleCode: ex.code,
        ruleVersionId: v.id,
        stage: ex.stage,
        precedenceLevel: scopeToPrecedence(asg.scopeType),
        priority: ex.priority,
        conditions: cond.data,
        actions: acts.data,
      });
    }
  }

  for (const cs of candidateScopes) {
    evalPool.push({
      ruleId: input.ruleId ?? "NEW",
      ruleCode: input.code.toUpperCase(),
      ruleVersionId: "NEW",
      stage: input.stage,
      precedenceLevel: scopeToPrecedence(cs.scopeType),
      priority: input.priority,
      conditions: input.conditions,
      actions: input.actions,
    });
  }

  const conflicts = detectRuleConflicts(evalPool);
  if (conflicts.length > 0) {
    throw new AppError(
      "RULE_CONFLICT_DETECTED",
      conflicts.map((c) => `${c.ruleA} <-> ${c.ruleB}: ${c.reason}`).join(" | "),
      409,
      { conflicts },
    );
  }

  const effectiveFrom = input.effectiveFrom
    ? new Date(input.effectiveFrom)
    : new Date("2026-01-01T00:00:00.000Z");
  const effectiveTo = input.effectiveTo ? new Date(input.effectiveTo) : null;

  const saved = await prisma.$transaction(async (tx) => {
    let def = input.ruleId
      ? await tx.ruleDefinition.findUnique({ where: { id: input.ruleId } })
      : null;

    if (!def) {
      def = await tx.ruleDefinition.create({
        data: {
          organizationId: input.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          description: input.description ?? null,
          stage: input.stage,
          priority: input.priority,
          enabled: input.enabled,
          currentVersion: 1,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        },
      });
    } else {
      def = await tx.ruleDefinition.update({
        where: { id: def.id },
        data: {
          name: input.name.trim(),
          description: input.description ?? null,
          priority: input.priority,
          enabled: input.enabled,
          currentVersion: { increment: 1 },
          updatedBy: actor.userId,
        },
      });
    }

    if (input.activateImmediately) {
      await tx.ruleVersion.updateMany({
        where: { ruleId: def.id, status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });
    }

    const ver = await tx.ruleVersion.create({
      data: {
        ruleId: def.id,
        version: def.currentVersion,
        status: input.activateImmediately ? "ACTIVE" : "DRAFT",
        conditions: input.conditions as unknown as Prisma.InputJsonValue,
        actions: input.actions as unknown as Prisma.InputJsonValue,
        effectiveFrom,
        effectiveTo,
        changeNote: input.changeNote ?? null,
        createdBy: actor.userId,
        activatedAt: input.activateImmediately ? new Date() : null,
        activatedBy: input.activateImmediately ? actor.userId : null,
      },
    });

    await tx.ruleAssignment.deleteMany({ where: { ruleId: def.id } });
    for (const cs of candidateScopes) {
      await tx.ruleAssignment.create({
        data: {
          ruleId: def.id,
          scopeType: cs.scopeType as never,
          scopeId: cs.scopeId ?? input.organizationId,
          effectiveFrom,
          effectiveTo,
          createdBy: actor.userId,
        },
      });
    }

    return { rule: def, version: ver };
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "rule.save_version",
    entityType: "RuleDefinition",
    entityId: saved.rule.id,
    after: saved,
  });

  return saved;
}

export async function rollbackRuleToVersion(
  actor: AuthenticatedActor,
  ruleId: string,
  targetVersion: number,
) {
  const prisma = getPrisma();
  const target = await prisma.ruleVersion.findUnique({
    where: { ruleId_version: { ruleId, version: targetVersion } },
    include: { rule: true },
  });
  if (!target) throw new AppError("NOT_FOUND", "Target rule version not found", 404);

  const res = await prisma.$transaction(async (tx) => {
    await tx.ruleVersion.updateMany({
      where: { ruleId, status: "ACTIVE" },
      data: { status: "SUPERSEDED" },
    });
    return tx.ruleVersion.update({
      where: { id: target.id },
      data: {
        status: "ACTIVE",
        activatedAt: new Date(),
        activatedBy: actor.userId,
      },
    });
  });

  await recordAudit({
    organizationId: target.rule.organizationId,
    actorId: actor.userId,
    action: "rule.rollback",
    entityType: "RuleDefinition",
    entityId: ruleId,
    after: { targetVersion },
  });

  return res;
}

export function testRuleAgainstSampleFacts(
  stage: z.infer<typeof RuleStageSchema>,
  conditions: unknown,
  actions: unknown,
  facts: Record<string, unknown>,
) {
  const cond = ConditionNodeSchema.parse(conditions);
  const acts = RuleActionSchema.array().parse(actions);
  const errors = validateConditionAgainstStage(stage, cond);
  if (errors.length > 0) {
    throw new AppError("INVALID_RULE_FIELDS", errors.join("; "), 422);
  }
  const matched = evaluateCondition(cond, facts);
  return {
    matched,
    emittedActions: matched ? acts : [],
    availableFields: RULE_FIELD_CATALOG[stage],
  };
}
