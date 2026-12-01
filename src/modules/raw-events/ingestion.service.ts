import type { Prisma, SourceKind } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import { authorizeAcquisitionIngestion } from "@/modules/source-manager/lock";
import { sha256Hex } from "@/security/crypto";
import { parseSourceTimestamp } from "@/shared/time/timezone";

// =============================================================================
// §02, §07 & §08 Unified Raw Event Ingestion & Cross-Method Reconciliation
// -----------------------------------------------------------------------------
//  - Shared ingestion pipeline for BOTH Method A (ZKBio Time Auto Sync) and
//    Method B (Manual USB File Import), plus authorized Manual Corrections.
//  - Distinguishes 4 distinct duplicate / conflict categories (§08):
//      1. Duplicate delivery (same externalEventId or same importBatchId+rowIdentity)
//         -> idempotently skipped (`redelivered`), zero data loss.
//      2. Same transaction acquired across different methods or overlapping exports
//         (`CROSS_SOURCE` / `CROSS_BATCH` with matching device + PIN + UTC instant +
//         compatible status/unidirectional device) -> BOTH raw events preserved for
//         provenance, linked as `CONFIRMED_DUPLICATE` so zero hours or sessions are
//         ever double-counted!
//      3. Genuine conflicting events (`IDENTICAL_TIMESTAMP_CONFLICT` — e.g. same
//         instant & PIN with conflicting raw statuses on a bidirectional device)
//         -> BOTH preserved, linked as `SUSPECTED`, and surfaced in the actionable
//         exception review queue (`CROSS_METHOD_CONFLICT`)!
//      4. Repeated physical punches within policy threshold -> preserved and
//         handled deterministically by Stage 4 of the Canonical Attendance Engine.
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
  crossMethodReconciled: number;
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

function normalizeStatusEquivalent(s: string | null | undefined): string {
  if (!s) return "";
  const v = s.trim().toUpperCase();
  if (v === "0" || v === "I" || v === "IN" || v === "CHECK_IN" || v === "4") return "IN";
  if (v === "1" || v === "O" || v === "OUT" || v === "CHECK_OUT" || v === "5") return "OUT";
  return v;
}

