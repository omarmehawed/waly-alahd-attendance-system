import Database from "better-sqlite3";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

// =============================================================================
// §06 & §07 Installable Windows Service: ZKBio Time Local Sync Agent
// -----------------------------------------------------------------------------
//  - Runs as a persistent Windows Service on the hospital LAN alongside ZKBio Time.
//  - Strictly separates `upstream_retrieved_cursor` (persisted atomically ONLY
//    after writing retrieved events to WAL SQLite) from `cloud_acknowledged_cursor`
//    (advanced ONLY after HTTP 200 durable acknowledgement from Attendance Server).
//  - Encrypts credentials at rest using AES-256-GCM (`EncryptedAgentConfigStore`).
//  - Sends ZERO empty batch uploads; reports low-frequency configurable health.
//  - Serves a localhost-only Configuration & Diagnostics Web UI (`127.0.0.1:4790`).
// =============================================================================

export interface LocalAgentConfig {
  sqlitePath: string;
  organizationId: string;
  cloudIngestUrl: string; // e.g. https://attendance.walyhospital.org/api/v1/ingest/zkbio
  agentApiKey: string;
  agentHmacSecret: string;
  zkbioApiUrl: string; // e.g. http://127.0.0.1:8090
  zkbioApiToken: string;
  batchSize?: number;
  timezone?: string;
  syncIntervalSeconds?: number;
  healthIntervalSeconds?: number;
}

export interface AgentDiagnosticEntry {
  id: number;
  level: "INFO" | "WARN" | "ERROR";
  message: string;
  createdAt: string;
}

export interface AgentRuntimeStatus {
  serviceStatus: "RUNNING" | "PAUSED" | "DEGRADED";
  upstreamRetrievedCursor: string;
  cloudAcknowledgedCursor: string;
  pendingBatches: number;
  pendingEvents: number;
  failedBatches: number;
  failedEvents: number;
  lastSuccessfulSyncAt: string | null;
  lastError: string | null;
  syncIntervalSeconds: number;
  healthIntervalSeconds: number;
}

// -----------------------------------------------------------------------------
// AES-256-GCM Encrypted Local Configuration Store (§06)
// -----------------------------------------------------------------------------
export class EncryptedAgentConfigStore {
  private configFilePath: string;
  private keyFilePath: string;

  constructor(baseDir: string) {
    mkdirSync(baseDir, { recursive: true });
    this.configFilePath = path.join(baseDir, "agent-config.enc.json");
    this.keyFilePath = path.join(baseDir, ".agent-master.key");
  }

  private resolveMasterKey(): Buffer {
    const envSecret = process.env.AGENT_MASTER_KEY;
    if (envSecret && envSecret.length >= 16) {
      return createHash("sha256").update(envSecret).digest();
    }
    if (!existsSync(this.keyFilePath)) {
      const seed = randomBytes(32).toString("hex");
      writeFileSync(this.keyFilePath, seed, { mode: 0o600 });
    }
    const rawKey = readFileSync(this.keyFilePath, "utf8").trim();
    return createHash("sha256")
      .update(`${os.hostname()}|${rawKey}`)
      .digest();
  }

