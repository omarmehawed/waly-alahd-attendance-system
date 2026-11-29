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
      search: z.string().optional(),
      deviceId: z.string().uuid().optional(),
      sourceKind: z.string().optional(),
      processingStatus: z.string().optional(),
      tabFilter: z
        .enum(["all", "live", "duplicates", "failed", "unmapped", "unknown_devices"])
        .optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(250).default(50),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "raw_events:view", {
      orgField: "organizationId",
      branchField: null,
      departmentField: null,
    });

    const searchTerm = (query.search ?? query.devicePin ?? "").trim();
    let extraWhere: Record<string, unknown> = {};

    if (query.tabFilter === "failed") {
      extraWhere = { processingStatus: { in: ["FAILED", "QUARANTINED"] } };
    } else if (query.tabFilter === "unmapped") {
      extraWhere = { resolvedEmployeeId: null };
    } else if (query.tabFilter === "unknown_devices") {
      extraWhere = { deviceId: null, isManual: false };
    } else if (query.tabFilter === "duplicates") {
      const [dupLinks, dupInterps] = await Promise.all([
        prisma.eventDuplicateLink.findMany({
          select: { duplicateEventId: true, primaryEventId: true },
          take: 500,
        }),
        prisma.interpretedPunch.findMany({
          where: { isCurrent: true, status: "EXCLUDED_DUPLICATE" },
          select: { rawEventId: true },
          take: 500,
        }),
      ]);
      const dupIds = [
        ...new Set([
          ...dupLinks.map((d) => d.duplicateEventId),
          ...dupInterps.map((i) => i.rawEventId),
        ]),
      ];
      extraWhere = {
        id: {
          in:
            dupIds.length > 0
              ? dupIds
              : ["00000000-0000-0000-0000-000000000000"],
        },
      };
    }

    const where = {
      ...scope,
      ...extraWhere,
      ...(searchTerm
        ? {
            OR: [
              { devicePin: { contains: searchTerm, mode: "insensitive" as const } },
              { deviceSerial: { contains: searchTerm, mode: "insensitive" as const } },
              { originalTimestamp: { contains: searchTerm, mode: "insensitive" as const } },
            ],
          }
        : {}),
      ...(query.deviceId ? { deviceId: query.deviceId } : {}),
      ...(query.sourceKind ? { sourceKind: query.sourceKind as never } : {}),
      ...(query.processingStatus
        ? { processingStatus: query.processingStatus as never }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      prisma.rawPunchEvent.findMany({
        where,
        orderBy: { occurredAt: "desc" },
        skip,
        take: query.limit,
      }),
      prisma.rawPunchEvent.count({ where }),
    ]);

    const ids = rows.map((r) => r.id);
    const empIds = [
      ...new Set(
        rows
          .map((r) => r.resolvedEmployeeId)
          .filter((x): x is string => Boolean(x)),
      ),
    ];
    const devIds = [
      ...new Set(
        rows.map((r) => r.deviceId).filter((x): x is string => Boolean(x)),
      ),
    ];

    const [interpreted, employees, devices] = await Promise.all([
      ids.length > 0
        ? prisma.interpretedPunch.findMany({
            where: { rawEventId: { in: ids }, isCurrent: true },
          })
        : [],
      empIds.length > 0
        ? prisma.employee.findMany({
            where: { id: { in: empIds } },
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              fullNameAr: true,
            },
          })
        : [],
      devIds.length > 0
        ? prisma.device.findMany({
            where: { id: { in: devIds } },
            select: { id: true, code: true, name: true },
          })
        : [],
    ]);
    const interpMap = new Map(interpreted.map((i) => [i.rawEventId, i]));
    const empMap = new Map(employees.map((e) => [e.id, e]));
    const devMap = new Map(devices.map((d) => [d.id, d]));

    return {
      total,
      page: query.page,
      limit: query.limit,
      rows: rows.map((r) => ({
        ...r,
        currentInterpretation: interpMap.get(r.id) ?? null,
        employee: r.resolvedEmployeeId
          ? (empMap.get(r.resolvedEmployeeId) ?? null)
          : null,
        device: r.deviceId ? (devMap.get(r.deviceId) ?? null) : null,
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
