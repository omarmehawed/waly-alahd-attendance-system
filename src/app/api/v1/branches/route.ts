import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  BranchSchema,
  listBranches,
  upsertBranch,
} from "@/modules/organizations/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/branches",
    permission: "branches:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
    }),
  },
  async ({ actor, query }) => {
    return listBranches(actor, query.organizationId);
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/branches",
    permission: "branches:manage",
    bodySchema: BranchSchema.extend({
      id: z.string().uuid().nullable().optional(),
    }),
    resolveScope: ({ body }) => ({
      organizationId: body.organizationId,
      branchId: body.id ?? undefined,
    }),
  },
  async ({ actor, body }) => {
    const { id, ...rest } = body;
    return upsertBranch(actor, id ?? null, rest);
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/branches",
    permission: "branches:manage",
    bodySchema: z.object({
      id: z.string().uuid(),
      action: z.enum([
        "ACTIVATE",
        "DEACTIVATE",
        "ARCHIVE",
        "ASSIGN_DEVICES",
        "ASSIGN_DEPARTMENTS",
      ]),
      deviceIds: z.array(z.string().uuid()).optional(),
      departmentIds: z.array(z.string().uuid()).optional(),
    }),
    resolveScope: ({ body }) => ({ branchId: body.id }),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    const branch = await prisma.branch.findUnique({ where: { id: body.id } });
    if (!branch) throw new Error("Branch not found");

    if (body.action === "ASSIGN_DEVICES" && body.deviceIds) {
      await prisma.device.updateMany({
        where: { id: { in: body.deviceIds }, organizationId: branch.organizationId },
        data: { branchId: branch.id },
      });
    } else if (body.action === "ASSIGN_DEPARTMENTS" && body.departmentIds) {
      await prisma.department.updateMany({
        where: {
          id: { in: body.departmentIds },
          organizationId: branch.organizationId,
        },
        data: { branchId: branch.id },
      });
    } else {
      const nextStatus =
        body.action === "ACTIVATE"
          ? "ACTIVE"
          : body.action === "DEACTIVATE"
            ? "INACTIVE"
            : "ARCHIVED";
      await prisma.branch.update({
        where: { id: branch.id },
        data: { status: nextStatus, version: { increment: 1 } },
      });
    }

    await recordAudit({
      organizationId: branch.organizationId,
      branchId: branch.id,
      actorId: actor.userId,
      action: `branch.${body.action.toLowerCase()}`,
      entityType: "Branch",
      entityId: branch.id,
      after: body,
    });

    return { ok: true };
  },
);
