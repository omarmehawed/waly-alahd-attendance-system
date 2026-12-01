import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  actOnExceptions,
  ActOnExceptionSchema,
  applyDirectAuthorizedCorrection,
  CreateAdjustmentRequestSchema,
  decideApprovalRequest,
  DecideApprovalStepSchema,
  DirectAuthorizedCorrectionSchema,
  submitAdjustmentRequest,
} from "@/modules/exceptions/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission, buildScopeFilter } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/exceptions",
    permission: "exceptions:view",
    querySchema: z.object({
      status: z.string().optional(),
      severity: z.string().optional(),
      type: z.string().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "exceptions:view");

    const [exceptions, approvals, adjustments] = await Promise.all([
      prisma.attendanceException.findMany({
        where: {
          ...scope,
          ...(query.status ? { status: query.status as never } : {}),
          ...(query.severity ? { severity: query.severity as never } : {}),
          ...(query.type ? { type: query.type } : {}),
        },
        include: { events: { orderBy: { createdAt: "desc" }, take: 5 } },
        orderBy: [{ createdAt: "desc" }],
        take: 200,
      }),
      prisma.approvalRequest.findMany({
        include: { steps: { orderBy: { level: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.attendanceAdjustment.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);

    return { exceptions, approvals, adjustments };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/exceptions",
    permission: "exceptions:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("ACT_EXCEPTION"), data: ActOnExceptionSchema }),
      z.object({
        op: z.literal("SUBMIT_ADJUSTMENT"),
        data: CreateAdjustmentRequestSchema,
      }),
      z.object({
        op: z.literal("DECIDE_APPROVAL"),
        data: DecideApprovalStepSchema,
      }),
      z.object({
        op: z.literal("DIRECT_CORRECTION"),
        data: DirectAuthorizedCorrectionSchema,
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "ACT_EXCEPTION") {
      assertPermission(actor, "exceptions:resolve");
      return actOnExceptions(actor, body.data);
    }
    if (body.op === "SUBMIT_ADJUSTMENT") {
      assertPermission(actor, "corrections:request");
      return submitAdjustmentRequest(actor, body.data);
    }
    if (body.op === "DIRECT_CORRECTION") {
      assertPermission(actor, "corrections:approve");
      return applyDirectAuthorizedCorrection(actor, body.data);
    }
    assertPermission(actor, "corrections:approve");
    return decideApprovalRequest(actor, body.data);
  },
);
