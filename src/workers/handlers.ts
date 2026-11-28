import type { PgBoss } from "pg-boss";
import { initDb, getPrisma } from "@/infrastructure/db/prisma";
import { QUEUES } from "@/infrastructure/queue/boss";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { getLogger } from "@/lib/logger";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { sweepUnprocessedRawEvents } from "@/modules/raw-events/ingestion.service";

// Dynamic lazy imports for heavy handlers so worker startup memory stays minimal (§04, §12)
export async function registerWorkerHandlers(
  boss: PgBoss,
  opts: { concurrency: number; pollingIntervalSeconds: number; notifyPollingIntervalSeconds: number },
): Promise<void> {
  const logger = getLogger("worker");

  // 1. Canonical Ingestion Processing (always runs regardless of active source!)
  await boss.work<{ organizationId: string; rawEventIds: string[] }>(
    QUEUES.PROC_INGEST,
    {
      localConcurrency: opts.concurrency,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
      batchSize: 1,
    },
    async (jobs) => {
      for (const job of jobs) {
        try {
          await processIngestedRawEvents(job.data);
          telemetry.recordWorkerJob("completed", job.retryCount > 0);
        } catch (err) {
          telemetry.recordWorkerJob("failed", job.retryCount > 0);
          logger.error({ err, jobId: job.id }, "proc.ingest failed");
          throw err;
        }
      }
    },
  );

  // 2. Crash-recovery sweeper
  await boss.work(
    QUEUES.PROC_SWEEPER,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: 60,
    },
    async () => {
      const res = await sweepUnprocessedRawEvents(300, 500);
      telemetry.recordWorkerJob("completed");
      return res;
    },
  );

  // 3. Manual Import Batch Background Commit
  await boss.work<{ batchId: string; actorId?: string }>(
    QUEUES.PROC_IMPORT_BATCH,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
    },
    async (jobs) => {
      const { executeConfirmedImportBatch } = await import(
        "@/modules/source-manager/manual-import.service"
      );
      for (const job of jobs) {
        await executeConfirmedImportBatch(job.data.batchId, job.data.actorId);
        telemetry.recordWorkerJob("completed", job.retryCount > 0);
      }
    },
  );

  // 4. Scoped Background Recalculation
  await boss.work<{ calculationRunId: string }>(
    QUEUES.PROC_RECALCULATION,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
    },
    async (jobs) => {
      const { executeQueuedRecalculationRun } = await import(
        "@/modules/recalculation/service"
      );
      for (const job of jobs) {
        await executeQueuedRecalculationRun(job.data.calculationRunId);
        telemetry.recordWorkerJob("completed", job.retryCount > 0);
      }
    },
  );

  // 5. Background Report Generation (PDF / XLSX / CSV / JSON / DAT / HTML)
  await boss.work<{ executionId: string }>(
    QUEUES.PROC_REPORT,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
    },
    async (jobs) => {
      const { executeReportJob } = await import("@/modules/reports/service");
      for (const job of jobs) {
        await executeReportJob(job.data.executionId);
        telemetry.recordWorkerJob("completed", job.retryCount > 0);
      }
    },
  );

  // 6. Transactional Outbox Dispatcher (Payroll Exports, Notifications, Webhooks)
  await boss.work<{ outboxId?: string }>(
    QUEUES.PROC_OUTBOX,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
    },
    async () => {
      const { dispatchPendingOutboxMessages } = await import(
        "@/modules/integrations/outbox.service"
      );
      await dispatchPendingOutboxMessages();
      telemetry.recordWorkerJob("completed");
    },
  );

  // 7. Hospital HR Webhook Inbox Processor
  await boss.work<{ inboxId: string }>(
    QUEUES.PROC_WEBHOOK_HR,
    {
      localConcurrency: 1,
      pollingIntervalSeconds: opts.pollingIntervalSeconds,
      notifyPollingIntervalSeconds: opts.notifyPollingIntervalSeconds,
    },
    async (jobs) => {
      const { applyHrWebhookEvent } = await import(
        "@/modules/integrations/hr-sync.service"
      );
      for (const job of jobs) {
        await applyHrWebhookEvent(job.data.inboxId);
        telemetry.recordWorkerJob("completed", job.retryCount > 0);
      }
    },
  );

  // 8. Data Retention Daily Job
  await boss.work(
    QUEUES.PROC_RETENTION,
    { localConcurrency: 1, pollingIntervalSeconds: 120 },
    async () => {
      const { runAuthorizedRetentionPolicies } = await import(
        "@/modules/administration/retention.service"
      );
      await runAuthorizedRetentionPolicies();
      telemetry.recordWorkerJob("completed");
    },
  );
}

export async function flushTelemetryRollup(): Promise<void> {
  const prisma = getPrisma();
  const snap = telemetry.snapshot(true);
  await prisma.resourceMetricRollup.create({
    data: {
      process: snap.process,
      instanceId: snap.instanceId,
      windowStart: new Date(snap.windowStartIso),
      windowSeconds: snap.windowSeconds,
      metrics: snap as never,
    },
  });
}

export function bootstrapWorkerDb() {
  return initDb("worker");
}
