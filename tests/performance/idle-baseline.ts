import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { getBoss, stopBoss } from "@/infrastructure/queue/boss";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { registerWorkerHandlers, flushTelemetryRollup } from "@/workers/handlers";

// =============================================================================
// §13.4 & §19 P0 Initial Idle Resource Baseline Measurement
// =============================================================================
async function runIdleBaseline() {
  const { prisma } = initDb("worker");
  const boss = await getBoss({ role: "worker" });
  await registerWorkerHandlers(boss, {
    concurrency: 1,
    pollingIntervalSeconds: 45,
    notifyPollingIntervalSeconds: 90,
  });

  // Reset counters after startup migrations/queue bootstrap so we measure pure idle state
  telemetry.snapshot(true);

  const sampleSeconds = 10;
  await new Promise((r) => setTimeout(r, sampleSeconds * 1000));

  const idleSnap = telemetry.snapshot(false);
  await flushTelemetryRollup();

  const activeSource = await prisma.activeSourceConfiguration.findUnique({
    where: { id: 1 },
  });

  console.log(
    JSON.stringify(
      {
        benchmark: "P0_IDLE_BASELINE",
        activeSourceMode: activeSource?.mode ?? "DISABLED",
        sampleSeconds,
        cpuPct: idleSnap.cpuPct,
        rssMb: idleSnap.rssMb,
        heapUsedMb: idleSnap.heapUsedMb,
        eventLoopLagP95Ms: idleSnap.eventLoopLagP95Ms,
        dbQueriesInWindow: idleSnap.dbQueries,
        dbWritesInWindow: idleSnap.dbWrites,
        httpRequestsInWindow: idleSnap.httpRequestsTotal,
        sseConnections: idleSnap.sseActiveConnections,
        isIdleWindow: idleSnap.isIdleWindow,
      },
      null,
      2,
    ),
  );

  await stopBoss();
  await closeDb();
}

runIdleBaseline().catch((err) => {
  console.error(err);
  process.exit(1);
});
