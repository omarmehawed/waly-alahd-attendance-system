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
  },
  async () => {
    const prisma = getPrisma();
    const [batches, templates, failedEvents, quarantinedCount] =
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
      ]);
    return { batches, templates, failedEvents, quarantinedCount };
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
