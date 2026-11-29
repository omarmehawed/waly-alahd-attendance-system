import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { resolveEffectiveCapabilities } from "@/modules/devices/capabilities";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/devices/[id]",
    permission: "devices:view",
  },
  async ({ params }) => {
    const prisma = getPrisma();
    const id = params.id!;
    const [
      device,
      activeSource,
      users,
      commands,
      healthLogs,
      rawEvents,
      mappings,
      audits,
      assignedRules,
      syncRuns,
    ] = await Promise.all([
      prisma.device.findUnique({
        where: { id },
        include: {
          branch: true,
          capabilities: true,
          configVersions: { orderBy: { version: "desc" } },
          groupMembers: { include: { group: true } },
        },
      }),
      prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
      prisma.deviceUser.findMany({ where: { deviceId: id }, take: 200 }),
      prisma.deviceCommand.findMany({
        where: { deviceId: id },
        include: { events: { orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.deviceHealthLog.findMany({
        where: { deviceId: id },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      prisma.rawPunchEvent.findMany({
        where: { deviceId: id },
        orderBy: { occurredAt: "desc" },
        take: 100,
      }),
      prisma.employeeDeviceMapping.findMany({
        where: { deviceId: id },
        include: {
          employee: {
            select: { employeeCode: true, fullName: true, fullNameAr: true },
          },
        },
        orderBy: { validFrom: "desc" },
        take: 100,
      }),
      prisma.auditLog.findMany({
        where: { entityId: id },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      prisma.ruleAssignment.findMany({
        where: { scopeType: "DEVICE", scopeId: id },
        include: { rule: true },
        orderBy: { effectiveFrom: "desc" },
      }),
      prisma.syncRun.findMany({
        where: { deviceId: id },
        orderBy: { startedAt: "desc" },
        take: 30,
      }),
    ]);

    if (!device) throw new AppError("NOT_FOUND", "Device not found", 404);
    const mode = activeSource?.mode ?? "DISABLED";

    return {
      device,
      activeSourceMode: mode,
      effectiveCapabilities: resolveEffectiveCapabilities(
        device.capabilities,
        mode,
        Boolean(device.serialNumber),
      ),
      users,
      commands,
      healthLogs,
      rawEvents,
      mappings,
      audits,
      assignedRules,
      syncRuns,
    };
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/devices/[id]",
    permission: "devices:manage",
    bodySchema: z.object({
      action: z.enum([
        "ACTIVATE",
        "DEACTIVATE",
        "PAUSE_ACQUISITION",
        "RESUME_ACQUISITION",
        "ARCHIVE",
        "SET_CAPABILITY",
      ]),
      capability: z.string().optional(),
      capabilityStatus: z
        .enum([
          "SUPPORTED",
          "UNSUPPORTED",
          "UNKNOWN",
          "REQUIRES_CONFIGURATION",
          "REQUIRES_LOCAL_ACCESS",
        ])
        .optional(),
    }),
  },
  async ({ actor, params, body }) => {
    const prisma = getPrisma();
    const id = params.id!;
    const dev = await prisma.device.findUnique({ where: { id } });
    if (!dev) throw new AppError("NOT_FOUND", "Device not found", 404);

    if (body.action === "SET_CAPABILITY" && body.capability && body.capabilityStatus) {
      await prisma.deviceCapability.upsert({
        where: {
          deviceId_capability: { deviceId: id, capability: body.capability },
        },
        update: { status: body.capabilityStatus, source: "ADMIN" },
        create: {
          deviceId: id,
          capability: body.capability,
          status: body.capabilityStatus,
          source: "ADMIN",
        },
      });
    } else {
      const data =
        body.action === "ACTIVATE"
          ? { isActive: true, status: "ACTIVE" as const }
          : body.action === "DEACTIVATE"
            ? { isActive: false, status: "INACTIVE" as const }
            : body.action === "PAUSE_ACQUISITION"
              ? { acquisitionPaused: true }
              : body.action === "RESUME_ACQUISITION"
                ? { acquisitionPaused: false }
                : { isActive: false, status: "ARCHIVED" as const };
      await prisma.device.update({ where: { id }, data });
      await prisma.$executeRaw`SELECT pg_notify('waly_device_config', ${id})`;
    }

    await recordAudit({
      organizationId: dev.organizationId,
      branchId: dev.branchId,
      actorId: actor.userId,
      action: `device.${body.action.toLowerCase()}`,
      entityType: "Device",
      entityId: id,
      after: body,
    });

    return { ok: true };
  },
);
