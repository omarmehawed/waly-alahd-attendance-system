import ExcelJS from "exceljs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import { processEmployeeAttendanceWindow } from "@/modules/attendance-engine/processor.service";
import { recordAudit } from "@/modules/audit/service";
import {
  assertEmployeeAccess,
  assertEmployeesBatchAccess,
  assertPermission,
  buildScopeFilter,
  type AuthenticatedActor,
} from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";
import {
  addDaysYmd,
  enumerateDatesInclusive,
  localDateAndHhMmToUtc,
} from "@/shared/time/timezone";

// =============================================================================
// §04–§09 & §20 Enterprise Workforce Scheduling, Split-Screen Roster,
// Complete Cell Editor, Bulk Pattern/Copy Tools & Schedule Publishing
// =============================================================================

export const SaveShiftTemplateSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  code: z.string().min(1).max(40),
  name: z.string().min(2).max(120),
  nameAr: z.string().max(120).nullable().optional(),
  color: z.string().default("#059669"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  durationSeconds: z.number().int().min(600).max(172_800),
  crossesMidnight: z.boolean().default(false),
  businessDateRule: z
    .enum(["START_DATE", "END_DATE", "MAJORITY"])
    .default("START_DATE"),
  checkInWindowBeforeSec: z.number().int().min(0).default(7200),
  checkInWindowAfterSec: z.number().int().min(0).default(14_400),
  checkOutWindowBeforeSec: z.number().int().min(0).default(14_400),
  checkOutWindowAfterSec: z.number().int().min(0).default(14_400),
  graceInSec: z.number().int().min(0).default(900),
  graceOutSec: z.number().int().min(0).default(0),
  maxDurationSec: z.number().int().min(3600).default(57_600),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-01-01"),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  policyId: z.string().uuid().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function saveShiftTemplate(
  actor: AuthenticatedActor,
  input: z.infer<typeof SaveShiftTemplateSchema>,
) {
  assertPermission(actor, "shifts:manage", {
    organizationId: input.organizationId,
  });

  const prisma = getPrisma();
  const saved = await prisma.$transaction(async (tx) => {
    let tpl = input.id
      ? await tx.shiftTemplate.findUnique({ where: { id: input.id } })
      : null;

    if (tpl && tpl.organizationId !== input.organizationId) {
      throw new AppError(
        "CROSS_ORG_FORBIDDEN",
        "Cannot modify a shift template belonging to another organization",
        403,
      );
    }

    if (!tpl) {
      tpl = await tx.shiftTemplate.create({
        data: {
          organizationId: input.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          color: input.color,
          notes: input.notes ?? null,
          currentVersion: 1,
        },
      });
    } else {
      tpl = await tx.shiftTemplate.update({
        where: { id: tpl.id },
        data: {
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          color: input.color,
          notes: input.notes ?? tpl.notes,
          currentVersion: { increment: 1 },
        },
      });
    }

    const ver = await tx.shiftTemplateVersion.create({
      data: {
        shiftTemplateId: tpl.id,
        version: tpl.currentVersion,
        startTime: input.startTime,
        endTime: input.endTime,
        durationSeconds: input.durationSeconds,
        crossesMidnight: input.crossesMidnight,
        businessDateRule: input.businessDateRule,
        checkInWindowBeforeSec: input.checkInWindowBeforeSec,
        checkInWindowAfterSec: input.checkInWindowAfterSec,
        checkOutWindowBeforeSec: input.checkOutWindowBeforeSec,
        checkOutWindowAfterSec: input.checkOutWindowAfterSec,
        graceInSec: input.graceInSec,
        graceOutSec: input.graceOutSec,
        maxDurationSec: input.maxDurationSec,
        policyId: input.policyId ?? null,
        notes: input.notes ?? null,
        effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
        effectiveTo: input.effectiveTo
          ? new Date(`${input.effectiveTo}T00:00:00.000Z`)
          : null,
        createdBy: actor.userId,
      },
    });

    return { template: tpl, version: ver };
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "shift_template.save",
    entityType: "ShiftTemplate",
    entityId: saved.template.id,
    after: saved,
  });

  return saved;
}

export async function duplicateShiftTemplate(
  actor: AuthenticatedActor,
  params: {
    templateId: string;
    newCode: string;
    newName: string;
    newNameAr?: string | null;
  },
) {
  const prisma = getPrisma();
  const source = await prisma.shiftTemplate.findUnique({
    where: { id: params.templateId },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  if (!source || !source.versions[0]) {
    throw new AppError("NOT_FOUND", "Source shift template not found", 404);
  }
  assertPermission(actor, "shifts:manage", {
    organizationId: source.organizationId,
  });

  const v = source.versions[0];
  return saveShiftTemplate(actor, {
    organizationId: source.organizationId,
    code: params.newCode,
    name: params.newName,
    nameAr: params.newNameAr ?? source.nameAr,
    color: source.color,
    startTime: v.startTime,
    endTime: v.endTime,
    durationSeconds: v.durationSeconds,
    crossesMidnight: v.crossesMidnight,
    businessDateRule: v.businessDateRule as "START_DATE" | "END_DATE" | "MAJORITY",
    checkInWindowBeforeSec: v.checkInWindowBeforeSec,
    checkInWindowAfterSec: v.checkInWindowAfterSec,
    checkOutWindowBeforeSec: v.checkOutWindowBeforeSec,
    checkOutWindowAfterSec: v.checkOutWindowAfterSec,
    graceInSec: v.graceInSec,
    graceOutSec: v.graceOutSec,
    maxDurationSec: v.maxDurationSec,
    effectiveFrom: v.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: v.effectiveTo ? v.effectiveTo.toISOString().slice(0, 10) : null,
    policyId: v.policyId,
    notes: source.notes,
  });
}

export async function setShiftTemplateLifecycle(
  actor: AuthenticatedActor,
  params: { templateId: string; status: "ACTIVE" | "ARCHIVED" },
) {
  const prisma = getPrisma();
  const tpl = await prisma.shiftTemplate.findUnique({
    where: { id: params.templateId },
  });
  if (!tpl) throw new AppError("NOT_FOUND", "Shift template not found", 404);

  assertPermission(actor, "shifts:manage", {
    organizationId: tpl.organizationId,
  });

  const updated = await prisma.shiftTemplate.update({
    where: { id: tpl.id },
    data: {
      status: params.status,
      archivedAt: params.status === "ARCHIVED" ? new Date() : null,
    },
  });

  await recordAudit({
    organizationId: tpl.organizationId,
    actorId: actor.userId,
    action: `shift_template.${params.status.toLowerCase()}`,
    entityType: "ShiftTemplate",
    entityId: tpl.id,
    after: { status: params.status },
  });

  return updated;
}

// -----------------------------------------------------------------------------
// Roster Groups CRUD (§04-§05)
// -----------------------------------------------------------------------------
export const SaveRosterGroupSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  code: z.string().min(1).max(40),
  nameEn: z.string().min(2).max(120),
  nameAr: z.string().min(2).max(120),
  color: z.string().default("#0f766e"),
  description: z.string().max(400).nullable().optional(),
});

export async function saveRosterGroup(
  actor: AuthenticatedActor,
  input: z.infer<typeof SaveRosterGroupSchema>,
) {
  assertPermission(actor, "shifts:manage", {
    organizationId: input.organizationId,
    branchId: input.branchId,
    departmentId: input.departmentId,
  });
  const prisma = getPrisma();
  const code = input.code.trim().toUpperCase();

  const saved = input.id
    ? await prisma.rosterGroup.update({
        where: { id: input.id },
        data: {
          code,
          nameEn: input.nameEn.trim(),
          nameAr: input.nameAr.trim(),
          branchId: input.branchId ?? null,
          departmentId: input.departmentId ?? null,
          color: input.color,
          description: input.description ?? null,
        },
      })
    : await prisma.rosterGroup.upsert({
        where: {
          organizationId_code: { organizationId: input.organizationId, code },
        },
        update: {
          nameEn: input.nameEn.trim(),
          nameAr: input.nameAr.trim(),
          branchId: input.branchId ?? null,
          departmentId: input.departmentId ?? null,
          color: input.color,
          description: input.description ?? null,
        },
        create: {
          organizationId: input.organizationId,
          code,
          nameEn: input.nameEn.trim(),
          nameAr: input.nameAr.trim(),
          branchId: input.branchId ?? null,
          departmentId: input.departmentId ?? null,
          color: input.color,
          description: input.description ?? null,
        },
      });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "roster_group.save",
    entityType: "RosterGroup",
    entityId: saved.id,
    after: saved,
  });

  return saved;
}

