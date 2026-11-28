import type { Prisma, SourceKind } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import { acquireSharedSourceGuard } from "@/modules/source-manager/lock";
import { sha256Hex } from "@/security/crypto";
import { parseSourceTimestamp } from "@/shared/time/timezone";

// =============================================================================
// §06, §07 & §23.3 Atomic Raw Event Ingestion + Crash-Recovery Sweeper
// -----------------------------------------------------------------------------
//  - Persists immutable RawPunchEvent rows AND enqueues `proc.ingest` jobs in
//    ONE PostgreSQL transaction. Never acknowledges before commit.
//  - Distinguishes all 4 duplicate categories (§06):
//      1. Authoritative externalEventId / importRowIdentity redelivery ->
//         idempotent skip (counted as redelivery, zero data loss).
//      2. Repeated physical punches -> BOTH persisted; engine Duplicate stage
//         marks repeated punch EXCLUDED_DUPLICATE with audit trail.
//      3. Cross-source / cross-batch identical fingerprint -> persisted AND
//         linked in `event_duplicate_links` with status SUSPECTED for review.
//      4. Conflicting events with identical timestamp & different status ->
//         persisted AND linked as IDENTICAL_TIMESTAMP_CONFLICT (SUSPECTED).
// =============================================================================

export interface IncomingRawPunchInput {
  organizationId: string;
  sourceKind: SourceKind;
  integrationSourceId?: string | null;
  expectedConfigVersion?: number;
  externalEventId?: string | null;
  deviceId?: string | null;
  deviceSerial?: string | null;
  deviceExternalId?: string | null;
  devicePin: string;
  originalTimestamp: string;
  sourceTimezone: string;
  rawStatus?: string | null;
  verifyMethod?: string | null;
  workCode?: string | null;
  payload: Record<string, unknown>;
  importBatchId?: string | null;
  importRowIdentity?: string | null;
  agentId?: string | null;
  syncRunId?: string | null;
  isManual?: boolean;
  adjustmentId?: string | null;
}

export interface BatchIngestionResult {
  received: number;
  inserted: number;
  redelivered: number;
  suspectedDuplicates: number;
  insertedEventIds: string[];
  sourceConfigVersion: number;
}

export function computeEventFingerprint(params: {
  deviceId?: string | null;
  deviceSerial?: string | null;
  devicePin: string;
  occurredAtUtc: Date;
  rawStatus?: string | null;
}): string {
  const deviceKey = params.deviceId ?? params.deviceSerial ?? "UNKNOWN_DEVICE";
  return sha256Hex(
    `${deviceKey}|${params.devicePin.trim()}|${params.occurredAtUtc.toISOString()}|${params.rawStatus ?? ""}`,
  );
}

