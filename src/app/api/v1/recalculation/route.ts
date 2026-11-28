import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  enqueueOrExecuteRecalculation,
  previewRecalculation,
  RecalculationScopeSchema,
  rollbackCalculationRun,
  transitionAttendancePeriod,
  validatePeriodPayrollReadiness,
} from "@/modules/recalculation/service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/recalculation",
    permission: "recalculation:preview",
    querySchema: z.object({
      periodId: z.string().uuid().optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const [runs, periods] = await Promise.all([
      prisma.calculationRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 50,
      }),
      prisma.attendancePeriod.findMany({
        include: { locks: { orderBy: { createdAt: "desc" }, take: 5 } },
        orderBy: { dateFrom: "desc" },
        take: 30,
      }),
    ]);

    const readiness = query.periodId
      ? await validatePeriodPayrollReadiness(query.periodId)
      : periods[0]
        ? await validatePeriodPayrollReadiness(periods[0].id)
        : null;

    return { runs, periods, readiness };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/recalculation",
    permission: "recalculation:preview",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("PREVIEW"), scope: RecalculationScopeSchema }),
      z.object({
        op: z.literal("EXECUTE"),
        scope: RecalculationScopeSchema,
        runInBackground: z.boolean().default(false),
      }),
      z.object({
        op: z.literal("ROLLBACK"),
        calculationRunId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("CREATE_PERIOD"),
        organizationId: z.string().uuid(),
        code: z.string().min(2).max(40),
        name: z.string().min(2).max(120),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }),
      z.object({
        op: z.literal("PERIOD_TRANSITION"),
        periodId: z.string().uuid(),
        action: z.enum(["START_REVIEW", "APPROVE", "LOCK", "REOPEN"]),
        reason: z.string().min(3).max(400),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "PREVIEW") {
      return previewRecalculation(actor, body.scope);
    }
    if (body.op === "EXECUTE") {
      return enqueueOrExecuteRecalculation(actor, body.scope, body.runInBackground);
    }
    if (body.op === "ROLLBACK") {
      return rollbackCalculationRun(actor, body.calculationRunId);
    }
    if (body.op === "CREATE_PERIOD") {
      const prisma = getPrisma();
      return prisma.attendancePeriod.create({
        data: {
          organizationId: body.organizationId,
          code: body.code.toUpperCase(),
          name: body.name,
          dateFrom: new Date(`${body.dateFrom}T00:00:00.000Z`),
          dateTo: new Date(`${body.dateTo}T00:00:00.000Z`),
        },
      });
    }
    return transitionAttendancePeriod(actor, body);
  },
);
