import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import {
  OpenAPIRegistry,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import {
  AuthorizationError,
  assertPermission,
  getOptionalSessionActor,
  type AuthenticatedActor,
  type TargetScope,
} from "@/security/rbac";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { getLogger } from "@/lib/logger";

extendZodWithOpenApi(z);

export const openApiRegistry = new OpenAPIRegistry();

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details?: unknown,
  ) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(
    {
      ok: true,
      data: serializeBigInt(data),
    },
    { status },
  );
}

export function serializeBigInt<T>(val: T): T {
  return JSON.parse(
    JSON.stringify(val, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  ) as T;
}

export interface ApiHandlerOptions<
  TBody extends z.ZodType | undefined = undefined,
  TQuery extends z.ZodType | undefined = undefined,
> {
  routePattern: string;
  permission?: string;
  resolveScope?: (ctx: {
    body: TBody extends z.ZodType ? z.infer<TBody> : undefined;
    query: TQuery extends z.ZodType ? z.infer<TQuery> : undefined;
    params: Record<string, string>;
  }) => TargetScope | undefined;
  bodySchema?: TBody;
  querySchema?: TQuery;
  allowPublic?: boolean;
}

export function apiHandler<
  TBody extends z.ZodType | undefined = undefined,
  TQuery extends z.ZodType | undefined = undefined,
>(
  opts: ApiHandlerOptions<TBody, TQuery>,
  fn: (ctx: {
    req: NextRequest;
    actor: AuthenticatedActor;
    body: TBody extends z.ZodType ? z.infer<TBody> : undefined;
    query: TQuery extends z.ZodType ? z.infer<TQuery> : undefined;
    params: Record<string, string>;
  }) => Promise<NextResponse | unknown>,
) {
  const logger = getLogger("api");
  return async (
    req: NextRequest,
    routeCtx?: { params?: Promise<Record<string, string>> },
  ): Promise<NextResponse> => {
    const contentLen = Number(req.headers.get("content-length") ?? "0") || 0;
    telemetry.recordHttpRequest(opts.routePattern, contentLen);

    try {
      const params = routeCtx?.params ? await routeCtx.params : {};
      const queryObj = Object.fromEntries(req.nextUrl.searchParams.entries());
      const query = opts.querySchema
        ? opts.querySchema.parse(queryObj)
        : undefined;

      let body: unknown = undefined;
      if (opts.bodySchema) {
        const rawJson = await req.json();
        body = opts.bodySchema.parse(rawJson);
      }

      const actor = await getOptionalSessionActor(req.headers);
      if (!opts.allowPublic) {
        const target = opts.resolveScope?.({
          body: body as never,
          query: query as never,
          params,
        });
        if (opts.permission) {
          assertPermission(actor, opts.permission, target);
        } else if (!actor) {
          throw new AuthorizationError(
            "Authentication required",
            401,
            "UNAUTHENTICATED",
          );
        }
      }

      const res = await fn({
        req,
        actor: actor!,
        body: body as never,
        query: query as never,
        params,
      });

      if (res instanceof NextResponse) return res;
      return ok(res);
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return NextResponse.json(
          { ok: false, error: { code: err.code, message: err.message } },
          { status: err.statusCode },
        );
      }
      if (err instanceof AppError) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: err.code,
              message: err.message,
              details: err.details,
            },
          },
          { status: err.statusCode },
        );
      }
      if (err instanceof ZodError) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Request validation failed",
              issues: err.issues,
            },
          },
          { status: 422 },
        );
      }
      logger.error({ err, route: opts.routePattern }, "Unhandled API error");
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INTERNAL_ERROR",
            message: "An unexpected internal error occurred",
          },
        },
        { status: 500 },
      );
    }
  };
}
