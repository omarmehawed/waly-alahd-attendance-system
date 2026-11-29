import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  duplicateDeviceConfiguration,
  listDevicesWithCapabilities,
  upsertDevice,
  UpsertDeviceSchema,
} from "@/modules/devices/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/devices",
    permission: "devices:view",
    querySchema: z.object({
      branchId: z.string().uuid().optional(),
      status: z.string().optional(),
      includeMeta: z.coerce.boolean().optional(),
    }),
  },
  async ({ actor, query }) => {
    const base = await listDevicesWithCapabilities(actor, query);
    if (!query.includeMeta) return base;

    const prisma = getPrisma();
    const [deviceGroups, deviceUsers, recentCommands, healthLogs] =
      await Promise.all([
        prisma.deviceGroup.findMany({
          include: {
            members: { select: { deviceId: true } },
            _count: { select: { members: true } },
          },
          orderBy: { code: "asc" },
        }),
        prisma.deviceUser.findMany({
          orderBy: { lastSeenAt: "desc" },
          take: 150,
        }),
        prisma.deviceCommand.findMany({
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
        prisma.deviceHealthLog.findMany({
          orderBy: { createdAt: "desc" },
          take: 80,
        }),
      ]);
    const devMap = new Map(
      base.rows.map((d) => [d.id, { code: d.code, name: d.name }]),
    );
    return {
      ...base,
      deviceGroups,
      deviceUsers: deviceUsers.map((u) => ({
        ...u,
        device: devMap.get(u.deviceId) ?? null,
      })),
      recentCommands: recentCommands.map((c) => ({
        ...c,
        device: devMap.get(c.deviceId) ?? null,
      })),
      healthLogs: healthLogs.map((h) => ({
        ...h,
        device: devMap.get(h.deviceId) ?? null,
      })),
    };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/devices",
    permission: "devices:manage",
    bodySchema: z.union([
      UpsertDeviceSchema,
      z.object({
        duplicateFromId: z.string().uuid(),
        code: z.string().min(1).max(60),
        name: z.string().min(2).max(160),
        serialNumber: z.string().nullable().optional(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    if ("duplicateFromId" in body) {
      return duplicateDeviceConfiguration(
        actor,
        body.duplicateFromId,
        body.code,
        body.name,
        body.serialNumber,
      );
    }
    return upsertDevice(actor, body);
  },
);

// Device Groups helper on PUT /api/v1/devices
export const PUT = apiHandler(
  {
    routePattern: "PUT /api/v1/devices",
    permission: "devices:manage",
    bodySchema: z.object({
      organizationId: z.string().uuid(),
      branchId: z.string().uuid().nullable().optional(),
      code: z.string().min(1).max(40),
      name: z.string().min(2).max(160),
      description: z.string().max(400).nullable().optional(),
      deviceIds: z.array(z.string().uuid()).optional(),
    }),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    const grp = await prisma.deviceGroup.upsert({
      where: {
        organizationId_code: {
          organizationId: body.organizationId,
          code: body.code.toUpperCase(),
        },
      },
      update: {
        name: body.name,
        branchId: body.branchId ?? null,
        description: body.description ?? null,
      },
      create: {
        organizationId: body.organizationId,
        branchId: body.branchId ?? null,
        code: body.code.toUpperCase(),
        name: body.name,
        description: body.description ?? null,
      },
    });
    if (body.deviceIds) {
      await prisma.deviceGroupMember.deleteMany({ where: { groupId: grp.id } });
      if (body.deviceIds.length > 0) {
        await prisma.deviceGroupMember.createMany({
          data: body.deviceIds.map((deviceId) => ({ groupId: grp.id, deviceId })),
        });
      }
    }
    await recordAudit({
      organizationId: body.organizationId,
      actorId: actor.userId,
      action: "device_group.upsert",
      entityType: "DeviceGroup",
      entityId: grp.id,
      after: grp,
    });
    return grp;
  },
);
