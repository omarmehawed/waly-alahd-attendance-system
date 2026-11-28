import { apiHandler, AppError } from "@/shared/api/kit";
import {
  updateEmployee,
  UpdateEmployeeSchema,
} from "@/modules/employees/service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees/[id]",
    permission: "employees:view",
  },
  async ({ params }) => {
    const prisma = getPrisma();
    const id = params.id!;
    const emp = await prisma.employee.findUnique({
      where: { id },
      include: {
        deviceMappings: { orderBy: { validFrom: "desc" } },
        statusHistory: { orderBy: { effectiveAt: "desc" }, take: 30 },
        groups: { include: { group: true } },
      },
    });
    if (!emp) throw new AppError("NOT_FOUND", "Employee not found", 404);
    return emp;
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/employees/[id]",
    permission: "employees:manage",
    bodySchema: UpdateEmployeeSchema,
  },
  async ({ actor, params, body }) => {
    return updateEmployee(actor, params.id!, body);
  },
);
