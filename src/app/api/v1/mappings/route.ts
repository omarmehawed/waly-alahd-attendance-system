import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  closeEmployeeMapping,
  CreateEmployeeMappingSchema,
  createVersionedEmployeeMapping,
} from "@/modules/employees/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { buildScopeFilter } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/mappings",
    permission: "mappings:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
      employeeId: z.string().uuid().optional(),
      deviceId: z.string().uuid().optional(),
      activeOnly: z.string().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "mappings:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });
    const rows = await prisma.employeeDeviceMapping.findMany({
      where: {
        ...scope,
        ...(query.organizationId ? { organizationId: query.organizationId } : {}),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.deviceId ? { deviceId: query.deviceId } : {}),
        ...(query.activeOnly === "true" ? { validTo: null } : {}),
      },
      include: {
        employee: {
          select: { id: true, employeeCode: true, fullName: true, fullNameAr: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 250,
    });
    return { rows };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/mappings",
    permission: "mappings:manage",
    bodySchema: z.union([
      CreateEmployeeMappingSchema,
      z.object({
        bulk: z.literal(true),
        items: z.array(CreateEmployeeMappingSchema).min(1).max(500),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if ("bulk" in body) {
      const results = [];
      for (const item of body.items) {
        results.push(await createVersionedEmployeeMapping(actor, item));
      }
      return { createdCount: results.length, results };
    }
    return createVersionedEmployeeMapping(actor, body);
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/mappings",
    permission: "mappings:manage",
    bodySchema: z.object({
      mappingId: z.string().uuid(),
      validTo: z.string().datetime({ offset: true }).optional(),
      reason: z.string().max(300).optional(),
    }),
  },
  async ({ actor, body }) => {
    return closeEmployeeMapping(actor, body.mappingId, body.validTo, body.reason);
  },
);