  private encryptValue(plain: string): string {
    if (!plain) return "";
    const key = this.resolveMasterKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("hex")}.${tag.toString("hex")}.${enc.toString("hex")}`;
  }

  private decryptValue(packed: string): string {
    if (!packed) return "";
    const [ivHex, tagHex, encHex] = packed.split(".");
    if (!ivHex || !tagHex || !encHex) return "";
    const key = this.resolveMasterKey();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivHex, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(encHex, "hex")),
      decipher.final(),
    ]).toString("utf8");
  }

  save(cfg: Omit<LocalAgentConfig, "sqlitePath">): void {
    const stored = {
      organizationId: cfg.organizationId,
      cloudIngestUrl: cfg.cloudIngestUrl,
      zkbioApiUrl: cfg.zkbioApiUrl,
      batchSize: cfg.batchSize ?? 500,
      timezone: cfg.timezone ?? "Africa/Cairo",
      syncIntervalSeconds: cfg.syncIntervalSeconds ?? 300,
      healthIntervalSeconds: cfg.healthIntervalSeconds ?? 900,
      agentApiKeyEnc: this.encryptValue(cfg.agentApiKey),
      agentHmacSecretEnc: this.encryptValue(cfg.agentHmacSecret),
      zkbioApiTokenEnc: this.encryptValue(cfg.zkbioApiToken),
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(this.configFilePath, JSON.stringify(stored, null, 2), {
      mode: 0o600,
    });
  }

  load(sqlitePath: string): LocalAgentConfig {
    if (!existsSync(this.configFilePath)) {
      return {
        sqlitePath,
        organizationId: process.env.AGENT_ORGANIZATION_ID ?? "",
        cloudIngestUrl:
          process.env.AGENT_CLOUD_INGEST_URL ??
          "http://localhost:3000/api/v1/ingest/zkbio",
        agentApiKey: process.env.AGENT_API_KEY ?? "",
        agentHmacSecret: process.env.AGENT_HMAC_SECRET ?? "",
        zkbioApiUrl: process.env.ZKBIO_API_URL ?? "http://127.0.0.1:8090",
        zkbioApiToken: process.env.ZKBIO_API_TOKEN ?? "",
        batchSize: Number(process.env.AGENT_BATCH_SIZE ?? "500"),
        timezone: process.env.AGENT_TIMEZONE ?? "Africa/Cairo",
        syncIntervalSeconds: Number(
          process.env.AGENT_SYNC_INTERVAL_SECONDS ?? "300",
        ),
        healthIntervalSeconds: Number(
          process.env.AGENT_HEALTH_INTERVAL_SECONDS ?? "900",
        ),
      };
    }

    const raw = JSON.parse(readFileSync(this.configFilePath, "utf8")) as Record<
      string,
      unknown
    >;
    return {
      sqlitePath,
      organizationId: String(raw.organizationId ?? ""),
      cloudIngestUrl: String(raw.cloudIngestUrl ?? ""),
      zkbioApiUrl: String(raw.zkbioApiUrl ?? ""),
      batchSize: Number(raw.batchSize ?? 500),
      timezone: String(raw.timezone ?? "Africa/Cairo"),
      syncIntervalSeconds: Number(raw.syncIntervalSeconds ?? 300),
      healthIntervalSeconds: Number(raw.healthIntervalSeconds ?? 900),
      agentApiKey: this.decryptValue(String(raw.agentApiKeyEnc ?? "")),
      agentHmacSecret: this.decryptValue(String(raw.agentHmacSecretEnc ?? "")),
      zkbioApiToken: this.decryptValue(String(raw.zkbioApiTokenEnc ?? "")),
    };
  }
}

// -----------------------------------------------------------------------------
// Durable SQLite Buffer & Separated Cursor Engine (§06)
// -----------------------------------------------------------------------------
export class ZkbioLocalBufferAgent {
  private db: Database.Database;
  private cfg: Required<LocalAgentConfig>;
  private paused = false;

  constructor(cfg: LocalAgentConfig) {
    mkdirSync(path.dirname(cfg.sqlitePath), { recursive: true });
    this.db = new Database(cfg.sqlitePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.cfg = {
      batchSize: 500,
      timezone: "Africa/Cairo",
      syncIntervalSeconds: 300,
      healthIntervalSeconds: 900,
      ...cfg,
    };
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS buffered_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cursor_end TEXT NOT NULL,
        event_count INTEGER NOT NULL DEFAULT 1,
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_ms INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS diagnostic_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        level TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // Additive column safety if upgrading an existing local SQLite DB
    const cols = this.db
      .prepare("PRAGMA table_info(buffered_batches)")
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((c) => c.name));
    if (!colNames.has("event_count")) {
      this.db.exec(
        "ALTER TABLE buffered_batches ADD COLUMN event_count INTEGER NOT NULL DEFAULT 1",
      );
    }
    if (!colNames.has("last_error")) {
      this.db.exec("ALTER TABLE buffered_batches ADD COLUMN last_error TEXT");
    }
  }

  updateConfig(next: Partial<Omit<LocalAgentConfig, "sqlitePath">>): void {
    this.cfg = {
      ...this.cfg,
      ...next,
    };
    this.log("INFO", "Agent configuration updated.");
  }

  getConfigSnapshot(): Omit<
    Required<LocalAgentConfig>,
    "agentApiKey" | "agentHmacSecret" | "zkbioApiToken"
  > & {
    hasAgentApiKey: boolean;
    hasAgentHmacSecret: boolean;
    hasZkbioApiToken: boolean;
  } {
    return {
      sqlitePath: this.cfg.sqlitePath,
      organizationId: this.cfg.organizationId,
      cloudIngestUrl: this.cfg.cloudIngestUrl,
      zkbioApiUrl: this.cfg.zkbioApiUrl,
      batchSize: this.cfg.batchSize,
      timezone: this.cfg.timezone,
      syncIntervalSeconds: this.cfg.syncIntervalSeconds,
      healthIntervalSeconds: this.cfg.healthIntervalSeconds,
      hasAgentApiKey: Boolean(this.cfg.agentApiKey),
      hasAgentHmacSecret: Boolean(this.cfg.agentHmacSecret),
      hasZkbioApiToken: Boolean(this.cfg.zkbioApiToken),
    };
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.setState("service_paused", paused ? "1" : "0");
    this.log(
      "INFO",
      paused
        ? "Synchronization paused by administrator."
        : "Synchronization resumed by administrator.",
    );
  }

  isPaused(): boolean {
    const saved = this.getState("service_paused");
    return saved !== null ? saved === "1" : this.paused;
  }

  private getState(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM agent_state WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private setState(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO agent_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  log(level: "INFO" | "WARN" | "ERROR", message: string): void {
    this.db
      .prepare(
        "INSERT INTO diagnostic_logs (level, message, created_at) VALUES (?, ?, ?)",
      )
      .run(level, message.slice(0, 1000), new Date().toISOString());
    // Keep diagnostic log table bounded to latest 500 rows
    this.db.exec(`
      DELETE FROM diagnostic_logs
      WHERE id NOT IN (SELECT id FROM diagnostic_logs ORDER BY id DESC LIMIT 500)
    `);
  }

  getDiagnosticLogs(limit = 50): AgentDiagnosticEntry[] {
    return this.db
      .prepare(
        "SELECT id, level, message, created_at as createdAt FROM diagnostic_logs ORDER BY id DESC LIMIT ?",
      )
      .all(limit) as AgentDiagnosticEntry[];
  }

  /**
   * Upstream retrieved cursor (backward-compatible alias `getCursor()`).
   */
  getRetrievedCursor(): string {
    return (
      this.getState("upstream_retrieved_cursor") ??
      this.getState("last_tx_id") ??
      "0"
    );
  }

  getCursor(): string {
    return this.getRetrievedCursor();
  }

  /**
   * Cloud acknowledged cursor — advances ONLY after durable HTTP 200 ACK from server (§06)!
   */
  getAcknowledgedCursor(): string {
    return this.getState("cloud_acknowledged_cursor") ?? "0";
  }

  /**
   * Atomically persists retrieved transactions in SQLite BEFORE advancing `upstream_retrieved_cursor` (§06).
   */
  enqueueOfflineBatch(cursorEnd: string, transactions: unknown[]): number {
    if (transactions.length === 0) return 0; // Zero empty batches!
    const payload = JSON.stringify({
      organizationId: this.cfg.organizationId,
      checkpointCursor: cursorEnd,
      transactions,
    });

    const writeTx = this.db.transaction(() => {
      const info = this.db
        .prepare(
          "INSERT INTO buffered_batches (cursor_end, event_count, payload_json, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(
          cursorEnd,
          transactions.length,
          payload,
          new Date().toISOString(),
        );
      this.setState("upstream_retrieved_cursor", cursorEnd);
      this.setState("last_tx_id", cursorEnd);
      return Number(info.lastInsertRowid);
    });

    return writeTx();
  }

  getPendingBatchCount(): number {
    const r = this.db
      .prepare("SELECT COUNT(*) as cnt FROM buffered_batches")
      .get() as { cnt: number };
    return r.cnt;
  }

  getPendingEventCount(): number {
    const r = this.db
      .prepare(
        "SELECT COALESCE(SUM(event_count), 0) as cnt FROM buffered_batches",
      )
      .get() as { cnt: number };
    return r.cnt;
  }

  getFailedCounts(): { failedBatches: number; failedEvents: number } {
    const r = this.db
      .prepare(
        "SELECT COUNT(*) as batches, COALESCE(SUM(event_count), 0) as events FROM buffered_batches WHERE attempts >= 3",
      )
      .get() as { batches: number; events: number };
    return { failedBatches: r.batches, failedEvents: r.events };
  }

  getStatus(): AgentRuntimeStatus {
    const paused = this.isPaused();
    const { failedBatches, failedEvents } = this.getFailedCounts();
    const lastError = this.getState("last_error");
    return {
      serviceStatus: paused
        ? "PAUSED"
        : failedBatches > 0 || lastError
          ? "DEGRADED"
          : "RUNNING",
      upstreamRetrievedCursor: this.getRetrievedCursor(),
      cloudAcknowledgedCursor: this.getAcknowledgedCursor(),
      pendingBatches: this.getPendingBatchCount(),
      pendingEvents: this.getPendingEventCount(),
      failedBatches,
      failedEvents,
      lastSuccessfulSyncAt: this.getState("last_successful_sync_at"),
      lastError,
      syncIntervalSeconds: this.cfg.syncIntervalSeconds,
      healthIntervalSeconds: this.cfg.healthIntervalSeconds,
    };
  }

  private signBody(tsSec: number, rawBody: string): string {
    return createHmac("sha256", this.cfg.agentHmacSecret)
      .update(`${tsSec}.${rawBody}`)
      .digest("hex");
  }

  async flushBufferedBatches(
    fetchImpl: typeof fetch = fetch,
    nowMs = Date.now(),
  ): Promise<{
    uploadedBatches: number;
    remainingBatches: number;
    acknowledgedCursor: string;
  }> {
    const due = this.db
      .prepare(
        "SELECT id, cursor_end, event_count, payload_json, attempts FROM buffered_batches WHERE next_attempt_ms <= ? ORDER BY id ASC LIMIT 10",
      )
      .all(nowMs) as Array<{
      id: number;
      cursor_end: string;
      event_count: number;
      payload_json: string;
      attempts: number;
    }>;

    let uploadedBatches = 0;

    for (const row of due) {
      const tsSec = Math.floor(nowMs / 1000);
      const sig = this.signBody(tsSec, row.payload_json);

      try {
        const res = await fetchImpl(this.cfg.cloudIngestUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Agent-Key": this.cfg.agentApiKey,
            "X-Timestamp": String(tsSec),
            "X-Signature": sig,
          },
          body: row.payload_json,
        });

        if (res.ok) {
          // Durable cloud acknowledgement confirmed! Delete buffered batch and advance ACK cursor atomically (§06)
          const ackTx = this.db.transaction(() => {
            this.db
              .prepare("DELETE FROM buffered_batches WHERE id = ?")
              .run(row.id);
            this.setState("cloud_acknowledged_cursor", row.cursor_end);
            this.setState("last_successful_sync_at", new Date(nowMs).toISOString());
            this.setState("last_error", "");
          });
          ackTx();
          uploadedBatches += 1;
          this.log(
            "INFO",
            `Uploaded batch #${row.id} (${row.event_count} events) -> Cloud ACK cursor = ${row.cursor_end}`,
          );
        } else {
          const errText = `Server HTTP ${res.status}`;
          this.scheduleRetry(row.id, row.attempts + 1, nowMs, errText);
          this.setState("last_error", errText);
          this.log("WARN", `Cloud upload rejected (${errText}); scheduled retry.`);
          break; // Stop batch drain on server rejection/outage to prevent retry storm
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Network unreachable";
        this.scheduleRetry(row.id, row.attempts + 1, nowMs, msg);
        this.setState("last_error", msg);
        this.log("WARN", `Cloud upload network error (${msg}); buffered safely.`);
        break;
      }
    }

    return {
      uploadedBatches,
      remainingBatches: this.getPendingBatchCount(),
      acknowledgedCursor: this.getAcknowledgedCursor(),
    };
  }

  private scheduleRetry(
    id: number,
    attempts: number,
    nowMs: number,
    errorMsg: string,
  ): void {
    const baseMs = Math.min(900_000, 10_000 * 2 ** Math.min(8, attempts));
    const jittered = Math.round(baseMs * (0.75 + Math.random() * 0.5));
    this.db
      .prepare(
        "UPDATE buffered_batches SET attempts = ?, next_attempt_ms = ?, last_error = ? WHERE id = ?",
      )
      .run(attempts, nowMs + jittered, errorMsg.slice(0, 500), id);
  }

  async pullIncrementalFromZkbio(fetchImpl: typeof fetch = fetch): Promise<number> {
    if (!this.cfg.zkbioApiUrl) return 0;
    const cursor = this.getRetrievedCursor();
    const url = `${this.cfg.zkbioApiUrl.replace(/\/+$/, "")}/iclock/api/transactions/?page_size=${this.cfg.batchSize}&id__gt=${encodeURIComponent(cursor)}`;
    const res = await fetchImpl(url, {
      headers: this.cfg.zkbioApiToken
        ? { Authorization: `Token ${this.cfg.zkbioApiToken}` }
        : {},
    });
    if (!res.ok) {
      const msg = `ZKBio Time API returned HTTP ${res.status}`;
      this.setState("last_error", msg);
      this.log("ERROR", msg);
      throw new Error(msg);
    }
    const json = (await res.json()) as {
      data?: Array<Record<string, unknown>>;
    };
    const items = json.data ?? [];
    if (items.length === 0) return 0; // Zero empty cloud traffic when idle!

    const mapped = items.map((it) => ({
      id: String(it.id),
      emp_code: String(it.emp_code ?? ""),
      punch_time: String(it.punch_time ?? ""),
      punch_state: it.punch_state !== undefined ? String(it.punch_state) : null,
      verify_type: it.verify_type !== undefined ? String(it.verify_type) : null,
      terminal_sn: it.terminal_sn ? String(it.terminal_sn) : null,
      timezone: this.cfg.timezone,
    }));

    const maxId = String(items[items.length - 1]!.id);
    this.enqueueOfflineBatch(maxId, mapped);
    this.log(
      "INFO",
      `Retrieved ${mapped.length} transaction(s) from local ZKBio Time -> retrieved cursor = ${maxId}`,
    );
    return mapped.length;
  }

  async sendHealthHeartbeat(
    fetchImpl: typeof fetch = fetch,
    nowMs = Date.now(),
  ): Promise<{ ok: boolean; status?: number; error?: string }> {
    if (!this.cfg.cloudIngestUrl || !this.cfg.agentApiKey || !this.cfg.organizationId) {
      return { ok: false, error: "Server credentials or Organization ID missing" };
    }
    const { failedEvents } = this.getFailedCounts();
    const body = JSON.stringify({
      organizationId: this.cfg.organizationId,
      checkpointCursor: this.getAcknowledgedCursor() || "0",
      healthOnly: true,
      pendingCount: this.getPendingEventCount(),
      failedCount: failedEvents,
      transactions: [],
    });
    const tsSec = Math.floor(nowMs / 1000);
    const sig = this.signBody(tsSec, body);
    try {
      const res = await fetchImpl(this.cfg.cloudIngestUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Agent-Key": this.cfg.agentApiKey,
          "X-Timestamp": String(tsSec),
          "X-Signature": sig,
        },
        body,
      });
      return { ok: res.ok, status: res.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Connection failed",
      };
    }
  }

  async testLocalZkbioConnection(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ ok: boolean; message: string }> {
    if (!this.cfg.zkbioApiUrl) {
      return { ok: false, message: "Local ZKBio Time URL is empty." };
    }
    try {
      const url = `${this.cfg.zkbioApiUrl.replace(/\/+$/, "")}/iclock/api/transactions/?page_size=1`;
      const res = await fetchImpl(url, {
        headers: this.cfg.zkbioApiToken
          ? { Authorization: `Token ${this.cfg.zkbioApiToken}` }
          : {},
      });
      if (res.ok) {
        this.log("INFO", "Local ZKBio Time API test succeeded (HTTP 200).");
        return {
          ok: true,
          message: "Connected to local ZKBio Time /iclock/api/transactions/ (HTTP 200).",
        };
      }
      return {
        ok: false,
        message: `Local ZKBio Time responded with HTTP ${res.status}. Verify URL and API Token.`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Failed to reach local ZKBio Time",
      };
    }
  }

  async testAttendanceServerConnection(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ ok: boolean; message: string }> {
    const hb = await this.sendHealthHeartbeat(fetchImpl);
    if (hb.ok) {
      this.log("INFO", "Attendance Server signed heartbeat test succeeded.");
      return {
        ok: true,
        message: "Authenticated with Attendance Server successfully (HTTP 200).",
      };
    }
    return {
      ok: false,
      message: hb.error ?? `Attendance Server rejected test with HTTP ${hb.status}`,
    };
  }

  close(): void {
    this.db.close();
  }
}

