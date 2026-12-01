import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  commitImportDraft,
  getImportDraftEmployeePreview,
  getImportDraftFinalSummary,
  getImportDraftSummary,
  updateImportDraftAction,
  UpdateImportDraftActionSchema,
} from "@/modules/source-manager/import-draft.service";
import { assertPermission } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/imports/drafts/[draftId]",
    permission: "imports:preview",
    querySchema: z.object({
      employeeId: z.string().uuid().optional(),
      finalSummary: z.enum(["true", "false"]).optional(),
      page: z.coerce.number().int().min(1).optional(),
      pageSize: z.coerce.number().int().min(1).max(100).optional(),
      search: z.string().optional(),
      departmentId: z.string().optional(),
      reviewStatus: z.string().optional(),
    }),
  },
  async ({ actor, params, query }) => {
    const draftId = params.draftId!;
    if (query.employeeId) {
      return getImportDraftEmployeePreview(actor, draftId, query.employeeId);
    }
    if (query.finalSummary === "true") {
      return getImportDraftFinalSummary(actor, draftId);
    }
    return getImportDraftSummary(actor, draftId, {
      page: query.page,
      pageSize: query.pageSize,
      search: query.search,
      departmentId: query.departmentId,
      reviewStatus: query.reviewStatus,
    });
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/imports/drafts/[draftId]",
    permission: "imports:preview",
    bodySchema: UpdateImportDraftActionSchema,
  },
  async ({ actor, params, body }) => {
    return updateImportDraftAction(actor, params.draftId!, body);
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/imports/drafts/[draftId]",
    permission: "imports:commit",
    bodySchema: z.object({
      op: z.literal("COMMIT"),
    }),
  },
  async ({ actor, params }) => {
    assertPermission(actor, "imports:commit");
    return commitImportDraft(actor, params.draftId!);
  },
);
