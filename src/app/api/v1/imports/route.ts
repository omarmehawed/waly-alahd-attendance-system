import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  confirmAndExecuteImportBatch,
  createAndPreviewImportBatch,
  PreviewImportSchema,
  reverseImportBatch,
} from "@/modules/source-manager/manual-import.service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/imports",
    permission: "sources:view",
    querySchema: z.object({
      batchId: z.string().uuid().optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const [batches, templates, failedEvents, quarantinedCount, batchRows] =
      await Promise.all([
        prisma.importBatch.findMany({
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.importTemplate.findMany({ orderBy: { name: "asc" } }),
        prisma.failedEvent.findMany({
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.rawPunchEvent.count({
          where: { processingStatus: "QUARANTINED" },
        }),
        query.batchId
          ? prisma.importBatchRow.findMany({
              where: { batchId: query.batchId },
              orderBy: { rowNumber: "asc" },
              take: 250,
            })
          : Promise.resolve([]),
      ]);
    return { batches, templates, failedEvents, quarantinedCount, batchRows };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/imports",
    permission: "imports:preview",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("PREVIEW"), data: PreviewImportSchema }),
      z.object({ op: z.literal("CONFIRM"), batchId: z.string().uuid() }),
      z.object({
        op: z.literal("REVERSE"),
        batchId: z.string().uuid(),
        reason: z.string().min(3).max(300),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "PREVIEW") {
      return createAndPreviewImportBatch(actor, body.data);
    }
    if (body.op === "CONFIRM") {
      assertPermission(actor, "imports:commit");
      return confirmAndExecuteImportBatch(actor, body.batchId);
    }
    assertPermission(actor, "imports:reverse");
    return reverseImportBatch(actor, body.batchId, body.reason);
  },
);