// -----------------------------------------------------------------------------
// Locked Period Guard Helper (§09 & §22)
// -----------------------------------------------------------------------------
async function findLockedDatesInRange(
  organizationId: string,
  dateFromYmd: string,
  dateToYmd: string,
): Promise<Set<string>> {
  const prisma = getPrisma();
  const minObj = new Date(`${dateFromYmd}T00:00:00.000Z`);
  const maxObj = new Date(`${dateToYmd}T00:00:00.000Z`);
  const lockedPeriods = await prisma.attendancePeriod.findMany({
    where: {
      organizationId,
      lockState: "LOCKED",
      dateFrom: { lte: maxObj },
      dateTo: { gte: minObj },
    },
  });
  const set = new Set<string>();
  for (const lp of lockedPeriods) {
    for (const d of enumerateDatesInclusive(
      lp.dateFrom.toISOString().slice(0, 10),
      lp.dateTo.toISOString().slice(0, 10),
    )) {
      if (d >= dateFromYmd && d <= dateToYmd) set.add(d);
    }
  }
  return set;
}

async function assertNoLockedDates(
  organizationId: string,
  dates: string[],
): Promise<void> {
  if (dates.length === 0) return;
  const sorted = [...dates].sort();
  const locked = await findLockedDatesInRange(
    organizationId,
    sorted[0]!,
    sorted[sorted.length - 1]!,
  );
  const blocked = sorted.filter((d) => locked.has(d));
  if (blocked.length > 0) {
    throw new AppError(
      "LOCKED_PERIOD_PROTECTED",
      `Cannot modify or publish schedule on locked attendance period dates: ${blocked.slice(0, 5).join(", ")}`,
      409,
      { lockedDates: blocked },
    );
  }
}

// -----------------------------------------------------------------------------
// Standard Assign Roster Shifts (Backward-Compatible + Scoped + Locked-Checked)
// -----------------------------------------------------------------------------
export const AssignRosterSchema = z.object({
  organizationId: z.string().uuid(),
  employeeIds: z.array(z.string().uuid()).min(1),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1),
  shiftTemplateId: z.string().uuid(),
  publishImmediately: z.boolean().default(false),
  overlapAuthorized: z.boolean().default(false),
  overlapReason: z.string().max(300).optional(),
  isParallel: z.boolean().default(false),
  note: z.string().max(500).optional(),
});

export async function assignRosterShifts(
  actor: AuthenticatedActor,
  rawInput: z.input<typeof AssignRosterSchema>,
) {
  const input = AssignRosterSchema.parse(rawInput);
  await assertEmployeesBatchAccess(
    actor,
    "shifts:manage",
    input.employeeIds,
    input.organizationId,
  );

  if (input.overlapAuthorized || input.isParallel) {
    assertPermission(actor, "shifts:authorize_overlap", {
      organizationId: input.organizationId,
    });
  }

  await assertNoLockedDates(input.organizationId, input.dates);

  const prisma = getPrisma();
  const [org, tpl] = await Promise.all([
    prisma.organization.findUnique({ where: { id: input.organizationId } }),
    prisma.shiftTemplate.findUnique({
      where: { id: input.shiftTemplateId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    }),
  ]);
  if (!org || !tpl || !tpl.versions[0]) {
    throw new AppError(
      "NOT_FOUND",
      "Shift template or organization not found",
      404,
    );
  }
  if (tpl.organizationId !== input.organizationId) {
    throw new AppError(
      "CROSS_ORG_TEMPLATE_FORBIDDEN",
      "Shift template belongs to a different organization",
      403,
    );
  }

  const ver = tpl.versions[0];
  const tz = org.timezone;

  const created = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const employeeId of input.employeeIds) {
      for (const ymd of input.dates) {
        const startAt = localDateAndHhMmToUtc(ymd, ver.startTime, tz);
        const endDateYmd = ver.crossesMidnight ? addDaysYmd(ymd, 1) : ymd;
        let endAt = localDateAndHhMmToUtc(endDateYmd, ver.endTime, tz);
        if (endAt.getTime() <= startAt.getTime()) {
          endAt = new Date(startAt.getTime() + ver.durationSeconds * 1000);
        }

        const overlapping = await tx.rosterAssignment.findFirst({
          where: {
            employeeId,
            status: { not: "CANCELLED" },
            cellType: "SCHEDULED_SHIFT",
            startAt: { lt: endAt },
            endAt: { gt: startAt },
          },
        });

        if (overlapping && !input.overlapAuthorized && !input.isParallel) {
          throw new AppError(
            "ROSTER_OVERLAP_CONFLICT",
            `Employee already has shift '${overlapping.shiftCode}' overlapping ${ymd} (${ver.startTime}–${ver.endTime}). Authorize overlap explicitly if legitimate.`,
            409,
            { conflictingAssignmentId: overlapping.id },
          );
        }

        // Remove any non-shift cell (DAY_OFF / FLEXIBLE_DAY) on this date when scheduling a shift
        await tx.rosterAssignment.deleteMany({
          where: {
            employeeId,
            businessDate: new Date(`${ymd}T00:00:00.000Z`),
            cellType: { in: ["DAY_OFF", "FLEXIBLE_DAY"] },
          },
        });

        const row = await tx.rosterAssignment.create({
          data: {
            organizationId: input.organizationId,
            employeeId,
            businessDate: new Date(`${ymd}T00:00:00.000Z`),
            cellType: "SCHEDULED_SHIFT",
            shiftTemplateVersionId: ver.id,
            shiftCode: tpl.code,
            startAt,
            endAt,
            requiredSeconds: ver.durationSeconds,
            status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
            isParallel: input.isParallel,
            overlapAuthorized: input.overlapAuthorized || input.isParallel,
            overlapReason: input.overlapReason ?? null,
            note: input.note ?? null,
            publishedAt: input.publishImmediately ? new Date() : null,
            publishedBy: input.publishImmediately ? actor.userId : null,
            createdBy: actor.userId,
          },
        });
        out.push(row);
      }
    }
    return out;
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "roster.assign",
    entityType: "RosterAssignment",
    after: { count: created.length, shiftCode: tpl.code },
  });

  // §12 & §13 Save & Apply (`publishImmediately: true`) automatically recalculates attendance!
  let recalculation = null;
  if (input.publishImmediately && input.dates.length > 0) {
    const sortedDates = [...input.dates].sort();
    recalculation = await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "ROSTER_CHANGE",
      employeeIds: input.employeeIds,
      dateFrom: sortedDates[0]!,
      dateTo: sortedDates[sortedDates.length - 1]!,
      requestedBy: actor.userId,
    });
  }

  return { createdCount: created.length, rows: created, recalculation };
}

