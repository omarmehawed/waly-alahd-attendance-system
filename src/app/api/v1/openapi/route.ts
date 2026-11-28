import { NextResponse } from "next/server";
import { buildOpenApiDocument } from "@/modules/administration/openapi-spec";

export async function GET() {
  const doc = buildOpenApiDocument();
  return NextResponse.json(doc);
}
