import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  createHoliday,
  CreateHolidaySchema,
  createOrApproveEmployeeLeave,
  CreateEmployeeLeaveSchema,
} from "@/modules/leaves/service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/calendars",
    permission: "calendars:view",
  },
  async () => {
    const prisma = getPrisma();
    const [calendars, holidays, leaveTypes, leaves] = await Promise.all([
      prisma.workCalendar.findMany({ orderBy: { code: "asc" } }),
      prisma.holiday.findMany({ orderBy: { dateFrom: "desc" }, take: 100 }),
      prisma.leaveType.findMany({ orderBy: { code: "asc" } }),
      prisma.employeeLeave.findMany({ orderBy: { dateFrom: "desc" }, take: 100 }),
    ]);
    return { calendars, holidays, leaveTypes, leaves };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/calendars",
    permission: "calendars:manage",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("CREATE_HOLIDAY"), data: CreateHolidaySchema }),
      z.object({
        op: z.literal("CREATE_CALENDAR"),
        organizationId: z.string().uuid(),
        code: z.string().min(2),
        name: z.string().min(2),
        workingDays: z.array(z.number().int().min(0).max(6)),
      }),
      z.object({
        op: z.literal("CREATE_LEAVE_TYPE"),
        organizationId: z.string().uuid(),
        code: z.string().min(2),
        nameEn: z.string().min(2),
        nameAr: z.string().min(2),
        isPaid: z.boolean().default(true),
      }),
      z.object({
        op: z.literal("CREATE_LEAVE"),
        data: CreateEmployeeLeaveSchema,
      }),
      z.object({
        op: z.literal("DECIDE_LEAVE"),
        leaveId: z.string().uuid(),
        status: z.enum(["APPROVED", "REJECTED", "CANCELLED"]),
      }),
    ]),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    if (body.op === "CREATE_HOLIDAY") return createHoliday(actor, body.data);
    if (body.op === "CREATE_LEAVE") {
      return createOrApproveEmployeeLeave(actor, body.data);
    }
    if (body.op === "CREATE_CALENDAR") {
      return prisma.workCalendar.create({
        data: {
          organizationId: body.organizationId,
          code: body.code.toUpperCase(),
          name: body.name,
          workingDays: body.workingDays,
        },
      });
    }
    if (body.op === "CREATE_LEAVE_TYPE") {
      return prisma.leaveType.create({
        data: {
          organizationId: body.organizationId,
          code: body.code.toUpperCase(),
          nameEn: body.nameEn,
          nameAr: body.nameAr,
          isPaid: body.isPaid,
        },
      });
    }
    return prisma.employeeLeave.update({
      where: { id: body.leaveId },
      data: {
        status: body.status,
        decidedBy: actor.userId,
        decidedAt: new Date(),
      },
    });
  },
);
