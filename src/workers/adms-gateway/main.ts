import http from "node:http";
import { URL } from "node:url";
import { getEnv } from "@/lib/env";
import { getLogger } from "@/lib/logger";
import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import {
  admsState,
  handleAdmsCdataPost,
  handleAdmsDeviceCmdPost,
  handleAdmsGetRequest,
  handleAdmsHandshakeGet,
} from "@/modules/source-manager/adms.service";

// =============================================================================
// §03, §05 & §07 Source B: Independent Lightweight ADMS Gateway Process
//  - Loads ZERO Next.js / React bundles.
//  - Heartbeats stay in memory and flush to PostgreSQL at debounced intervals.
// =============================================================================

function readRequestBody(req: http.IncomingMessage, maxBytes = 4 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("ADMS payload exceeded 4MB limit"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createAdmsHttpServer() {
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url ?? "/", "http://localhost");
      const sn = u.searchParams.get("SN") ?? u.searchParams.get("sn");
      const ip =
        (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ??
        req.socket.remoteAddress ??
        null;

      if (u.pathname === "/iclock/ping") {
        const out = await handleAdmsGetRequest({ serial: sn, info: null, ipAddress: ip });
        res.writeHead(out.status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(out.status === 200 ? "OK\n" : out.body);
        return;
      }

      if (u.pathname === "/iclock/getrequest" && req.method === "GET") {
        const out = await handleAdmsGetRequest({
          serial: sn,
          info: u.searchParams.get("INFO"),
          ipAddress: ip,
        });
        res.writeHead(out.status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(out.body);
        return;
      }

      if (u.pathname === "/iclock/cdata" && req.method === "GET") {
        const out = await handleAdmsHandshakeGet({ serial: sn, ipAddress: ip });
        res.writeHead(out.status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(out.body);
        return;
      }

      if (u.pathname === "/iclock/cdata" && req.method === "POST") {
        const rawBody = await readRequestBody(req);
        const out = await handleAdmsCdataPost({
          serial: sn,
          table: u.searchParams.get("table"),
          rawBody,
          ipAddress: ip,
        });
        res.writeHead(out.status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(out.body);
        return;
      }

      if (u.pathname === "/iclock/devicecmd" && req.method === "POST") {
        const rawBody = await readRequestBody(req);
        const out = await handleAdmsDeviceCmdPost({ serial: sn, rawBody });
        res.writeHead(out.status, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(out.body);
        return;
      }

      if (u.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "adms-gateway" }));
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("NOT FOUND\n");
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("ERROR\n");
      getLogger("adms-gateway").error({ err }, "ADMS request error");
    }
  });
}

async function main() {
  const env = getEnv();
  const logger = getLogger("adms-gateway");
  initDb("adms-gateway");

  const server = createAdmsHttpServer();
  const flushTimer = setInterval(() => {
    admsState.flushHeartbeatsToDb().catch((err) =>
      logger.warn({ err }, "ADMS heartbeat flush error"),
    );
  }, env.ADMS_HEARTBEAT_FLUSH_SECONDS * 1000);
  flushTimer.unref();

  server.listen(env.ADMS_PORT, () => {
    logger.info({ port: env.ADMS_PORT }, "ADMS Push Gateway listening");
  });

  const shutdown = async () => {
    clearInterval(flushTimer);
    await admsState.flushHeartbeatsToDb().catch(() => undefined);
    server.close();
    await stopBoss();
    await closeDb();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isDirect = process.argv[1]?.includes("adms-gateway");
if (isDirect) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
