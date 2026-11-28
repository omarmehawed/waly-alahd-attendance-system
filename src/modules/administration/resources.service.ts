import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { recordAudit } from "@/modules/audit/service";
import { AppError } from "@/shared/api/kit";
import { PERFORMANCE_PROFILES_SEED } from "../../../prisma/seed";
import type { AuthenticatedActor } from "@/security/rbac";

// =============================================================================
// §13 System Resources & Cost Control + §14 Performance Profiles
// -----------------------------------------------------------------------------
// Strictly distinguishes:
//   - APPLICATION_MEASURED: Node.js process, heap, event loop, in-memory counters
//   - DATABASE_MEASURED   : PostgreSQL pg_stat_activity, relation sizes, queues
//   - INFRASTRUCTURE_MEASURED: Host OS CPU loadavg, RAM, disk directory sizes
//   - RELATIVE_PRESSURE_INDICATOR: Non-fabricated cost/pressure index (never
//     fabricates cloud dollar bills!).
// =============================================================================

export interface ProfileSettingMeta {
  systemSettingKey: string;
  applyMode: "IMMEDIATE" | "RESTART_REQUIRED" | "INFRASTRUCTURE";
  category: string;
  impactExplanation: string;
}

const PROFILE_FIELD_MAP: Record<string, ProfileSettingMeta> = {
  workerConcurrency: {
    systemSettingKey: "worker.concurrency",
    applyMode: "RESTART_REQUIRED",
    category: "WORKER",
    impactExplanation:
      "Controls simultaneous background job handlers. Higher values reduce queue latency at the cost of CPU/RAM and DB connections.",
  },
  reportConcurrency: {
    systemSettingKey: "worker.reportConcurrency",
    applyMode: "RESTART_REQUIRED",
    category: "WORKER",
    impactExplanation:
      "Controls concurrent PDF/XLSX report exports. Keeping this low prevents headless Chromium/ExcelJS memory spikes.",
  },
  recalculationConcurrency: {
    systemSettingKey: "worker.recalculationConcurrency",
    applyMode: "RESTART_REQUIRED",
    category: "WORKER",
    impactExplanation:
      "Controls concurrent employee batch recalculations. Does not alter calculation results.",
  },
  dbPoolMaxWeb: {
    systemSettingKey: "db.poolMaxWeb",
    applyMode: "INFRASTRUCTURE",
    category: "DATABASE",
    impactExplanation:
      "Maximum PostgreSQL connections for Next.js Web runtime (set via DB_POOL_MAX_WEB environment variable).",
  },
  dbPoolMaxWorker: {
    systemSettingKey: "db.poolMaxWorker",
    applyMode: "INFRASTRUCTURE",
    category: "DATABASE",
    impactExplanation:
      "Maximum PostgreSQL connections for Background Worker runtime (set via DB_POOL_MAX_WORKER environment variable).",
  },
  dbPoolMaxAdms: {
    systemSettingKey: "db.poolMaxAdms",
    applyMode: "INFRASTRUCTURE",
    category: "DATABASE",
    impactExplanation:
      "Maximum PostgreSQL connections for ADMS Push Gateway (set via DB_POOL_MAX_ADMS environment variable).",
  },
  queuePollingSeconds: {
    systemSettingKey: "worker.queuePollingSeconds",
    applyMode: "RESTART_REQUIRED",
    category: "WORKER",
    impactExplanation:
      "Fallback polling interval for pg-boss queues (urgent queues wake immediately via LISTEN/NOTIFY).",
  },
  notifyPollingSeconds: {
    systemSettingKey: "worker.notifyPollingSeconds",
    applyMode: "RESTART_REQUIRED",
    category: "WORKER",
    impactExplanation:
      "Safety sweep interval on LISTEN/NOTIFY-enabled queues.",
  },
  syncIntervalSeconds: {
    systemSettingKey: "sync.intervalSeconds",
    applyMode: "IMMEDIATE",
    category: "SYNCHRONIZATION",
    impactExplanation:
      "Interval between incremental ZKBio Time synchronization batches.",
  },
  syncBatchSize: {
    systemSettingKey: "sync.batchSize",
    applyMode: "IMMEDIATE",
    category: "SYNCHRONIZATION",
    impactExplanation:
      "Maximum transactions uploaded per batch from local integration agent.",
  },
  heartbeatFlushSeconds: {
    systemSettingKey: "adms.heartbeatFlushSeconds",
    applyMode: "IMMEDIATE",
    category: "DEVICES",
    impactExplanation:
      "Debounced interval for flushing in-memory device heartbeats to PostgreSQL (prevents per-heartbeat DB writes).",
  },
  telemetryRollupSeconds: {
    systemSettingKey: "telemetry.rollupSeconds",
    applyMode: "IMMEDIATE",
    category: "PERFORMANCE",
    impactExplanation:
      "Interval for persisting aggregated resource telemetry windows.",
  },
  liveUpdatesEnabled: {
    systemSettingKey: "realtime.liveUpdatesEnabled",
    applyMode: "IMMEDIATE",
    category: "PERFORMANCE",
    impactExplanation:
      "Controls optional Server-Sent Events (SSE) streams on Live Attendance / Operations pages.",
  },
  sseMaxConnections: {
    systemSettingKey: "realtime.sseMaxConnections",
    applyMode: "IMMEDIATE",
    category: "PERFORMANCE",
    impactExplanation:
      "Hard cap on concurrent SSE browser streams.",
  },
  dashboardCacheTtlSeconds: {
    systemSettingKey: "dashboard.cacheTtlSeconds",
    applyMode: "IMMEDIATE",
    category: "PERFORMANCE",
    impactExplanation:
      "TTL for cached executive dashboard snapshots to avoid repetitive aggregate queries.",
  },
};

