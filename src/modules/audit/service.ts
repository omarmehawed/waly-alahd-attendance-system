import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { sha256Hex } from "@/security/crypto";

export interface AuditEntryInput {
  organizationId?: string | null;
  branchId?: string | null;
  actorId?: string | null;
  actorType?: "USER" | "SYSTEM" | "AGENT" | "DEVICE" | "INTEGRATION";
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const AUDIT_ADVISORY_LOCK_KEY = 918_273_645;

export function normalizeForJsonb(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const plain = JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  ) as unknown;
  return sortKeysDeep(plain);
}

function sortKeysDeep(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(sortKeysDeep);
  }
  if (val !== null && typeof val === "object") {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[k] = sortKeysDeep((val as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return val;
}

export function computeAuditEntryHash(params: {
  prevHash: string;
  actorId: string | null;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAtIso: string;
  after: unknown;
}): string {
  return sha256Hex(
    JSON.stringify({
      prevHash: params.prevHash,
      actorId: params.actorId,
      actorType: params.actorType,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      createdAt: params.createdAtIso,
      after: normalizeForJsonb(params.after),
    }),
  );
}

function toJsonOrUndefined(value: unknown): Prisma.InputJsonValue | undefined {
  const norm = normalizeForJsonb(value);
  if (norm === null) return undefined;
  return norm as Prisma.InputJsonValue;
}

/**
 * Records an immutable, hash-chained audit entry. Serialized via transaction
 * advisory lock so the hash chain has no forks under concurrency, and uses
 * deep-sorted canonical JSON so PostgreSQL `jsonb` round-trips preserve exact
 * SHA-256 digests.
 */
export async function recordAudit(input: AuditEntryInput): Promise<string> {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_ADVISORY_LOCK_KEY})`;
    // Find current chain head: row whose hash is not referenced as prevHash by any other row
    const headRows = await tx.$queryRaw<Array<{ hash: string }>>`
      SELECT a."hash"
        FROM "audit_logs" a
       WHERE NOT EXISTS (
         SELECT 1 FROM "audit_logs" b WHERE b."prevHash" = a."hash"
       )
       ORDER BY a."createdAt" DESC, a."id" DESC
       LIMIT 1
    `;
    const prevHash = headRows[0]?.hash ?? "GENESIS";
    const createdAt = new Date();
    const hash = computeAuditEntryHash({
      prevHash,
      actorId: input.actorId ?? null,
      actorType: input.actorType ?? "USER",
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      createdAtIso: createdAt.toISOString(),
      after: input.after ?? null,
    });

    const baseMeta =
      input.metadata && typeof input.metadata === "object"
        ? (input.metadata as Record<string, unknown>)
        : {};

    const created = await tx.auditLog.create({
      data: {
        organizationId: input.organizationId ?? null,
        branchId: input.branchId ?? null,
        actorId: input.actorId ?? null,
        actorType: input.actorType ?? "USER",
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        before: toJsonOrUndefined(input.before),
        after: toJsonOrUndefined(input.after),
        metadata: toJsonOrUndefined({ ...baseMeta, _cjson: 1 }),
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        prevHash,
        hash,
        createdAt,
      },
    });
    return created.id;
  });
}
