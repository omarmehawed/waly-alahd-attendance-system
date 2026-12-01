import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/lib/env";
import { telemetry, type ProcessKind } from "@/infrastructure/telemetry/collector";

const { Pool } = pg;

const SCHEMA_REV = "20261201-freeze-ssl";

/**
 * Explicitly normalizes `sslmode=prefer|require|verify-ca` to `verify-full`
 * (when `uselibpqcompat` is not specified) so `pg-connection-string` preserves
 * pg v8's exact current security semantics without emitting a Node.js
 * `SECURITY WARNING` in the Next.js dev console overlay.
 */
function normalizePgConnectionString(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (
      !parsed.searchParams.has("uselibpqcompat") &&
      (sslMode === "prefer" || sslMode === "require" || sslMode === "verify-ca")
    ) {
      parsed.searchParams.set("sslmode", "verify-full");
      return parsed.toString();
    }
  } catch {
    // Non-URL connection strings are passed through untouched.
  }
  return rawUrl;
}

interface DbSingleton {
  schemaRev: string;
  pool: pg.Pool;
  prisma: PrismaClient;
}

const globalForDb = globalThis as unknown as {
  __walyDb?: DbSingleton;
};

function createInstrumentedPool(processKind: ProcessKind): pg.Pool {
  const env = getEnv();
  const max =
    processKind === "worker"
      ? env.DB_POOL_MAX_WORKER
      : processKind === "adms-gateway"
        ? env.DB_POOL_MAX_ADMS
        : env.DB_POOL_MAX_WEB;

  const pool = new Pool({
    connectionString: normalizePgConnectionString(env.DATABASE_URL),
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: `waly-${processKind}`,
  });

  // Instrument client.query to measure exact SQL query count, writes, and latency
  // without storing individual rows per query (§13.4).
  pool.on("connect", (client) => {
    const origQuery = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as unknown as { query: (...args: unknown[]) => unknown }).query = (
      ...args: unknown[]
    ) => {
      const first = args[0];
      const sql =
        typeof first === "string"
          ? first
          : typeof first === "object" && first !== null && "text" in first
            ? String((first as { text: unknown }).text)
            : "";
      const start = performance.now();
      const lastArg = args[args.length - 1];
      if (typeof lastArg === "function") {
        args[args.length - 1] = (...cbArgs: unknown[]) => {
          telemetry.recordDbQuery(sql, performance.now() - start);
          return (lastArg as (...a: unknown[]) => unknown)(...cbArgs);
        };
        return origQuery(...args);
      }
      const res = origQuery(...args);
      if (res && typeof (res as Promise<unknown>).finally === "function") {
        return (res as Promise<unknown>).finally(() => {
          telemetry.recordDbQuery(sql, performance.now() - start);
        });
      }
      telemetry.recordDbQuery(sql, performance.now() - start);
      return res;
    };
  });

  telemetry.init(processKind);
  telemetry.registerPoolStats(() => ({
    total: pool.totalCount,
    idle: pool.idleCount,
    waiting: pool.waitingCount,
  }));

  return pool;
}

export function initDb(processKind: ProcessKind = "web"): DbSingleton {
  if (!globalForDb.__walyDb || globalForDb.__walyDb.schemaRev !== SCHEMA_REV) {
    const pool =
      globalForDb.__walyDb?.pool ?? createInstrumentedPool(processKind);
    const adapter = new PrismaPg(
      pool as unknown as ConstructorParameters<typeof PrismaPg>[0],
    );
    const prisma = new PrismaClient({ adapter });
    globalForDb.__walyDb = { schemaRev: SCHEMA_REV, pool, prisma };
  }
  return globalForDb.__walyDb;
}

export function getPrisma(): PrismaClient {
  return initDb().prisma;
}

export function getPgPool(): pg.Pool {
  return initDb().pool;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__walyDb) {
    const { prisma, pool } = globalForDb.__walyDb;
    globalForDb.__walyDb = undefined;
    await prisma.$disconnect();
    await pool.end();
  }
}
