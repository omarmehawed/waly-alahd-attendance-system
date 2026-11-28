import { NextResponse, type NextRequest } from "next/server";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { getOptionalSessionActor } from "@/security/rbac";

// =============================================================================
// §11 & §28 Optional Connection-Capped SSE Endpoint
//  - Disabled by default in RESOURCE_SAVER profile (`realtime.liveUpdatesEnabled = false`).
//  - Hard connection cap (`realtime.sseMaxConnections`).
//  - Zero database polling per client!
// =============================================================================

export async function GET(req: NextRequest) {
  const actor = await getOptionalSessionActor(req.headers);
  if (!actor) {
    return NextResponse.json({ ok: false, error: "Unauthenticated" }, { status: 401 });
  }

  const prisma = getPrisma();
  const [liveSetting, maxSetting] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: "realtime.liveUpdatesEnabled" } }),
    prisma.systemSetting.findUnique({ where: { key: "realtime.sseMaxConnections" } }),
  ]);

  if (!liveSetting || liveSetting.value !== true) {
    return NextResponse.json(
      { ok: false, error: "Live SSE updates are disabled in current performance profile" },
      { status: 409 },
    );
  }

  const maxConn = Number(maxSetting?.value ?? 10) || 10;
  if (telemetry.getSseConnections() >= maxConn) {
    return NextResponse.json(
      { ok: false, error: "SSE connection cap reached" },
      { status: 429 },
    );
  }

  telemetry.adjustSseConnections(1);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`),
      );

      const keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
        } catch {
          clearInterval(keepAlive);
        }
      }, 30_000);

      req.signal.addEventListener("abort", () => {
        clearInterval(keepAlive);
        telemetry.adjustSseConnections(-1);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
