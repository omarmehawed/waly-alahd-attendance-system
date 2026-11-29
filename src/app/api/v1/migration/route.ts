import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  approveHistoricalSnapshotRecalculation,
  approveLegacyMigrationBatch,
  createAndPreviewLegacyMigrationBatch,
  CreateMigrationBatchSchema,
  executeLegacyMigrationBatch,
  exportMigrationVerificationReport,
  LEGACY_MIGRATION_STAGES,
  previewHistoricalSnapshotRecalculation,
  resolveMigrationConflict,
  rollbackLegacyMigrationBatch,
} from "@/modules/migration/legacy-migration.service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { buildScopeFilter } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/migration",
    permission: "migration:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
      batchId: z.string().uuid().optional(),
      employeeId: z.string().uuid().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const orgScope = buildScopeFilter(actor, "migration:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });

    if (query.batchId) {
      const batch = await prisma.legacyMigrationBatch.findFirst({
        where: {
          id: query.batchId,
          ...(actor.isSuperAdmin ? {} : orgScope),
        },
        include: {
          report: true,
          conflicts: { orderBy: { createdAt: "desc" }, take: 150 },
          snapshots: { orderBy: { businessDate: "desc" }, take: 150 },
        },
      });
      return { stages: LEGACY_MIGRATION_STAGES, batch };
    }

    const [batches, snapshots, conflicts] = await Promise.all([
      prisma.legacyMigrationBatch.findMany({
        where: {
          ...(actor.isSuperAdmin ? {} : orgScope),
          ...(query.organizationId
            ? { organizationId: query.organizationId }
            : {}),
        },
        include: { report: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.legacyAttendanceSnapshot.findMany({
        where: {
          ...(actor.isSuperAdmin ? {} : orgScope),
          ...(query.organizationId
            ? { organizationId: query.organizationId }
            : {}),
          ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        },
        orderBy: { businessDate: "desc" },
        take: 100,
      }),
      prisma.legacyMigrationConflict.findMany({
        where: {
          ...(actor.isSuperAdmin ? {} : orgScope),
          ...(query.organizationId
            ? { organizationId: query.organizationId }
            : {}),
          status: "OPEN",
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);

    return {
      stages: LEGACY_MIGRATION_STAGES,
      batches,
      snapshots,
      conflicts,
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/migration",
    permission: "migration:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("CREATE_PREVIEW"),
        data: CreateMigrationBatchSchema,
      }),
      z.object({
        op: z.literal("EXECUTE_BATCH"),
        batchId: z.string().uuid(),
        stopAfterStage: z.number().int().min(5).max(16).optional(),
        mappingOverrides: z.record(z.string(), z.unknown()).optional(),
      }),
      z.object({
        op: z.literal("APPROVE_BATCH"),
        batchId: z.string().uuid(),
        note: z.string().max(400).optional(),
      }),
      z.object({
        op: z.literal("ROLLBACK_BATCH"),
        batchId: z.string().uuid(),
        reason: z.string().min(3).max(400),
      }),
      z.object({
        op: z.literal("RESOLVE_CONFLICT"),
        conflictId: z.string().uuid(),
        status: z.enum(["RESOLVED", "ACCEPTED_AS_IS", "EXCLUDED"]),
        targetEmployeeId: z.string().uuid().optional(),
        note: z.string().max(400).optional(),
      }),
      z.object({
        op: z.literal("PREVIEW_SNAPSHOT_RECALC"),
        snapshotId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("APPROVE_SNAPSHOT_RECALC"),
        snapshotId: z.string().uuid(),
        reason: z.string().min(3).max(400),
      }),
      z.object({
        op: z.literal("EXPORT_REPORT"),
        batchId: z.string().uuid(),
        format: z.enum(["CSV", "XLSX", "PDF"]).default("XLSX"),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "CREATE_PREVIEW") {
      return createAndPreviewLegacyMigrationBatch(actor, body.data);
    }
    if (body.op === "EXECUTE_BATCH") {
      return executeLegacyMigrationBatch(actor, body);
    }
    if (body.op === "APPROVE_BATCH") {
      return approveLegacyMigrationBatch(actor, body);
    }
    if (body.op === "ROLLBACK_BATCH") {
      return rollbackLegacyMigrationBatch(actor, body);
    }
    if (body.op === "RESOLVE_CONFLICT") {
      return resolveMigrationConflict(actor, body);
    }
    if (body.op === "PREVIEW_SNAPSHOT_RECALC") {
      return previewHistoricalSnapshotRecalculation(actor, body.snapshotId);
    }
    if (body.op === "APPROVE_SNAPSHOT_RECALC") {
      return approveHistoricalSnapshotRecalculation(actor, body);
    }
    const artifact = await exportMigrationVerificationReport(actor, body);
    return new NextResponse(new Uint8Array(artifact.buffer), {
      status: 200,
      headers: {
        "Content-Type": artifact.contentType,
        "Content-Disposition": `attachment; filename="${artifact.fileName}"`,
      },
    });
  },
);
