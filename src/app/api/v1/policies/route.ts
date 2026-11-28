import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  assignAttendancePolicy,
  AssignPolicySchema,
  createTemporaryOverride,
  CreateTemporaryOverrideSchema,
   saveAttendancePolicyVersion,
  SavePolicySchema,
  upsertBreakOrOvertimePolicy,
} from "@/modules/policy-engine/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import {
  BreakPolicyConfigSchema,
  OvertimePolicyConfigSchema,
} from "@/shared/contracts/attendance";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/policies",
    permission: "policies:view",
  },
  async () => {
    const prisma = getPrisma();
    const [policies, assignments, overrides, breakPolicies, overtimePolicies] =
      await Promise.all([
        prisma.attendancePolicy.findMany({
          include: { versions: { orderBy: { version: "desc" }, take: 5 } },
          orderBy: { code: "asc" },
        }),
        prisma.policyAssignment.findMany({
          include: { policy: { select: { code: true, name: true } } },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.temporaryPolicyOverride.findMany({
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.breakPolicy.findMany({ orderBy: { code: "asc" } }),
        prisma.overtimePolicy.findMany({ orderBy: { code: "asc" } }),
      ]);
    return { policies, assignments, overrides, breakPolicies, overtimePolicies };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/policies",
    permission: "policies:manage",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("SAVE_POLICY"), data: SavePolicySchema }),
      z.object({ op: z.literal("ASSIGN_POLICY"), data: AssignPolicySchema }),
      z.object({
        op: z.literal("CREATE_OVERRIDE"),
        data: CreateTemporaryOverrideSchema,
      }),
      z.object({
        op: z.literal("SAVE_BREAK"),
        organizationId: z.string().uuid(),
        code: z.string().min(2),
        name: z.string().min(2),
        config: BreakPolicyConfigSchema,
      }),
      z.object({
        op: z.literal("SAVE_OVERTIME"),
        organizationId: z.string().uuid(),
        code: z.string().min(2),
        name: z.string().min(2),
        config: OvertimePolicyConfigSchema,
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "SAVE_POLICY") return saveAttendancePolicyVersion(actor, body.data);
    if (body.op === "ASSIGN_POLICY") return assignAttendancePolicy(actor, body.data);
    if (body.op === "CREATE_OVERRIDE") return createTemporaryOverride(actor, body.data);
    if (body.op === "SAVE_BREAK") {
      return upsertBreakOrOvertimePolicy(actor, {
        kind: "BREAK",
        organizationId: body.organizationId,
        code: body.code,
        name: body.name,
        config: body.config,
      });
    }
    return upsertBreakOrOvertimePolicy(actor, {
      kind: "OVERTIME",
      organizationId: body.organizationId,
      code: body.code,
      name: body.name,
      config: body.config,
    });
  },
);
