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
    const [summary, notifications] = await Promise.all([
      getDashboardSummary(query.refresh === "true"),
      prisma.notification.findMany({
        where: { userId: actor.userId },
        orderBy: { lastOccurredAt: "desc" },
        take: 25,
      }),
    ]);
    return { summary, notifications };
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