// -----------------------------------------------------------------------------
// §06 Complete Structured Roster Cell Editor
// -----------------------------------------------------------------------------
export const RosterCellEditorSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("SET_SHIFT_TEMPLATE"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    shiftTemplateId: z.string().uuid(),
    mode: z.enum(["REPLACE", "ADD_PARALLEL"]).default("REPLACE"),
    note: z.string().max(500).optional(),
    publishImmediately: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("SET_CUSTOM_SHIFT"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    shiftCode: z.string().min(1).max(30).default("CUSTOM"),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    crossesMidnight: z.boolean().default(false),
    requiredSeconds: z.number().int().min(600).max(172_800),
    mode: z.enum(["REPLACE", "ADD_PARALLEL"]).default("REPLACE"),
    note: z.string().max(500).optional(),
    publishImmediately: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("SET_DAY_OFF"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().max(500).optional(),
    publishImmediately: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("SET_FLEXIBLE_DAY"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    requiredSeconds: z.number().int().min(0).max(86_400).default(28_800),
    note: z.string().max(500).optional(),
    publishImmediately: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("SET_LEAVE"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    leaveTypeId: z.string().uuid(),
    note: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("REMOVE_SINGLE_ASSIGNMENT"),
    organizationId: z.string().uuid(),
    assignmentId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("CLEAR_CELL"),
    organizationId: z.string().uuid(),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    action: z.literal("UPDATE_NOTE"),
    organizationId: z.string().uuid(),
    assignmentId: z.string().uuid(),
    note: z.string().max(500).nullable(),
  }),
]);

export async function executeRosterCellEditorAction(
  actor: AuthenticatedActor,
  input: z.infer<typeof RosterCellEditorSchema>,
) {
  const prisma = getPrisma();

  if (
    input.action === "REMOVE_SINGLE_ASSIGNMENT" ||
    input.action === "UPDATE_NOTE"
  ) {
    const target = await prisma.rosterAssignment.findUnique({
      where: { id: input.assignmentId },
    });
    if (!target || target.organizationId !== input.organizationId) {
      throw new AppError("NOT_FOUND", "Roster assignment not found", 404);
    }
    await assertEmployeeAccess(actor, "shifts:manage", target.employeeId);
    const ymd = target.businessDate.toISOString().slice(0, 10);
    await assertNoLockedDates(input.organizationId, [ymd]);

    if (input.action === "UPDATE_NOTE") {
      const updated = await prisma.rosterAssignment.update({
        where: { id: target.id },
        data: { note: input.note },
      });
      return { updated };
    }

    if (target.status === "PUBLISHED") {
      await prisma.rosterAssignment.update({
        where: { id: target.id },
        data: { status: "CANCELLED" },
      });
    } else {
      await prisma.rosterAssignment.delete({ where: { id: target.id } });
    }
    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.cell.remove_assignment",
      entityType: "RosterAssignment",
      entityId: target.id,
      before: target,
    });
    if (target.status === "PUBLISHED") {
      await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds: [target.employeeId],
        dateFrom: ymd,
        dateTo: ymd,
        requestedBy: actor.userId,
      });
    }
    return { removedId: target.id };
  }

  const empScope = await assertEmployeeAccess(
    actor,
    "shifts:manage",
    input.employeeId,
  );
  if (empScope.organizationId !== input.organizationId) {
    throw new AppError("CROSS_ORG_FORBIDDEN", "Organization mismatch", 403);
  }
  await assertNoLockedDates(input.organizationId, [input.businessDate]);
  const busDateObj = new Date(`${input.businessDate}T00:00:00.000Z`);

  if (input.action === "CLEAR_CELL") {
    const [, cancelledPub] = await prisma.$transaction([
      prisma.rosterAssignment.deleteMany({
        where: {
          employeeId: input.employeeId,
          businessDate: busDateObj,
          status: "DRAFT",
        },
      }),
      prisma.rosterAssignment.updateMany({
        where: {
          employeeId: input.employeeId,
          businessDate: busDateObj,
          status: "PUBLISHED",
        },
        data: { status: "CANCELLED" },
      }),
    ]);
    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.cell.clear",
      entityType: "RosterAssignment",
      after: { employeeId: input.employeeId, businessDate: input.businessDate },
    });
    if (cancelledPub.count > 0) {
      await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds: [input.employeeId],
        dateFrom: input.businessDate,
        dateTo: input.businessDate,
        requestedBy: actor.userId,
      });
    }
    return { cleared: true };
  }

  if (input.action === "SET_SHIFT_TEMPLATE") {
    let cancelledPriorPublished = 0;
    if (input.mode === "REPLACE") {
      const [, cancelledPub] = await prisma.$transaction([
        prisma.rosterAssignment.deleteMany({
          where: {
            employeeId: input.employeeId,
            businessDate: busDateObj,
            status: "DRAFT",
          },
        }),
        prisma.rosterAssignment.updateMany({
          where: {
            employeeId: input.employeeId,
            businessDate: busDateObj,
            status: "PUBLISHED",
          },
          data: { status: "CANCELLED" },
        }),
      ]);
      cancelledPriorPublished = cancelledPub.count;
    }
    const assigned = await assignRosterShifts(actor, {
      organizationId: input.organizationId,
      employeeIds: [input.employeeId],
      dates: [input.businessDate],
      shiftTemplateId: input.shiftTemplateId,
      publishImmediately: input.publishImmediately,
      isParallel: input.mode === "ADD_PARALLEL",
      overlapAuthorized: input.mode === "ADD_PARALLEL",
      overlapReason:
        input.mode === "ADD_PARALLEL" ? "Authorized parallel shift" : undefined,
      note: input.note,
    });
    if (!input.publishImmediately && cancelledPriorPublished > 0) {
      await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds: [input.employeeId],
        dateFrom: input.businessDate,
        dateTo: input.businessDate,
        requestedBy: actor.userId,
      });
    }
    return assigned;
  }

  if (input.action === "SET_CUSTOM_SHIFT") {
    if (input.mode === "ADD_PARALLEL") {
      assertPermission(actor, "shifts:authorize_overlap", {
        organizationId: input.organizationId,
      });
    }
    const org = await prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { timezone: true },
    });
    const tz = org?.timezone ?? "Africa/Cairo";
    const startAt = localDateAndHhMmToUtc(
      input.businessDate,
      input.startTime,
      tz,
    );
    const endYmd = input.crossesMidnight
      ? addDaysYmd(input.businessDate, 1)
      : input.businessDate;
    let endAt = localDateAndHhMmToUtc(endYmd, input.endTime, tz);
    if (endAt.getTime() <= startAt.getTime()) {
      endAt = new Date(startAt.getTime() + input.requiredSeconds * 1000);
    }

    const row = await prisma.$transaction(async (tx) => {
      if (input.mode === "REPLACE") {
        await tx.rosterAssignment.deleteMany({
          where: {
            employeeId: input.employeeId,
            businessDate: busDateObj,
            status: "DRAFT",
          },
        });
        await tx.rosterAssignment.updateMany({
          where: {
            employeeId: input.employeeId,
            businessDate: busDateObj,
            status: "PUBLISHED",
          },
          data: { status: "CANCELLED" },
        });
      }
      return tx.rosterAssignment.create({
        data: {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          businessDate: busDateObj,
          cellType: "SCHEDULED_SHIFT",
          shiftCode: input.shiftCode.trim().toUpperCase(),
          startAt,
          endAt,
          customStartLocal: input.startTime,
          customEndLocal: input.endTime,
          isCustomHours: true,
          requiredSeconds: input.requiredSeconds,
          isParallel: input.mode === "ADD_PARALLEL",
          overlapAuthorized: input.mode === "ADD_PARALLEL",
          status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
          publishedAt: input.publishImmediately ? new Date() : null,
          publishedBy: input.publishImmediately ? actor.userId : null,
          note: input.note ?? null,
          createdBy: actor.userId,
        },
      });
    });

    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.cell.custom_shift",
      entityType: "RosterAssignment",
      entityId: row.id,
      after: row,
    });
    let recalculation = null;
    if (input.publishImmediately || input.mode === "REPLACE") {
      recalculation = await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds: [input.employeeId],
        dateFrom: input.businessDate,
        dateTo: input.businessDate,
        requestedBy: actor.userId,
      });
    }
    return { assignment: row, recalculation };
  }

  if (input.action === "SET_DAY_OFF" || input.action === "SET_FLEXIBLE_DAY") {
    const cellType =
      input.action === "SET_DAY_OFF" ? "DAY_OFF" : "FLEXIBLE_DAY";
    const requiredSeconds =
      input.action === "SET_FLEXIBLE_DAY" ? input.requiredSeconds : 0;

    const row = await prisma.$transaction(async (tx) => {
      await tx.rosterAssignment.deleteMany({
        where: {
          employeeId: input.employeeId,
          businessDate: busDateObj,
          status: "DRAFT",
        },
      });
      await tx.rosterAssignment.updateMany({
        where: {
          employeeId: input.employeeId,
          businessDate: busDateObj,
          status: "PUBLISHED",
        },
        data: { status: "CANCELLED" },
      });

      return tx.rosterAssignment.create({
        data: {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          businessDate: busDateObj,
          cellType,
          shiftCode: cellType === "DAY_OFF" ? "OFF" : "FLEX",
          startAt: null,
          endAt: null,
          requiredSeconds,
          status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
          publishedAt: input.publishImmediately ? new Date() : null,
          publishedBy: input.publishImmediately ? actor.userId : null,
          note: input.note ?? null,
          createdBy: actor.userId,
        },
      });
    });

    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: `roster.cell.${cellType.toLowerCase()}`,
      entityType: "RosterAssignment",
      entityId: row.id,
      after: row,
    });
    const recalculation = await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "ROSTER_CHANGE",
      employeeIds: [input.employeeId],
      dateFrom: input.businessDate,
      dateTo: input.businessDate,
      requestedBy: actor.userId,
    });
    return { assignment: row, recalculation };
  }

  // SET_LEAVE (requires leaves:manage permission as well!)
  assertPermission(actor, "leaves:manage", {
    organizationId: empScope.organizationId,
    branchId: empScope.branchId,
    departmentId: empScope.departmentId,
  });

  const leaveType = await prisma.leaveType.findUnique({
    where: { id: input.leaveTypeId },
  });
  if (!leaveType || leaveType.organizationId !== input.organizationId) {
    throw new AppError("NOT_FOUND", "Leave type not found", 404);
  }

  const created = await prisma.$transaction(async (tx) => {
    await tx.rosterAssignment.deleteMany({
      where: {
        employeeId: input.employeeId,
        businessDate: busDateObj,
        status: "DRAFT",
      },
    });
    await tx.rosterAssignment.updateMany({
      where: {
        employeeId: input.employeeId,
        businessDate: busDateObj,
        status: "PUBLISHED",
      },
      data: { status: "CANCELLED" },
    });

    const leave = await tx.employeeLeave.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        leaveTypeId: leaveType.id,
        dateFrom: busDateObj,
        dateTo: busDateObj,
        status: "APPROVED",
        reason: input.note ?? "Assigned via Roster Cell Editor",
        createdBy: actor.userId,
        decidedBy: actor.userId,
        decidedAt: new Date(),
      },
    });

    const cell = await tx.rosterAssignment.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        businessDate: busDateObj,
        cellType: "LEAVE",
        shiftCode: leaveType.code,
        startAt: null,
        endAt: null,
        requiredSeconds: 0,
        leaveId: leave.id,
        leaveTypeId: leaveType.id,
        status: "PUBLISHED",
        publishedAt: new Date(),
        publishedBy: actor.userId,
        note: input.note ?? null,
        createdBy: actor.userId,
      },
    });

    return { leave, cell };
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "roster.cell.leave",
    entityType: "RosterAssignment",
    entityId: created.cell.id,
    after: created,
  });

  await triggerEventDrivenRecalculation({
    organizationId: input.organizationId,
    triggerReason: "APPROVED_LEAVE_CHANGE",
    employeeIds: [input.employeeId],
    dateFrom: input.businessDate,
    dateTo: input.businessDate,
    requestedBy: actor.userId,
  });

  return created;
}

