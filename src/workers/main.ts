import { getEnv } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { closeDb } from "@/infrastructure/db/prisma";
import { getBoss, stopBoss, QUEUES } from "@/infrastructure/queue/boss";
import {
  bootstrapWorkerDb,
  flushTelemetryRollup,
  registerWorkerHandlers,
} from "@/workers/handlers";

async function main() {
  const logger = getLogger("worker-main");
  const env = getEnv();
  const { prisma } = bootstrapWorkerDb();

  // Read active performance profile settings from DB (§14)
  const activeProfile = await prisma.performanceProfile.findFirst({
    where: { isActive: true },
  });
  const profSettings = (activeProfile?.settings ?? {}) as Record<string, number>;
  const concurrency = Number(profSettings.workerConcurrency ?? env.WORKER_CONCURRENCY) || 1;
  const pollingIntervalSeconds = Number(profSettings.queuePollingSeconds ?? 30) || 30;
  const notifyPollingIntervalSeconds = Number(profSettings.notifyPollingSeconds ?? 60) || 60;
  const rollupSeconds = Number(profSettings.telemetryRollupSeconds ?? 180) || 180;

  const boss = await getBoss({ role: "worker" });
  await registerWorkerHandlers(boss, {
    concurrency,
    pollingIntervalSeconds,
    notifyPollingIntervalSeconds,
  });

  // Register ONLY justified recurring schedules (§12)
  await boss.schedule(QUEUES.PROC_SWEEPER, "*/15 * * * *", {}, { tz: env.APP_TIMEZONE });
  await boss.schedule(QUEUES.PROC_RETENTION, "30 3 * * *", {}, { tz: env.APP_TIMEZONE });

  const rollupTimer = setInterval(() => {
    flushTelemetryRollup().catch((err) =>
      logger.warn({ err }, "Telemetry rollup flush failed"),
    );
  }, rollupSeconds * 1000);
  rollupTimer.unref();

  logger.info(
    {
      profile: activeProfile?.name ?? "Default",
      concurrency,
      pollingIntervalSeconds,
      notifyPollingIntervalSeconds,
    },
    "Waly Al Ahd background worker started",
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down worker gracefully...");
    clearInterval(rollupTimer);
    await flushTelemetryRollup().catch(() => undefined);
    await stopBoss();
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Fatal worker startup error:", err);
  process.exit(1);
});
