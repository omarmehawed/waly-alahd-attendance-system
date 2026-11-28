import Database from "better-sqlite3";
import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";

// =============================================================================
// §07 Source A & §28 Standalone SQLite-Buffered ZKBio Time Local Agent
// -----------------------------------------------------------------------------
//  - Runs on the hospital computer/LAN alongside ZKBio Time.
//  - Pulls incremental transactions using a persistent SQLite cursor without
//    ever writing to or modifying the ZKBio Time database!
//  - Buffers batches locally in SQLite when cloud/internet is offline and
//    retries with exponential backoff + jitter upon reconnection.
//  - Sends ZERO empty cloud requests when no new attendance records exist!
// =============================================================================

export interface LocalAgentConfig {
  sqlitePath: string;
  organizationId: string;
  cloudIngestUrl: string; // e.g. https://workforce.example.com/api/v1/ingest/zkbio
  agentApiKey: string;
  agentHmacSecret: string;
  zkbioApiUrl: string; // e.g. http://127.0.0.1:8090
  zkbioApiToken: string;
  batchSize?: number;
  timezone?: string;
}

export class ZkbioLocalBufferAgent {
  private db: Database.Database;
  private cfg: Required<LocalAgentConfig>;

  constructor(cfg: LocalAgentConfig) {
    mkdirSync(path.dirname(cfg.sqlitePath), { recursive: true });
    this.db = new Database(cfg.sqlitePath);
    this.db.pragma("journal_mode = WAL");
    this.cfg = {
      batchSize: 500,
      timezone: "Africa/Cairo",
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
        payload_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
    `);
  }

  getCursor(): string {
    const row = this.db
      .prepare("SELECT value FROM agent_state WHERE key = 'last_tx_id'")
      .get() as { value: string } | undefined;
    return row?.value ?? "0";
  }

  private setCursor(cursor: string): void {
    this.db
      .prepare(
        "INSERT INTO agent_state (key, value) VALUES ('last_tx_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(cursor);
  }

  enqueueOfflineBatch(cursorEnd: string, transactions: unknown[]): number {
    if (transactions.length === 0) return 0; // Never buffer empty batches!
    const payload = JSON.stringify({
      organizationId: this.cfg.organizationId,
      checkpointCursor: cursorEnd,
      transactions,
    });
    const info = this.db
      .prepare(
        "INSERT INTO buffered_batches (cursor_end, payload_json, created_at) VALUES (?, ?, ?)",
      )
      .run(cursorEnd, payload, new Date().toISOString());
    this.setCursor(cursorEnd);
    return Number(info.lastInsertRowid);
  }

  getPendingBatchCount(): number {
    const r = this.db
      .prepare("SELECT COUNT(*) as cnt FROM buffered_batches")
      .get() as { cnt: number };
    return r.cnt;
  }

  private signBody(tsSec: number, rawBody: string): string {
    return createHmac("sha256", this.cfg.agentHmacSecret)
      .update(`${tsSec}.${rawBody}`)
      .digest("hex");
  }

  async flushBufferedBatches(
    fetchImpl: typeof fetch = fetch,
    nowMs = Date.now(),
  ): Promise<{ uploadedBatches: number; remainingBatches: number }> {
    const due = this.db
      .prepare(
        "SELECT id, payload_json, attempts FROM buffered_batches WHERE next_attempt_ms <= ? ORDER BY id ASC LIMIT 10",
      )
      .all(nowMs) as Array<{ id: number; payload_json: string; attempts: number }>;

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
          this.db
            .prepare("DELETE FROM buffered_batches WHERE id = ?")
            .run(row.id);
          uploadedBatches += 1;
        } else {
          this.scheduleRetry(row.id, row.attempts + 1, nowMs);
          break; // Stop batch drain on server rejection/outage to prevent retry storm (§28)
        }
      } catch {
        this.scheduleRetry(row.id, row.attempts + 1, nowMs);
        break;
      }
    }

    return {
      uploadedBatches,
      remainingBatches: this.getPendingBatchCount(),
    };
  }

  private scheduleRetry(id: number, attempts: number, nowMs: number): void {
    // Exponential backoff with jitter (10s .. max 15m)
    const baseMs = Math.min(900_000, 10_000 * 2 ** Math.min(8, attempts));
    const jittered = Math.round(baseMs * (0.75 + Math.random() * 0.5));
    this.db
      .prepare(
        "UPDATE buffered_batches SET attempts = ?, next_attempt_ms = ? WHERE id = ?",
      )
      .run(attempts, nowMs + jittered, id);
  }

  async pullIncrementalFromZkbio(fetchImpl: typeof fetch = fetch): Promise<number> {
    if (!this.cfg.zkbioApiUrl) return 0;
    const cursor = this.getCursor();
    const url = `${this.cfg.zkbioApiUrl.replace(/\/+$/, "")}/iclock/api/transactions/?page_size=${this.cfg.batchSize}&id__gt=${encodeURIComponent(cursor)}`;
    const res = await fetchImpl(url, {
      headers: this.cfg.zkbioApiToken
        ? { Authorization: `Token ${this.cfg.zkbioApiToken}` }
        : {},
    });
    if (!res.ok) {
      throw new Error(`ZKBio Time API returned HTTP ${res.status}`);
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
    return mapped.length;
  }

  close(): void {
    this.db.close();
  }
}

async function runCli() {
  const agent = new ZkbioLocalBufferAgent({
    sqlitePath: process.env.AGENT_SQLITE_PATH ?? "./agents/zkbio-local-agent/data/buffer.db",
    organizationId: process.env.AGENT_ORGANIZATION_ID ?? "",
    cloudIngestUrl: process.env.AGENT_CLOUD_INGEST_URL ?? "http://localhost:3000/api/v1/ingest/zkbio",
    agentApiKey: process.env.AGENT_API_KEY ?? "",
    agentHmacSecret: process.env.AGENT_HMAC_SECRET ?? "",
    zkbioApiUrl: process.env.ZKBIO_API_URL ?? "",
    zkbioApiToken: process.env.ZKBIO_API_TOKEN ?? "",
  });

  const intervalMs = Number(process.env.AGENT_SYNC_INTERVAL_SECONDS ?? "300") * 1000;
  console.log(`ZKBio Local Agent running (interval ${intervalMs / 1000}s)...`);

  const tick = async () => {
    try {
      await agent.pullIncrementalFromZkbio();
      await agent.flushBufferedBatches();
    } catch (err) {
      console.error("Agent cycle warning:", err instanceof Error ? err.message : err);
    }
  };

  await tick();
  setInterval(() => void tick(), intervalMs);
}

const isDirect = process.argv[1]?.includes("zkbio-local-agent");
if (isDirect) {
  void runCli();
}
