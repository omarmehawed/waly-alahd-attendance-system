import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { decryptSecret, encryptSecret, sha256Hex } from "@/security/crypto";
import { recordAudit } from "@/modules/audit/service";
import { AppError } from "@/shared/api/kit";
import type { AuthenticatedActor } from "@/security/rbac";

const execFileAsync = promisify(execFile);

const BACKUP_DIR = path.join(process.cwd(), "storage", "backups");

async function resolvePgBinary(name: "pg_dump" | "psql"): Promise<string> {
  const pg18Path = `/usr/lib/postgresql/18/bin/${name}`;
  try {
    await fs.access(pg18Path);
    return pg18Path;
  } catch {
    return name;
  }
}

function sanitizeLibpqUri(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    for (const prismaParam of [
      "schema",
      "connection_limit",
      "pool_timeout",
      "pgbouncer",
    ]) {
      parsed.searchParams.delete(prismaParam);
    }
    return parsed.toString();
  } catch {
    return connectionString;
  }
}

export async function listRetentionPolicies() {
  const prisma = getPrisma();
  return prisma.dataRetentionPolicy.findMany({
    orderBy: { dataset: "asc" },
  });
}

export async function updateRetentionPolicy(
  actor: AuthenticatedActor,
  input: {
    dataset: string;
    retainDays: number;
    enabled: boolean;
    requiresApproval?: boolean;
  },
) {
  if (input.retainDays < 1 || input.retainDays > 36_500) {
    throw new AppError(
      "INVALID_RETENTION_DAYS",
      "Retention days must be between 1 and 36500",
      422,
    );
  }
  const prisma = getPrisma();
  const existing = await prisma.dataRetentionPolicy.findUnique({
    where: { dataset: input.dataset },
  });
  const updated = await prisma.dataRetentionPolicy.upsert({
    where: { dataset: input.dataset },
    update: {
      retainDays: input.retainDays,
      enabled: input.enabled,
      ...(input.requiresApproval !== undefined
        ? { requiresApproval: input.requiresApproval }
        : {}),
      updatedBy: actor.userId,
    },
    create: {
      dataset: input.dataset,
      retainDays: input.retainDays,
      enabled: input.enabled,
      requiresApproval: input.requiresApproval ?? true,
      updatedBy: actor.userId,
    },
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.retention_policy.update",
    entityType: "DataRetentionPolicy",
    entityId: updated.id,
    before: existing,
    after: updated,
  });

  return updated;
}