async function directorySizeBytes(dirPath: string): Promise<number> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await directorySizeBytes(full);
      } else if (entry.isFile()) {
        const st = await fs.stat(full);
        total += st.size;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function sortTopEntries(
  record: Record<string, number>,
  limit = 10,
): Array<{ key: string; count: number }> {
  return Object.entries(record)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export async function getResourceControlCenterData(filters?: {
  process?: string;
  hours?: number;
}) {
  const prisma = getPrisma();
  const hours = Math.min(Math.max(filters?.hours ?? 24, 1), 720);
  const since = new Date(Date.now() - hours * 3_600_000);

  const liveSnapshot = telemetry.snapshot(false);
  const peaks = telemetry.getPeaks();

  const [
    activeSource,
    profiles,
    settings,
    rollups,
    dbSizeRows,
    tableSizeRows,
    pgConnRows,
    queueRows,
    scheduledJobs,
    devices,
    localAgents,
  ] = await Promise.all([
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.performanceProfile.findMany({ orderBy: { name: "asc" } }),
    prisma.systemSetting.findMany({ orderBy: { key: "asc" } }),
    prisma.resourceMetricRollup.findMany({
      where: {
        windowStart: { gte: since },
        ...(filters?.process ? { process: filters.process } : {}),
      },
      orderBy: { windowStart: "desc" },
      take: 120,
    }),
    prisma.$queryRaw<Array<{ size_bytes: bigint }>>`
      SELECT pg_database_size(current_database()) AS size_bytes
    `,
    prisma.$queryRaw<Array<{ relname: string; total_bytes: bigint }>>`
      SELECT c.relname::text AS relname,
             pg_total_relation_size(c.oid) AS total_bytes
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY pg_total_relation_size(c.oid) DESC
       LIMIT 12
    `,
    prisma.$queryRaw<Array<{ state: string | null; count: bigint }>>`
      SELECT state::text AS state, COUNT(*)::bigint AS count
        FROM pg_stat_activity
       WHERE datname = current_database()
       GROUP BY state
    `,
    prisma
      .$queryRaw<Array<{ name: string; state: string; count: bigint }>>`
        SELECT name::text AS name, state::text AS state, COUNT(*)::bigint AS count
          FROM pgboss.job
         GROUP BY name, state
      `
      .catch(() => [] as Array<{ name: string; state: string; count: bigint }>),
    prisma.scheduledJob.findMany({ orderBy: { name: "asc" } }),
    prisma.device.findMany({
      select: {
        id: true,
        code: true,
        name: true,
        connectionState: true,
        acquisitionPaused: true,
        lastHeartbeatAt: true,
        lastTransactionAt: true,
      },
      orderBy: { code: "asc" },
    }),
    prisma.localAgent.findMany({
      select: {
        id: true,
        name: true,
        status: true,
        lastSeenAt: true,
        lastUploadAt: true,
        bufferedCount: true,
        syncIntervalSeconds: true,
      },
    }),
  ]);

  // Storage directory measurements
  const [storageReportsBytes, storageBackupsBytes, storageImportsBytes] =
    await Promise.all([
      directorySizeBytes(path.join(process.cwd(), "storage", "reports")),
      directorySizeBytes(path.join(process.cwd(), "storage", "backups")),
      directorySizeBytes(path.join(process.cwd(), "storage", "imports")),
    ]);

  // Aggregate queue counts
  let pendingJobs = 0;
  let activeJobs = 0;
  let failedJobs = 0;
  const byQueue: Record<
    string,
    { created: number; retry: number; active: number; completed: number; failed: number }
  > = {};

  for (const r of queueRows) {
    const c = Number(r.count);
    const entry =
      byQueue[r.name] ??
      (byQueue[r.name] = {
        created: 0,
        retry: 0,
        active: 0,
        completed: 0,
        failed: 0,
      });
    if (r.state === "created") {
      entry.created += c;
      pendingJobs += c;
    } else if (r.state === "retry") {
      entry.retry += c;
      pendingJobs += c;
    } else if (r.state === "active") {
      entry.active += c;
      activeJobs += c;
    } else if (r.state === "completed") {
      entry.completed += c;
    } else if (r.state === "failed" || r.name.startsWith("dlq.")) {
      entry.failed += c;
      failedJobs += c;
    }
  }

  // Merge historical + live top consumers
  const mergedRoutes: Record<string, number> = { ...liveSnapshot.httpByRoute };
  const mergedDevices: Record<string, number> = {
    ...liveSnapshot.requestsByDevice,
  };
  const mergedSources: Record<string, number> = {
    ...liveSnapshot.requestsBySource,
  };
  const mergedAgents: Record<string, number> = {
    ...liveSnapshot.requestsByAgent,
  };

  const idleRollups: Array<Record<string, unknown>> = [];
  let historicalPeakCpu = peaks.peakCpuPct;
  let historicalPeakRssMb = peaks.peakRssMb;

  for (const row of rollups) {
    const m = row.metrics as Record<string, unknown>;
    if (typeof m.cpuPct === "number" && m.cpuPct > historicalPeakCpu) {
      historicalPeakCpu = m.cpuPct;
    }
    if (typeof m.rssMb === "number" && m.rssMb > historicalPeakRssMb) {
      historicalPeakRssMb = m.rssMb;
    }
    if (m.isIdleWindow === true && idleRollups.length < 15) {
      idleRollups.push({
        process: row.process,
        windowStart: row.windowStart,
        cpuPct: m.cpuPct ?? 0,
        rssMb: m.rssMb ?? 0,
        dbQueries: m.dbQueries ?? 0,
        dbWrites: m.dbWrites ?? 0,
      });
    }
    const routes = (m.httpByRoute ?? {}) as Record<string, number>;
    for (const [k, v] of Object.entries(routes)) {
      mergedRoutes[k] = (mergedRoutes[k] ?? 0) + Number(v || 0);
    }
    const devs = (m.requestsByDevice ?? {}) as Record<string, number>;
    for (const [k, v] of Object.entries(devs)) {
      mergedDevices[k] = (mergedDevices[k] ?? 0) + Number(v || 0);
    }
    const srcs = (m.requestsBySource ?? {}) as Record<string, number>;
    for (const [k, v] of Object.entries(srcs)) {
      mergedSources[k] = (mergedSources[k] ?? 0) + Number(v || 0);
    }
    const ags = (m.requestsByAgent ?? {}) as Record<string, number>;
    for (const [k, v] of Object.entries(ags)) {
      mergedAgents[k] = (mergedAgents[k] ?? 0) + Number(v || 0);
    }
  }

  // Evaluate resource alerts against configured thresholds
  const settingsMap = new Map(settings.map((s) => [s.key, s.value]));
  const maxQueueDepth = Number(settingsMap.get("alerts.maxQueueDepth") ?? 5000);
  const maxIdleQpm = Number(
    settingsMap.get("alerts.maxIdleQueriesPerMin") ?? 15,
  );
  const resourceAlerts: Array<{
    code: string;
    severity: "INFO" | "WARNING" | "CRITICAL";
    message: string;
  }> = [];

  if (pendingJobs > maxQueueDepth) {
    resourceAlerts.push({
      code: "QUEUE_DEPTH_EXCEEDED",
      severity: "WARNING",
      message: `Pending job queue depth (${pendingJobs}) exceeds threshold (${maxQueueDepth}).`,
    });
  }
  if (failedJobs > 0) {
    resourceAlerts.push({
      code: "FAILED_JOBS_PRESENT",
      severity: "WARNING",
      message: `${failedJobs} failed/dead-letter jobs require operator inspection.`,
    });
  }
  if (liveSnapshot.eventLoopLagP95Ms > 100) {
    resourceAlerts.push({
      code: "EVENT_LOOP_LAG_HIGH",
      severity: "WARNING",
      message: `Node.js p95 event loop lag is ${liveSnapshot.eventLoopLagP95Ms} ms.`,
    });
  }
  if (liveSnapshot.isIdleWindow) {
    const qpm =
      (liveSnapshot.dbQueries / Math.max(1, liveSnapshot.windowSeconds)) * 60;
    if (qpm > maxIdleQpm) {
      resourceAlerts.push({
        code: "IDLE_DB_CHATTER_HIGH",
        severity: "WARNING",
        message: `Idle database query rate (${qpm.toFixed(1)}/min) exceeds budget (${maxIdleQpm}/min).`,
      });
    }
  }

  const activeProfile =
    profiles.find((p) => p.isActive) ?? profiles[0] ?? null;

  const dbSizeBytes = Number(dbSizeRows[0]?.size_bytes ?? 0n);
  const pgConnectionsTotal = pgConnRows.reduce(
    (acc, r) => acc + Number(r.count),
    0,
  );

  // Relative Pressure Score (0-100) — explicitly NOT a fabricated dollar bill!
  const cpuFactor = Math.min(40, liveSnapshot.cpuPct * 0.6);
  const memFactor = Math.min(30, (liveSnapshot.heapUsedMb / 512) * 30);
  const queueFactor = Math.min(20, (pendingJobs / Math.max(1, maxQueueDepth)) * 20);
  const sseFactor = Math.min(10, liveSnapshot.sseActiveConnections * 0.5);
  const relativePressureIndex = Math.round(
    cpuFactor + memFactor + queueFactor + sseFactor,
  );

  return {
    activeProfile,
    activeSource,
    maintenanceMode: Boolean(settingsMap.get("system.maintenanceMode")),
    liveUpdatesEnabled: Boolean(
      settingsMap.get("realtime.liveUpdatesEnabled"),
    ),
    applicationMeasured: {
      measurementKind: "APPLICATION_MEASURED" as const,
      liveWindow: liveSnapshot,
      peaks: {
        peakCpuPct: historicalPeakCpu,
        peakRssMb: historicalPeakRssMb,
      },
      idleBaselineHistory: idleRollups,
    },
    infrastructureMeasured: {
      measurementKind: "INFRASTRUCTURE_MEASURED" as const,
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      cpuCores: os.cpus().length,
      loadAvg1m5m15m: os.loadavg().map((n) => Number(n.toFixed(2))),
      osTotalMemoryMb: Math.round(os.totalmem() / 1048576),
      osFreeMemoryMb: Math.round(os.freemem() / 1048576),
      uptimeSeconds: Math.round(process.uptime()),
      storageBytes: {
        reports: storageReportsBytes,
        backups: storageBackupsBytes,
        imports: storageImportsBytes,
      },
    },
    databaseMeasured: {
      measurementKind: "DATABASE_MEASURED" as const,
      databaseSizeBytes: dbSizeBytes,
      connectionsTotal: pgConnectionsTotal,
      connectionsByState: pgConnRows.map((r) => ({
        state: r.state ?? "background",
        count: Number(r.count),
      })),
      topTables: tableSizeRows.map((t) => ({
        table: t.relname,
        bytes: Number(t.total_bytes),
      })),
    },
    queueMeasured: {
      measurementKind: "DATABASE_MEASURED" as const,
      pendingJobs,
      activeJobs,
      failedJobs,
      byQueue,
      scheduledJobs,
    },
    costControlIndicator: {
      measurementKind: "ESTIMATED_RELATIVE_INDICATOR" as const,
      relativePressureIndex,
      band:
        relativePressureIndex < 25
          ? "LOW"
          : relativePressureIndex < 60
            ? "MODERATE"
            : "HIGH",
      disclaimer:
        "Relative compute/DB/network pressure index (0–100) derived strictly from measured CPU, heap, queue depth, and active SSE streams. Cloud provider billing rates are never fabricated.",
    },
    topConsumers: {
      endpoints: sortTopEntries(mergedRoutes),
      devices: sortTopEntries(mergedDevices),
      sources: sortTopEntries(mergedSources),
      agents: sortTopEntries(mergedAgents),
    },
    devices,
    localAgents,
    resourceAlerts,
    rollups: rollups.slice(0, 60),
    settings,
    profiles,
  };
}

export async function previewPerformanceProfileSwitch(input: {
  profileName: string;
  customSettings?: Record<string, unknown>;
}) {
  const prisma = getPrisma();
  const profile = await prisma.performanceProfile.findUnique({
    where: { name: input.profileName },
  });
  if (!profile) {
    throw new AppError("PROFILE_NOT_FOUND", "Performance profile not found", 404);
  }

  const targetSettings = {
    ...(profile.settings as Record<string, unknown>),
    ...(input.customSettings ?? {}),
  };

  const currentSettings = await prisma.systemSetting.findMany();
  const currentMap = new Map(currentSettings.map((s) => [s.key, s.value]));

  const diffs: Array<{
    profileKey: string;
    systemSettingKey: string;
    currentValue: unknown;
    nextValue: unknown;
    changed: boolean;
    applyMode: "IMMEDIATE" | "RESTART_REQUIRED" | "INFRASTRUCTURE";
    impactExplanation: string;
  }> = [];

  for (const [profileKey, nextVal] of Object.entries(targetSettings)) {
    const meta = PROFILE_FIELD_MAP[profileKey];
    if (!meta) continue;
    const curVal = currentMap.get(meta.systemSettingKey);
    const changed = JSON.stringify(curVal) !== JSON.stringify(nextVal);
    diffs.push({
      profileKey,
      systemSettingKey: meta.systemSettingKey,
      currentValue: curVal ?? null,
      nextValue: nextVal,
      changed,
      applyMode: meta.applyMode,
      impactExplanation: meta.impactExplanation,
    });
  }

  return {
    profileName: profile.name,
    kind: profile.kind,
    calculationAccuracyImpact:
      "NONE — Canonical attendance engine results are 100% deterministic and identical across all performance profiles (§14).",
    changesCount: diffs.filter((d) => d.changed).length,
    immediateCount: diffs.filter((d) => d.changed && d.applyMode === "IMMEDIATE")
      .length,
    restartRequiredCount: diffs.filter(
      (d) => d.changed && d.applyMode === "RESTART_REQUIRED",
    ).length,
    infrastructureCount: diffs.filter(
      (d) => d.changed && d.applyMode === "INFRASTRUCTURE",
    ).length,
    diffs,
  };
}

export async function applyPerformanceProfile(
  actor: AuthenticatedActor,
  input: {
    profileName: string;
    customSettings?: Record<string, unknown>;
    reason?: string;
  },
) {
  const prisma = getPrisma();
  const profile = await prisma.performanceProfile.findUnique({
    where: { name: input.profileName },
  });
  if (!profile) {
    throw new AppError("PROFILE_NOT_FOUND", "Performance profile not found", 404);
  }

  const mergedSettings = {
    ...(profile.settings as Record<string, unknown>),
    ...(input.customSettings ?? {}),
  };

  // Validate numeric bounds
  if (
    typeof mergedSettings.workerConcurrency === "number" &&
    (mergedSettings.workerConcurrency < 1 || mergedSettings.workerConcurrency > 32)
  ) {
    throw new AppError(
      "INVALID_PROFILE_SETTING",
      "workerConcurrency must be between 1 and 32",
      422,
    );
  }
  if (
    typeof mergedSettings.syncBatchSize === "number" &&
    (mergedSettings.syncBatchSize < 10 || mergedSettings.syncBatchSize > 10_000)
  ) {
    throw new AppError(
      "INVALID_PROFILE_SETTING",
      "syncBatchSize must be between 10 and 10000",
      422,
    );
  }

  const preview = await previewPerformanceProfileSwitch(input);

  await prisma.$transaction(async (tx) => {
    await tx.performanceProfile.updateMany({
      data: { isActive: false },
    });

    await tx.performanceProfile.update({
      where: { id: profile.id },
      data: {
        isActive: true,
        ...(profile.kind === "CUSTOM" && input.customSettings
          ? { settings: mergedSettings as never }
          : {}),
      },
    });

    const prevActive = await tx.systemSetting.findUnique({
      where: { key: "performance.activeProfile" },
    });
    await tx.systemSetting.upsert({
      where: { key: "performance.activeProfile" },
      update: {
        value: profile.kind as never,
        version: { increment: 1 },
        updatedBy: actor.userId,
      },
      create: {
        key: "performance.activeProfile",
        value: profile.kind as never,
        category: "PERFORMANCE",
        applyMode: "IMMEDIATE",
        updatedBy: actor.userId,
      },
    });
    await tx.settingChangeHistory.create({
      data: {
        key: "performance.activeProfile",
        oldValue: (prevActive?.value ?? null) as never,
        newValue: profile.kind as never,
        changedBy: actor.userId,
        reason: input.reason ?? `Applied profile ${profile.name}`,
      },
    });

    for (const d of preview.diffs) {
      if (!d.changed) continue;
      const meta = PROFILE_FIELD_MAP[d.profileKey]!;
      await tx.systemSetting.upsert({
        where: { key: d.systemSettingKey },
        update: {
          value: d.nextValue as never,
          applyMode: d.applyMode,
          version: { increment: 1 },
          updatedBy: actor.userId,
        },
        create: {
          key: d.systemSettingKey,
          value: d.nextValue as never,
          category: meta.category,
          applyMode: d.applyMode,
          description: meta.impactExplanation,
          updatedBy: actor.userId,
        },
      });
      await tx.settingChangeHistory.create({
        data: {
          key: d.systemSettingKey,
          oldValue: (d.currentValue ?? null) as never,
          newValue: d.nextValue as never,
          changedBy: actor.userId,
          reason: input.reason ?? `Applied profile ${profile.name}`,
        },
      });
    }
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.performance_profile.apply",
    entityType: "PerformanceProfile",
    entityId: profile.id,
    after: {
      profileName: profile.name,
      kind: profile.kind,
      changesCount: preview.changesCount,
      restartRequiredCount: preview.restartRequiredCount,
      infrastructureCount: preview.infrastructureCount,
    },
  });

  return preview;
}

export async function restoreDefaultResourceSettings(actor: AuthenticatedActor) {
  const prisma = getPrisma();
  for (const seedProf of PERFORMANCE_PROFILES_SEED) {
    await prisma.performanceProfile.upsert({
      where: { name: seedProf.name },
      update: { settings: seedProf.settings },
      create: {
        kind: seedProf.kind,
        name: seedProf.name,
        settings: seedProf.settings,
        isActive: seedProf.isActive,
      },
    });
  }
  return applyPerformanceProfile(actor, {
    profileName: "Resource Saver",
    reason: "Restored safe default Resource Saver configuration (§14 / §23.6)",
  });
}

export async function updateSystemSettingValue(
  actor: AuthenticatedActor,
  input: {
    key: string;
    value: unknown;
    reason?: string;
  },
) {
  const prisma = getPrisma();
  const existing = await prisma.systemSetting.findUnique({
    where: { key: input.key },
  });

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.systemSetting.upsert({
      where: { key: input.key },
      update: {
        value: input.value as never,
        version: { increment: 1 },
        updatedBy: actor.userId,
      },
      create: {
        key: input.key,
        value: input.value as never,
        category: existing?.category ?? "CUSTOM",
        applyMode: existing?.applyMode ?? "IMMEDIATE",
        updatedBy: actor.userId,
      },
    });

    await tx.settingChangeHistory.create({
      data: {
        key: input.key,
        oldValue: (existing?.value ?? null) as never,
        newValue: input.value as never,
        changedBy: actor.userId,
        reason: input.reason ?? "Manual setting update",
      },
    });

    return row;
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.system_setting.update",
    entityType: "SystemSetting",
    entityId: updated.key,
    before: existing?.value,
    after: updated.value,
    metadata: { applyMode: updated.applyMode, reason: input.reason },
  });

  return updated;
}

export async function toggleDeviceAcquisitionPause(
  actor: AuthenticatedActor,
  input: { deviceId: string; paused: boolean; reason?: string },
) {
  const prisma = getPrisma();
  const before = await prisma.device.findUnique({
    where: { id: input.deviceId },
  });
  if (!before) {
    throw new AppError("DEVICE_NOT_FOUND", "Device not found", 404);
  }

  const updated = await prisma.device.update({
    where: { id: input.deviceId },
    data: { acquisitionPaused: input.paused },
  });

  await recordAudit({
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    actorId: actor.userId,
    action: input.paused ? "device.acquisition.pause" : "device.acquisition.resume",
    entityType: "Device",
    entityId: updated.id,
    before: { acquisitionPaused: before.acquisitionPaused },
    after: { acquisitionPaused: updated.acquisitionPaused, reason: input.reason },
  });

  return updated;
}
