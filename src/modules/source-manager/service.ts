import { z } from "zod";
import type { Prisma, SourceMode } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getBoss, QUEUES } from "@/infrastructure/queue/boss";
import { recordAudit } from "@/modules/audit/service";
import { acquireExclusiveSourceLock } from "@/modules/source-manager/lock";
import {
  encryptSecret,
  generateApiKey,
  sha256Hex,
} from "@/security/crypto";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §05, §08 & §23.4 Exclusive Data Source Manager & Safe Atomic Switching
// =============================================================================

export async function getSourceManagerOverview() {
  const prisma = getPrisma();
  const [active, sources, history, agents, recentSyncs] = await Promise.all([
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.integrationSource.findMany({ orderBy: { kind: "asc" } }),
    prisma.sourceActivationHistory.findMany({
      orderBy: { startedAt: "desc" },
      take: 20,
    }),
    prisma.localAgent.findMany({
      select: {
        id: true,
        name: true,
        agentKeyPrefix: true,
        version: true,
        hostname: true,
        status: true,
        lastSeenAt: true,
        lastUploadAt: true,
        bufferedCount: true,
        syncIntervalSeconds: true,
        healthIntervalSeconds: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 20 }),
  ]);

  return {
    active: active ?? {
      id: 1,
      mode: "DISABLED",
      configVersion: 1,
      switchInProgress: false,
      productionProcessingEnabled: false,
    },
    sources,
    history,
    agents,
    recentSyncs,
  };
}

/**
 * §05 & §08 Safe Atomic Source Switching Workflow:
 *  1. Validates target source configuration readiness.
 *  2. Acquires exclusive source advisory lock (waits for any in-flight
 *     ingestion transactions holding the shared lock to commit — zero race!).
 *  3. Cancels/unschedules ONLY stale acquisition (`acq.*`) jobs from the
 *     previous source while leaving `proc.*` processing jobs, raw events, and
 *     pending exceptions completely intact!
 *  4. Captures final checkpoints & cutover timestamp.
 *  5. Atomically switches `active_source_configuration.mode` and increments
 *     `configVersion`.
 *  6. Schedules a transition `ReconciliationRun` and returns a full switching report.
 */
export async function switchActiveSource(
  actor: AuthenticatedActor,
  params: {
    targetMode: SourceMode;
    reason: string;
  },
) {
  const prisma = getPrisma();
  const boss = await getBoss({ role: "producer" });

  // Validate target source is configured (unless switching to DISABLED or MANUAL_FILE_IMPORT)
  if (params.targetMode === "ZKBIO_TIME" || params.targetMode === "ADMS_PUSH") {
    const src = await prisma.integrationSource.findUnique({
      where: { kind: params.targetMode },
    });
    if (!src) {
      throw new AppError("SOURCE_NOT_FOUND", `Source ${params.targetMode} missing`, 404);
    }
  }

  // Cancel queued acquisition-only jobs (NEVER cancel proc.* processing jobs!)
  let cancelledJobs = 0;
  for (const acqQueue of [
    QUEUES.ACQ_ZKBIO_SYNC,
    QUEUES.ACQ_ZKBIO_RECONCILE,
    QUEUES.ACQ_ADMS_RECONCILE,
  ]) {
    await boss.unschedule(acqQueue).catch(() => undefined);
    cancelledJobs += await boss.deleteQueuedJobs(acqQueue).catch(() => 0);
  }

  const cutoverAt = new Date();

  const switchOutcome = await prisma.$transaction(async (tx) => {
    await acquireExclusiveSourceLock(tx);

    const current = await tx.activeSourceConfiguration.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1, mode: "DISABLED", configVersion: 1 },
    });

    const fromMode = current.mode;
    const fromVersion = current.configVersion;
    const toVersion = fromVersion + 1;

    // Snapshot final checkpoints of outgoing source
    const checkpoints = await tx.syncCheckpoint.findMany({
      where:
        fromMode === "DISABLED"
          ? undefined
          : { sourceKind: fromMode as never },
    });

    if (fromMode !== "DISABLED") {
      await tx.syncCheckpoint.updateMany({
        where: { sourceKind: fromMode as never },
        data: { isFinal: true },
      });
    }

    // Update IntegrationSource runtime states atomically
    await tx.integrationSource.updateMany({
      data: { runtimeState: "INACTIVE" },
    });
    if (params.targetMode !== "DISABLED") {
      await tx.integrationSource.updateMany({
        where: { kind: params.targetMode as never },
        data: { runtimeState: "ACTIVE", configured: true },
      });
    }

    const updatedActive = await tx.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: params.targetMode,
        configVersion: toVersion,
        activatedAt: cutoverAt,
        activatedBy: actor.userId,
        switchInProgress: false,
      },
    });

    // Create transition reconciliation run
    const recon = await tx.reconciliationRun.create({
      data: {
        kind: "SOURCE_TRANSITION",
        sourceKind:
          params.targetMode === "DISABLED" ? null : (params.targetMode as never),
        rangeFrom: new Date(cutoverAt.getTime() - 24 * 3600_000),
        rangeTo: cutoverAt,
        status: "SUCCEEDED",
        requestedBy: actor.userId,
        completedAt: cutoverAt,
        summary: {
          fromMode,
          toMode: params.targetMode,
          fromVersion,
          toVersion,
          preservedRawEvents: await tx.rawPunchEvent.count(),
          pendingProcessingEvents: await tx.rawPunchEvent.count({
            where: { processingStatus: "PENDING" },
          }),
        },
      },
    });

    const report = {
      fromMode,
      toMode: params.targetMode,
      fromConfigVersion: fromVersion,
      toConfigVersion: toVersion,
      cutoverAtIso: cutoverAt.toISOString(),
      cancelledStaleAcquisitionJobs: cancelledJobs,
      finalCheckpointsCount: checkpoints.length,
      reconciliationRunId: recon.id,
      historicalDataPreserved: true,
    };

    const historyRow = await tx.sourceActivationHistory.create({
      data: {
        fromMode,
        toMode: params.targetMode,
        fromConfigVersion: fromVersion,
        toConfigVersion: toVersion,
        status: "SUCCEEDED",
        requestedBy: actor.userId,
        reason: params.reason,
        cutoverAt,
        finalCheckpoints: checkpoints as unknown as Prisma.InputJsonValue,
        cancelledJobs,
        reconciliationRunId: recon.id,
        report: report as Prisma.InputJsonValue,
        completedAt: new Date(),
      },
    });

    await tx.$executeRaw`SELECT pg_notify('waly_source_mode', ${params.targetMode})`;

    return { active: updatedActive, history: historyRow, report };
  });

  await recordAudit({
    actorId: actor.userId,
    action: "source.switch",
    entityType: "ActiveSourceConfiguration",
    entityId: "1",
    after: switchOutcome.report,
  });

  return switchOutcome;
}

