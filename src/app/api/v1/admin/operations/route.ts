import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { assertPermission } from "@/security/rbac";
import {
  getAuditAndConfigHistory,
  listBackgroundQueuesAndJobs,
  redriveDeadLetterJob,
  updateScheduledJobConfig,
  verifyAuditLogHashChain,
} from "@/modules/administration/users.service";
import {
  createDatabaseBackup,
  listBackups,
  listRetentionPolicies,
  runAuthorizedRetentionPolicies,
  updateRetentionPolicy,
  verifyOrRestoreDatabaseBackup,
} from "@/modules/administration/retention.service";

const OperationsQuerySchema = z.object({
  view: z
    .enum(["audit", "jobs", "backups"])
    .default("audit"),
  entityType: z.string().optional(),
  action: z.string().optional(),
  actorId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/admin/operations",
    querySchema: OperationsQuerySchema,
  },
  async ({ actor, query }) => {
    if (query.view === "audit") {
      assertPermission(actor, "audit:view");
      const [history, chainVerification] = await Promise.all([
        getAuditAndConfigHistory(query),
        verifyAuditLogHashChain(250),
      ]);
      return { ...history, chainVerification };
    }
    if (query.view === "jobs") {
      assertPermission(actor, "jobs:manage");
      return listBackgroundQueuesAndJobs();
    }
    assertPermission(actor, "backups:manage");
    const [backups, retentionPolicies] = await Promise.all([
      listBackups(),
      listRetentionPolicies(),
    ]);
    return { backups, retentionPolicies };
  },
);

const OperationsPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("verify_audit_chain"),
    limit: z.number().int().min(1).max(5000).optional(),
  }),
  z.object({
    action: z.literal("redrive_dlq"),
    jobId: z.string().min(1),
    targetQueue: z.string().min(1),
  }),
  z.object({
    action: z.literal("update_scheduled_job"),
    id: z.string().uuid(),
    enabled: z.boolean(),
    cron: z.string().optional(),
  }),
  z.object({
    action: z.literal("create_backup"),
    kind: z.enum(["FULL", "SCHEMA", "DATA"]).optional(),
    encrypt: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("verify_or_restore_backup"),
    backupId: z.string().uuid(),
    mode: z.enum(["VERIFY_ONLY", "RESTORE"]),
    targetDatabaseUrl: z.string().optional(),
    confirmPhrase: z.string().optional(),
  }),
  z.object({
    action: z.literal("update_retention"),
    dataset: z.string().min(1),
    retainDays: z.number().int().min(1).max(36500),
    enabled: z.boolean(),
    requiresApproval: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("run_retention"),
    onlyDataset: z.string().optional(),
  }),
]);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/admin/operations",
    bodySchema: OperationsPostSchema,
  },
  async ({ actor, body }) => {
    switch (body.action) {
      case "verify_audit_chain":
        assertPermission(actor, "audit:view");
        return verifyAuditLogHashChain(body.limit ?? 500);
      case "redrive_dlq":
        assertPermission(actor, "jobs:manage");
        return redriveDeadLetterJob(actor, body);
      case "update_scheduled_job":
        assertPermission(actor, "jobs:manage");
        return updateScheduledJobConfig(actor, body);
      case "create_backup":
        assertPermission(actor, "backups:manage");
        return createDatabaseBackup(actor, body);
      case "verify_or_restore_backup":
        assertPermission(actor, "backups:manage");
        return verifyOrRestoreDatabaseBackup(actor, body);
      case "update_retention":
        assertPermission(actor, "backups:manage");
        return updateRetentionPolicy(actor, body);
      case "run_retention":
        assertPermission(actor, "backups:manage");
        return runAuthorizedRetentionPolicies({
          actorId: actor.userId,
          onlyDataset: body.onlyDataset,
        });
    }
  },
);