export async function runAuthorizedRetentionPolicies(opts?: {
  actorId?: string;
  onlyDataset?: string;
}): Promise<Array<{ dataset: string; purged: number; cutoffIso: string }>> {
  const prisma = getPrisma();
  const policies = await prisma.dataRetentionPolicy.findMany({
    where: {
      enabled: true,
      ...(opts?.onlyDataset ? { dataset: opts.onlyDataset } : {}),
    },
  });

  const summary: Array<{ dataset: string; purged: number; cutoffIso: string }> = [];

  for (const policy of policies) {
    const cutoff = new Date(Date.now() - policy.retainDays * 86_400_000);
    let purged = 0;

    await prisma.$transaction(async (tx) => {
      // Authorize trigger-protected tables for this retention transaction only
      await tx.$executeRawUnsafe(
        `SET LOCAL waly.authorized_retention_purge = 'true'`,
      );

      switch (policy.dataset) {
        case "DEVICE_HEALTH": {
          const res = await tx.deviceHealthLog.deleteMany({
            where: { createdAt: { lt: cutoff } },
          });
          purged = res.count;
          break;
        }
        case "METRICS": {
          const res = await tx.resourceMetricRollup.deleteMany({
            where: { windowStart: { lt: cutoff } },
          });
          purged = res.count;
          break;
        }
        case "NOTIFICATIONS": {
          const res = await tx.notification.deleteMany({
            where: {
              createdAt: { lt: cutoff },
              readAt: { not: null },
            },
          });
          purged = res.count;
          break;
        }
        case "REPORT_FILES": {
          const oldExecs = await tx.reportExecution.findMany({
            where: { createdAt: { lt: cutoff } },
            select: { id: true, filePath: true },
          });
          for (const ex of oldExecs) {
            if (ex.filePath) {
              await fs.unlink(ex.filePath).catch(() => undefined);
            }
          }
          const res = await tx.reportExecution.deleteMany({
            where: { id: { in: oldExecs.map((e) => e.id) } },
          });
          purged = res.count;
          break;
        }
        case "JOB_ARCHIVE": {
          const res = await tx.backgroundJobRun.deleteMany({
            where: {
              createdAt: { lt: cutoff },
              status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] },
            },
          });
          purged = res.count;
          break;
        }
        case "AUDIT_LOGS": {
          // Only purged when explicitly enabled by administrator policy
          const res = await tx.auditLog.deleteMany({
            where: { createdAt: { lt: cutoff } },
          });
          purged = res.count;
          break;
        }
        case "RAW_EVENTS": {
          // Only purge already processed raw events older than cutoff
          const res = await tx.rawPunchEvent.deleteMany({
            where: {
              occurredAt: { lt: cutoff },
              processingStatus: "PROCESSED",
            },
          });
          purged = res.count;
          break;
        }
        default:
          purged = 0;
      }

      await tx.dataRetentionPolicy.update({
        where: { id: policy.id },
        data: {
          lastRunAt: new Date(),
          lastPurged: purged,
        },
      });
    });

    summary.push({
      dataset: policy.dataset,
      purged,
      cutoffIso: cutoff.toISOString(),
    });
  }

  if (summary.length > 0) {
    await recordAudit({
      actorId: opts?.actorId ?? null,
      actorType: opts?.actorId ? "USER" : "SYSTEM",
      action: "admin.retention.execute",
      entityType: "DataRetentionPolicy",
      after: summary,
    });
  }

  return summary;
}

export async function listBackups() {
  const prisma = getPrisma();
  return prisma.backupHistory.findMany({
    orderBy: { startedAt: "desc" },
    take: 50,
  });
}

export async function createDatabaseBackup(
  actor: AuthenticatedActor,
  opts: {
    kind?: "FULL" | "SCHEMA" | "DATA";
    encrypt?: boolean;
  } = {},
) {
  const prisma = getPrisma();
  const kind = opts.kind ?? "FULL";
  const encrypt = Boolean(opts.encrypt);

  await fs.mkdir(BACKUP_DIR, { recursive: true });

  const record = await prisma.backupHistory.create({
    data: {
      kind,
      status: "RUNNING",
      encrypted: encrypt,
      requestedBy: actor.userId,
    },
  });

  try {
    const pgDumpBin = await resolvePgBinary("pg_dump");
    const dbUrl = sanitizeLibpqUri(getEnv().DATABASE_URL);
    const args: string[] = ["--no-owner", "--no-privileges", `--dbname=${dbUrl}`];
    if (kind === "SCHEMA") args.push("--schema-only");
    if (kind === "DATA") args.push("--data-only");

    const { stdout } = await execFileAsync(pgDumpBin, args, {
      maxBuffer: 128 * 1024 * 1024,
    });

    const payload = encrypt ? encryptSecret(stdout) : stdout;
    const ext = encrypt ? "sql.enc" : "sql";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const fileName = `waly-${kind.toLowerCase()}-${stamp}-${record.id.slice(0, 8)}.${ext}`;
    const filePath = path.join(BACKUP_DIR, fileName);

    await fs.writeFile(filePath, payload, "utf8");
    const stat = await fs.stat(filePath);
    const checksum = sha256Hex(payload);

    const updated = await prisma.backupHistory.update({
      where: { id: record.id },
      data: {
        status: "SUCCEEDED",
        filePath,
        fileSize: BigInt(stat.size),
        checksum,
        completedAt: new Date(),
      },
    });

    await recordAudit({
      actorId: actor.userId,
      action: "admin.backup.create",
      entityType: "BackupHistory",
      entityId: updated.id,
      after: {
        kind,
        encrypted: encrypt,
        fileSize: stat.size,
        checksum,
      },
    });

    return updated;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.backupHistory.update({
      where: { id: record.id },
      data: {
        status: "FAILED",
        error: message,
        completedAt: new Date(),
      },
    });
    throw new AppError("BACKUP_FAILED", `Database backup failed: ${message}`, 500);
  }
}