export async function ingestRawPunchBatch(
  events: IncomingRawPunchInput[],
): Promise<BatchIngestionResult> {
  if (events.length === 0) {
    return {
      received: 0,
      inserted: 0,
      redelivered: 0,
      crossMethodReconciled: 0,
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
      const auth = await authorizeAcquisitionIngestion(tx, first.sourceKind);
      configVersion = auth.configVersion;
    } else {
      const active = await tx.activeSourceConfiguration.findUnique({
        where: { id: 1 },
      });
      configVersion = active?.configVersion ?? 1;
    }

    // Preload organization devices to resolve serial -> deviceId consistently across ZKBio & USB imports!
    const orgDevices = await tx.device.findMany({
      where: { organizationId: first.organizationId },
      select: {
        id: true,
        serialNumber: true,
        externalSourceId: true,
        mode: true,
      },
    });
    const devById = new Map(orgDevices.map((d) => [d.id, d]));
    const devBySerial = new Map(
      orgDevices
        .filter((d) => d.serialNumber)
        .map((d) => [d.serialNumber!, d]),
    );
    const devByExt = new Map(
      orgDevices
        .filter((d) => d.externalSourceId)
        .map((d) => [d.externalSourceId!, d]),
    );

    let inserted = 0;
    let redelivered = 0;
    let crossMethodReconciled = 0;
    let suspectedDuplicates = 0;
    const insertedEventIds: string[] = [];

    for (const ev of events) {
      // Resolve canonical deviceId when serial or externalId matches a registered device
      const resolvedDev =
        (ev.deviceId ? devById.get(ev.deviceId) : undefined) ??
        (ev.deviceSerial ? devBySerial.get(ev.deviceSerial) : undefined) ??
        (ev.deviceExternalId ? devByExt.get(ev.deviceExternalId) : undefined);
      const effectiveDeviceId = resolvedDev?.id ?? ev.deviceId ?? null;
      const effectiveSerial = ev.deviceSerial ?? resolvedDev?.serialNumber ?? null;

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

      const normPin = ev.devicePin.trim();
      const fingerprint = computeEventFingerprint({
        deviceId: effectiveDeviceId,
        deviceSerial: effectiveSerial,
        devicePin: normPin,
        occurredAtUtc: parsedTs.utc,
        rawStatus: normalizeStatusEquivalent(ev.rawStatus),
      });

      // Check existing events at exact same (organizationId, devicePin, occurredAt) for §08 Cross-Method Reconciliation
      const sameInstantEvents = await tx.rawPunchEvent.findMany({
        where: {
          organizationId: ev.organizationId,
          devicePin: normPin,
          occurredAt: parsedTs.utc,
        },
        select: {
          id: true,
          sourceKind: true,
          importBatchId: true,
          deviceId: true,
          deviceSerial: true,
          rawStatus: true,
          fingerprint: true,
        },
        take: 10,
      });

      const created = await tx.rawPunchEvent.create({
        data: {
          organizationId: ev.organizationId,
          sourceKind: ev.sourceKind,
          integrationSourceId: ev.integrationSourceId ?? null,
          sourceConfigVersion: configVersion,
          externalEventId: ev.externalEventId ?? null,
          deviceId: effectiveDeviceId,
          deviceSerial: effectiveSerial,
          deviceExternalId: ev.deviceExternalId ?? null,
          devicePin: normPin,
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
        const samePhysicalDevice =
          (effectiveDeviceId && prior.deviceId === effectiveDeviceId) ||
          (effectiveSerial && prior.deviceSerial === effectiveSerial);
        const curNormStatus = normalizeStatusEquivalent(ev.rawStatus);
        const priorNormStatus = normalizeStatusEquivalent(prior.rawStatus);
        const isUnidirectional =
          resolvedDev?.mode === "CHECK_IN_ONLY" ||
          resolvedDev?.mode === "CHECK_OUT_ONLY";
        const statusesCompatible =
          curNormStatus === priorNormStatus ||
          !curNormStatus ||
          !priorNormStatus ||
          isUnidirectional;

        const isCrossSource = prior.sourceKind !== ev.sourceKind;
        const isCrossBatch =
          !isCrossSource &&
          Boolean(
            ev.importBatchId &&
              prior.importBatchId &&
              ev.importBatchId !== prior.importBatchId,
          );

        if ((isCrossSource || isCrossBatch) && samePhysicalDevice && statusesCompatible) {
          // §08 Same physical transaction acquired via both Manual Import & ZKBio Sync (or overlapping USB exports)!
          // Preserve both raw events for provenance, mark secondary CONFIRMED_DUPLICATE so zero double-counting occurs.
          crossMethodReconciled += 1;
          await tx.eventDuplicateLink.create({
            data: {
              primaryEventId: prior.id,
              duplicateEventId: created.id,
              kind: isCrossSource ? "CROSS_SOURCE" : "CROSS_BATCH",
              status: "CONFIRMED_DUPLICATE",
              reason: `Identical verified device transaction at ${parsedTs.utc.toISOString()} reconciled across ${isCrossSource ? `${prior.sourceKind} & ${ev.sourceKind}` : "overlapping import batches"}`,
            },
          });
          break;
        }

        if (curNormStatus && priorNormStatus && curNormStatus !== priorNormStatus && !isUnidirectional) {
          // §08 Genuine conflicting events at identical timestamp -> actionable review queue!
          suspectedDuplicates += 1;
          await tx.eventDuplicateLink.create({
            data: {
              primaryEventId: prior.id,
              duplicateEventId: created.id,
              kind: "IDENTICAL_TIMESTAMP_CONFLICT",
              status: "SUSPECTED",
              reason: `Conflicting statuses (${priorNormStatus} vs ${curNormStatus}) at identical timestamp ${parsedTs.utc.toISOString()}`,
            },
          });
          await tx.attendanceException.upsert({
            where: { dedupKey: `CONFLICT_TS:${prior.id}:${created.id}` },
            update: { status: "OPEN" },
            create: {
              organizationId: ev.organizationId,
              deviceId: effectiveDeviceId,
              sourceKind: ev.sourceKind,
              rawEventId: created.id,
              type: "CROSS_METHOD_CONFLICT",
              severity: "HIGH",
              status: "OPEN",
              dedupKey: `CONFLICT_TS:${prior.id}:${created.id}`,
              explanation: `Conflicting punch status (${priorNormStatus} vs ${curNormStatus}) at ${ev.originalTimestamp} for PIN ${normPin}`,
              suggestedResolution: "Inspect raw transactions and confirm which event represents actual direction",
              details: { primaryEventId: prior.id, duplicateEventId: created.id },
            },
          });
        } else if (isCrossSource || isCrossBatch) {
          suspectedDuplicates += 1;
          await tx.eventDuplicateLink.create({
            data: {
              primaryEventId: prior.id,
              duplicateEventId: created.id,
              kind: isCrossSource ? "CROSS_SOURCE" : "CROSS_BATCH",
              status: "SUSPECTED",
              reason: `Same PIN & timestamp (${parsedTs.utc.toISOString()}) across unverified device match`,
            },
          });
        }
      }
    }

    if (insertedEventIds.length > 0) {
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
      crossMethodReconciled,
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