// -----------------------------------------------------------------------------
// §05 Paginated Split-Screen Roster Workspace Query (Removes 40-Employee Cap!)
// -----------------------------------------------------------------------------
export async function getSplitScreenRosterWorkspace(
  actor: AuthenticatedActor,
  params: {
    organizationId?: string;
    dateFrom: string;
    dateTo: string;
    branchId?: string;
    departmentId?: string;
    rosterGroupId?: string;
    employmentCategoryId?: string;
    search?: string;
    page?: number;
    pageSize?: number;
    flexPage?: number;
    flexPageSize?: number;
  },
) {
  const prisma = getPrisma();
  const empScope = buildScopeFilter(actor, "shifts:view");

  const org = params.organizationId
    ? await prisma.organization.findFirst({
        where: {
          id: params.organizationId,
          ...(actor.isSuperAdmin
            ? {}
            : buildScopeFilter(actor, "shifts:view", {
                orgField: "id",
                branchField: null,
                departmentField: null,
              })),
        },
      })
    : await prisma.organization.findFirst({
        where: actor.isSuperAdmin
          ? {}
          : buildScopeFilter(actor, "shifts:view", {
              orgField: "id",
              branchField: null,
              departmentField: null,
            }),
        orderBy: { createdAt: "asc" },
      });

  if (!org) {
    return {
      organizationId: null,
      templates: [],
      rosterGroups: [],
      leaveTypes: [],
      scheduledWorkforce: { rows: [], total: 0, page: 1, pageSize: 50 },
      flexibleWorkforce: { rows: [], total: 0, page: 1, pageSize: 25 },
      roster: [],
      dailyTotals: {},
      summary: { draftCount: 0, publishedCount: 0, lockedDates: [] },
    };
  }

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(5, params.pageSize ?? 50));
  const flexPage = Math.max(1, params.flexPage ?? 1);
  const flexPageSize = Math.min(100, Math.max(5, params.flexPageSize ?? 25));

  const search = params.search?.trim();
  const sharedFilter: Record<string, unknown> = {
    ...empScope,
    organizationId: org.id,
    isActive: true,
    ...(params.branchId ? { branchId: params.branchId } : {}),
    ...(params.departmentId ? { departmentId: params.departmentId } : {}),
    ...(params.employmentCategoryId
      ? { employmentCategoryId: params.employmentCategoryId }
      : {}),
    ...(search
      ? {
          OR: [
            { employeeCode: { contains: search, mode: "insensitive" } },
            { fullName: { contains: search, mode: "insensitive" } },
            { fullNameAr: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  // §07 ONE UNIFIED ROSTER BOARD: Every authorized active employee is accessible
  // from the same unified grid regardless of historical workMode. Unassigned dates
  // automatically resolve to FLEXIBLE without requiring placeholder DB rows!
  const scheduledWhere = {
    ...sharedFilter,
    ...(params.rosterGroupId ? { rosterGroupId: params.rosterGroupId } : {}),
  };

  // Kept for backward-compatible API shape (empty under unified grid)
  const flexibleWhere = {
    ...sharedFilter,
    id: { in: [] as string[] },
  };

  const fromObj = new Date(`${params.dateFrom}T00:00:00.000Z`);
  const toObj = new Date(`${params.dateTo}T00:00:00.000Z`);
  const todayObj = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

  const [
    templates,
    rosterGroups,
    leaveTypes,
    employmentCategories,
    policies,
    departments,
    branches,
    scheduledEmps,
    scheduledTotal,
    flexEmps,
    flexTotal,
    lockedSet,
    allOrgRosterInWindow,
  ] = await Promise.all([
    prisma.shiftTemplate.findMany({
      where: { organizationId: org.id },
      include: { versions: { orderBy: { version: "desc" } } },
      orderBy: { code: "asc" },
    }),
    prisma.rosterGroup.findMany({
      where: { organizationId: org.id, status: "ACTIVE" },
      orderBy: { code: "asc" },
    }),
    prisma.leaveType.findMany({
      where: { organizationId: org.id, status: "ACTIVE" },
      orderBy: { code: "asc" },
    }),
    prisma.employmentCategory.findMany({
      where: { organizationId: org.id, status: "ACTIVE" },
      orderBy: { code: "asc" },
    }),
    prisma.attendancePolicy.findMany({
      where: { organizationId: org.id, status: "ACTIVE" },
      orderBy: { code: "asc" },
    }),
    prisma.department.findMany({
      where: { organizationId: org.id },
      select: { id: true, code: true, nameEn: true, nameAr: true },
    }),
    prisma.branch.findMany({
      where: { organizationId: org.id },
      select: { id: true, code: true, nameEn: true, nameAr: true },
    }),
    prisma.employee.findMany({
      where: scheduledWhere as never,
      orderBy: { employeeCode: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.employee.count({ where: scheduledWhere as never }),
    prisma.employee.findMany({
      where: flexibleWhere as never,
      orderBy: { employeeCode: "asc" },
      skip: (flexPage - 1) * flexPageSize,
      take: flexPageSize,
    }),
    prisma.employee.count({ where: flexibleWhere as never }),
    findLockedDatesInRange(org.id, params.dateFrom, params.dateTo),
    prisma.rosterAssignment.findMany({
      where: {
        organizationId: org.id,
        businessDate: { gte: fromObj, lte: toObj },
        status: { not: "CANCELLED" },
      },
      orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
    }),
  ]);

  const deptMap = new Map(departments.map((d) => [d.id, d]));
  const branchMap = new Map(branches.map((b) => [b.id, b]));
  const rgMap = new Map(rosterGroups.map((rg) => [rg.id, rg]));
  const polMap = new Map(policies.map((p) => [p.id, p]));

  const visibleScheduledIds = new Set(scheduledEmps.map((e) => e.id));
  const visibleRoster = allOrgRosterInWindow.filter((r) =>
    visibleScheduledIds.has(r.employeeId),
  );

  // Daily staffing totals & draft/published counts across authorized employees
  const dailyTotals: Record<string, { shifts: number; hours: number; dayOffs: number }> =
    {};
  for (const d of enumerateDatesInclusive(params.dateFrom, params.dateTo)) {
    dailyTotals[d] = { shifts: 0, hours: 0, dayOffs: 0 };
  }
  let draftCount = 0;
  let publishedCount = 0;
  const scheduledSecByEmp = new Map<string, number>();

  for (const r of allOrgRosterInWindow) {
    if (r.status === "DRAFT") draftCount += 1;
    if (r.status === "PUBLISHED") publishedCount += 1;
    const ymd = r.businessDate.toISOString().slice(0, 10);
    const cur = dailyTotals[ymd] ?? { shifts: 0, hours: 0, dayOffs: 0 };
    if (r.cellType === "SCHEDULED_SHIFT" || r.cellType === "FLEXIBLE_DAY") {
      cur.shifts += 1;
      cur.hours += r.requiredSeconds / 3600;
    } else if (r.cellType === "DAY_OFF") {
      cur.dayOffs += 1;
    }
    dailyTotals[ymd] = cur;
    scheduledSecByEmp.set(
      r.employeeId,
      (scheduledSecByEmp.get(r.employeeId) ?? 0) + r.requiredSeconds,
    );
  }

  // Enrich Section B (Flexible & Open Workforce) with today's status & policy
  const flexEmpIds = flexEmps.map((e) => e.id);
  const [todayResults, empPolicyLinks] = await Promise.all([
    flexEmpIds.length > 0
      ? prisma.attendanceResult.findMany({
          where: {
            employeeId: { in: flexEmpIds },
            businessDate: todayObj,
          },
        })
      : [],
    flexEmpIds.length > 0
      ? prisma.policyAssignment.findMany({
          where: {
            organizationId: org.id,
            scopeType: "EMPLOYEE",
            scopeId: { in: flexEmpIds },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: todayObj } }],
          },
          orderBy: { effectiveFrom: "desc" },
        })
      : [],
  ]);

  const todayResMap = new Map(todayResults.map((r) => [r.employeeId, r]));
  const empPolMap = new Map<string, string>();
  for (const pa of empPolicyLinks) {
    if (!empPolMap.has(pa.scopeId)) empPolMap.set(pa.scopeId, pa.policyId);
  }

  return {
    organizationId: org.id,
    templates,
    rosterGroups,
    leaveTypes,
    employmentCategories,
    policies,
    scheduledWorkforce: {
      rows: scheduledEmps.map((e) => ({
        id: e.id,
        employeeCode: e.employeeCode,
        fullName: e.fullName,
        fullNameAr: e.fullNameAr,
        workMode: e.workMode,
        branch: e.branchId ? branchMap.get(e.branchId) ?? null : null,
        department: e.departmentId ? deptMap.get(e.departmentId) ?? null : null,
        rosterGroup: e.rosterGroupId ? rgMap.get(e.rosterGroupId) ?? null : null,
        scheduledSecondsInWindow: scheduledSecByEmp.get(e.id) ?? 0,
      })),
      total: scheduledTotal,
      page,
      pageSize,
    },
    flexibleWorkforce: {
      rows: flexEmps.map((e) => {
        const tr = todayResMap.get(e.id);
        const polId = empPolMap.get(e.id) ?? org.defaultPolicyId ?? null;
        const pol = polId ? polMap.get(polId) ?? null : null;
        return {
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          fullNameAr: e.fullNameAr,
          workMode: e.workMode,
          department: e.departmentId ? deptMap.get(e.departmentId) ?? null : null,
          policy: pol
            ? { id: pol.id, code: pol.code, name: pol.name, nameAr: pol.nameAr }
            : null,
          todayStatus: tr?.attendanceStatus ?? "PENDING_DATA",
          todayWorkedSeconds: tr?.workedSeconds ?? 0,
          requiredDailySeconds: e.requiredDailySeconds,
          requiredMonthlySeconds: e.requiredMonthlySeconds,
          scheduleEffectiveFrom: e.scheduleEffectiveFrom,
        };
      }),
      total: flexTotal,
      page: flexPage,
      pageSize: flexPageSize,
    },
    roster: visibleRoster,
    dailyTotals,
    summary: {
      draftCount,
      publishedCount,
      lockedDates: [...lockedSet],
    },
  };
}

// -----------------------------------------------------------------------------
// §08 Advanced Bulk Scheduling Tools (Preview + Scoped Execution)
// -----------------------------------------------------------------------------
export const BulkRosterOperationSchema = z.object({
  organizationId: z.string().uuid(),
  operation: z.enum([
    "BULK_ASSIGN_SHIFT",
    "BULK_ASSIGN_DAY_OFF",
    "BULK_CLEAR",
    "COPY_PERIOD",
    "APPLY_PATTERN",
    "UNDO_DRAFTS",
  ]),
  dryRunPreview: z.boolean().default(false),
  targetScope: z.object({
    employeeIds: z.array(z.string().uuid()).optional(),
    departmentId: z.string().uuid().optional(),
    rosterGroupId: z.string().uuid().optional(),
    branchId: z.string().uuid().optional(),
  }),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftTemplateId: z.string().uuid().optional(),
  replaceExisting: z.boolean().default(true),
  publishImmediately: z.boolean().default(false),
  // For COPY_PERIOD (previous week, previous month, or arbitrary period)
  sourceDateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sourceDateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // For APPLY_PATTERN (recurring or rotating team cycle)
  patternSteps: z
    .array(
      z.object({
        cellType: z.enum(["SCHEDULED_SHIFT", "DAY_OFF", "FLEXIBLE_DAY"]),
        shiftTemplateId: z.string().uuid().nullable().optional(),
        requiredSeconds: z.number().int().min(0).optional(),
      }),
    )
    .optional(),
  rotateAcrossEmployees: z.boolean().default(false),
});

async function resolveBulkTargetEmployeeIds(
  actor: AuthenticatedActor,
  organizationId: string,
  targetScope: z.infer<typeof BulkRosterOperationSchema>["targetScope"],
): Promise<string[]> {
  const prisma = getPrisma();
  if (targetScope.employeeIds && targetScope.employeeIds.length > 0) {
    const verified = await assertEmployeesBatchAccess(
      actor,
      "shifts:manage",
      targetScope.employeeIds,
      organizationId,
    );
    return verified.map((e) => e.id);
  }

  const scopeWhere = buildScopeFilter(actor, "shifts:manage");
  const emps = await prisma.employee.findMany({
    where: {
      ...scopeWhere,
      organizationId,
      isActive: true,
      workMode: "SCHEDULED_ROSTER",
      ...(targetScope.branchId ? { branchId: targetScope.branchId } : {}),
      ...(targetScope.departmentId
        ? { departmentId: targetScope.departmentId }
        : {}),
      ...(targetScope.rosterGroupId
        ? { rosterGroupId: targetScope.rosterGroupId }
        : {}),
    },
    select: { id: true },
    orderBy: { employeeCode: "asc" },
    take: 2000,
  });

  if (emps.length === 0) {
    return [];
  }
  await assertEmployeesBatchAccess(
    actor,
    "shifts:manage",
    emps.map((e) => e.id),
    organizationId,
  );
  return emps.map((e) => e.id);
}

export async function executeBulkRosterOperation(
  actor: AuthenticatedActor,
  input: z.infer<typeof BulkRosterOperationSchema>,
) {
  assertPermission(actor, "shifts:manage", {
    organizationId: input.organizationId,
    branchId: input.targetScope.branchId,
    departmentId: input.targetScope.departmentId,
  });

  const prisma = getPrisma();
  const employeeIds = await resolveBulkTargetEmployeeIds(
    actor,
    input.organizationId,
    input.targetScope,
  );
  const dates = enumerateDatesInclusive(input.dateFrom, input.dateTo);
  const lockedSet = await findLockedDatesInRange(
    input.organizationId,
    input.dateFrom,
    input.dateTo,
  );
  const unlockedDates = dates.filter((d) => !lockedSet.has(d));

  const minObj = new Date(`${input.dateFrom}T00:00:00.000Z`);
  const maxObj = new Date(`${input.dateTo}T00:00:00.000Z`);

  const existingInWindow =
    employeeIds.length > 0
      ? await prisma.rosterAssignment.findMany({
          where: {
            organizationId: input.organizationId,
            employeeId: { in: employeeIds },
            businessDate: { gte: minObj, lte: maxObj },
            status: { not: "CANCELLED" },
          },
        })
      : [];

  const totalTargetCells = employeeIds.length * unlockedDates.length;

  if (input.dryRunPreview) {
    return {
      preview: true,
      operation: input.operation,
      affectedEmployeesCount: employeeIds.length,
      totalDatesInRange: dates.length,
      unlockedDatesCount: unlockedDates.length,
      lockedDatesBlocked: [...lockedSet],
      targetCellsCount: totalTargetCells,
      existingAssignmentsInWindow: existingInWindow.length,
      draftsInWindow: existingInWindow.filter((x) => x.status === "DRAFT")
        .length,
    };
  }

  if (lockedSet.size > 0 && unlockedDates.length === 0) {
    throw new AppError(
      "LOCKED_PERIOD_PROTECTED",
      "All selected dates belong to a locked attendance period",
      409,
    );
  }

  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { timezone: true },
  });
  const tz = org?.timezone ?? "Africa/Cairo";

  if (input.operation === "UNDO_DRAFTS") {
    const res = await prisma.rosterAssignment.deleteMany({
      where: {
        organizationId: input.organizationId,
        employeeId: { in: employeeIds },
        status: "DRAFT",
        businessDate: {
          in: unlockedDates.map((d) => new Date(`${d}T00:00:00.000Z`)),
        },
      },
    });
    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.bulk.undo_drafts",
      entityType: "RosterAssignment",
      after: { deletedDrafts: res.count },
    });
    return { affected: res.count, lockedSkipped: lockedSet.size };
  }

  if (input.operation === "BULK_CLEAR") {
    const targetBusDates = unlockedDates.map(
      (d) => new Date(`${d}T00:00:00.000Z`),
    );
    const [delDrafts, cancelPub] = await prisma.$transaction([
      prisma.rosterAssignment.deleteMany({
        where: {
          organizationId: input.organizationId,
          employeeId: { in: employeeIds },
          businessDate: { in: targetBusDates },
          status: "DRAFT",
        },
      }),
      prisma.rosterAssignment.updateMany({
        where: {
          organizationId: input.organizationId,
          employeeId: { in: employeeIds },
          businessDate: { in: targetBusDates },
          status: "PUBLISHED",
        },
        data: { status: "CANCELLED" },
      }),
    ]);
    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.bulk.clear",
      entityType: "RosterAssignment",
      after: { cleared: delDrafts.count + cancelPub.count },
    });
    if (cancelPub.count > 0 && employeeIds.length > 0) {
      await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        requestedBy: actor.userId,
      });
    }
    return { affected: delDrafts.count + cancelPub.count };
  }

  if (input.operation === "COPY_PERIOD") {
    const srcFromYmd =
      input.sourceDateFrom ?? addDaysYmd(input.dateFrom, -dates.length);
    const srcToYmd = input.sourceDateTo ?? addDaysYmd(input.dateFrom, -1);
    const srcDates = enumerateDatesInclusive(srcFromYmd, srcToYmd);
    if (srcDates.length === 0) {
      throw new AppError("VALIDATION_ERROR", "Invalid source period", 422);
    }

    const srcAssignments = await prisma.rosterAssignment.findMany({
      where: {
        organizationId: input.organizationId,
        employeeId: { in: employeeIds },
        status: { in: ["PUBLISHED", "DRAFT"] },
        businessDate: {
          gte: new Date(`${srcFromYmd}T00:00:00.000Z`),
          lte: new Date(`${srcToYmd}T00:00:00.000Z`),
        },
      },
      orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
    });

    let copied = 0;
    for (let i = 0; i < dates.length; i++) {
      const targetYmd = dates[i]!;
      if (lockedSet.has(targetYmd)) continue;
      const srcYmd = srcDates[i % srcDates.length]!;
      const dayDeltaMs =
        new Date(`${targetYmd}T00:00:00.000Z`).getTime() -
        new Date(`${srcYmd}T00:00:00.000Z`).getTime();

      const matchingSrc = srcAssignments.filter(
        (s) => s.businessDate.toISOString().slice(0, 10) === srcYmd,
      );
      if (matchingSrc.length === 0) continue;

      for (const s of matchingSrc) {
        const targetBus = new Date(`${targetYmd}T00:00:00.000Z`);
        if (input.replaceExisting) {
          await prisma.rosterAssignment.deleteMany({
            where: {
              employeeId: s.employeeId,
              businessDate: targetBus,
              status: "DRAFT",
            },
          });
        } else {
          const exists = await prisma.rosterAssignment.findFirst({
            where: {
              employeeId: s.employeeId,
              businessDate: targetBus,
              status: { not: "CANCELLED" },
            },
          });
          if (exists) continue;
        }

        await prisma.rosterAssignment.create({
          data: {
            organizationId: s.organizationId,
            employeeId: s.employeeId,
            businessDate: targetBus,
            cellType: s.cellType,
            shiftTemplateVersionId: s.shiftTemplateVersionId,
            shiftCode: s.shiftCode,
            startAt: s.startAt
              ? new Date(s.startAt.getTime() + dayDeltaMs)
              : null,
            endAt: s.endAt ? new Date(s.endAt.getTime() + dayDeltaMs) : null,
            customStartLocal: s.customStartLocal,
            customEndLocal: s.customEndLocal,
            isCustomHours: s.isCustomHours,
            requiredSeconds: s.requiredSeconds,
            isParallel: s.isParallel,
            overlapAuthorized: s.overlapAuthorized,
            status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
            publishedAt: input.publishImmediately ? new Date() : null,
            publishedBy: input.publishImmediately ? actor.userId : null,
            note: s.note,
            createdBy: actor.userId,
          },
        });
        copied += 1;
      }
    }

    await recordAudit({
      organizationId: input.organizationId,
      actorId: actor.userId,
      action: "roster.bulk.copy_period",
      entityType: "RosterAssignment",
      after: { copied, srcFromYmd, srcToYmd, targetFrom: input.dateFrom },
    });
    if (input.publishImmediately && copied > 0 && employeeIds.length > 0) {
      await triggerEventDrivenRecalculation({
        organizationId: input.organizationId,
        triggerReason: "ROSTER_CHANGE",
        employeeIds,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        requestedBy: actor.userId,
      });
    }
    return { affected: copied };
  }

  // Preload templates for BULK_ASSIGN_SHIFT / BULK_ASSIGN_DAY_OFF / APPLY_PATTERN
  const allTpls = await prisma.shiftTemplate.findMany({
    where: { organizationId: input.organizationId },
    include: { versions: { orderBy: { version: "desc" }, take: 1 } },
  });
  const tplMap = new Map(allTpls.map((t) => [t.id, t]));

  const steps =
    input.operation === "APPLY_PATTERN" && input.patternSteps?.length
      ? input.patternSteps
      : input.operation === "BULK_ASSIGN_DAY_OFF"
        ? [{ cellType: "DAY_OFF" as const, shiftTemplateId: null }]
        : [
            {
              cellType: "SCHEDULED_SHIFT" as const,
              shiftTemplateId: input.shiftTemplateId ?? null,
            },
          ];

  let written = 0;
  await prisma.$transaction(async (tx) => {
    for (let empIdx = 0; empIdx < employeeIds.length; empIdx++) {
      const empId = employeeIds[empIdx]!;
      const empRotationOffset = input.rotateAcrossEmployees ? empIdx : 0;

      for (let dIdx = 0; dIdx < dates.length; dIdx++) {
        const ymd = dates[dIdx]!;
        if (lockedSet.has(ymd)) continue;

        const step = steps[(dIdx + empRotationOffset) % steps.length]!;
        const busDateObj = new Date(`${ymd}T00:00:00.000Z`);

        if (input.replaceExisting) {
          await tx.rosterAssignment.deleteMany({
            where: {
              employeeId: empId,
              businessDate: busDateObj,
              status: "DRAFT",
            },
          });
          await tx.rosterAssignment.updateMany({
            where: {
              employeeId: empId,
              businessDate: busDateObj,
              status: "PUBLISHED",
            },
            data: { status: "CANCELLED" },
          });
        } else {
          const existingCell = await tx.rosterAssignment.findFirst({
            where: {
              employeeId: empId,
              businessDate: busDateObj,
              status: { not: "CANCELLED" },
            },
          });
          if (existingCell) continue;
        }

        if (step.cellType === "DAY_OFF" || step.cellType === "FLEXIBLE_DAY") {
          await tx.rosterAssignment.create({
            data: {
              organizationId: input.organizationId,
              employeeId: empId,
              businessDate: busDateObj,
              cellType: step.cellType,
              shiftCode: step.cellType === "DAY_OFF" ? "OFF" : "FLEX",
              startAt: null,
              endAt: null,
              requiredSeconds:
                step.cellType === "FLEXIBLE_DAY"
                  ? step.requiredSeconds ?? 28_800
                  : 0,
              status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
              publishedAt: input.publishImmediately ? new Date() : null,
              publishedBy: input.publishImmediately ? actor.userId : null,
              createdBy: actor.userId,
            },
          });
          written += 1;
        } else {
          if (!step.shiftTemplateId) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Shift template is required for SCHEDULED_SHIFT assignment",
              422,
            );
          }
          const tpl = tplMap.get(step.shiftTemplateId);
          const ver = tpl?.versions[0];
          if (!tpl || !ver) {
            throw new AppError("NOT_FOUND", "Shift template not found", 404);
          }
          const startAt = localDateAndHhMmToUtc(ymd, ver.startTime, tz);
          const endYmd = ver.crossesMidnight ? addDaysYmd(ymd, 1) : ymd;
          let endAt = localDateAndHhMmToUtc(endYmd, ver.endTime, tz);
          if (endAt.getTime() <= startAt.getTime()) {
            endAt = new Date(startAt.getTime() + ver.durationSeconds * 1000);
          }

          await tx.rosterAssignment.create({
            data: {
              organizationId: input.organizationId,
              employeeId: empId,
              businessDate: busDateObj,
              cellType: "SCHEDULED_SHIFT",
              shiftTemplateVersionId: ver.id,
              shiftCode: tpl.code,
              startAt,
              endAt,
              requiredSeconds: ver.durationSeconds,
              status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
              publishedAt: input.publishImmediately ? new Date() : null,
              publishedBy: input.publishImmediately ? actor.userId : null,
              createdBy: actor.userId,
            },
          });
          written += 1;
        }
      }
    }
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: `roster.bulk.${input.operation.toLowerCase()}`,
    entityType: "RosterAssignment",
    after: { affected: written, employees: employeeIds.length },
  });

  if (
    (input.publishImmediately || input.replaceExisting) &&
    written > 0 &&
    employeeIds.length > 0
  ) {
    await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "ROSTER_CHANGE",
      employeeIds,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      requestedBy: actor.userId,
    });
  }

  return { affected: written, affectedEmployeesCount: employeeIds.length };
}