// -----------------------------------------------------------------------------
// §07 Localhost Admin Configuration & Diagnostics Web UI (`http://127.0.0.1:4790`)
// -----------------------------------------------------------------------------
function renderLocalAdminHtml(): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>Waly Al Ahd — ZKBio Local Sync Agent</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
    .wrap { max-width: 980px; margin: 0 auto; display: grid; gap: 16px; }
    .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; box-shadow: 0 1px 2px rgba(0,0,0,0.03); }
    h1 { margin: 0 0 4px; font-size: 20px; }
    h2 { margin: 0 0 12px; font-size: 15px; color: #1e293b; }
    .sub { color: #64748b; font-size: 13px; margin: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .stat { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; }
    .stat .lbl { font-size: 12px; color: #64748b; }
    .stat .val { font-size: 18px; font-weight: 700; margin-top: 4px; font-family: monospace; }
    label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; color: #334155; }
    input { width: 100%; box-sizing: border-box; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; }
    .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button { cursor: pointer; border: 1px solid #cbd5e1; background: #fff; color: #0f172a; padding: 8px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; }
    button.pri { background: #059669; border-color: #059669; color: #fff; }
    button.warn { background: #fffbeb; border-color: #fcd34d; color: #92400e; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .RUNNING { background: #dcfce7; color: #166534; }
    .PAUSED { background: #fef3c7; color: #92400e; }
    .DEGRADED { background: #fee2e2; color: #991b1b; }
    pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; font-size: 12px; max-height: 240px; overflow: auto; direction: ltr; text-align: left; }
    #msg { font-size: 13px; font-weight: 600; color: #047857; min-height: 18px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
      <div>
        <h1>وكيل المزامنة المحلي — مستشفى ولي العهد (ZKBio Local Sync Agent)</h1>
        <p class="sub">خدمة ويندوز محلية آمنة لمزامنة حركات ZKBio Time مع خادم الحضور والانصراف</p>
      </div>
      <span id="statusBadge" class="badge RUNNING">RUNNING</span>
    </div>

    <div class="card">
      <h2>مؤشرات التشغيل والحالة (Service Status & Cursors)</h2>
      <div class="grid">
        <div class="stat"><div class="lbl">حالة الخدمة (Service Status)</div><div class="val" id="stService">—</div></div>
        <div class="stat"><div class="lbl">آخر مزامنة ناجحة (Last Successful Sync)</div><div class="val" id="stLastSync" style="font-size:13px">—</div></div>
        <div class="stat"><div class="lbl">حركات بالانتظار (Pending Events)</div><div class="val" id="stPending">0</div></div>
        <div class="stat"><div class="lbl">حركات متعثرة (Failed Events)</div><div class="val" id="stFailed">0</div></div>
        <div class="stat"><div class="lbl">مؤشر القراءة المحلي (Retrieved Cursor)</div><div class="val" id="stRetCursor">0</div></div>
        <div class="stat"><div class="lbl">مؤشر تأكيد الخادم (Cloud ACK Cursor)</div><div class="val" id="stAckCursor">0</div></div>
      </div>
      <div class="btns">
        <button class="pri" onclick="act('SYNC_NOW')">مزامنة الآن (Synchronize Now)</button>
        <button onclick="act('START')">بدء المزامنة (Start Synchronization)</button>
        <button class="warn" onclick="act('PAUSE')">إيقاف مؤقت (Pause Synchronization)</button>
        <button onclick="act('TEST_LOCAL')">اختبار اتصال ZKBio المحلي (Test Local Connection)</button>
        <button onclick="act('TEST_SERVER')">اختبار اتصال خادم الحضور (Test Server Connection)</button>
      </div>
      <p id="msg"></p>
    </div>

    <div class="card">
      <h2>إعدادات الاتصال المشفرة (Encrypted Connection Configuration)</h2>
      <div class="grid">
        <div><label>رابط ZKBio Time المحلي (Local ZKBio Time URL)</label><input id="zkbioApiUrl" placeholder="http://127.0.0.1:8090" dir="ltr" /></div>
        <div><label>رمز API لبرنامج ZKBio Time (API Token)</label><input id="zkbioApiToken" type="password" placeholder="اتركه فارغاً للاحتفاظ بالرمز المحفوظ" dir="ltr" /></div>
        <div><label>رابط خادم الحضور (Attendance Server Ingest URL)</label><input id="cloudIngestUrl" placeholder="https://attendance.example.com/api/v1/ingest/zkbio" dir="ltr" /></div>
        <div><label>معرّف المؤسسة (Organization UUID)</label><input id="organizationId" dir="ltr" /></div>
        <div><label>مفتاح الوكيل (Agent API Key)</label><input id="agentApiKey" type="password" placeholder="اتركه فارغاً للاحتفاظ بالمفتاح المحفوظ" dir="ltr" /></div>
        <div><label>السر التوقيعي (Agent HMAC Secret)</label><input id="agentHmacSecret" type="password" placeholder="اتركه فارغاً للاحتفاظ بالسر المحفوظ" dir="ltr" /></div>
        <div><label>الفاصل الزمني للمزامنة بالثواني (Sync Interval Seconds)</label><input id="syncIntervalSeconds" type="number" min="30" max="3600" value="300" dir="ltr" /></div>
      </div>
      <div class="btns">
        <button class="pri" onclick="saveCfg()">حفظ الإعدادات المشفرة (Save Encrypted Config)</button>
      </div>
    </div>

    <div class="card">
      <h2>سجل التشخيص المحلي (Diagnostic Logs)</h2>
      <pre id="logsBox">Loading...</pre>
    </div>
  </div>
  <script>
    async function refresh() {
      const r = await fetch('/api/status').then(x => x.json());
      const st = r.status;
      document.getElementById('statusBadge').textContent = st.serviceStatus;
      document.getElementById('statusBadge').className = 'badge ' + st.serviceStatus;
      document.getElementById('stService').textContent = st.serviceStatus;
      document.getElementById('stLastSync').textContent = st.lastSuccessfulSyncAt || '—';
      document.getElementById('stPending').textContent = st.pendingEvents + ' (' + st.pendingBatches + ' batches)';
      document.getElementById('stFailed').textContent = st.failedEvents;
      document.getElementById('stRetCursor').textContent = st.upstreamRetrievedCursor;
      document.getElementById('stAckCursor').textContent = st.cloudAcknowledgedCursor;
      if (!document.getElementById('zkbioApiUrl').dataset.loaded) {
        document.getElementById('zkbioApiUrl').value = r.config.zkbioApiUrl || '';
        document.getElementById('cloudIngestUrl').value = r.config.cloudIngestUrl || '';
        document.getElementById('organizationId').value = r.config.organizationId || '';
        document.getElementById('syncIntervalSeconds').value = r.config.syncIntervalSeconds || 300;
        document.getElementById('zkbioApiUrl').dataset.loaded = '1';
      }
      document.getElementById('logsBox').textContent = (r.logs || [])
        .map(l => '[' + l.createdAt + '] [' + l.level + '] ' + l.message)
        .join('\\n') || 'No diagnostic logs yet.';
    }
    async function act(op) {
      document.getElementById('msg').textContent = '...';
      const r = await fetch('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op })
      }).then(x => x.json());
      document.getElementById('msg').textContent = r.message || (r.ok ? 'OK' : 'Error');
      await refresh();
    }
    async function saveCfg() {
      const body = {
        zkbioApiUrl: document.getElementById('zkbioApiUrl').value,
        zkbioApiToken: document.getElementById('zkbioApiToken').value,
        cloudIngestUrl: document.getElementById('cloudIngestUrl').value,
        organizationId: document.getElementById('organizationId').value,
        agentApiKey: document.getElementById('agentApiKey').value,
        agentHmacSecret: document.getElementById('agentHmacSecret').value,
        syncIntervalSeconds: Number(document.getElementById('syncIntervalSeconds').value || 300)
      };
      const r = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(x => x.json());
      document.getElementById('msg').textContent = r.message || 'Configuration saved.';
      document.getElementById('zkbioApiToken').value = '';
      document.getElementById('agentApiKey').value = '';
      document.getElementById('agentHmacSecret').value = '';
      await refresh();
    }
    refresh();
  </script>
</body>
</html>`;
}

export function startLocalAgentAdminServer(params: {
  agent: ZkbioLocalBufferAgent;
  store: EncryptedAgentConfigStore;
  port?: number;
  onSyncNow: () => Promise<{ pulled: number; uploadedBatches: number }>;
}): http.Server {
  const port = params.port ?? Number(process.env.AGENT_UI_PORT ?? "4790");

  const readJson = (req: http.IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += String(chunk);
        if (raw.length > 65_536) req.destroy();
      });
      req.on("end", () => {
        try {
          resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on("error", reject);
    });

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderLocalAdminHtml());
        return;
      }

      if (req.method === "GET" && req.url === "/api/status") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            status: params.agent.getStatus(),
            config: params.agent.getConfigSnapshot(),
            logs: params.agent.getDiagnosticLogs(60),
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/config") {
        const body = await readJson(req);
        const current = params.store.load(params.agent.getConfigSnapshot().sqlitePath);
        const merged = {
          organizationId: String(body.organizationId ?? current.organizationId),
          cloudIngestUrl: String(body.cloudIngestUrl ?? current.cloudIngestUrl),
          zkbioApiUrl: String(body.zkbioApiUrl ?? current.zkbioApiUrl),
          syncIntervalSeconds: Math.max(
            30,
            Number(body.syncIntervalSeconds ?? current.syncIntervalSeconds ?? 300),
          ),
          healthIntervalSeconds: current.healthIntervalSeconds ?? 900,
          batchSize: current.batchSize ?? 500,
          timezone: current.timezone ?? "Africa/Cairo",
          zkbioApiToken:
            typeof body.zkbioApiToken === "string" && body.zkbioApiToken.trim()
              ? body.zkbioApiToken.trim()
              : current.zkbioApiToken,
          agentApiKey:
            typeof body.agentApiKey === "string" && body.agentApiKey.trim()
              ? body.agentApiKey.trim()
              : current.agentApiKey,
          agentHmacSecret:
            typeof body.agentHmacSecret === "string" && body.agentHmacSecret.trim()
              ? body.agentHmacSecret.trim()
              : current.agentHmacSecret,
        };
        params.store.save(merged);
        params.agent.updateConfig(merged);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            message: "Encrypted configuration saved.",
          }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/api/action") {
        const body = await readJson(req);
        const op = String(body.op ?? "");
        if (op === "PAUSE") {
          params.agent.setPaused(true);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, message: "Synchronization paused." }));
          return;
        }
        if (op === "START") {
          params.agent.setPaused(false);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, message: "Synchronization started." }));
          return;
        }
        if (op === "SYNC_NOW") {
          const r = await params.onSyncNow();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: true,
              message: `Synchronized: retrieved ${r.pulled} event(s), uploaded ${r.uploadedBatches} batch(es).`,
            }),
          );
          return;
        }
        if (op === "TEST_LOCAL") {
          const r = await params.agent.testLocalZkbioConnection();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(r));
          return;
        }
        if (op === "TEST_SERVER") {
          const r = await params.agent.testAttendanceServerConnection();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(r));
          return;
        }
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, message: "Not found" }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          message: err instanceof Error ? err.message : "Internal agent error",
        }),
      );
    }
  });

  server.listen(port, "127.0.0.1");
  return server;
}

async function runServiceDaemon() {
  const dataDir = path.resolve(
    process.env.AGENT_DATA_DIR ?? "./agents/zkbio-local-agent/data",
  );
  const sqlitePath =
    process.env.AGENT_SQLITE_PATH ?? path.join(dataDir, "buffer.db");
  const store = new EncryptedAgentConfigStore(dataDir);
  const cfg = store.load(sqlitePath);
  const agent = new ZkbioLocalBufferAgent(cfg);

  let syncInProgress = false;
  let lastHealthMs = 0;

  const runSyncCycle = async (): Promise<{
    pulled: number;
    uploadedBatches: number;
  }> => {
    if (syncInProgress) return { pulled: 0, uploadedBatches: 0 };
    syncInProgress = true;
    try {
      const pulled = await agent.pullIncrementalFromZkbio();
      const flushed = await agent.flushBufferedBatches();
      return { pulled, uploadedBatches: flushed.uploadedBatches };
    } finally {
      syncInProgress = false;
    }
  };

  const uiPort = Number(process.env.AGENT_UI_PORT ?? "4790");
  startLocalAgentAdminServer({
    agent,
    store,
    port: uiPort,
    onSyncNow: runSyncCycle,
  });

  agent.log(
    "INFO",
    `Windows Local Sync Agent started. Admin UI listening on http://127.0.0.1:${uiPort}`,
  );
  console.log(
    `ZKBio Local Sync Agent running. Admin UI: http://127.0.0.1:${uiPort}`,
  );

  const daemonLoop = async () => {
    if (!agent.isPaused()) {
      try {
        await runSyncCycle();
      } catch (err) {
        console.error(
          "Agent sync warning:",
          err instanceof Error ? err.message : err,
        );
      }
    }
    const status = agent.getStatus();
    if (Date.now() - lastHealthMs >= status.healthIntervalSeconds * 1000) {
      lastHealthMs = Date.now();
      await agent.sendHealthHeartbeat();
    }
    const nextIntervalMs = Math.max(30_000, status.syncIntervalSeconds * 1000);
    setTimeout(() => void daemonLoop(), nextIntervalMs);
  };

  await daemonLoop();
}

const isDirect = process.argv[1]?.includes("zkbio-local-agent");
if (isDirect) {
  void runServiceDaemon();
}
