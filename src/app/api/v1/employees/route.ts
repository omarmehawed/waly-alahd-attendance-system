import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  createStandaloneEmployee,
  CreateStandaloneEmployeeSchema,
  listEmployeesPaginated,
} from "@/modules/employees/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees",
    permission: "employees:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
      branchId: z.string().uuid().optional(),
      departmentId: z.string().uuid().optional(),
      rosterGroupId: z.string().uuid().optional(),
      employmentCategoryId: z.string().uuid().optional(),
      workMode: z.enum(["SCHEDULED_ROSTER", "FLEXIBLE", "OPEN"]).optional(),
      statusFilter: z.enum(["all", "active", "inactive"]).optional(),
      search: z.string().optional(),
      cursor: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    }),
  },
  async ({ actor, query }) => {
    return listEmployeesPaginated(actor, query);
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/employees",
    permission: "employees:manage",
    bodySchema: CreateStandaloneEmployeeSchema,
    resolveScope: ({ body }) => ({
      organizationId: body.organizationId,
      branchId: body.branchId ?? undefined,
      departmentId: body.departmentId ?? undefined,
    }),
  },
  async ({ actor, body }) => {
    return createStandaloneEmployee(actor, body);
  },
);
