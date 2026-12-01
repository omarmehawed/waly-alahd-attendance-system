import { z } from "zod";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import {
  processIngestedBatchInlineIfBounded,
  triggerEventDrivenRecalculation,
} from "@/modules/attendance-engine/auto-recalculate.service";
import { recordAudit } from "@/modules/audit/service";
import {
  assertEmployeeAccess,
  assertPermission,
  buildScopeFilter,
  type AuthenticatedActor,
} from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { addDaysYmd } from "@/shared/time/timezone";

// =============================================================================
// §12 Employee Management, HR-Field Locking & Historical Biometric PIN Mappings
// =============================================================================

export const HR_LOCKED_FIELDS = [
  "employeeCode",
  "fullName",
  "fullNameAr",
  "departmentId",
  "branchId",
  "jobTitleId",
  "staffType",
  "employmentStatus",
  "hireDate",
] as const;

export const CreateStandaloneEmployeeSchema = z.object({
  organizationId: z.string().uuid(),
  employeeCode: z.string().min(1).max(60),
  fullName: z.string().min(2).max(200),
  fullNameAr: z.string().max(200).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  jobTitleId: z.string().uuid().nullable().optional(),
  staffType: z.string().max(80).nullable().optional(),
  managerEmployeeId: z.string().uuid().nullable().optional(),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  calendarId: z.string().uuid().nullable().optional(),
  workMode: z
    .enum(["FIXED_HOURS", "SCHEDULED_ROSTER", "FLEXIBLE", "OPEN"])
    .optional(),
  rosterGroupId: z.string().uuid().nullable().optional(),
  scheduleEffectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fixedStartLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  fixedEndLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).optional(),
  graceInMinutes: z.number().int().min(0).max(240).nullable().optional(),
  graceOutMinutes: z.number().int().min(0).max(240).nullable().optional(),
  maxSessionHours: z.number().int().min(1).max(48).nullable().optional(),
  rollingWindowHours: z.number().int().min(8).max(48).nullable().optional(),
  requiredDailySeconds: z.number().int().min(0).max(86_400).nullable().optional(),
  requiredWeeklySeconds: z.number().int().min(0).max(604_800).nullable().optional(),
  requiredMonthlySeconds: z.number().int().min(0).max(2_678_400).nullable().optional(),
  attendanceNotes: z.string().max(1000).nullable().optional(),
});

export const UpdateEmployeeSchema = z.object({
  employeeCode: z.string().min(1).max(60).optional(),
  fullName: z.string().min(2).max(200).optional(),
  fullNameAr: z.string().max(200).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  teamId: z.string().uuid().nullable().optional(),
  jobTitleId: z.string().uuid().nullable().optional(),
  staffType: z.string().max(80).nullable().optional(),
  managerEmployeeId: z.string().uuid().nullable().optional(),
  isActive: z.boolean().optional(),
  calendarId: z.string().uuid().nullable().optional(),
  rosterGroupId: z.string().uuid().nullable().optional(),
  fixedStartLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  fixedEndLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).optional(),
  graceInMinutes: z.number().int().min(0).max(240).nullable().optional(),
  graceOutMinutes: z.number().int().min(0).max(240).nullable().optional(),
  maxSessionHours: z.number().int().min(1).max(48).nullable().optional(),
  rollingWindowHours: z.number().int().min(8).max(48).nullable().optional(),
  requiredDailySeconds: z.number().int().min(0).max(86_400).nullable().optional(),
  requiredWeeklySeconds: z.number().int().min(0).max(604_800).nullable().optional(),
  requiredMonthlySeconds: z.number().int().min(0).max(2_678_400).nullable().optional(),
  attendanceNotes: z.string().max(1000).nullable().optional(),
});

