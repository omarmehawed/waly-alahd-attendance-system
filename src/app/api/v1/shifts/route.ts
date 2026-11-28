import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  AssignRosterSchema,
  assignRosterShifts,
  publishOrUndoDraftRoster,
  saveShiftTemplate,
  SaveShiftTemplateSchema,
} from "@/modules/scheduling/service";
import { getPrisma } from "@/infrastructure/db/prisma";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/shifts",
    permission: "shifts:view",
    querySchema: z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const from = query.dateFrom
      ? new Date(`${query.dateFrom}T00:00:00.000Z`)
      : new Date(Date.now() - 7 * 86_400_000);
    const to = query.dateTo
      ? new Date(`${query.dateTo}T00:00:00.000Z`)
      : new Date(Date.now() + 14 * 86_400_000);

    const [templates, roster] = await Promise.all([
      prisma.shiftTemplate.findMany({
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
        orderBy: { code: "asc" },
      }),
      prisma.rosterAssignment.findMany({
        where: {
          businessDate: { gte: from, lte: to },
          status: { not: "CANCELLED" },
        },
        orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
        take: 1000,
      }),
    ]);

    return { templates, roster };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/shifts",
    permission: "shifts:manage",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("SAVE_TEMPLATE"), data: SaveShiftTemplateSchema }),
      z.object({ op: z.literal("ASSIGN_ROSTER"), data: AssignRosterSchema }),
      z.object({
        op: z.literal("BATCH_ACTION"),
        organizationId: z.string().uuid(),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        action: z.enum(["PUBLISH", "UNDO_DRAFTS", "COPY_PREVIOUS_WEEK"]),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "SAVE_TEMPLATE") return saveShiftTemplate(actor, body.data);
    if (body.op === "ASSIGN_ROSTER") return assignRosterShifts(actor, body.data);
    return publishOrUndoDraftRoster(actor, body);
  },
);
