import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  AssignRosterSchema,
  assignRosterShifts,
  BulkRosterOperationSchema,
  duplicateShiftTemplate,
  executeBulkRosterOperation,
  executeRosterCellEditorAction,
  exportRosterArtifact,
  getSplitScreenRosterWorkspace,
  publishOrUndoDraftRoster,
  PublishScheduleSchema,
  publishScheduleWithRecalculation,
  RosterCellEditorSchema,
  saveRosterGroup,
  SaveRosterGroupSchema,
  saveShiftTemplate,
  SaveShiftTemplateSchema,
  setShiftTemplateLifecycle,
} from "@/modules/scheduling/service";
import { addDaysYmd } from "@/shared/time/timezone";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/shifts",
    permission: "shifts:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      branchId: z.string().uuid().optional(),
      departmentId: z.string().uuid().optional(),
      rosterGroupId: z.string().uuid().optional(),
      employmentCategoryId: z.string().uuid().optional(),
      search: z.string().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(5).max(100).default(50),
      flexPage: z.coerce.number().int().min(1).default(1),
      flexPageSize: z.coerce.number().int().min(5).max(100).default(25),
    }),
  },
  async ({ actor, query }) => {
    const todayYmd = new Date().toISOString().slice(0, 10);
    const dateFrom = query.dateFrom ?? todayYmd;
    const dateTo = query.dateTo ?? addDaysYmd(dateFrom, 6);

    return getSplitScreenRosterWorkspace(actor, {
      ...query,
      dateFrom,
      dateTo,
    });
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/shifts",
    permission: "shifts:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("SAVE_TEMPLATE"),
        data: SaveShiftTemplateSchema,
      }),
      z.object({
        op: z.literal("DUPLICATE_TEMPLATE"),
        templateId: z.string().uuid(),
        newCode: z.string().min(1).max(40),
        newName: z.string().min(2).max(120),
        newNameAr: z.string().max(120).nullable().optional(),
      }),
      z.object({
        op: z.literal("SET_TEMPLATE_STATUS"),
        templateId: z.string().uuid(),
        status: z.enum(["ACTIVE", "ARCHIVED"]),
      }),
      z.object({
        op: z.literal("SAVE_ROSTER_GROUP"),
        data: SaveRosterGroupSchema,
      }),
      z.object({
        op: z.literal("ASSIGN_ROSTER"),
        data: AssignRosterSchema,
      }),
      z.object({
        op: z.literal("CELL_ACTION"),
        data: RosterCellEditorSchema,
      }),
      z.object({
        op: z.literal("BULK_OPERATION"),
        data: BulkRosterOperationSchema,
      }),
      z.object({
        op: z.literal("PUBLISH_SCHEDULE"),
        data: PublishScheduleSchema,
      }),
      z.object({
        op: z.literal("BATCH_ACTION"),
        organizationId: z.string().uuid(),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        action: z.enum(["PUBLISH", "UNDO_DRAFTS", "COPY_PREVIOUS_WEEK"]),
      }),
      z.object({
        op: z.literal("EXPORT_ROSTER"),
        organizationId: z.string().uuid(),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        format: z.enum(["CSV", "XLSX"]).default("XLSX"),
        departmentId: z.string().uuid().optional(),
        branchId: z.string().uuid().optional(),
        rosterGroupId: z.string().uuid().optional(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "SAVE_TEMPLATE") return saveShiftTemplate(actor, body.data);
    if (body.op === "DUPLICATE_TEMPLATE") {
      return duplicateShiftTemplate(actor, body);
    }
    if (body.op === "SET_TEMPLATE_STATUS") {
      return setShiftTemplateLifecycle(actor, body);
    }
    if (body.op === "SAVE_ROSTER_GROUP") {
      return saveRosterGroup(actor, body.data);
    }
    if (body.op === "ASSIGN_ROSTER") {
      return assignRosterShifts(actor, body.data);
    }
    if (body.op === "CELL_ACTION") {
      return executeRosterCellEditorAction(actor, body.data);
    }
    if (body.op === "BULK_OPERATION") {
      return executeBulkRosterOperation(actor, body.data);
    }
    if (body.op === "PUBLISH_SCHEDULE") {
      return publishScheduleWithRecalculation(actor, body.data);
    }
    if (body.op === "EXPORT_ROSTER") {
      const artifact = await exportRosterArtifact(actor, body);
      return new NextResponse(new Uint8Array(artifact.buffer), {
        status: 200,
        headers: {
          "Content-Type": artifact.contentType,
          "Content-Disposition": `attachment; filename="${artifact.fileName}"`,
        },
      });
    }
    return publishOrUndoDraftRoster(actor, body);
  },
);