export async function listEmployeesPaginated(
  actor: AuthenticatedActor,
  params: {
    organizationId?: string;
    branchId?: string;
    departmentId?: string;
    rosterGroupId?: string;
    employmentCategoryId?: string;
    workMode?: "FIXED_HOURS" | "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN";
    statusFilter?: "all" | "active" | "inactive";
    search?: string;
    cursor?: string;
    limit?: number;
  },
) {
  const prisma = getPrisma();
  const limit = Math.min(100, Math.max(1, params.limit ?? 25));
  const scopeWhere = buildScopeFilter(actor, "employees:view");

  const search = params.search?.trim();
  const where: Record<string, unknown> = {
    ...scopeWhere,
    ...(params.organizationId ? { organizationId: params.organizationId } : {}),
    ...(params.branchId ? { branchId: params.branchId } : {}),
    ...(params.departmentId ? { departmentId: params.departmentId } : {}),
    ...(params.rosterGroupId ? { rosterGroupId: params.rosterGroupId } : {}),
    ...(params.employmentCategoryId
      ? { employmentCategoryId: params.employmentCategoryId }
      : {}),
    ...(params.workMode ? { workMode: params.workMode } : {}),
    ...(params.statusFilter === "active"
      ? { isActive: true }
      : params.statusFilter === "inactive"
        ? { isActive: false }
        : {}),
    ...(search
      ? {
          OR: [
            { employeeCode: { contains: search, mode: "insensitive" } },
            { fullName: { contains: search, mode: "insensitive" } },
            { fullNameAr: { contains: search, mode: "insensitive" } },
            { hospitalStaffId: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.employee.findMany({
      where: where as never,
      take: limit + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
      orderBy: { employeeCode: "asc" },
      include: {
        deviceMappings: {
          where: { validTo: null },
          select: { id: true, scopeKey: true, pin: true, deviceId: true },
        },
      },
    }),
    prisma.employee.count({ where: where as never }),
  ]);

  const hasMore = items.length > limit;
  const rawRows = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore ? rawRows[rawRows.length - 1]?.id ?? null : null;

  const branchIds = [
    ...new Set(rawRows.map((r) => r.branchId).filter((x): x is string => Boolean(x))),
  ];
  const deptIds = [
    ...new Set(rawRows.map((r) => r.departmentId).filter((x): x is string => Boolean(x))),
  ];
  const jobIds = [
    ...new Set(rawRows.map((r) => r.jobTitleId).filter((x): x is string => Boolean(x))),
  ];
  const rosterGroupIds = [
    ...new Set(rawRows.map((r) => r.rosterGroupId).filter((x): x is string => Boolean(x))),
  ];

  const [branches, departments, jobTitles, rosterGroups] = await Promise.all([
    branchIds.length > 0
      ? prisma.branch.findMany({
          where: { id: { in: branchIds } },
          select: { id: true, code: true, nameEn: true, nameAr: true },
        })
      : [],
    deptIds.length > 0
      ? prisma.department.findMany({
          where: { id: { in: deptIds } },
          select: { id: true, code: true, nameEn: true, nameAr: true },
        })
      : [],
    jobIds.length > 0
      ? prisma.jobTitle.findMany({
          where: { id: { in: jobIds } },
          select: { id: true, code: true, nameEn: true, nameAr: true },
        })
      : [],
    rosterGroupIds.length > 0
      ? prisma.rosterGroup.findMany({
          where: { id: { in: rosterGroupIds } },
          select: { id: true, code: true, nameEn: true, nameAr: true, color: true },
        })
      : [],
  ]);

  const branchMap = new Map(branches.map((b) => [b.id, b]));
  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const jobMap = new Map(jobTitles.map((j) => [j.id, j]));
  const rgMap = new Map(rosterGroups.map((rg) => [rg.id, rg]));

  const rows = rawRows.map((r) => ({
    ...r,
    branch: r.branchId ? branchMap.get(r.branchId) ?? null : null,
    department: r.departmentId ? deptMap.get(r.departmentId) ?? null : null,
    jobTitle: r.jobTitleId ? jobMap.get(r.jobTitleId) ?? null : null,
    rosterGroup: r.rosterGroupId ? rgMap.get(r.rosterGroupId) ?? null : null,
  }));

  return { rows, total, nextCursor };
}

export async function createStandaloneEmployee(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateStandaloneEmployeeSchema>,
) {
  const prisma = getPrisma();
  const allowSetting = await prisma.systemSetting.findUnique({
    where: { key: "employees.allowStandaloneCreation" },
  });
  if (allowSetting && allowSetting.value === false) {
    throw new AppError(
      "STANDALONE_DISABLED",
      "Manual employee creation is disabled because Hospital HR integration is authoritative",
      409,
    );
  }

  assertPermission(actor, "employees:manage", {
    organizationId: input.organizationId,
    branchId: input.branchId,
    departmentId: input.departmentId,
  });

  const effectiveYmd =
    input.scheduleEffectiveFrom ?? new Date().toISOString().slice(0, 10);
  const effectiveDateObj = new Date(`${effectiveYmd}T00:00:00Z`);
  const workMode = input.workMode ?? "SCHEDULED_ROSTER";

  const created = await prisma.$transaction(async (tx) => {
    const emp = await tx.employee.create({
      data: {
        organizationId: input.organizationId,
        employeeCode: input.employeeCode.trim(),
        fullName: input.fullName.trim(),
        fullNameAr: input.fullNameAr ?? null,
        branchId: input.branchId ?? null,
        departmentId: input.departmentId ?? null,
        teamId: input.teamId ?? null,
        jobTitleId: input.jobTitleId ?? null,
        staffType: input.staffType ?? null,
        managerEmployeeId: input.managerEmployeeId ?? null,
        hireDate: input.hireDate ? new Date(`${input.hireDate}T00:00:00Z`) : null,
        calendarId: input.calendarId ?? null,
        workMode,
        rosterGroupId: input.rosterGroupId ?? null,
        scheduleEffectiveFrom: effectiveDateObj,
        fixedStartLocal: input.fixedStartLocal ?? null,
        fixedEndLocal: input.fixedEndLocal ?? null,
        workingDays: input.workingDays ?? [6, 0, 1, 2, 3],
        graceInMinutes: input.graceInMinutes ?? null,
        graceOutMinutes: input.graceOutMinutes ?? null,
        maxSessionHours: input.maxSessionHours ?? null,
        rollingWindowHours: input.rollingWindowHours ?? null,
        requiredDailySeconds: input.requiredDailySeconds ?? null,
        requiredWeeklySeconds: input.requiredWeeklySeconds ?? null,
        requiredMonthlySeconds: input.requiredMonthlySeconds ?? null,
        attendanceNotes: input.attendanceNotes ?? null,
        origin: "STANDALONE",
        hrOwnedFields: [],
      },
    });

    await tx.employeeWorkArrangement.create({
      data: {
        organizationId: emp.organizationId,
        employeeId: emp.id,
        workMode,
        rosterGroupId: emp.rosterGroupId,
        calendarId: emp.calendarId,
        fixedStartLocal: emp.fixedStartLocal,
        fixedEndLocal: emp.fixedEndLocal,
        workingDays: emp.workingDays,
        graceInMinutes: emp.graceInMinutes,
        graceOutMinutes: emp.graceOutMinutes,
        maxSessionHours: emp.maxSessionHours,
        rollingWindowHours: emp.rollingWindowHours,
        requiredDailySeconds: emp.requiredDailySeconds,
        requiredWeeklySeconds: emp.requiredWeeklySeconds,
        requiredMonthlySeconds: emp.requiredMonthlySeconds,
        effectiveFrom: effectiveDateObj,
        source: "STANDALONE_CREATE",
        createdBy: actor.userId,
      },
    });

    return emp;
  });

  await recordAudit({
    organizationId: created.organizationId,
    branchId: created.branchId,
    actorId: actor.userId,
    action: "employee.standalone.create",
    entityType: "Employee",
    entityId: created.id,
    after: created,
  });

  return created;
}

export async function updateEmployee(
  actor: AuthenticatedActor,
  employeeId: string,
  input: z.infer<typeof UpdateEmployeeSchema>,
) {
  const prisma = getPrisma();
  const existing = await prisma.employee.findUnique({
    where: { id: employeeId },
  });
  if (!existing) throw new AppError("NOT_FOUND", "Employee not found", 404);

  assertPermission(actor, "employees:manage", {
    organizationId: existing.organizationId,
    branchId: existing.branchId,
    departmentId: existing.departmentId,
  });

  // §12 Hospital-owned fields MUST NOT be independently editable when HR owns the employee!
  if (existing.origin === "HOSPITAL_HR") {
    const lockedAttempt = Object.keys(input).filter(
      (k) =>
        input[k as keyof typeof input] !== undefined &&
        (existing.hrOwnedFields.includes(k) ||
          (HR_LOCKED_FIELDS as readonly string[]).includes(k)),
    );
    if (lockedAttempt.length > 0) {
      throw new AppError(
        "HR_OWNED_FIELDS_LOCKED",
        `Cannot modify Hospital HR-owned fields (${lockedAttempt.join(", ")}) in the Attendance System`,
        409,
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.employee.update({
      where: { id: employeeId },
      data: {
        ...(input.employeeCode !== undefined
          ? { employeeCode: input.employeeCode.trim() }
          : {}),
        ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
        ...(input.fullNameAr !== undefined ? { fullNameAr: input.fullNameAr } : {}),
        ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
        ...(input.departmentId !== undefined
          ? { departmentId: input.departmentId }
          : {}),
        ...(input.teamId !== undefined ? { teamId: input.teamId } : {}),
        ...(input.jobTitleId !== undefined ? { jobTitleId: input.jobTitleId } : {}),
        ...(input.staffType !== undefined ? { staffType: input.staffType } : {}),
        ...(input.managerEmployeeId !== undefined
          ? { managerEmployeeId: input.managerEmployeeId }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.calendarId !== undefined ? { calendarId: input.calendarId } : {}),
        ...(input.rosterGroupId !== undefined
          ? { rosterGroupId: input.rosterGroupId }
          : {}),
        ...(input.fixedStartLocal !== undefined
          ? { fixedStartLocal: input.fixedStartLocal }
          : {}),
        ...(input.fixedEndLocal !== undefined
          ? { fixedEndLocal: input.fixedEndLocal }
          : {}),
        ...(input.workingDays !== undefined
          ? { workingDays: input.workingDays }
          : {}),
        ...(input.graceInMinutes !== undefined
          ? { graceInMinutes: input.graceInMinutes }
          : {}),
        ...(input.graceOutMinutes !== undefined
          ? { graceOutMinutes: input.graceOutMinutes }
          : {}),
        ...(input.maxSessionHours !== undefined
          ? { maxSessionHours: input.maxSessionHours }
          : {}),
        ...(input.rollingWindowHours !== undefined
          ? { rollingWindowHours: input.rollingWindowHours }
          : {}),
        ...(input.requiredDailySeconds !== undefined
          ? { requiredDailySeconds: input.requiredDailySeconds }
          : {}),
        ...(input.requiredWeeklySeconds !== undefined
          ? { requiredWeeklySeconds: input.requiredWeeklySeconds }
          : {}),
        ...(input.requiredMonthlySeconds !== undefined
          ? { requiredMonthlySeconds: input.requiredMonthlySeconds }
          : {}),
        ...(input.attendanceNotes !== undefined
          ? { attendanceNotes: input.attendanceNotes }
          : {}),
        version: { increment: 1 },
      },
    });

    if (input.isActive !== undefined && input.isActive !== existing.isActive) {
      // Never delete historical attendance when deactivated (§12) — record status history!
      await tx.employeeStatusHistory.create({
        data: {
          employeeId,
          fromStatus: existing.employmentStatus,
          toStatus: input.isActive ? "ACTIVE" : "SUSPENDED",
          isActive: input.isActive,
          effectiveAt: new Date(),
          source: "MANUAL",
          createdBy: actor.userId,
        },
      });
    }
    return res;
  });

  await recordAudit({
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    actorId: actor.userId,
    action: "employee.update",
    entityType: "Employee",
    entityId: updated.id,
    before: existing,
    after: updated,
  });

  return updated;
}

// -----------------------------------------------------------------------------
// Historical Employee Biometric Mapping + Unmapped Transaction Recovery (§12)
// -----------------------------------------------------------------------------
export const CreateEmployeeMappingSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  scopeType: z.enum(["DEVICE", "DEVICE_GROUP", "SOURCE_NAMESPACE"]),
  deviceId: z.string().uuid().nullable().optional(),
  deviceGroupId: z.string().uuid().nullable().optional(),
  namespace: z.string().max(80).nullable().optional(),
  pin: z.string().min(1).max(60),
  validFrom: z.string().datetime({ offset: true }).optional(),
  validTo: z.string().datetime({ offset: true }).nullable().optional(),
  reason: z.string().max(300).optional(),
  recoverQuarantinedEvents: z.boolean().default(true),
});

export function buildMappingScopeKey(input: {
  scopeType: "DEVICE" | "DEVICE_GROUP" | "SOURCE_NAMESPACE";
  deviceId?: string | null;
  deviceGroupId?: string | null;
  namespace?: string | null;
}): string {
  if (input.scopeType === "DEVICE") {
    if (!input.deviceId) throw new AppError("VALIDATION_ERROR", "deviceId is required for DEVICE mapping");
    return `D:${input.deviceId}`;
  }
  if (input.scopeType === "DEVICE_GROUP") {
    if (!input.deviceGroupId) {
      throw new AppError("VALIDATION_ERROR", "deviceGroupId is required for DEVICE_GROUP mapping");
    }
    return `G:${input.deviceGroupId}`;
  }
  if (!input.namespace) {
    throw new AppError("VALIDATION_ERROR", "namespace is required for SOURCE_NAMESPACE mapping");
  }
  return `N:${input.namespace}`;
}

export async function createVersionedEmployeeMapping(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateEmployeeMappingSchema>,
) {
  const prisma = getPrisma();
  const scopeKey = buildMappingScopeKey(input);
  const validFrom = input.validFrom ? new Date(input.validFrom) : new Date("2020-01-01T00:00:00.000Z");
  const validTo = input.validTo ? new Date(input.validTo) : null;
  const pin = input.pin.trim();

  const result = await prisma.$transaction(async (tx) => {
    // Check explicit conflict before hitting GiST constraint so user gets a clear message
    const overlapping = await tx.employeeDeviceMapping.findFirst({
      where: {
        scopeKey,
        pin,
        validFrom: validTo ? { lt: validTo } : undefined,
        OR: [{ validTo: null }, { validTo: { gt: validFrom } }],
      },
      include: {
        employee: { select: { employeeCode: true, fullName: true } },
      },
    });

    if (overlapping) {
      throw new AppError(
        "MAPPING_CONFLICT",
        `PIN '${pin}' on scope '${scopeKey}' is already assigned to ${overlapping.employee.employeeCode} (${overlapping.employee.fullName}) for an overlapping effective window`,
        409,
        { conflictingMappingId: overlapping.id },
      );
    }

    const created = await tx.employeeDeviceMapping.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        scopeType: input.scopeType,
        deviceId: input.deviceId ?? null,
        deviceGroupId: input.deviceGroupId ?? null,
        namespace: input.namespace ?? null,
        scopeKey,
        pin,
        validFrom,
        validTo,
        reason: input.reason ?? null,
        createdBy: actor.userId,
      },
    });

    // §12 Unmapped transaction recovery: re-enqueue quarantined raw events that match!
    let recoveredCount = 0;
    let recoveredIds: string[] = [];
    if (input.recoverQuarantinedEvents) {
      const quarantined = await tx.rawPunchEvent.findMany({
        where: {
          organizationId: input.organizationId,
          processingStatus: "QUARANTINED",
          devicePin: pin,
          ...(input.deviceId ? { deviceId: input.deviceId } : {}),
          occurredAt: {
            gte: validFrom,
            ...(validTo ? { lt: validTo } : {}),
          },
        },
        select: { id: true },
        take: 2000,
      });

      if (quarantined.length > 0) {
        recoveredIds = quarantined.map((q) => q.id);
        await tx.rawPunchEvent.updateMany({
          where: { id: { in: recoveredIds } },
          data: { processingStatus: "PENDING", lastError: null },
        });
        await enqueueInPrismaTx(tx, QUEUES.PROC_INGEST, {
          organizationId: input.organizationId,
          rawEventIds: recoveredIds,
          recoveredFromMappingId: created.id,
        });
        recoveredCount = recoveredIds.length;
      }
    }

    return { mapping: created, recoveredCount, recoveredIds };
  });

  if (result.recoveredIds.length > 0) {
    await processIngestedBatchInlineIfBounded({
      organizationId: input.organizationId,
      insertedEventIds: result.recoveredIds,
      trigger: `PIN_MAPPING_RECOVERY:${result.mapping.id}`,
    });
  }

  // §13 Event-driven automatic recalculation when PIN mapping changes
  await triggerEventDrivenRecalculation({
    organizationId: input.organizationId,
    triggerReason: "PIN_MAPPING_CHANGE",
    employeeIds: [input.employeeId],
    dateFrom: validFrom.toISOString().slice(0, 10),
    dateTo: validTo ? validTo.toISOString().slice(0, 10) : "2099-12-31",
    requestedBy: actor.userId,
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "employee.mapping.create",
    entityType: "EmployeeDeviceMapping",
    entityId: result.mapping.id,
    after: { mapping: result.mapping, recoveredCount: result.recoveredCount },
  });

  return { mapping: result.mapping, recoveredCount: result.recoveredCount };
}

