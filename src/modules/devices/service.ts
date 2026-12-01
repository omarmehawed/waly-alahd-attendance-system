import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import {
  COMMAND_TO_CAPABILITY,
  DEVICE_CAPABILITIES,
  resolveEffectiveCapabilities,
} from "@/modules/devices/capabilities";
import {
  assertPermission,
  buildScopeFilter,
  type AuthenticatedActor,
} from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import {
  DeviceModeSchema,
  PunchDirectionSchema,
} from "@/shared/contracts/attendance";

// =============================================================================
// §09 & §10 Enterprise Biometric Device Management & Command Lifecycle
// =============================================================================

export const UpsertDeviceSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  code: z.string().min(1).max(60),
  name: z.string().min(2).max(160),
  manufacturer: z.string().max(80).default("ZKTeco"),
  model: z.string().max(80).nullable().optional(),
  serialNumber: z.string().max(100).nullable().optional(),
  firmwareVersion: z.string().max(80).nullable().optional(),
  ipAddress: z.string().max(80).nullable().optional(),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  externalSourceId: z.string().max(100).nullable().optional(),
  timezone: z.string().max(80).default("Africa/Cairo"),
  mode: DeviceModeSchema.default("CHECK_IN_AND_OUT"),
  statusMapping: z.record(z.string(), PunchDirectionSchema).optional(),
  defaultImportTemplateId: z.string().uuid().nullable().optional(),
  importProfile: z.record(z.string(), z.unknown()).nullable().optional(),
  groupIds: z.array(z.string().uuid()).optional(),
  notes: z.string().max(1000).nullable().optional(),
  changeReason: z.string().max(300).optional(),
});

export async function listDevicesWithCapabilities(
  actor: AuthenticatedActor,
  filters: { branchId?: string; status?: string } = {},
) {
  const prisma = getPrisma();
  const scope = buildScopeFilter(actor, "devices:view", {
    orgField: "organizationId",
    branchField: "branchId",
    departmentField: null,
  });

  const [devices, activeSource] = await Promise.all([
    prisma.device.findMany({
      where: {
        ...scope,
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
        ...(filters.status ? { status: filters.status as never } : {}),
      },
      include: {
        branch: { select: { id: true, code: true, nameAr: true, nameEn: true } },
        capabilities: true,
        groupMembers: { include: { group: true } },
      },
      orderBy: { code: "asc" },
    }),
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
  ]);

  const mode = activeSource?.autoSyncEnabled
    ? "ZKBIO_TIME"
    : activeSource?.mode === "ZKBIO_TIME"
      ? "ZKBIO_TIME"
      : activeSource?.manualImportEnabled !== false
        ? "MANUAL_FILE_IMPORT"
        : "DISABLED";

  return {
    activeSourceMode: mode,
    rows: devices.map((d) => ({
      ...d,
      effectiveCapabilities: resolveEffectiveCapabilities(
        d.capabilities,
        mode,
        Boolean(d.serialNumber),
      ),
    })),
  };
}

