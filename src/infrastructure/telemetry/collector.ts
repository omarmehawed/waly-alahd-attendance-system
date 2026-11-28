import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import os from "node:os";

// =============================================================================
// §13.4 Lightweight Resource Instrumentation
// -----------------------------------------------------------------------------
// Zero DB writes per request/heartbeat! Pure in-memory low-cardinality counters
// that are snapshotted & flushed in bounded batches at configurable intervals.
// =============================================================================

export type ProcessKind = "web" | "worker" | "adms-gateway";

export interface TelemetryWindowSnapshot {
  process: ProcessKind;
  instanceId: string;
  windowStartIso: string;
  windowSeconds: number;
  measurementKind: "APPLICATION_MEASURED";
  cpuPct: number;
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  eventLoopLagP95Ms: number;
  eventLoopLagMaxMs: number;
  dbQueries: number;
  dbWrites: number;
  dbQueryMsTotal: number;
  dbQueryP95Ms: number;
  dbPoolTotal: number;
  dbPoolIdle: number;
  dbPoolWaiting: number;
  httpRequestsTotal: number;
  httpBytesIn: number;
  httpByRoute: Record<string, number>;
  requestsBySource: Record<string, number>;
  requestsByDevice: Record<string, number>;
  requestsByAgent: Record<string, number>;
  workerJobsCompleted: number;
  workerJobsFailed: number;
  workerRetries: number;
  syncLatencyLastMs: number | null;
  processingLatencyLastMs: number | null;
  reportLatencyLastMs: number | null;
  sseActiveConnections: number;
  isIdleWindow: boolean;
}

const MAX_CARDINALITY = 100;

function incrementBounded(map: Map<string, number>, key: string, delta = 1): void {
  if (map.has(key)) {
    map.set(key, (map.get(key) ?? 0) + delta);
    return;
  }
  if (map.size >= MAX_CARDINALITY) {
    map.set("__other__", (map.get("__other__") ?? 0) + delta);
    return;
  }
  map.set(key, delta);
}

class ResourceTelemetryCollector {
  private processKind: ProcessKind = "web";
  private readonly instanceId = `${os.hostname()}:${process.pid}`;
  private windowStartedAt = Date.now();
  private lastCpuUsage = process.cpuUsage();
  private lastCpuTimeNs = process.hrtime.bigint();
  private loopHistogram: IntervalHistogram | null = null;

  private dbQueries = 0;
  private dbWrites = 0;
  private dbQueryMsTotal = 0;
  private dbLatencySamples: number[] = [];
  private poolStatsProvider:
    | (() => { total: number; idle: number; waiting: number })
    | null = null;

  private httpRequestsTotal = 0;
  private httpBytesIn = 0;
  private httpByRoute = new Map<string, number>();
  private requestsBySource = new Map<string, number>();
  private requestsByDevice = new Map<string, number>();
  private requestsByAgent = new Map<string, number>();

  private workerJobsCompleted = 0;
  private workerJobsFailed = 0;
  private workerRetries = 0;

  private syncLatencyLastMs: number | null = null;
  private processingLatencyLastMs: number | null = null;
  private reportLatencyLastMs: number | null = null;
  private sseActiveConnections = 0;

  private peakRssMb = 0;
  private peakCpuPct = 0;

  init(processKind: ProcessKind): void {
    this.processKind = processKind;
    if (!this.loopHistogram) {
      this.loopHistogram = monitorEventLoopDelay({ resolution: 20 });
      this.loopHistogram.enable();
    }
  }

  registerPoolStats(
    fn: () => { total: number; idle: number; waiting: number },
  ): void {
    this.poolStatsProvider = fn;
  }

  recordDbQuery(sql: string, durationMs: number): void {
    this.dbQueries += 1;
    const trimmed = sql.trimStart().slice(0, 12).toUpperCase();
    if (
      trimmed.startsWith("INSERT") ||
      trimmed.startsWith("UPDATE") ||
      trimmed.startsWith("DELETE")
    ) {
      this.dbWrites += 1;
    }
    this.dbQueryMsTotal += durationMs;
    if (this.dbLatencySamples.length < 512) {
      this.dbLatencySamples.push(durationMs);
    }
  }

  recordHttpRequest(routePattern: string, bytesIn = 0): void {
    this.httpRequestsTotal += 1;
    this.httpBytesIn += bytesIn;
    incrementBounded(this.httpByRoute, routePattern);
  }

  recordSourceRequest(source: string): void {
    incrementBounded(this.requestsBySource, source);
  }

  recordDeviceRequest(deviceKey: string): void {
    incrementBounded(this.requestsByDevice, deviceKey);
  }

  recordAgentRequest(agentKey: string): void {
    incrementBounded(this.requestsByAgent, agentKey);
  }

  recordWorkerJob(outcome: "completed" | "failed", retried = false): void {
    if (outcome === "completed") this.workerJobsCompleted += 1;
    else this.workerJobsFailed += 1;
    if (retried) this.workerRetries += 1;
  }

  recordSyncLatency(ms: number): void {
    this.syncLatencyLastMs = Math.round(ms);
  }

  recordProcessingLatency(ms: number): void {
    this.processingLatencyLastMs = Math.round(ms);
  }

  recordReportLatency(ms: number): void {
    this.reportLatencyLastMs = Math.round(ms);
  }