// -----------------------------------------------------------------------------
// §09 Schedule Publishing & Canonical Attendance Engine Recalculation Integration
// -----------------------------------------------------------------------------
export const PublishScheduleSchema = z.object({
  organizationId: z.string().uuid(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  departmentId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  rosterGroupId: z.string().uuid().optional(),
  previewOnly: z.boolean().default(false),
  recalculationMode: z.enum(["NONE", "PREVIEW", "EXECUTE"]).default("EXECUTE"),
});

export async function publishScheduleWithRecalculation(
  actor: AuthenticatedActor,
  input: z.infer<typeof PublishScheduleSchema>,
) {
  assertPermission(actor, "shifts:manage", {
    organizationId: input.organizationId,
    branchId: input.branchId,
    departmentId: input.departmentId,
  });

  const prisma = getPrisma();
  const scopedEmployeeIds = await resolveBulkTargetEmployeeIds(
    actor,
    input.organizationId,
    {
      branchId: input.branchId,
      departmentId: input.departmentId,
      rosterGroupId: input.rosterGroupId,
    },
  );

  const lockedSet = await findLockedDatesInRange(
    input.organizationId,
    input.dateFrom,
    input.dateTo,
  );
  const allDates = enumerateDatesInclusive(input.dateFrom, input.dateTo);
  const unlockedDates = allDates.filter((d) => !lockedSet.has(d));

  const drafts =
    scopedEmployeeIds.length > 0 && unlockedDates.length > 0
      ? await prisma.rosterAssignment.findMany({
          where: {
            organizationId: input.organizationId,
            employeeId: { in: scopedEmployeeIds },
            status: "DRAFT",
            businessDate: {
              in: unlockedDates.map((d) => new Date(`${d}T00:00:00.000Z`)),
            },
          },
        })
      : [];

  const affectedEmpIds = [...new Set(drafts.map((d) => d.employeeId))];

  if (input.previewOnly) {
    return {
      previewOnly: true,
      draftAssignmentsToPublish: drafts.length,
      affectedEmployeesCount: affectedEmpIds.length,
      lockedDatesSkipped: [...lockedSet],
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
    };
  }

  let publishedCount = 0;
  if (drafts.length > 0) {
    const upd = await prisma.rosterAssignment.updateMany({
      where: { id: { in: drafts.map((d) => d.id) } },
      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
        publishedBy: actor.userId,
      },
    });
    publishedCount = upd.count;
  }

  // Trigger canonical Attendance Engine recalculation or preview on unlocked window (§09)
  let recalculatedEmployees = 0;
  let resultsChanged = 0;
  let calculationRunId: string | null = null;

  if (
    input.recalculationMode !== "NONE" &&
    affectedEmpIds.length > 0 &&
    unlockedDates.length > 0
  ) {
    const isPreview = input.recalculationMode === "PREVIEW";
    const run = await prisma.calculationRun.create({
      data: {
        organizationId: input.organizationId,
        kind: isPreview ? "PREVIEW" : "RECALCULATION",
        trigger: "ROSTER_PUBLISHED",
        isPreview,
        engineVersion: ENGINE_VERSION,
        employeesTotal: affectedEmpIds.length,
        requestedBy: actor.userId,
        scope: {
          dateFrom: unlockedDates[0],
          dateTo: unlockedDates[unlockedDates.length - 1],
          employeeIds: affectedEmpIds,
        } as Prisma.InputJsonValue,
      },
    });
    calculationRunId = run.id;

    for (const empId of affectedEmpIds) {
      const { summary } = await processEmployeeAttendanceWindow({
        organizationId: input.organizationId,
        employeeId: empId,
        dateFrom: unlockedDates[0]!,
        dateTo: unlockedDates[unlockedDates.length - 1]!,
        calculationRunId: run.id,
        preview: isPreview,
      });
      recalculatedEmployees += 1;
      resultsChanged += summary.changedCount;
    }

    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesDone: recalculatedEmployees,
        resultsChanged,
        completedAt: new Date(),
      },
    });
  }

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "roster.publish",
    entityType: "RosterAssignment",
    after: {
      publishedCount,
      affectedEmployeesCount: affectedEmpIds.length,
      recalculationMode: input.recalculationMode,
      calculationRunId,
      resultsChanged,
      lockedDatesSkipped: [...lockedSet],
    },
  });

  return {
    affected: publishedCount,
    publishedCount,
    affectedEmployeesCount: affectedEmpIds.length,
    recalculatedEmployees,
    resultsChanged,
    calculationRunId,
    lockedDatesSkipped: [...lockedSet],
  };
}

