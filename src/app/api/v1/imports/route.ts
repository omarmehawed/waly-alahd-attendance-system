import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  analyzeMultiDeviceImport,
  AnalyzeMultiDeviceImportSchema,
  confirmAndExecuteImportBatch,
  confirmMultiDeviceImport,
  ConfirmMultiDeviceImportSchema,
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
    const [batches, devices, templates, failedEvents, quarantinedCount, batchRows] =
      await Promise.all([
        prisma.importBatch.findMany({
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        prisma.device.findMany({
          where: { isActive: true },
          orderBy: { code: "asc" },
          select: {
            id: true,
            code: true,
            name: true,
            mode: true,
            serialNumber: true,
            location: true,
            timezone: true,
            importProfile: true,
          },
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
    return {
      batches,
      devices,
      templates,
      failedEvents,
      quarantinedCount,
      batchRows,
    };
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
        op: z.literal("ANALYZE_MULTI"),
        data: AnalyzeMultiDeviceImportSchema,
      }),
      z.object({
        op: z.literal("CONFIRM_MULTI"),
        data: ConfirmMultiDeviceImportSchema,
      }),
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
    if (body.op === "ANALYZE_MULTI") {
      return analyzeMultiDeviceImport(actor, body.data);
    }
    if (body.op === "CONFIRM") {
      assertPermission(actor, "imports:commit");
      return confirmAndExecuteImportBatch(actor, body.batchId);
    }
    if (body.op === "CONFIRM_MULTI") {
      assertPermission(actor, "imports:commit");
      return confirmMultiDeviceImport(actor, body.data);
    }
    assertPermission(actor, "imports:reverse");
    return reverseImportBatch(actor, body.batchId, body.reason);
  },
);