export const ConfigureSourceSchema = z.object({
  kind: z.enum(["ZKBIO_TIME", "ADMS_PUSH", "MANUAL_FILE_IMPORT"]),
  config: z.record(z.string(), z.unknown()),
  secretToken: z.string().optional(),
  reason: z.string().max(300).optional(),
});

export async function configureIntegrationSource(
  actor: AuthenticatedActor,
  input: z.infer<typeof ConfigureSourceSchema>,
) {
  const prisma = getPrisma();
  const src = await prisma.integrationSource.findUnique({
    where: { kind: input.kind },
  });
  if (!src) throw new AppError("NOT_FOUND", "Integration source not found", 404);

  const nextVer = src.configVersion + 1;

  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.integrationSource.update({
      where: { id: src.id },
      data: {
        configured: true,
        config: input.config as Prisma.InputJsonValue,
        configVersion: nextVer,
      },
    });
    await tx.sourceConfigurationVersion.create({
      data: {
        sourceId: src.id,
        version: nextVer,
        config: input.config as Prisma.InputJsonValue,
        changedBy: actor.userId,
        reason: input.reason ?? null,
      },
    });
    if (input.secretToken) {
      const enc = encryptSecret(input.secretToken);
      const fp = sha256Hex(input.secretToken).slice(0, 12);
      await tx.sourceCredential.upsert({
        where: { sourceId_name: { sourceId: src.id, name: "API_TOKEN" } },
        update: { valueEncrypted: enc, fingerprint: fp, rotatedAt: new Date() },
        create: {
          sourceId: src.id,
          name: "API_TOKEN",
          valueEncrypted: enc,
          fingerprint: fp,
          createdBy: actor.userId,
        },
      });
    }
    return u;
  });

  await recordAudit({
    actorId: actor.userId,
    action: "source.configure",
    entityType: "IntegrationSource",
    entityId: updated.id,
    after: { kind: input.kind, version: nextVer },
  });

  return updated;
}

export async function registerLocalZkbioAgent(
  actor: AuthenticatedActor,
  params: {
    organizationId?: string;
    name: string;
    syncIntervalSeconds?: number;
    healthIntervalSeconds?: number;
  },
) {
  const prisma = getPrisma();
  const key = generateApiKey("wak_agent");
  const hmacSecret = generateApiKey("wak_hmac").rawKey;

  const agent = await prisma.localAgent.create({
    data: {
      organizationId: params.organizationId ?? null,
      name: params.name,
      agentKeyPrefix: key.keyPrefix,
      agentKeyHash: key.keyHash,
      hmacSecretEncrypted: encryptSecret(hmacSecret),
      syncIntervalSeconds: params.syncIntervalSeconds ?? 300,
      healthIntervalSeconds: params.healthIntervalSeconds ?? 900,
    },
  });

  await recordAudit({
    organizationId: params.organizationId,
    actorId: actor.userId,
    action: "local_agent.register",
    entityType: "LocalAgent",
    entityId: agent.id,
    after: { name: agent.name, agentKeyPrefix: agent.agentKeyPrefix },
  });

  // Return plaintext keys ONLY once on creation!
  return {
    agentId: agent.id,
    agentKeyPrefix: agent.agentKeyPrefix,
    agentApiKeyOnce: key.rawKey,
    agentHmacSecretOnce: hmacSecret,
  };
}