export async function upsertDevice(
  actor: AuthenticatedActor,
  input: z.infer<typeof UpsertDeviceSchema>,
) {
  const prisma = getPrisma();
  const now = new Date();

  const device = await prisma.$transaction(async (tx) => {
    if (!input.id) {
      const created = await tx.device.create({
        data: {
          organizationId: input.organizationId,
          branchId: input.branchId ?? null,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          manufacturer: input.manufacturer,
          model: input.model ?? null,
          serialNumber: input.serialNumber?.trim() || null,
          firmwareVersion: input.firmwareVersion ?? null,
          ipAddress: input.ipAddress ?? null,
          port: input.port ?? null,
          location: input.location ?? null,
          externalSourceId: input.externalSourceId ?? null,
          timezone: input.timezone,
          mode: input.mode,
          statusMapping: (input.statusMapping ?? {}) as Prisma.InputJsonValue,
          defaultImportTemplateId: input.defaultImportTemplateId ?? null,
          importProfile: input.importProfile
            ? (input.importProfile as Prisma.InputJsonValue)
            : undefined,
          connectionState: "NEVER_CONNECTED",
          notes: input.notes ?? null,
          currentConfigVersion: 1,
        },
      });

      await tx.deviceConfigurationVersion.create({
        data: {
          deviceId: created.id,
          version: 1,
          mode: created.mode,
          timezone: created.timezone,
          statusMapping: (input.statusMapping ?? {}) as Prisma.InputJsonValue,
          branchId: created.branchId,
          snapshot: created as unknown as Prisma.InputJsonValue,
          validFrom: now,
          changedBy: actor.userId,
          changeReason: input.changeReason ?? "Initial device registration",
        },
      });

      // Seed explicit capability records (UNKNOWN until verified against hardware!)
      await tx.deviceCapability.createMany({
        data: DEVICE_CAPABILITIES.map((c) => ({
          deviceId: created.id,
          capability: c.key,
          status: c.key === "READ_TRANSACTIONS" ? "SUPPORTED" : "UNKNOWN",
          source: "DEFAULT",
        })),
      });

      if (input.groupIds && input.groupIds.length > 0) {
        await tx.deviceGroupMember.createMany({
          data: input.groupIds.map((groupId) => ({
            groupId,
            deviceId: created.id,
          })),
        });
      }

      // Notify ADMS gateway in-memory device registry to refresh immediately (§16)
      await tx.$executeRaw`SELECT pg_notify('waly_device_config', ${created.id})`;
      return created;
    }

    const existing = await tx.device.findUnique({ where: { id: input.id } });
    if (!existing) throw new AppError("NOT_FOUND", "Device not found", 404);

    const attendanceConfigChanged =
      existing.mode !== input.mode ||
      existing.timezone !== input.timezone ||
      existing.branchId !== (input.branchId ?? null) ||
      JSON.stringify(existing.statusMapping ?? {}) !==
        JSON.stringify(input.statusMapping ?? {});

    const nextVer = attendanceConfigChanged
      ? existing.currentConfigVersion + 1
      : existing.currentConfigVersion;

    const updated = await tx.device.update({
      where: { id: existing.id },
      data: {
        branchId: input.branchId ?? null,
        code: input.code.trim().toUpperCase(),
        name: input.name.trim(),
        manufacturer: input.manufacturer,
        model: input.model ?? null,
        serialNumber: input.serialNumber?.trim() || null,
        firmwareVersion: input.firmwareVersion ?? null,
        ipAddress: input.ipAddress ?? null,
        port: input.port ?? null,
        location: input.location ?? null,
        externalSourceId: input.externalSourceId ?? null,
        timezone: input.timezone,
        mode: input.mode,
        statusMapping: (input.statusMapping ?? {}) as Prisma.InputJsonValue,
        ...(input.defaultImportTemplateId !== undefined
          ? { defaultImportTemplateId: input.defaultImportTemplateId }
          : {}),
        ...(input.importProfile !== undefined
          ? {
              importProfile: input.importProfile
                ? (input.importProfile as Prisma.InputJsonValue)
                : Prisma.DbNull,
            }
          : {}),
        notes: input.notes ?? null,
        currentConfigVersion: nextVer,
      },
    });

    if (attendanceConfigChanged) {
      await tx.deviceConfigurationVersion.updateMany({
        where: { deviceId: existing.id, validTo: null },
        data: { validTo: now },
      });
      await tx.deviceConfigurationVersion.create({
        data: {
          deviceId: existing.id,
          version: nextVer,
          mode: updated.mode,
          timezone: updated.timezone,
          statusMapping: (input.statusMapping ?? {}) as Prisma.InputJsonValue,
          branchId: updated.branchId,
          snapshot: updated as unknown as Prisma.InputJsonValue,
          validFrom: now,
          changedBy: actor.userId,
          changeReason: input.changeReason ?? "Device configuration updated",
        },
      });
    }

    if (input.groupIds) {
      await tx.deviceGroupMember.deleteMany({ where: { deviceId: existing.id } });
      if (input.groupIds.length > 0) {
        await tx.deviceGroupMember.createMany({
          data: input.groupIds.map((groupId) => ({
            groupId,
            deviceId: existing.id,
          })),
        });
      }
    }

    await tx.$executeRaw`SELECT pg_notify('waly_device_config', ${updated.id})`;
    return updated;
  });

  await recordAudit({
    organizationId: device.organizationId,
    branchId: device.branchId,
    actorId: actor.userId,
    action: input.id ? "device.update" : "device.create",
    entityType: "Device",
    entityId: device.id,
    after: device,
  });

  return device;
}

export async function duplicateDeviceConfiguration(
  actor: AuthenticatedActor,
  sourceDeviceId: string,
  newCode: string,
  newName: string,
  newSerial?: string | null,
) {
  const prisma = getPrisma();
  const src = await prisma.device.findUnique({
    where: { id: sourceDeviceId },
    include: { groupMembers: true },
  });
  if (!src) throw new AppError("NOT_FOUND", "Source device not found", 404);

  return upsertDevice(actor, {
    organizationId: src.organizationId,
    branchId: src.branchId,
    code: newCode,
    name: newName,
    manufacturer: src.manufacturer,
    model: src.model,
    serialNumber: newSerial ?? null,
    timezone: src.timezone ?? "Africa/Cairo",
    mode: src.mode,
    statusMapping: (src.statusMapping as Record<string, never>) ?? undefined,
    groupIds: src.groupMembers.map((gm) => gm.groupId),
    changeReason: `Duplicated from ${src.code}`,
  });
}

