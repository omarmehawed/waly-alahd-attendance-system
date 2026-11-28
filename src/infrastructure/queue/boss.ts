import { PgBoss, fromPrisma, type PrismaTransactionLike, type SendOptions } from "pg-boss";
import { getEnv } from "@/lib/env";
import { getLogger } from "@/lib/logger";

// =============================================================================
// §05, §07 & §12 Durable PostgreSQL Queue (pg-boss 12.40)
// -----------------------------------------------------------------------------
// Two strictly separated queue families:
//  - `acq.*` : Source acquisition jobs — version-checked against active source;
//              rejected/drained when source switches.
//  - `proc.*`: Processing of ALREADY persisted raw events, recalculations,
//              reports, outbox, notifications — ALWAYS run regardless of active
//              acquisition source!
// =============================================================================

export const QUEUES = {
  // Dead-letter queues
  DLQ_PROCESSING: "dlq.processing",
  DLQ_ACQUISITION: "dlq.acquisition",
  DLQ_INTEGRATION: "dlq.integration",

  // Processing family (never blocked by source switching)
  PROC_INGEST: "proc.ingest",
  PROC_IMPORT_BATCH: "proc.import_batch",
  PROC_RECALCULATION: "proc.recalculation",
  PROC_REPORT: "proc.report",
  PROC_OUTBOX: "proc.outbox",
  PROC_WEBHOOK_HR: "proc.webhook_hr",
  PROC_SWEEPER: "proc.sweeper",
  PROC_COVERAGE_EVAL: "proc.coverage_eval",
  PROC_RETENTION: "proc.retention",
  PROC_SOURCE_SWITCH: "proc.source_switch",

  // Acquisition family (bound to active source + configVersion)
  ACQ_ZKBIO_SYNC: "acq.zkbio_sync",
  ACQ_ZKBIO_RECONCILE: "acq.zkbio_reconcile",
  ACQ_ADMS_RECONCILE: "acq.adms_reconcile",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface QueueDefinition {
  name: QueueName;
  notify: boolean;
  deadLetter?: QueueName;
  retryLimit: number;
  retryDelay: number;
  retryBackoff: boolean;
  retryDelayMax: number;
  expireInSeconds: number;
  retentionSeconds: number;
  deleteAfterSeconds: number;
}

export const QUEUE_DEFINITIONS: QueueDefinition[] = [
  {
    name: QUEUES.DLQ_PROCESSING,
    notify: false,
    retryLimit: 0,
    retryDelay: 0,
    retryBackoff: false,
    retryDelayMax: 60,
    expireInSeconds: 900,
    retentionSeconds: 86_400 * 30,
    deleteAfterSeconds: 86_400 * 30,
  },
  {
    name: QUEUES.DLQ_ACQUISITION,
    notify: false,
    retryLimit: 0,
    retryDelay: 0,
    retryBackoff: false,
    retryDelayMax: 60,
    expireInSeconds: 900,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 14,
  },
  {
    name: QUEUES.DLQ_INTEGRATION,
    notify: false,
    retryLimit: 0,
    retryDelay: 0,
    retryBackoff: false,
    retryDelayMax: 60,
    expireInSeconds: 900,
    retentionSeconds: 86_400 * 30,
    deleteAfterSeconds: 86_400 * 30,
  },
  {
    name: QUEUES.PROC_INGEST,
    notify: true, // Instant LISTEN/NOTIFY wake-up on raw event commit
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 5,
    retryDelay: 5,
    retryBackoff: true,
    retryDelayMax: 300,
    expireInSeconds: 300,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 3,
  },
  {
    name: QUEUES.PROC_IMPORT_BATCH,
    notify: true,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 3,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 600,
    expireInSeconds: 3600,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 7,
  },
  {
    name: QUEUES.PROC_RECALCULATION,
    notify: true,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 3,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 900,
    expireInSeconds: 3600,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 7,
  },
  {
    name: QUEUES.PROC_REPORT,
    notify: true,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 2,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 300,
    expireInSeconds: 1800,
    retentionSeconds: 86_400 * 7,
    deleteAfterSeconds: 86_400 * 3,
  },
  {
    name: QUEUES.PROC_OUTBOX,
    notify: true,
    deadLetter: QUEUES.DLQ_INTEGRATION,
    retryLimit: 6,
    retryDelay: 15,
    retryBackoff: true,
    retryDelayMax: 1800,
    expireInSeconds: 300,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 7,
  },
  {
    name: QUEUES.PROC_WEBHOOK_HR,
    notify: true,
    deadLetter: QUEUES.DLQ_INTEGRATION,
    retryLimit: 5,
    retryDelay: 10,
    retryBackoff: true,
    retryDelayMax: 600,
    expireInSeconds: 300,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 7,
  },
  {
    name: QUEUES.PROC_SWEEPER,
    notify: false,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 300,
    expireInSeconds: 300,
    retentionSeconds: 86_400 * 3,
    deleteAfterSeconds: 86_400,
  },
  {
    name: QUEUES.PROC_COVERAGE_EVAL,
    notify: false,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 2,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 300,
    expireInSeconds: 600,
    retentionSeconds: 86_400 * 3,
    deleteAfterSeconds: 86_400,
  },
  {
    name: QUEUES.PROC_RETENTION,
    notify: false,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 1,
    retryDelay: 60,
    retryBackoff: false,
    retryDelayMax: 60,
    expireInSeconds: 1800,
    retentionSeconds: 86_400 * 7,
    deleteAfterSeconds: 86_400 * 7,
  },
  {
    name: QUEUES.PROC_SOURCE_SWITCH,
    notify: true,
    deadLetter: QUEUES.DLQ_PROCESSING,
    retryLimit: 2,
    retryDelay: 5,
    retryBackoff: true,
    retryDelayMax: 60,
    expireInSeconds: 600,
    retentionSeconds: 86_400 * 14,
    deleteAfterSeconds: 86_400 * 14,
  },
  {
    name: QUEUES.ACQ_ZKBIO_SYNC,
    notify: true,
    deadLetter: QUEUES.DLQ_ACQUISITION,
    retryLimit: 4,
    retryDelay: 20,
    retryBackoff: true,
    retryDelayMax: 900,
    expireInSeconds: 600,
    retentionSeconds: 86_400 * 7,
    deleteAfterSeconds: 86_400 * 2,
  },
  {
    name: QUEUES.ACQ_ZKBIO_RECONCILE,
    notify: false,
    deadLetter: QUEUES.DLQ_ACQUISITION,
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 900,
    expireInSeconds: 1200,
    retentionSeconds: 86_400 * 7,
    deleteAfterSeconds: 86_400 * 2,
  },
  {
    name: QUEUES.ACQ_ADMS_RECONCILE,
    notify: false,
    deadLetter: QUEUES.DLQ_ACQUISITION,
    retryLimit: 2,
    retryDelay: 60,
    retryBackoff: true,
    retryDelayMax: 900,
    expireInSeconds: 1200,
    retentionSeconds: 86_400 * 7,
    deleteAfterSeconds: 86_400 * 2,
  },
];

const globalForBoss = globalThis as unknown as {
  __walyBoss?: PgBoss;
  __walyBossStartPromise?: Promise<PgBoss>;
};

export interface BossBootstrapOptions {
  role: "producer" | "worker";
  maxConnections?: number;
}

export async function getBoss(
  opts: BossBootstrapOptions = { role: "producer" },
): Promise<PgBoss> {
  if (globalForBoss.__walyBoss) return globalForBoss.__walyBoss;
  if (globalForBoss.__walyBossStartPromise) {
    return globalForBoss.__walyBossStartPromise;
  }

  const env = getEnv();
  const logger = getLogger("pg-boss");
  const isWorker = opts.role === "worker";

  const boss = new PgBoss({
    connectionString: env.DATABASE_URL,
    schema: "pgboss",
    application_name: `waly-boss-${opts.role}`,
    max: opts.maxConnections ?? (isWorker ? 3 : 2),
    instanceName: `waly-${opts.role}`,
    useListenNotify: isWorker,
    supervise: isWorker,
    schedule: isWorker,
    migrate: true,
    persistQueueStats: isWorker,
    queueStatRetentionDays: 7,
    superviseIntervalSeconds: 60,
    maintenanceIntervalSeconds: 300,
    monitorIntervalSeconds: 60,
    instanceHeartbeatSeconds: 60,
    openTelemetry: { enabled: false },
  });

  boss.on("error", (err) => {
    logger.error({ err }, "pg-boss error");
  });
  boss.on("warning", (warn) => {
    logger.warn({ warn }, "pg-boss warning");
  });

  globalForBoss.__walyBossStartPromise = (async () => {
    await boss.start({ attempts: 3 });
    // Ensure DLQs exist before queues referencing them
    for (const q of QUEUE_DEFINITIONS) {
      await boss.createQueue(q.name, {
        notify: q.notify,
        ...(q.deadLetter ? { deadLetter: q.deadLetter } : {}),
        retryLimit: q.retryLimit,
        retryDelay: q.retryDelay,
        retryBackoff: q.retryBackoff,
        ...(q.retryBackoff ? { retryDelayMax: q.retryDelayMax } : {}),
        expireInSeconds: q.expireInSeconds,
        retentionSeconds: q.retentionSeconds,
        deleteAfterSeconds: q.deleteAfterSeconds,
      });
    }
    globalForBoss.__walyBoss = boss;
    globalForBoss.__walyBossStartPromise = undefined;
    return boss;
  })();

  return globalForBoss.__walyBossStartPromise;
}

/**
 * Enqueues a durable pg-boss job INSIDE the caller's Prisma `$transaction(tx => ...)`
 * so raw event persistence and job creation commit or roll back atomically (§07).
 */
export async function enqueueInPrismaTx<T extends object>(
  tx: PrismaTransactionLike,
  queue: QueueName,
  data: T,
  options?: Omit<SendOptions, "db">,
): Promise<string | null> {
  const boss = await getBoss({ role: "producer" });
  return boss.send(queue, data, {
    ...options,
    db: fromPrisma(tx),
  });
}

export async function stopBoss(): Promise<void> {
  if (globalForBoss.__walyBoss) {
    const b = globalForBoss.__walyBoss;
    globalForBoss.__walyBoss = undefined;
    await b.stop({ graceful: true, timeout: 15_000 });
  }
}