// Backward-compatible wrapper used by existing batch callers & tests
export async function publishOrUndoDraftRoster(
  actor: AuthenticatedActor,
  params: {
    organizationId: string;
    dateFrom: string;
    dateTo: string;
    action: "PUBLISH" | "UNDO_DRAFTS" | "COPY_PREVIOUS_WEEK";
  },
) {
  if (params.action === "PUBLISH") {
    const res = await publishScheduleWithRecalculation(actor, {
      organizationId: params.organizationId,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      previewOnly: false,
      recalculationMode: "EXECUTE",
    });
    return { affected: res.publishedCount, ...res };
  }

  if (params.action === "UNDO_DRAFTS") {
    return executeBulkRosterOperation(actor, {
      organizationId: params.organizationId,
      operation: "UNDO_DRAFTS",
      dryRunPreview: false,
      targetScope: {},
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      replaceExisting: true,
      publishImmediately: false,
      rotateAcrossEmployees: false,
    });
  }

  return executeBulkRosterOperation(actor, {
    organizationId: params.organizationId,
    operation: "COPY_PERIOD",
    dryRunPreview: false,
    targetScope: {},
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    sourceDateFrom: addDaysYmd(params.dateFrom, -7),
    sourceDateTo: addDaysYmd(params.dateTo, -7),
    replaceExisting: false,
    publishImmediately: false,
    rotateAcrossEmployees: false,
  });
}

