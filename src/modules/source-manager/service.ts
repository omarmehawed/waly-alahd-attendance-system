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
// §02, §03, §06 & §08 Complementary Attendance Acquisition Controller
// -----------------------------------------------------------------------------
//  - Method A: Automatic ZKBio Time Sync (`autoSyncEnabled`)
//  - Method B: Manual File Import (`manualImportEnabled` — always available
//    even when Automatic Sync is enabled; zero mode-switching required!)
//  - Direct Cloud ADMS is retired (`admsRetired = true`).
// =============================================================================

export async function getSourceManagerOverview() {
  const prisma = getPrisma();
  const [active, sources, history, agents, recentSyncs] = await Promise.all([
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.integrationSource.findMany({
      where: { kind: { in: ["ZKBIO_TIME", "MANUAL_FILE_IMPORT"] } },
      orderBy: { kind: "asc" },
    }),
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
        lastHealth: true,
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
      mode: "MANUAL_FILE_IMPORT" as SourceMode,
      autoSyncEnabled: false,
      manualImportEnabled: true,
      admsRetired: true,
      maintenanceLocked: false,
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

export const UpdateAcquisitionAuthSchema = z.object({
  autoSyncEnabled: z.boolean().optional(),
  manualImportEnabled: z.boolean().optional(),
  maintenanceLocked: z.boolean().optional(),
  reason: z.string().min(3).max(400),
});

export async function updateAcquisitionAuthorization(
  actor: AuthenticatedActor,
  input: z.infer<typeof UpdateAcquisitionAuthSchema>,
) {
  const prisma = getPrisma();
  const boss = await getBoss({ role: "producer" });

  if (input.autoSyncEnabled === false) {
    for (const acqQueue of [QUEUES.ACQ_ZKBIO_SYNC, QUEUES.ACQ_ZKBIO_RECONCILE]) {
      await boss.unschedule(acqQueue).catch(() => undefined);
    }
  }

  const cutoverAt = new Date();
  const result = await prisma.$transaction(async (tx) => {
    await acquireExclusiveSourceLock(tx);

    const current = await tx.activeSourceConfiguration.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        mode: "MANUAL_FILE_IMPORT",
        autoSyncEnabled: false,
        manualImportEnabled: true,
        admsRetired: true,
        maintenanceLocked: false,
        configVersion: 1,
      },
    });

    const nextAuto = input.autoSyncEnabled ?? current.autoSyncEnabled;
    const nextManual = input.manualImportEnabled ?? current.manualImportEnabled;
    const nextMaint = input.maintenanceLocked ?? current.maintenanceLocked;
    const nextMode: SourceMode =
      !nextAuto && !nextManual
        ? "DISABLED"
        : nextAuto
          ? "ZKBIO_TIME"
          : "MANUAL_FILE_IMPORT";
    const toVersion = current.configVersion + 1;

    await tx.integrationSource.updateMany({
      where: { kind: "ZKBIO_TIME" },
      data: { runtimeState: nextAuto ? "ACTIVE" : "INACTIVE" },
    });
    await tx.integrationSource.updateMany({
      where: { kind: "MANUAL_FILE_IMPORT" },
      data: { runtimeState: nextManual ? "ACTIVE" : "INACTIVE", configured: true },
    });
    await tx.integrationSource.updateMany({
      where: { kind: "ADMS_PUSH" },
      data: { runtimeState: "INACTIVE", healthStatus: "RETIRED" },
    });

    const updatedActive = await tx.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: nextMode,
        autoSyncEnabled: nextAuto,
        manualImportEnabled: nextManual,
        admsRetired: true,
        maintenanceLocked: nextMaint,
        configVersion: toVersion,
        activatedAt: cutoverAt,
        activatedBy: actor.userId,
        switchInProgress: false,
      },
    });

    const report = {
      fromMode: current.mode,
      toMode: nextMode,
      autoSyncEnabled: nextAuto,
      manualImportEnabled: nextManual,
      maintenanceLocked: nextMaint,
      fromConfigVersion: current.configVersion,
      toConfigVersion: toVersion,
      cutoverAtIso: cutoverAt.toISOString(),
      historicalDataPreserved: true,
    };

    const historyRow = await tx.sourceActivationHistory.create({
      data: {
        fromMode: current.mode,
        toMode: nextMode,
        fromConfigVersion: current.configVersion,
        toConfigVersion: toVersion,
        status: "SUCCEEDED",
        requestedBy: actor.userId,
        reason: input.reason,
        cutoverAt,
        report: report as Prisma.InputJsonValue,
        completedAt: cutoverAt,
      },
    });

    return { active: updatedActive, history: historyRow, report };
  });

  await recordAudit({
    actorId: actor.userId,
    action: "acquisition.update_authorization",
    entityType: "ActiveSourceConfiguration",
    entityId: "1",
    after: result.report,
  });

  return result;
}

/**
 * Backward-compatible helper mapping legacy mode calls onto the two complementary
 * acquisition methods while rejecting retired ADMS_PUSH (§02 & §03).
 */
export async function switchActiveSource(
  actor: AuthenticatedActor,
  params: {
    targetMode: SourceMode;
    reason: string;
  },
) {
  if (params.targetMode === "ADMS_PUSH") {
    throw new AppError(
      "ADMS_RETIRED",
      "Direct cloud ADMS acquisition is retired (§03). Use ZKBio Time Sync Agent or Manual File Import.",
      410,
    );
  }

  if (params.targetMode === "DISABLED") {
    return updateAcquisitionAuthorization(actor, {
      autoSyncEnabled: false,
      manualImportEnabled: false,
      reason: params.reason,
    });
  }

  if (params.targetMode === "ZKBIO_TIME") {
    // Enabling Automatic Sync NEVER disables Manual File Import (§02 & §08)!
    return updateAcquisitionAuthorization(actor, {
      autoSyncEnabled: true,
      manualImportEnabled: true,
      reason: params.reason,
    });
  }

  return updateAcquisitionAuthorization(actor, {
    autoSyncEnabled: false,
    manualImportEnabled: true,
    reason: params.reason,
  });
}

export const ConfigureSourceSchema = z.object({
  kind: z.enum(["ZKBIO_TIME", "MANUAL_FILE_IMPORT"]),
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

  return {
    agentId: agent.id,
    agentKeyPrefix: agent.agentKeyPrefix,
    agentApiKeyOnce: key.rawKey,
    agentHmacSecretOnce: hmacSecret,
  };
}
