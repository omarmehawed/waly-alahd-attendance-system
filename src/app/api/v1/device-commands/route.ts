import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { queueDeviceCommand } from "@/modules/devices/service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/device-commands",
    permission: "devices:view",
    querySchema: z.object({
      deviceId: z.string().uuid().optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const rows = await prisma.deviceCommand.findMany({
      where: query.deviceId ? { deviceId: query.deviceId } : {},
      include: { events: { orderBy: { createdAt: "asc" } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { rows };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/device-commands",
    permission: "devices:command",
    bodySchema: z.object({
      deviceId: z.string().uuid(),
      command: z.string().min(2),
      payload: z.record(z.string(), z.unknown()).optional(),
      confirmedDestructive: z.boolean().optional(),
      reason: z.string().max(300).optional(),
    }),
  },
  async ({ actor, body }) => {
    return queueDeviceCommand(actor, body);
  },
);
