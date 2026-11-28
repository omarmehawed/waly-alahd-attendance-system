import { NextResponse, type NextRequest } from "next/server";
import {
  handleAdmsCdataPost,
  handleAdmsDeviceCmdPost,
  handleAdmsGetRequest,
  handleAdmsHandshakeGet,
} from "@/modules/source-manager/adms.service";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ endpoint: string }> },
) {
  const { endpoint } = await ctx.params;
  const sn =
    req.nextUrl.searchParams.get("SN") ?? req.nextUrl.searchParams.get("sn");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  if (endpoint === "cdata") {
    const out = await handleAdmsHandshakeGet({ serial: sn, ipAddress: ip });
    return new NextResponse(out.body, {
      status: out.status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  if (endpoint === "getrequest" || endpoint === "ping") {
    const out = await handleAdmsGetRequest({
      serial: sn,
      info: req.nextUrl.searchParams.get("INFO"),
      ipAddress: ip,
    });
    return new NextResponse(endpoint === "ping" && out.status === 200 ? "OK\n" : out.body, {
      status: out.status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new NextResponse("NOT FOUND\n", { status: 404 });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ endpoint: string }> },
) {
  const { endpoint } = await ctx.params;
  const sn =
    req.nextUrl.searchParams.get("SN") ?? req.nextUrl.searchParams.get("sn");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const rawBody = await req.text();

  if (endpoint === "cdata") {
    const out = await handleAdmsCdataPost({
      serial: sn,
      table: req.nextUrl.searchParams.get("table"),
      rawBody,
      ipAddress: ip,
    });
    return new NextResponse(out.body, {
      status: out.status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  if (endpoint === "devicecmd") {
    const out = await handleAdmsDeviceCmdPost({ serial: sn, rawBody });
    return new NextResponse(out.body, {
      status: out.status,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new NextResponse("NOT FOUND\n", { status: 404 });
}
