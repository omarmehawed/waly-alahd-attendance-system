import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { syncBulkHrEmployees } from "@/modules/integrations/hr-sync.service";
import {
  createOrRotateApiCredential,
  dispatchPendingOutboxMessages,
  prepareAndQueuePayrollExport,
} from "@/modules/integrations/outbox.service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/integrations",
    permission: "integrations:view",
  },
  async () => {
    const prisma = getPrisma();
    const [
      webhooks,
      outbox,
      payrollBatches,
      credentials,
      fieldMappings,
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
        include: { items: { take: 20 } },
        orderBy: { createdAt: "desc" },
        take: 25,
      }),
      prisma.apiCredential.findMany({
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
    ]);

    return { webhooks, outbox, payrollBatches, credentials, fieldMappings };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/integrations",
    permission: "integrations:view",
    bodySchema: z.discriminatedUnion("op", [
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
    if (body.op === "BULK_SYNC_FIXTURE") {
      assertPermission(actor, "integrations:manage", {
        organizationId: body.organizationId,
      });
      return syncBulkHrEmployees(body);
    }
    if (body.op === "EXPORT_PAYROLL_PERIOD") {
      return prepareAndQueuePayrollExport(actor, body.periodId);
    }
    if (body.op === "DISPATCH_OUTBOX") {
      assertPermission(actor, "integrations:manage");
      return dispatchPendingOutboxMessages();
    }
    assertPermission(actor, "integrations:manage");
    return createOrRotateApiCredential(actor, body);
  },
);