  adjustSseConnections(delta: number): number {
    this.sseActiveConnections = Math.max(0, this.sseActiveConnections + delta);
    return this.sseActiveConnections;
  }

  getSseConnections(): number {
    return this.sseActiveConnections;
  }

  getPeaks(): { peakRssMb: number; peakCpuPct: number } {
    return { peakRssMb: this.peakRssMb, peakCpuPct: this.peakCpuPct };
  }

  /**
   * Captures current metrics without resetting rolling counters (for live read)
   * or resets window counters when `resetWindow = true` (for periodic rollup).
   */
  snapshot(resetWindow = false): TelemetryWindowSnapshot {
    const now = Date.now();
    const windowSeconds = Math.max(
      1,
      Math.round((now - this.windowStartedAt) / 1000),
    );
    const nowHr = process.hrtime.bigint();
    const elapsedUs = Number(nowHr - this.lastCpuTimeNs) / 1000;
    const cpuDelta = process.cpuUsage(this.lastCpuUsage);
    const cpuPct =
      elapsedUs > 0
        ? Number((((cpuDelta.user + cpuDelta.system) / elapsedUs) * 100).toFixed(2))
        : 0;

    const mem = process.memoryUsage();
    const rssMb = Number((mem.rss / 1048576).toFixed(2));
    const heapUsedMb = Number((mem.heapUsed / 1048576).toFixed(2));
    const heapTotalMb = Number((mem.heapTotal / 1048576).toFixed(2));

    if (rssMb > this.peakRssMb) this.peakRssMb = rssMb;
    if (cpuPct > this.peakCpuPct) this.peakCpuPct = cpuPct;

    const lagP95Ms = this.loopHistogram
      ? Number((this.loopHistogram.percentile(95) / 1e6).toFixed(2))
      : 0;
    const lagMaxMs = this.loopHistogram
      ? Number((this.loopHistogram.max / 1e6).toFixed(2))
      : 0;

    const sortedDb = [...this.dbLatencySamples].sort((a, b) => a - b);
    const dbQueryP95Ms =
      sortedDb.length > 0
        ? Number(
            (
              sortedDb[Math.min(sortedDb.length - 1, Math.floor(sortedDb.length * 0.95))] ??
              0
            ).toFixed(2),
          )
        : 0;

    const pool = this.poolStatsProvider?.() ?? { total: 0, idle: 0, waiting: 0 };

    const snap: TelemetryWindowSnapshot = {
      process: this.processKind,
      instanceId: this.instanceId,
      windowStartIso: new Date(this.windowStartedAt).toISOString(),
      windowSeconds,
      measurementKind: "APPLICATION_MEASURED",
      cpuPct,
      rssMb,
      heapUsedMb,
      heapTotalMb,
      eventLoopLagP95Ms: Number.isFinite(lagP95Ms) ? lagP95Ms : 0,
      eventLoopLagMaxMs: Number.isFinite(lagMaxMs) ? lagMaxMs : 0,
      dbQueries: this.dbQueries,
      dbWrites: this.dbWrites,
      dbQueryMsTotal: Number(this.dbQueryMsTotal.toFixed(2)),
      dbQueryP95Ms,
      dbPoolTotal: pool.total,
      dbPoolIdle: pool.idle,
      dbPoolWaiting: pool.waiting,
      httpRequestsTotal: this.httpRequestsTotal,
      httpBytesIn: this.httpBytesIn,
      httpByRoute: Object.fromEntries(this.httpByRoute),
      requestsBySource: Object.fromEntries(this.requestsBySource),
      requestsByDevice: Object.fromEntries(this.requestsByDevice),
      requestsByAgent: Object.fromEntries(this.requestsByAgent),
      workerJobsCompleted: this.workerJobsCompleted,
      workerJobsFailed: this.workerJobsFailed,
      workerRetries: this.workerRetries,
      syncLatencyLastMs: this.syncLatencyLastMs,
      processingLatencyLastMs: this.processingLatencyLastMs,
      reportLatencyLastMs: this.reportLatencyLastMs,
      sseActiveConnections: this.sseActiveConnections,
      isIdleWindow:
        this.httpRequestsTotal === 0 &&
        this.workerJobsCompleted === 0 &&
        this.workerJobsFailed === 0 &&
        this.sseActiveConnections === 0,
    };

    if (resetWindow) {
      this.windowStartedAt = now;
      this.lastCpuUsage = process.cpuUsage();
      this.lastCpuTimeNs = nowHr;
      this.loopHistogram?.reset();
      this.dbQueries = 0;
      this.dbWrites = 0;
      this.dbQueryMsTotal = 0;
      this.dbLatencySamples = [];
      this.httpRequestsTotal = 0;
      this.httpBytesIn = 0;
      this.httpByRoute.clear();
      this.requestsBySource.clear();
      this.requestsByDevice.clear();
      this.requestsByAgent.clear();
      this.workerJobsCompleted = 0;
      this.workerJobsFailed = 0;
      this.workerRetries = 0;
    }

    return snap;
  }
}

const globalForTelemetry = globalThis as unknown as {
  __walyTelemetry?: ResourceTelemetryCollector;
};

export const telemetry =
  globalForTelemetry.__walyTelemetry ??
  (globalForTelemetry.__walyTelemetry = new ResourceTelemetryCollector());