export async function closeEmployeeMapping(
  actor: AuthenticatedActor,
  mappingId: string,
  validToIso?: string,
  reason?: string,
) {
  const prisma = getPrisma();
  const existing = await prisma.employeeDeviceMapping.findUnique({
    where: { id: mappingId },
  });
  if (!existing) throw new AppError("NOT_FOUND", "Mapping not found", 404);

  await assertEmployeeAccess(actor, "mappings:manage", existing.employeeId);

  const closeAt = validToIso ? new Date(validToIso) : new Date();
  const updated = await prisma.employeeDeviceMapping.update({
    where: { id: mappingId },
    data: {
      validTo: closeAt,
      closedAt: new Date(),
      closedBy: actor.userId,
      reason: reason ?? existing.reason,
    },
  });

  await recordAudit({
    organizationId: existing.organizationId,
    actorId: actor.userId,
    action: "employee.mapping.close",
    entityType: "EmployeeDeviceMapping",
    entityId: mappingId,
    before: existing,
    after: updated,
  });

  await triggerEventDrivenRecalculation({
    organizationId: existing.organizationId,
    triggerReason: "PIN_MAPPING_CHANGE",
    employeeIds: [existing.employeeId],
    dateFrom: closeAt.toISOString().slice(0, 10),
    dateTo: "2099-12-31",
    requestedBy: actor.userId,
  });

  return updated;
}

