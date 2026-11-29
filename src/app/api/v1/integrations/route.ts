import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  executeInitialOrControlledHrSync,
  getHospitalHrIntegrationOverview,
  InitialHrSyncSchema,
  reconcileHrDirectoryOnDemand,
  ResolveHrConflictSchema,
  resolveHrSyncConflict,
  retryFailedHrWebhook,
  SaveHrConnectionSchema,
  saveHospitalHrConnection,
  syncBulkHrEmployees,
  testHospitalHrConnection,
} from "@/modules/integrations/hr-sync.service";
import {
  createOrRotateApiCredential,
  dispatchPendingOutboxMessages,
  prepareAndQueuePayrollExport,
} from "@/modules/integrations/outbox.service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission, buildScopeFilter } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/integrations",
    permission: "integrations:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const orgScope = buildScopeFilter(actor, "integrations:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });

    const targetOrg = query.organizationId
      ? await prisma.organization.findFirst({
          where: {
            id: query.organizationId,
            ...(actor.isSuperAdmin
              ? {}
              : buildScopeFilter(actor, "integrations:view", {
                  orgField: "id",
                  branchField: null,
                  departmentField: null,
                })),
          },
          select: { id: true },
        })
      : await prisma.organization.findFirst({
          where: actor.isSuperAdmin
            ? {}
            : buildScopeFilter(actor, "integrations:view", {
                orgField: "id",
                branchField: null,
                departmentField: null,
              }),
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });

    const [
      webhooks,
      outbox,
      payrollBatches,
      credentials,
      fieldMappings,
      hrOverview,
    ] = await Promise.all([
      prisma.webhookInbox.findMany({
        orderBy: { receivedAt: "desc" },
        take: 50,
      }),
      prisma.integrationOutbox.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.payrollExportBatch.findMany({
        where: orgScope,
        include: { items: { take: 20 } },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.apiCredential.findMany({
        where: actor.isSuperAdmin ? {} : orgScope,
        select: {
          id: true,
          name: true,
          kind: true,
          keyPrefix: true,
          scopes: true,
          status: true,
          lastUsedAt: true,
          createdAt: true,
          revokedAt: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.hrFieldMapping.findMany({ orderBy: { externalField: "asc" } }),
      targetOrg
        ? getHospitalHrIntegrationOverview(targetOrg.id)
        : Promise.resolve(null),
    ]);

    return {
      webhooks,
      outbox,
      payrollBatches,
      credentials,
      fieldMappings,
      hrOverview,
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/integrations",
    permission: "integrations:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("SAVE_HR_CONNECTION"),
        data: SaveHrConnectionSchema,
      }),
      z.object({
        op: z.literal("TEST_HR_CONNECTION"),
        organizationId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("RUN_INITIAL_HR_SYNC"),
        data: InitialHrSyncSchema,
      }),
      z.object({
        op: z.literal("RECONCILE_HR"),
        organizationId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("RETRY_FAILED_WEBHOOK"),
        inboxId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("RESOLVE_HR_CONFLICT"),
        data: ResolveHrConflictSchema,
      }),
      z.object({
        op: z.literal("BULK_SYNC_FIXTURE"),
        organizationId: z.string().uuid(),
        employees: z.array(z.record(z.string(), z.unknown())).min(1).max(2000),
      }),
      z.object({
        op: z.literal("EXPORT_PAYROLL_PERIOD"),
        periodId: z.string().uuid(),
      }),
      z.object({
        op: z.literal("DISPATCH_OUTBOX"),
      }),
      z.object({
        op: z.literal("CREATE_CREDENTIAL"),
        organizationId: z.string().uuid().optional(),
        name: z.string().min(2).max(120),
        kind: z.enum(["HOSPITAL_HR", "PAYROLL", "LOCAL_AGENT", "GENERIC"]),
        scopes: z.array(z.string()).default([]),
        rotateCredentialId: z.string().uuid().optional(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if (body.op === "SAVE_HR_CONNECTION") {
      return saveHospitalHrConnection(actor, body.data);
    }
    if (body.op === "TEST_HR_CONNECTION") {
      return testHospitalHrConnection(actor, body.organizationId);
    }
    if (body.op === "RUN_INITIAL_HR_SYNC") {
      return executeInitialOrControlledHrSync(actor, body.data);
    }
    if (body.op === "RECONCILE_HR") {
      return reconcileHrDirectoryOnDemand(actor, body.organizationId);
    }
    if (body.op === "RETRY_FAILED_WEBHOOK") {
      return retryFailedHrWebhook(actor, body.inboxId);
    }
    if (body.op === "RESOLVE_HR_CONFLICT") {
      return resolveHrSyncConflict(actor, body.data);
    }
    if (body.op === "BULK_SYNC_FIXTURE") {
      assertPermission(actor, "integrations:manage", {
        organizationId: body.organizationId,
      });
      return syncBulkHrEmployees(body);
    }
    if (body.op === "EXPORT_PAYROLL_PERIOD") {
      const prisma = getPrisma();
      const period = await prisma.attendancePeriod.findUnique({
        where: { id: body.periodId },
        select: { organizationId: true, branchId: true },
      });
      if (period) {
        assertPermission(actor, "payroll:export", {
          organizationId: period.organizationId,
          branchId: period.branchId,
        });
      }
      return prepareAndQueuePayrollExport(actor, body.periodId);
    }
    if (body.op === "DISPATCH_OUTBOX") {
      assertPermission(actor, "integrations:manage");
      return dispatchPendingOutboxMessages();
    }
    assertPermission(actor, "integrations:manage", {
      organizationId: body.organizationId,
    });
    return createOrRotateApiCredential(actor, body);
  },
);
