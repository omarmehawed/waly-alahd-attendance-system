import { NextResponse } from "next/server";

// =============================================================================
// §03 Direct Cloud ADMS Retired
// -----------------------------------------------------------------------------
// Public cloud ADMS endpoints are permanently disabled in production architecture.
// Returns HTTP 410 Gone (never "OK") so any unconfigured terminal retains its
// internal attendance logs safely without deleting them.
// Historical ADMS records in PostgreSQL remain 100% preserved.
// =============================================================================

const RETIRED_BODY =
  "ADMS_RETIRED: Direct cloud ADMS acquisition is retired. Use Local ZKBio Time Sync Agent or Manual USB File Import.\n";

export async function GET() {
  return new NextResponse(RETIRED_BODY, {
    status: 410,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function POST() {
  return new NextResponse(RETIRED_BODY, {
    status: 410,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
