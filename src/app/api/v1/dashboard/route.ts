import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { getDashboardSummary } from "@/modules/reports/dashboard.service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/dashboard",
    permission: "dashboard:view",
    querySchema: z.object({
      refresh: z.string().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const todayYmd = new Date().toISOString().slice(0, 10);
    const todayDateObj = new Date(`${todayYmd}T00:00:00.000Z`);
    const [summary, notifications, rawToday] = await Promise.all([
      getDashboardSummary(query.refresh === "true"),
      prisma.notification.findMany({
        where: { userId: actor.userId },
        orderBy: { lastOccurredAt: "desc" },
        take: 25,
      }),
      prisma.attendanceResult.findMany({
        where: { businessDate: todayDateObj },
        orderBy: { computedAt: "desc" },
        take: 50,
      }),
    ]);
    const empIds = [...new Set(rawToday.map((r) => r.employeeId))];
    const emps =
      empIds.length > 0
        ? await prisma.employee.findMany({
            where: { id: { in: empIds } },
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              fullNameAr: true,
            },
          })
        : [];
    const empMap = new Map(emps.map((e) => [e.id, e]));
    const currentAttendance = rawToday.map((r) => ({
      ...r,
      employee: empMap.get(r.employeeId) ?? {
        id: r.employeeId,
        employeeCode: "—",
        fullName: "—",
        fullNameAr: null,
      },
    }));
    return { summary, notifications, currentAttendance };
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/dashboard",
    permission: "dashboard:view",
    bodySchema: z.object({
      markAllNotificationsRead: z.boolean().default(true),
    }),
  },
  async ({ actor }) => {
    const prisma = getPrisma();
    await prisma.notification.updateMany({
      where: { userId: actor.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { ok: true };
  },
);