/**
 * §09, §10 & §29 Capability-Gated Physical Device Command Queueing:
 *  - Rejects when active source mode does not support physical commands.
 *  - Rejects destructive commands unless `devices:command_destructive`,
 *    explicit confirmation, and verified SUPPORTED capability are all satisfied.
 *  - NEVER marks a command SUCCEEDED upon queueing; starts as QUEUED and only
 *    transitions to ACKNOWLEDGED/SUCCEEDED when the physical device confirms!
 */
export async function queueDeviceCommand(
  actor: AuthenticatedActor,
  params: {
    deviceId: string;
    command: string;
    payload?: Record<string, unknown>;
    confirmedDestructive?: boolean;
    reason?: string;
  },
) {
  const prisma = getPrisma();
  const meta = COMMAND_TO_CAPABILITY[params.command];
  if (!meta) {
    throw new AppError(
      "UNSUPPORTED_COMMAND",
      `Command '${params.command}' is not in the supported command catalog`,
      400,
    );
  }

  const [device, activeSource] = await Promise.all([
    prisma.device.findUnique({
      where: { id: params.deviceId },
      include: { capabilities: true },
    }),
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
  ]);
  if (!device) throw new AppError("NOT_FOUND", "Device not found", 404);

  assertPermission(
    actor,
    meta.destructive ? "devices:command_destructive" : "devices:command",
    { organizationId: device.organizationId, branchId: device.branchId },
  );

  if (meta.destructive && !params.confirmedDestructive) {
    throw new AppError(
      "DESTRUCTIVE_CONFIRMATION_REQUIRED",
      "Destructive physical device operations require explicit confirmation and reason",
      409,
    );
  }

  const mode = activeSource?.autoSyncEnabled
    ? "ZKBIO_TIME"
    : activeSource?.mode === "ZKBIO_TIME"
      ? "ZKBIO_TIME"
      : activeSource?.manualImportEnabled !== false
        ? "MANUAL_FILE_IMPORT"
        : "DISABLED";
  if (mode !== "ZKBIO_TIME") {
    throw new AppError(
      "COMMAND_UNAVAILABLE_IN_SOURCE_MODE",
      `Cannot queue physical command '${params.command}' while automatic ZKBio Time sync is not active`,
      409,
    );
  }

  const effectiveCaps = resolveEffectiveCapabilities(
    device.capabilities,
    mode,
    Boolean(device.serialNumber),
  );
  const capEntry = effectiveCaps.find((c) => c.key === meta.capability);

  if (
    !capEntry ||
    capEntry.effectiveStatus === "UNSUPPORTED" ||
    capEntry.effectiveStatus === "UNAVAILABLE_IN_MODE" ||
    capEntry.effectiveStatus === "REQUIRES_CONFIGURATION" ||
    (meta.destructive && capEntry.effectiveStatus !== "SUPPORTED")
  ) {
    throw new AppError(
      "CAPABILITY_NOT_SUPPORTED",
      capEntry?.explanation ?? `Device does not support capability ${meta.capability}`,
      409,
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const cmd = await tx.deviceCommand.create({
      data: {
        deviceId: device.id,
        sourceKind: mode,
        sourceConfigVersion: activeSource!.configVersion,
        command: params.command,
        payload: (params.payload ?? {}) as Prisma.InputJsonValue,
        status: "QUEUED",
        requiresConfirmation: meta.destructive,
        requestedBy: actor.userId,
        reason: params.reason ?? null,
        expiresAt: new Date(Date.now() + 24 * 3600_000),
      },
    });
    const rendered = meta.admsTemplate
      ? `C:${cmd.sequence}:${meta.admsTemplate(params.payload)}`
      : null;
    const finalCmd = rendered
      ? await tx.deviceCommand.update({
          where: { id: cmd.id },
          data: { protocolCommand: rendered },
        })
      : cmd;

    await tx.deviceCommandEvent.create({
      data: {
        commandId: cmd.id,
        status: "QUEUED",
        detail: `Queued by ${actor.email} under source ${mode} v${activeSource!.configVersion}`,
      },
    });
    await tx.$executeRaw`SELECT pg_notify('waly_device_command', ${device.serialNumber ?? device.id})`;
    return finalCmd;
  });

  await recordAudit({
    organizationId: device.organizationId,
    branchId: device.branchId,
    actorId: actor.userId,
    action: `device.command.${params.command.toLowerCase()}`,
    entityType: "DeviceCommand",
    entityId: created.id,
    after: created,
  });

  return created;
}