// -----------------------------------------------------------------------------
// §14 Simplified 4 Employee Work Modes & Effective-Dated Transitions
// -----------------------------------------------------------------------------
export const ChangeWorkArrangementSchema = z.object({
  workMode: z.enum(["FIXED_HOURS", "SCHEDULED_ROSTER", "FLEXIBLE", "OPEN"]),
  policyId: z.string().uuid().nullable().optional(),
  rosterGroupId: z.string().uuid().nullable().optional(),
  calendarId: z.string().uuid().nullable().optional(),
  fixedStartLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  fixedEndLocal: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).optional(),
  graceInMinutes: z.number().int().min(0).max(240).nullable().optional(),
  graceOutMinutes: z.number().int().min(0).max(240).nullable().optional(),
  maxSessionHours: z.number().int().min(1).max(48).nullable().optional(),
  rollingWindowHours: z.number().int().min(8).max(48).nullable().optional(),
  requiredDailySeconds: z.number().int().min(0).max(86_400).nullable().optional(),
  requiredWeeklySeconds: z.number().int().min(0).max(604_800).nullable().optional(),
  requiredMonthlySeconds: z.number().int().min(0).max(2_678_400).nullable().optional(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(400).optional(),
});

/**
 * Transitions an employee's working mode (Scheduled Roster <-> Flexible <-> Open),
 * policy, roster group, required hours, and calendar starting on `effectiveFrom`.
 * Closes previous open arrangement versions at `effectiveFrom - 1 day` so
 * historical attendance prior to `effectiveFrom` is NEVER silently modified!
 */
