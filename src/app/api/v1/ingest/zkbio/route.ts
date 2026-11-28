import { NextResponse, type NextRequest } from "next/server";
import { authenticateAndIngestZkbioAgentBatch } from "@/modules/source-manager/zkbio.service";
import { AppError } from "@/shared/api/kit";
import { ZodError } from "zod";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const res = await authenticateAndIngestZkbioAgentBatch({
      agentKeyHeader: req.headers.get("x-agent-key"),
      timestampHeader: req.headers.get("x-timestamp"),
      signatureHeader: req.headers.get("x-signature"),
      rawBody,
    });
    return NextResponse.json({ ok: true, data: res });
  } catch (err) {
    if (err instanceof AppError) {
      return NextResponse.json(
        { ok: false, error: { code: err.code, message: err.message } },
        { status: err.statusCode },
      );
    }
    if (err instanceof ZodError) {
      return NextResponse.json(
        { ok: false, error: { code: "VALIDATION_ERROR", issues: err.issues } },
        { status: 422 },
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: "INGEST_FAILED", message: err instanceof Error ? err.message : "Failed" } },
      { status: 500 },
    );
  }
}
