import { z } from "zod";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import {
  processIngestedBatchInlineIfBounded,
  triggerEventDrivenRecalculation,
} from "@/modules/attendance-engine/auto-recalculate.service";
import { ingestRawPunchBatch } from "@/modules/raw-events/ingestion.service";
import {
  decryptSecret,
  sha256Hex,
  verifySignedPayload,
} from "@/security/crypto";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §06 & §07 Automatic Synchronization: ZKBio Time Adapter & Windows Local Agent
// -----------------------------------------------------------------------------
//  - Uses documented BioTime 8.x/9.x REST API endpoints when testing direct
//    connectivity; clearly reports compatibility limitations if unavailable
//    and preserves the Manual File Import fallback!
//  - Never touches the ZKBio Time database directly!
// =============================================================================

export const ZkbioAgentBatchPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  checkpointCursor: z.string().min(1),
  healthOnly: z.boolean().optional(),
  pendingCount: z.number().int().min(0).optional(),
  failedCount: z.number().int().min(0).optional(),
  rangeStartIso: z.string().datetime({ offset: true }).optional(),
  rangeEndIso: z.string().datetime({ offset: true }).optional(),
  transactions: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]),
        emp_code: z.string().min(1),
        punch_time: z.string().min(10),
        punch_state: z.string().nullable().optional(),
        verify_type: z.union([z.string(), z.number()]).nullable().optional(),
        work_code: z.string().nullable().optional(),
        terminal_sn: z.string().nullable().optional(),
        terminal_id: z.union([z.string(), z.number()]).nullable().optional(),
        timezone: z.string().default("Africa/Cairo"),
      }),
    )
    .max(2000),
});

export async function authenticateAndIngestZkbioAgentBatch(params: {
  agentKeyHeader: string | null;
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
}) {
  if (!params.agentKeyHeader) {
    throw new AppError("MISSING_AGENT_KEY", "X-Agent-Key header required", 401);
  }
  const parts = params.agentKeyHeader.split("_");
  const keyPrefix = parts.slice(0, 3).join("_");
  const prisma = getPrisma();

  const agent = await prisma.localAgent.findUnique({
    where: { agentKeyPrefix: keyPrefix },
  });
  if (!agent || agent.status !== "ACTIVE") {
    throw new AppError("INVALID_AGENT", "Unknown or inactive local agent", 401);
  }
  if (sha256Hex(params.agentKeyHeader) !== agent.agentKeyHash) {
    throw new AppError("INVALID_AGENT_KEY", "Invalid agent API key", 401);
  }

  const hmacSecret = decryptSecret(agent.hmacSecretEncrypted);
  const sigCheck = verifySignedPayload({
    secret: hmacSecret,
    timestampHeader: params.timestampHeader,
    signatureHeader: params.signatureHeader,
    rawBody: params.rawBody,
  });
  if (!sigCheck.valid) {
    throw new AppError(
      "AGENT_SIGNATURE_REJECTED",
      `Signed payload verification failed: ${sigCheck.reason}`,
      401,
    );
  }

  telemetry.recordAgentRequest(agent.agentKeyPrefix);
  telemetry.recordSourceRequest("ZKBIO_TIME");

  const parsed = ZkbioAgentBatchPayloadSchema.parse(JSON.parse(params.rawBody));

  // §06 Low-frequency configurable health heartbeat — zero empty SyncRun writes!
  if (parsed.healthOnly || parsed.transactions.length === 0) {
    await prisma.localAgent.update({
      where: { id: agent.id },
      data: {
        lastSeenAt: new Date(),
        ...(parsed.pendingCount !== undefined
          ? { bufferedCount: parsed.pendingCount }
          : {}),
      },
    });
    return {
      received: 0,
      inserted: 0,
      redelivered: 0,
      crossMethodReconciled: 0,
      suspectedDuplicates: 0,
      insertedEventIds: [] as string[],
      acknowledgedCursor: parsed.checkpointCursor,
      healthOnly: true,
    };
  }

  const zkbioSource = await prisma.integrationSource.findUnique({
    where: { kind: "ZKBIO_TIME" },
  });

  const syncStarted = Date.now();
  const syncRun = await prisma.syncRun.create({
    data: {
      sourceKind: "ZKBIO_TIME",
      sourceConfigVersion: zkbioSource?.configVersion ?? 1,
      trigger: "AGENT_PUSH",
      agentId: agent.id,
      status: "RUNNING",
      receivedCount: parsed.transactions.length,
      bytesIn: BigInt(Buffer.byteLength(params.rawBody, "utf8")),
    },
  });

  try {
    const batchRes = await ingestRawPunchBatch(
      parsed.transactions.map((t) => ({
        organizationId: parsed.organizationId,
        sourceKind: "ZKBIO_TIME" as const,
        integrationSourceId: zkbioSource?.id ?? null,
        externalEventId: String(t.id),
        deviceSerial: t.terminal_sn ?? null,
        deviceExternalId: t.terminal_id ? String(t.terminal_id) : null,
        devicePin: t.emp_code,
        originalTimestamp: t.punch_time,
        sourceTimezone: t.timezone,
        rawStatus: t.punch_state ?? null,
        verifyMethod:
          t.verify_type !== undefined && t.verify_type !== null
            ? String(t.verify_type)
            : null,
        workCode: t.work_code ?? null,
        payload: t as unknown as Record<string, unknown>,
        agentId: agent.id,
        syncRunId: syncRun.id,
      })),
    );

    await prisma.$transaction(async (tx) => {
      await tx.syncCheckpoint.upsert({
        where: {
          sourceKind_scopeKey: {
            sourceKind: "ZKBIO_TIME",
            scopeKey: `agent:${agent.id}`,
          },
        },
        update: {
          cursor: parsed.checkpointCursor,
          cursorTime: new Date(),
          isFinal: false,
        },
        create: {
          sourceKind: "ZKBIO_TIME",
          scopeKey: `agent:${agent.id}`,
          cursor: parsed.checkpointCursor,
          cursorTime: new Date(),
        },
      });

      if (parsed.rangeStartIso && parsed.rangeEndIso) {
        const s = new Date(parsed.rangeStartIso);
        const e = new Date(parsed.rangeEndIso);
        if (e > s) {
          await tx.dataCoverageSegment.create({
            data: {
              organizationId: parsed.organizationId,
              sourceKind: "ZKBIO_TIME",
              rangeStart: s,
              rangeEnd: e,
              completeness: "RECEIVED",
              syncRunId: syncRun.id,
              evidence: {
                checkpointCursor: parsed.checkpointCursor,
                inserted: batchRes.inserted,
              },
            },
          });
        }
      }

      await tx.localAgent.update({
        where: { id: agent.id },
        data: {
          lastSeenAt: new Date(),
          lastUploadAt: new Date(),
          ...(parsed.pendingCount !== undefined
            ? { bufferedCount: parsed.pendingCount }
            : {}),
        },
      });

      await tx.syncRun.update({
        where: { id: syncRun.id },
        data: {
          status: "SUCCEEDED",
          insertedCount: batchRes.inserted,
          redeliveredCount: batchRes.redelivered,
          completedAt: new Date(),
        },
      });
    });

    // §13 Event-driven automatic attendance calculation for newly synced punches
    await processIngestedBatchInlineIfBounded({
      organizationId: parsed.organizationId,
      insertedEventIds: batchRes.insertedEventIds,
      trigger: `AUTO_SYNC:AGENT:${agent.agentKeyPrefix}`,
    });

    // §08 If overlapping cross-method events were reconciled (e.g. Manual Import + Auto Sync),
    // refresh derived AttendanceResult source provenance for the overlapping dates
    if (batchRes.crossMethodReconciled > 0 && parsed.transactions.length > 0) {
      const ymds = parsed.transactions
        .map((t) => t.punch_time.slice(0, 10))
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
        .sort();
      if (ymds.length > 0) {
        await triggerEventDrivenRecalculation({
          organizationId: parsed.organizationId,
          triggerReason: "AUTO_SYNC",
          dateFrom: ymds[0]!,
          dateTo: ymds[ymds.length - 1]!,
        });
      }
    }

    telemetry.recordSyncLatency(Date.now() - syncStarted);
    return {
      ...batchRes,
      acknowledgedCursor: parsed.checkpointCursor,
    };
  } catch (err) {
    await prisma.syncRun.update({
      where: { id: syncRun.id },
      data: {
        status: "FAILED",
        errorCount: 1,
        completedAt: new Date(),
        details: { error: err instanceof Error ? err.message : String(err) },
      },
    });
    throw err;
  }
}