export async function changeEmployeeWorkArrangement(
  actor: AuthenticatedActor,
  employeeId: string,
  input: z.infer<typeof ChangeWorkArrangementSchema>,
) {
  const empScope = await assertEmployeeAccess(
    actor,
    "employees:manage",
    employeeId,
  );
  const prisma = getPrisma();
  const existing = await prisma.employee.findUnique({
    where: { id: employeeId },
  });
  if (!existing) throw new AppError("NOT_FOUND", "Employee not found", 404);

  const effectiveFromDate = new Date(`${input.effectiveFrom}T00:00:00.000Z`);
  const prevDayYmd = addDaysYmd(input.effectiveFrom, -1);
  const prevDayDate = new Date(`${prevDayYmd}T00:00:00.000Z`);

  const result = await prisma.$transaction(async (tx) => {
    // Close any open arrangement versions starting strictly before effectiveFrom
    await tx.employeeWorkArrangement.updateMany({
      where: {
        employeeId,
        effectiveFrom: { lt: effectiveFromDate },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFromDate } }],
      },
      data: { effectiveTo: prevDayDate },
    });

    // Replace any future/same-day unclosed arrangement starting >= effectiveFrom
    await tx.employeeWorkArrangement.deleteMany({
      where: {
        employeeId,
        effectiveFrom: { gte: effectiveFromDate },
      },
    });

    const nextRosterGroupId =
      input.workMode === "SCHEDULED_ROSTER"
        ? input.rosterGroupId !== undefined
          ? input.rosterGroupId
          : existing.rosterGroupId
        : null;

    const arrangement = await tx.employeeWorkArrangement.create({
      data: {
        organizationId: existing.organizationId,
        employeeId,
        workMode: input.workMode,
        policyId: input.policyId ?? null,
        rosterGroupId: nextRosterGroupId,
        calendarId:
          input.calendarId !== undefined ? input.calendarId : existing.calendarId,
        fixedStartLocal:
          input.fixedStartLocal !== undefined
            ? input.fixedStartLocal
            : existing.fixedStartLocal,
        fixedEndLocal:
          input.fixedEndLocal !== undefined
            ? input.fixedEndLocal
            : existing.fixedEndLocal,
        workingDays:
          input.workingDays !== undefined ? input.workingDays : existing.workingDays,
        graceInMinutes:
          input.graceInMinutes !== undefined
            ? input.graceInMinutes
            : existing.graceInMinutes,
        graceOutMinutes:
          input.graceOutMinutes !== undefined
            ? input.graceOutMinutes
            : existing.graceOutMinutes,
        maxSessionHours:
          input.maxSessionHours !== undefined
            ? input.maxSessionHours
            : existing.maxSessionHours,
        rollingWindowHours:
          input.rollingWindowHours !== undefined
            ? input.rollingWindowHours
            : existing.rollingWindowHours,
        requiredDailySeconds:
          input.requiredDailySeconds !== undefined
            ? input.requiredDailySeconds
            : input.workMode === "OPEN"
              ? 0
              : existing.requiredDailySeconds,
        requiredWeeklySeconds:
          input.requiredWeeklySeconds !== undefined
            ? input.requiredWeeklySeconds
            : existing.requiredWeeklySeconds,
        requiredMonthlySeconds:
          input.requiredMonthlySeconds !== undefined
            ? input.requiredMonthlySeconds
            : existing.requiredMonthlySeconds,
        effectiveFrom: effectiveFromDate,
        reason: input.reason ?? null,
        source: "MANUAL",
        createdBy: actor.userId,
      },
    });

    // If a policyId was explicitly assigned, version-close prior EMPLOYEE policyAssignment
    if (input.policyId) {
      await tx.policyAssignment.updateMany({
        where: {
          organizationId: existing.organizationId,
          scopeType: "EMPLOYEE",
          scopeId: employeeId,
          effectiveFrom: { lt: effectiveFromDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveFromDate } }],
        },
        data: { effectiveTo: prevDayDate, endedBy: actor.userId },
      });

      await tx.policyAssignment.deleteMany({
        where: {
          organizationId: existing.organizationId,
          scopeType: "EMPLOYEE",
          scopeId: employeeId,
          effectiveFrom: { gte: effectiveFromDate },
        },
      });

      await tx.policyAssignment.create({
        data: {
          organizationId: existing.organizationId,
          policyId: input.policyId,
          scopeType: "EMPLOYEE",
          scopeId: employeeId,
          effectiveFrom: effectiveFromDate,
          createdBy: actor.userId,
        },
      });
    }

    const updatedEmployee = await tx.employee.update({
      where: { id: employeeId },
      data: {
        workMode: input.workMode,
        rosterGroupId: nextRosterGroupId,
        scheduleEffectiveFrom: effectiveFromDate,
        ...(input.calendarId !== undefined
          ? { calendarId: input.calendarId }
          : {}),
        ...(input.fixedStartLocal !== undefined
          ? { fixedStartLocal: input.fixedStartLocal }
          : {}),
        ...(input.fixedEndLocal !== undefined
          ? { fixedEndLocal: input.fixedEndLocal }
          : {}),
        ...(input.workingDays !== undefined
          ? { workingDays: input.workingDays }
          : {}),
        ...(input.graceInMinutes !== undefined
          ? { graceInMinutes: input.graceInMinutes }
          : {}),
        ...(input.graceOutMinutes !== undefined
          ? { graceOutMinutes: input.graceOutMinutes }
          : {}),
        ...(input.maxSessionHours !== undefined
          ? { maxSessionHours: input.maxSessionHours }
          : {}),
        ...(input.rollingWindowHours !== undefined
          ? { rollingWindowHours: input.rollingWindowHours }
          : {}),
        ...(input.requiredDailySeconds !== undefined
          ? { requiredDailySeconds: input.requiredDailySeconds }
          : {}),
        ...(input.requiredWeeklySeconds !== undefined
          ? { requiredWeeklySeconds: input.requiredWeeklySeconds }
          : {}),
        ...(input.requiredMonthlySeconds !== undefined
          ? { requiredMonthlySeconds: input.requiredMonthlySeconds }
          : {}),
        version: { increment: 1 },
      },
    });

    return { employee: updatedEmployee, arrangement };
  });

  await recordAudit({
    organizationId: empScope.organizationId,
    branchId: empScope.branchId,
    actorId: actor.userId,
    action: "employee.work_arrangement.change",
    entityType: "Employee",
    entityId: employeeId,
    before: {
      workMode: existing.workMode,
      rosterGroupId: existing.rosterGroupId,
      scheduleEffectiveFrom: existing.scheduleEffectiveFrom,
    },
    after: result.arrangement,
  });

  // §13 Event-driven automatic scoped recalculation for retroactive/effective work-mode change
  const recalc = await triggerEventDrivenRecalculation({
    organizationId: existing.organizationId,
    triggerReason: "WORK_MODE_CHANGE",
    employeeIds: [employeeId],
    dateFrom: input.effectiveFrom,
    dateTo: "2099-12-31",
    requestedBy: actor.userId,
  });

  return { ...result, recalculation: recalc };
}
