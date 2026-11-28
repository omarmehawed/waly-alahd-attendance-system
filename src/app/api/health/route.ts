import { NextResponse } from "next/server";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";

export async function GET() {
  telemetry.recordHttpRequest("/api/health");
  const start = performance.now();
  try {
    const prisma = getPrisma();
    const [activeSource, setup] = await Promise.all([
      prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
      prisma.setupState.findUnique({ where: { id: 1 } }),
    ]);

    return NextResponse.json({
      ok: true,
      status: "healthy",
      dbLatencyMs: Number((performance.now() - start).toFixed(2)),
      activeSourceMode: activeSource?.mode ?? "DISABLED",
      sourceConfigVersion: activeSource?.configVersion ?? 1,
      productionProcessingEnabled:
        activeSource?.productionProcessingEnabled ?? false,
      setupCompleted: setup?.completed ?? false,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        status: "unhealthy",
        error: err instanceof Error ? err.message : "Database unreachable",
      },
      { status: 503 },
    );
  }
}