export async function verifyOrRestoreDatabaseBackup(
  actor: AuthenticatedActor,
  input: {
    backupId: string;
    mode: "VERIFY_ONLY" | "RESTORE";
    targetDatabaseUrl?: string;
    confirmPhrase?: string;
  },
) {
  const prisma = getPrisma();
  const backup = await prisma.backupHistory.findUnique({
    where: { id: input.backupId },
  });
  if (!backup || !backup.filePath || backup.status !== "SUCCEEDED") {
    throw new AppError("BACKUP_NOT_FOUND", "Valid backup file not found", 404);
  }

  const rawContent = await fs.readFile(backup.filePath, "utf8");
  const computedChecksum = sha256Hex(rawContent);
  if (backup.checksum && computedChecksum !== backup.checksum) {
    throw new AppError(
      "BACKUP_CHECKSUM_MISMATCH",
      "Backup file failed SHA-256 integrity check",
      409,
    );
  }

  const sqlContent = backup.encrypted ? decryptSecret(rawContent) : rawContent;
  const hasPgHeader =
    sqlContent.includes("PostgreSQL database dump") ||
    sqlContent.includes("SET statement_timeout");

  if (!hasPgHeader) {
    throw new AppError(
      "INVALID_SQL_DUMP",
      "Decrypted backup does not contain a valid PostgreSQL dump header",
      422,
    );
  }

  if (input.mode === "VERIFY_ONLY") {
    await recordAudit({
      actorId: actor.userId,
      action: "admin.backup.verify",
      entityType: "BackupHistory",
      entityId: backup.id,
      after: {
        checksumVerified: true,
        decryptedBytes: Buffer.byteLength(sqlContent, "utf8"),
      },
    });
    return {
      backupId: backup.id,
      mode: "VERIFY_ONLY" as const,
      checksumVerified: true,
      decryptedBytes: Buffer.byteLength(sqlContent, "utf8"),
      statementCountEstimate: sqlContent.split(";\n").length,
    };
  }

  if (input.confirmPhrase !== "RESTORE_CONFIRMED") {
    throw new AppError(
      "RESTORE_CONFIRMATION_REQUIRED",
      "Explicit confirmPhrase 'RESTORE_CONFIRMED' is required before executing SQL restore",
      400,
    );
  }

  const psqlBin = await resolvePgBinary("psql");
  const targetUrl = sanitizeLibpqUri(
    input.targetDatabaseUrl ?? getEnv().DATABASE_URL,
  );
  const tmpSqlPath = path.join(BACKUP_DIR, `.restore-${backup.id}.tmp.sql`);
  await fs.writeFile(tmpSqlPath, sqlContent, "utf8");

  try {
    await execFileAsync(
      psqlBin,
      ["-v", "ON_ERROR_STOP=1", `--dbname=${targetUrl}`, "-f", tmpSqlPath],
      { maxBuffer: 128 * 1024 * 1024 },
    );

    const updated = await prisma.backupHistory.update({
      where: { id: backup.id },
      data: { restoredAt: new Date() },
    });

    await recordAudit({
      actorId: actor.userId,
      action: "admin.backup.restore",
      entityType: "BackupHistory",
      entityId: backup.id,
      after: {
        restoredAt: updated.restoredAt,
        usedCustomTargetDb: Boolean(input.targetDatabaseUrl),
      },
    });

    return {
      backupId: backup.id,
      mode: "RESTORE" as const,
      checksumVerified: true,
      restoredAt: updated.restoredAt,
    };
  } finally {
    await fs.unlink(tmpSqlPath).catch(() => undefined);
  }
}