export async function ingestRawPunchBatch(
  events: IncomingRawPunchInput[],
): Promise<BatchIngestionResult> {
  if (events.length === 0) {
    return {
      received: 0,
      inserted: 0,
      redelivered: 0,
      suspectedDuplicates: 0,
      insertedEventIds: [],
      sourceConfigVersion: 0,
    };
  }

  const first = events[0]!;
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    let configVersion = first.expectedConfigVersion ?? 1;

    if (
      first.sourceKind === "ZKBIO_TIME" ||
      first.sourceKind === "ADMS_PUSH" ||
      first.sourceKind === "MANUAL_FILE_IMPORT"
    ) {
      const guard = await acquireSharedSourceGuard(
        tx,
        first.sourceKind,
        first.expectedConfigVersion,
      );
      configVersion = guard.configVersion;
    } else {
      const active = await tx.activeSourceConfiguration.findUnique({
        where: { id: 1 },
      });
      configVersion = active?.configVersion ?? 1;
    }

    let inserted = 0;
    let redelivered = 0;
    let suspectedDuplicates = 0;
    const insertedEventIds: string[] = [];

    for (const ev of events) {
      // Case 1a: Authoritative external event redelivery check
      if (ev.integrationSourceId && ev.externalEventId) {
        const existingExt = await tx.rawPunchEvent.findFirst({
          where: {
            integrationSourceId: ev.integrationSourceId,
            externalEventId: ev.externalEventId,
          },
          select: { id: true },
        });
        if (existingExt) {
          redelivered += 1;
          continue;
        }
      }

      // Case 1b: Manual import row identity idempotency check
      if (ev.importBatchId && ev.importRowIdentity) {
        const existingRow = await tx.rawPunchEvent.findFirst({
          where: {
            importBatchId: ev.importBatchId,
            importRowIdentity: ev.importRowIdentity,
          },
          select: { id: true },
        });
        if (existingRow) {
          redelivered += 1;
          continue;
        }
      }

      const parsedTs = parseSourceTimestamp(
        ev.originalTimestamp,
        ev.sourceTimezone,
      );
      const qualityFlags = [...parsedTs.qualityFlags];
      if (parsedTs.utc.getTime() > Date.now() + 300_000) {
        qualityFlags.push("FUTURE_TIMESTAMP");
      }

      const fingerprint = computeEventFingerprint({
        deviceId: ev.deviceId,
        deviceSerial: ev.deviceSerial,
        devicePin: ev.devicePin,
        occurredAtUtc: parsedTs.utc,
        rawStatus: ev.rawStatus,
      });

      // Check existing events at exact same (organization, pin, occurredAt) for
      // Case 3 (cross-source / cross-batch) and Case 4 (timestamp conflict)
      const sameInstantEvents = await tx.rawPunchEvent.findMany({
        where: {
          organizationId: ev.organizationId,
          devicePin: ev.devicePin,
          occurredAt: parsedTs.utc,
        },
        select: {
          id: true,
          sourceKind: true,
          importBatchId: true,
          deviceId: true,
          rawStatus: true,
          fingerprint: true,
        },
        take: 5,
      });

      const created = await tx.rawPunchEvent.create({
        data: {
          organizationId: ev.organizationId,
          sourceKind: ev.sourceKind,
          integrationSourceId: ev.integrationSourceId ?? null,
          sourceConfigVersion: configVersion,
          externalEventId: ev.externalEventId ?? null,
          deviceId: ev.deviceId ?? null,
          deviceSerial: ev.deviceSerial ?? null,
          deviceExternalId: ev.deviceExternalId ?? null,
          devicePin: ev.devicePin.trim(),
          originalTimestamp: ev.originalTimestamp,
          occurredAt: parsedTs.utc,
          sourceTimezone: ev.sourceTimezone,
          rawStatus: ev.rawStatus ?? null,
          verifyMethod: ev.verifyMethod ?? null,
          workCode: ev.workCode ?? null,
          payload: ev.payload as Prisma.InputJsonValue,
          importBatchId: ev.importBatchId ?? null,
          importRowIdentity: ev.importRowIdentity ?? null,
          agentId: ev.agentId ?? null,
          syncRunId: ev.syncRunId ?? null,
          fingerprint,
          isManual: Boolean(ev.isManual),
          adjustmentId: ev.adjustmentId ?? null,
          qualityFlags,
          processingStatus: "PENDING",
        },
      });

      inserted += 1;
      insertedEventIds.push(created.id);

      for (const prior of sameInstantEvents) {
        let linkKind:
          | "CROSS_SOURCE"
          | "CROSS_BATCH"
          | "IDENTICAL_TIMESTAMP_CONFLICT"
          | "REPEATED_PHYSICAL" = "REPEATED_PHYSICAL";

        if (prior.sourceKind !== ev.sourceKind) {
          linkKind = "CROSS_SOURCE";
        } else if (
          ev.importBatchId &&
          prior.importBatchId &&
          ev.importBatchId !== prior.importBatchId
        ) {
          linkKind = "CROSS_BATCH";
        } else if (prior.rawStatus !== (ev.rawStatus ?? null)) {
          linkKind = "IDENTICAL_TIMESTAMP_CONFLICT";
        }

        if (linkKind !== "REPEATED_PHYSICAL") {
          suspectedDuplicates += 1;
          await tx.eventDuplicateLink.create({
            data: {
              primaryEventId: prior.id,
              duplicateEventId: created.id,
              kind: linkKind,
              status: "SUSPECTED",
              reason: `Matching instant (${parsedTs.utc.toISOString()}) detected across ${linkKind}`,
            },
          });
        }
      }
    }

    if (insertedEventIds.length > 0) {
      // Atomic job enqueue inside the same DB transaction!
      // Note: proc.ingest ALWAYS runs regardless of future source switches (§05).
      await enqueueInPrismaTx(tx, QUEUES.PROC_INGEST, {
        organizationId: first.organizationId,
        rawEventIds: insertedEventIds,
      });

      if (first.integrationSourceId) {
        await tx.integrationSource.update({
          where: { id: first.integrationSourceId },
          data: {
            receivedCount: { increment: inserted },
            lastSuccessAt: new Date(),
          },
        });
      }
    }

    return {
      received: events.length,
      inserted,
      redelivered,
      suspectedDuplicates,
      insertedEventIds,
      sourceConfigVersion: configVersion,
    };
  });
}

/**
 * §07 Crash-Recovery Sweeper: finds accepted PENDING/FAILED raw events older
 * than `olderThanSeconds` and re-enqueues them in bounded batches.
 */
export async function sweepUnprocessedRawEvents(
  olderThanSeconds = 300,
  batchLimit = 500,
): Promise<{ sweptCount: number }> {
  const prisma = getPrisma();
  const cutoff = new Date(Date.now() - olderThanSeconds * 1000);

  return prisma.$transaction(async (tx) => {
    const stuck = await tx.rawPunchEvent.findMany({
      where: {
        processingStatus: { in: ["PENDING", "FAILED"] },
        processingAttempts: { lt: 6 },
        receivedAt: { lt: cutoff },
      },
      select: { id: true, organizationId: true },
      orderBy: { receivedAt: "asc" },
      take: batchLimit,
    });

    if (stuck.length === 0) return { sweptCount: 0 };

    const byOrg = new Map<string, string[]>();
    for (const row of stuck) {
      const list = byOrg.get(row.organizationId) ?? [];
      list.push(row.id);
      byOrg.set(row.organizationId, list);
    }

    for (const [organizationId, rawEventIds] of byOrg) {
      await enqueueInPrismaTx(tx, QUEUES.PROC_INGEST, {
        organizationId,
        rawEventIds,
        recoveredBySweeper: true,
      });
    }

    return { sweptCount: stuck.length };
  });
}
