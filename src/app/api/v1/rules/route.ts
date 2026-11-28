import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  CreateOrVersionRuleSchema,
  rollbackRuleToVersion,
  saveAndValidateRule,
  testRuleAgainstSampleFacts,
} from "@/modules/device-rules/service";
import { RULE_FIELD_CATALOG } from "@/modules/policy-engine/rule-evaluator";
import { getPrisma } from "@/infrastructure/db/prisma";
import { RuleStageSchema } from "@/shared/contracts/attendance";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/rules",
    permission: "device_rules:view",
    querySchema: z.object({
      stage: RuleStageSchema.optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const [rules, templates] = await Promise.all([
      prisma.ruleDefinition.findMany({
        where: query.stage ? { stage: query.stage } : {},
        include: {
          versions: { orderBy: { version: "desc" }, take: 5 },
          assignments: true,
        },
        orderBy: [{ stage: "asc" }, { priority: "asc" }],
      }),
      prisma.ruleTemplate.findMany({ orderBy: { code: "asc" } }),
    ]);

    return {
      rules,
      templates,
      fieldCatalog: RULE_FIELD_CATALOG,
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/rules",
    permission: "device_rules:manage",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("SAVE"),
        rule: CreateOrVersionRuleSchema,
      }),
      z.object({
        op: z.literal("ROLLBACK"),
        ruleId: z.string().uuid(),
        targetVersion: z.number().int().min(1),
      }),
      z.object({
        op: z.literal("TEST"),
        stage: RuleStageSchema,
        conditions: z.unknown(),
        actions: z.unknown(),
        facts: z.record(z.string(), z.unknown()),
      }),
      z.object({
        op: z.literal("TOGGLE"),
        ruleId: z.string().uuid(),
        enabled: z.boolean(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "SAVE") {
      return saveAndValidateRule(actor, body.rule);
    }
    if (body.op === "ROLLBACK") {
      return rollbackRuleToVersion(actor, body.ruleId, body.targetVersion);
    }
    if (body.op === "TEST") {
      return testRuleAgainstSampleFacts(
        body.stage,
        body.conditions,
        body.actions,
        body.facts,
      );
    }
    const prisma = getPrisma();
    return prisma.ruleDefinition.update({
      where: { id: body.ruleId },
      data: { enabled: body.enabled, updatedBy: actor.userId },
    });
  },
);