// -----------------------------------------------------------------------------
// §08 Export Weekly / Monthly Roster (CSV & XLSX)
// -----------------------------------------------------------------------------
export async function exportRosterArtifact(
  actor: AuthenticatedActor,
  params: {
    organizationId: string;
    dateFrom: string;
    dateTo: string;
    format: "CSV" | "XLSX";
    departmentId?: string;
    branchId?: string;
    rosterGroupId?: string;
  },
): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
  assertPermission(actor, "shifts:view", {
    organizationId: params.organizationId,
    branchId: params.branchId,
    departmentId: params.departmentId,
  });

  const prisma = getPrisma();
  const empScope = buildScopeFilter(actor, "shifts:view");
  const dates = enumerateDatesInclusive(params.dateFrom, params.dateTo);

  const employees = await prisma.employee.findMany({
    where: {
      ...empScope,
      organizationId: params.organizationId,
      isActive: true,
      workMode: "SCHEDULED_ROSTER",
      ...(params.branchId ? { branchId: params.branchId } : {}),
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.rosterGroupId ? { rosterGroupId: params.rosterGroupId } : {}),
    },
    orderBy: { employeeCode: "asc" },
    take: 2000,
  });

  const assignments = await prisma.rosterAssignment.findMany({
    where: {
      organizationId: params.organizationId,
      employeeId: { in: employees.map((e) => e.id) },
      businessDate: {
        gte: new Date(`${params.dateFrom}T00:00:00.000Z`),
        lte: new Date(`${params.dateTo}T00:00:00.000Z`),
      },
      status: { not: "CANCELLED" },
    },
    orderBy: { startAt: "asc" },
  });

  const cellMap = new Map<string, string[]>();
  const hoursMap = new Map<string, number>();

  for (const a of assignments) {
    const ymd = a.businessDate.toISOString().slice(0, 10);
    const key = `${a.employeeId}|${ymd}`;
    const label =
      a.cellType === "DAY_OFF"
        ? "OFF"
        : a.cellType === "FLEXIBLE_DAY"
          ? `FLEX(${Math.round(a.requiredSeconds / 3600)}h)`
          : a.cellType === "LEAVE"
            ? `LEAVE:${a.shiftCode ?? ""}`
            : `${a.shiftCode ?? "SHIFT"}${a.status === "DRAFT" ? "*" : ""}`;
    const list = cellMap.get(key) ?? [];
    list.push(label);
    cellMap.set(key, list);
    hoursMap.set(
      a.employeeId,
      (hoursMap.get(a.employeeId) ?? 0) + a.requiredSeconds / 3600,
    );
  }

  if (params.format === "XLSX") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Roster");
    ws.addRow(["Employee Code", "Name (AR)", "Name (EN)", ...dates, "Total Hours"]);
    for (const e of employees) {
      const cells = dates.map(
        (d) => (cellMap.get(`${e.id}|${d}`) ?? [""]).join(" + "),
      );
      ws.addRow([
        e.employeeCode,
        e.fullNameAr ?? "",
        e.fullName,
        ...cells,
        (hoursMap.get(e.id) ?? 0).toFixed(1),
      ]);
    }
    const raw = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(raw),
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      fileName: `roster-${params.dateFrom}-to-${params.dateTo}.xlsx`,
    };
  }

  const header = [
    "employee_code",
    "full_name_ar",
    "full_name_en",
    ...dates,
    "total_hours",
  ].join(",");
  const rows = employees.map((e) => {
    const cells = dates.map((d) =>
      JSON.stringify((cellMap.get(`${e.id}|${d}`) ?? [""]).join(" + ")),
    );
    return [
      e.employeeCode,
      JSON.stringify(e.fullNameAr ?? ""),
      JSON.stringify(e.fullName),
      ...cells,
      (hoursMap.get(e.id) ?? 0).toFixed(1),
    ].join(",");
  });

  return {
    buffer: Buffer.from("\uFEFF" + [header, ...rows].join("\n"), "utf8"),
    contentType: "text/csv; charset=utf-8",
    fileName: `roster-${params.dateFrom}-to-${params.dateTo}.csv`,
  };
}