/**
 * Probes documented BioTime REST API capability without inventing unsupported
 * endpoints (§07 Source A).
 */
export async function probeZkbioTimeApiCompatibility(params: {
  baseUrl: string;
  apiToken?: string;
}): Promise<{
  reachable: boolean;
  supportedTransactionsEndpoint: boolean;
  hardwareVerificationStatus: "HARDWARE_UNVERIFIED";
  message: string;
  fallbackRecommendation?: string;
}> {
  if (!params.baseUrl) {
    return {
      reachable: false,
      supportedTransactionsEndpoint: false,
      hardwareVerificationStatus: "HARDWARE_UNVERIFIED",
      message: "ZKBio Time API URL is not configured.",
      fallbackRecommendation:
        "Configure the local ZKBio Time URL/Agent or use Manual File Import.",
    };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const cleanBase = params.baseUrl.replace(/\/+$/, "");
    const res = await fetch(
      `${cleanBase}/iclock/api/transactions/?page_size=1`,
      {
        headers: params.apiToken
          ? { Authorization: `Token ${params.apiToken}` }
          : {},
        signal: ctrl.signal,
      },
    );
    clearTimeout(timer);

    if (res.status === 200) {
      return {
        reachable: true,
        supportedTransactionsEndpoint: true,
        hardwareVerificationStatus: "HARDWARE_UNVERIFIED",
        message: "BioTime /iclock/api/transactions/ responded HTTP 200.",
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        reachable: true,
        supportedTransactionsEndpoint: true,
        hardwareVerificationStatus: "HARDWARE_UNVERIFIED",
        message: `BioTime endpoint reachable (HTTP ${res.status}); valid Token/JWT credentials required.`,
      };
    }
    return {
      reachable: true,
      supportedTransactionsEndpoint: false,
      hardwareVerificationStatus: "HARDWARE_UNVERIFIED",
      message: `Endpoint returned HTTP ${res.status}; installed ZKBio Time edition may not expose the REST API.`,
      fallbackRecommendation:
        "Use Manual File Import with ZKBio Time CSV/XLSX exports if REST API is unavailable in the installed license.",
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      reachable: false,
      supportedTransactionsEndpoint: false,
      hardwareVerificationStatus: "HARDWARE_UNVERIFIED",
      message: `Could not reach ${params.baseUrl}: ${err instanceof Error ? err.message : "unreachable"}`,
      fallbackRecommendation:
        "Deploy the Local Integration Agent on the hospital LAN or use Manual File Import.",
    };
  }
}
