import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertPermission, buildScopeFilter } from "@/security/rbac";
import { processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/raw-events",
    permission: "raw_events:view",
    querySchema: z.object({
      devicePin: z.string().optional(),
      deviceId: z.string().uuid().optional(),
      sourceKind: z.string().optional(),
      processingStatus: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(250).default(100),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "raw_events:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });

    const rows = await prisma.rawPunchEvent.findMany({
      where: {
        ...scope,
        ...(query.devicePin ? { devicePin: query.devicePin } : {}),
        ...(query.deviceId ? { deviceId: query.deviceId } : {}),
        ...(query.sourceKind ? { sourceKind: query.sourceKind as never } : {}),
        ...(query.processingStatus
          ? { processingStatus: query.processingStatus as never }
          : {}),
      },
      orderBy: { occurredAt: "desc" },
      take: query.limit,
    });

    const ids = rows.map((r) => r.id);
    const interpreted =
      ids.length > 0
        ? await prisma.interpretedPunch.findMany({
            where: { rawEventId: { in: ids }, isCurrent: true },
          })
        : [];
    const interpMap = new Map(interpreted.map((i) => [i.rawEventId, i]));

    return {
      rows: rows.map((r) => ({
        ...r,
        currentInterpretation: interpMap.get(r.id) ?? null,
      })),
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/raw-events",
    permission: "raw_events:exclude",
    bodySchema: z.object({
      rawEventId: z.string().uuid(),
      action: z.enum(["REPROCESS", "EXCLUDE", "INCLUDE"]),
      reason: z.string().min(3).max(400),
    }),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    const raw = await prisma.rawPunchEvent.findUnique({
      where: { id: body.rawEventId },
    });
    if (!raw) throw new AppError("NOT_FOUND", "Raw event not found", 404);

    assertPermission(actor, "raw_events:exclude", {
      organizationId: raw.organizationId,
    });

    if (body.action === "EXCLUDE" || body.action === "INCLUDE") {
      // Only processingStatus changes; raw payload remains 100% immutable (§17)!
      await prisma.rawPunchEvent.update({
        where: { id: raw.id },
        data: {
          processingStatus: body.action === "EXCLUDE" ? "EXCLUDED" : "PENDING",
        },
      });
    } else {
      await prisma.rawPunchEvent.update({
        where: { id: raw.id },
        data: { processingStatus: "PENDING" },
      });
    }

    await recordAudit({
      organizationId: raw.organizationId,
      actorId: actor.userId,
      action: `raw_event.${body.action.toLowerCase()}`,
      entityType: "RawPunchEvent",
      entityId: raw.id,
      after: { reason: body.reason },
    });

    if (raw.resolvedEmployeeId || body.action === "REPROCESS" || body.action === "INCLUDE") {
      await processIngestedRawEvents({
        organizationId: raw.organizationId,
        rawEventIds: [raw.id],
      });
    }

    return { ok: true };
  },
);
