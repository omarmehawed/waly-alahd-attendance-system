import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  createImportDraft,
  CreateImportDraftSchema,
} from "@/modules/source-manager/import-draft.service";
import {
  analyzeMultiDeviceImport,
  AnalyzeMultiDeviceImportSchema,
  confirmAndExecuteImportBatch,
  confirmMultiDeviceImport,
  ConfirmMultiDeviceImportSchema,
  createAndPreviewImportBatch,
  listImportHistoryPaginated,
  previewImportOperationImpact,
  PreviewImportSchema,
  reapplyImportBatch,
  reapplyImportSession,
  reverseImportBatch,
  revertImportSession,
} from "@/modules/source-manager/manual-import.service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/imports",
    permission: "sources:view",
    querySchema: z.object({
      batchId: z.string().uuid().optional(),
      page: z.coerce.number().int().min(1).optional(),
      pageSize: z.coerce.number().int().min(1).max(100).optional(),
      search: z.string().optional(),
      deviceId: z.string().uuid().optional(),
      status: z.string().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    }),
  },
  async ({ query }) => {
    const prisma = getPrisma();
    const [
      history,
      devices,
      allDevices,
      templates,
      failedEvents,
      quarantinedCount,
      activeDrafts,
      batchRows,
    ] = await Promise.all([
      listImportHistoryPaginated({
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
        search: query.search,
        deviceId: query.deviceId,
        status: query.status,
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
      }),
      // Only active, authorized, manual-import-enabled devices appear as upload cards (§02)
      prisma.device.findMany({
        where: { isActive: true, status: "ACTIVE", manualImportEnabled: true },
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
          manualImportEnabled: true,
          isActive: true,
          status: true,
        },
      }),
      prisma.device.findMany({
        orderBy: { code: "asc" },
        select: {
          id: true,
          code: true,
          name: true,
          mode: true,
          serialNumber: true,
          manualImportEnabled: true,
          isActive: true,
          status: true,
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
      prisma.importDraft.findMany({
        where: { status: { in: ["DRAFT", "REVIEWING", "COMMITTING"] } },
        orderBy: { updatedAt: "desc" },
        take: 20,
        select: {
          id: true,
          title: true,
          status: true,
          activeEmployeeId: true,
          createdAt: true,
          updatedAt: true,
          excludedRowIdentities: true,
          employeeDecisions: true,
        },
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
      batches: history.items,
      history,
      devices,
      allDevices,
      templates,
      failedEvents,
      quarantinedCount,
      activeDrafts,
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
        op: z.literal("CREATE_DRAFT"),
        data: CreateImportDraftSchema,
      }),
      z.object({
        op: z.literal("PREVIEW_IMPACT"),
        batchId: z.string().uuid().optional(),
        sessionId: z.string().uuid().optional(),
        operation: z.enum(["REVERT", "REAPPLY"]),
      }),
      z.object({
        op: z.literal("REVERSE"),
        batchId: z.string().uuid(),
        reason: z.string().min(3).max(300),
      }),
      z.object({
        op: z.literal("REVERT_SESSION"),
        sessionId: z.string().uuid(),
        reason: z.string().min(3).max(300),
      }),
      z.object({
        op: z.literal("REAPPLY"),
        batchId: z.string().uuid(),
        reason: z.string().min(3).max(300),
      }),
      z.object({
        op: z.literal("REAPPLY_SESSION"),
        sessionId: z.string().uuid(),
        reason: z.string().min(3).max(300),
      }),
      z.object({
        op: z.literal("TOGGLE_DEVICE_IMPORT"),
        deviceId: z.string().uuid(),
        manualImportEnabled: z.boolean().optional(),
        archive: z.boolean().optional(),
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
    if (body.op === "CREATE_DRAFT") {
      return createImportDraft(actor, body.data);
    }
    if (body.op === "PREVIEW_IMPACT") {
      return previewImportOperationImpact(actor, {
        batchId: body.batchId,
        sessionId: body.sessionId,
        operation: body.operation,
      });
    }
    if (body.op === "CONFIRM") {
      assertPermission(actor, "imports:commit");
      return confirmAndExecuteImportBatch(actor, body.batchId);
    }
    if (body.op === "CONFIRM_MULTI") {
      assertPermission(actor, "imports:commit");
      return confirmMultiDeviceImport(actor, body.data);
    }
    if (body.op === "REVERSE") {
      assertPermission(actor, "imports:reverse");
      return reverseImportBatch(actor, body.batchId, body.reason);
    }
    if (body.op === "REVERT_SESSION") {
      assertPermission(actor, "imports:reverse");
      return revertImportSession(actor, body.sessionId, body.reason);
    }
    if (body.op === "REAPPLY") {
      assertPermission(actor, "imports:commit");
      assertPermission(actor, "imports:reverse");
      return reapplyImportBatch(actor, body.batchId, body.reason);
    }
    if (body.op === "REAPPLY_SESSION") {
      assertPermission(actor, "imports:commit");
      assertPermission(actor, "imports:reverse");
      return reapplyImportSession(actor, body.sessionId, body.reason);
    }
    // TOGGLE_DEVICE_IMPORT — safely deactivate/archive unused devices without deleting history (§02)
    assertPermission(actor, "devices:manage");
    const prisma = getPrisma();
    return prisma.device.update({
      where: { id: body.deviceId },
      data: {
        ...(body.manualImportEnabled !== undefined
          ? { manualImportEnabled: body.manualImportEnabled }
          : {}),
        ...(body.archive !== undefined
          ? {
              isActive: !body.archive,
              status: body.archive ? "ARCHIVED" : "ACTIVE",
              manualImportEnabled: body.archive ? false : true,
            }
          : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        status: true,
        manualImportEnabled: true,
      },
    });
  },
);
