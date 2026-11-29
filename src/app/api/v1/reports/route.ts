import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  buildReportDataset,
  CUSTOM_REPORT_FIELD_CATALOG,
  renderReportArtifact,
  REPORT_CATALOG,
  RunReportRequestSchema,
} from "@/modules/reports/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission, buildScopeFilter } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/reports",
    permission: "reports:view",
  },
  async ({ actor }) => {
    const prisma = getPrisma();
    const orgScope = buildScopeFilter(actor, "reports:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });
    const [executions, templates, savedFilters] = await Promise.all([
      prisma.reportExecution.findMany({
        where: actor.isSuperAdmin ? {} : orgScope,
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.reportTemplate.findMany({
        where: actor.isSuperAdmin
          ? {}
          : { OR: [{ isSystem: true }, orgScope] },
        orderBy: { createdAt: "desc" },
      }),
      prisma.savedReportFilter.findMany({
        where: { userId: actor.userId },
        orderBy: { createdAt: "desc" },
      }),
    ]);
    return {
      catalog: REPORT_CATALOG,
      fieldCatalog: CUSTOM_REPORT_FIELD_CATALOG,
      executions,
      templates,
      savedFilters,
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/reports",
    permission: "reports:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({ op: z.literal("PREVIEW_DATA"), params: RunReportRequestSchema }),
      z.object({ op: z.literal("EXPORT"), params: RunReportRequestSchema }),
      z.object({
        op: z.literal("SAVE_TEMPLATE"),
        name: z.string().min(2).max(120),
        reportKey: z.string(),
        selectedFields: z.array(z.enum(CUSTOM_REPORT_FIELD_CATALOG)).min(1),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "PREVIEW_DATA") {
      return buildReportDataset(actor, body.params);
    }

    if (body.op === "SAVE_TEMPLATE") {
      assertPermission(actor, "reports:custom");
      const prisma = getPrisma();
      return prisma.reportTemplate.create({
        data: {
          reportKey: body.reportKey,
          name: body.name,
          definition: { selectedFields: body.selectedFields },
          createdBy: actor.userId,
        },
      });
    }

    assertPermission(actor, "reports:export", {
      branchId: body.params.branchId,
      departmentId: body.params.departmentId,
    });
    const artifact = await renderReportArtifact(actor, body.params);

    return new NextResponse(new Uint8Array(artifact.buffer), {
      status: 200,
      headers: {
        "Content-Type": artifact.contentType,
        "Content-Disposition": `attachment; filename="${artifact.fileName}"`,
        "X-Report-Data-State": artifact.dataState,
        "X-Report-Row-Count": String(artifact.rowCount),
      },
    });
  },
);
