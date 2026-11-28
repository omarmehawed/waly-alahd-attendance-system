import { z } from "zod";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { addDaysYmd, localDateAndHhMmToUtc } from "@/shared/time/timezone";

// =============================================================================
// §15 Shift Templates, Roster Assignments, Overlap Validation, Publish & Undo
// =============================================================================

export const SaveShiftTemplateSchema = z.object({
  id: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  nameAr: z.string().max(120).nullable().optional(),
  color: z.string().default("#059669"),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  durationSeconds: z.number().int().min(600).max(172_800),
  crossesMidnight: z.boolean().default(false),
  businessDateRule: z.enum(["START_DATE", "END_DATE", "MAJORITY"]).default("START_DATE"),
  checkInWindowBeforeSec: z.number().int().min(0).default(7200),
  checkInWindowAfterSec: z.number().int().min(0).default(14_400),
  checkOutWindowBeforeSec: z.number().int().min(0).default(14_400),
  checkOutWindowAfterSec: z.number().int().min(0).default(14_400),
  graceInSec: z.number().int().min(0).default(900),
  graceOutSec: z.number().int().min(0).default(0),
  maxDurationSec: z.number().int().min(3600).default(57_600),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-01-01"),
});

export async function saveShiftTemplate(
  actor: AuthenticatedActor,
  input: z.infer<typeof SaveShiftTemplateSchema>,
) {
  const prisma = getPrisma();
  const saved = await prisma.$transaction(async (tx) => {
    let tpl = input.id
      ? await tx.shiftTemplate.findUnique({ where: { id: input.id } })
      : null;

    if (!tpl) {
      tpl = await tx.shiftTemplate.create({
        data: {
          organizationId: input.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          color: input.color,
          currentVersion: 1,
        },
      });
    } else {
      tpl = await tx.shiftTemplate.update({
        where: { id: tpl.id },
        data: {
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          color: input.color,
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
        effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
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

export const AssignRosterSchema = z.object({
  organizationId: z.string().uuid(),
  employeeIds: z.array(z.string().uuid()).min(1),
  dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).min(1),
  shiftTemplateId: z.string().uuid(),
  publishImmediately: z.boolean().default(false),
  overlapAuthorized: z.boolean().default(false),
  overlapReason: z.string().max(300).optional(),
});

export async function assignRosterShifts(
  actor: AuthenticatedActor,
  input: z.infer<typeof AssignRosterSchema>,
) {
  if (input.overlapAuthorized) {
    assertPermission(actor, "shifts:authorize_overlap", {
      organizationId: input.organizationId,
    });
  }

  const prisma = getPrisma();
  const [org, tpl] = await Promise.all([
    prisma.organization.findUnique({ where: { id: input.organizationId } }),
    prisma.shiftTemplate.findUnique({
      where: { id: input.shiftTemplateId },
      include: { versions: { orderBy: { version: "desc" }, take: 1 } },
    }),
  ]);
  if (!org || !tpl || !tpl.versions[0]) {
    throw new AppError("NOT_FOUND", "Shift template or organization not found", 404);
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

        // §15 Validate overlapping schedule assignments on this employee!
        const overlapping = await tx.rosterAssignment.findFirst({
          where: {
            employeeId,
            status: { not: "CANCELLED" },
            startAt: { lt: endAt },
            endAt: { gt: startAt },
          },
        });

        if (overlapping && !input.overlapAuthorized) {
          throw new AppError(
            "ROSTER_OVERLAP_CONFLICT",
            `Employee already has shift '${overlapping.shiftCode}' overlapping ${ymd} (${ver.startTime}–${ver.endTime}). Authorize overlap explicitly if legitimate.`,
            409,
            { conflictingAssignmentId: overlapping.id },
          );
        }

        const row = await tx.rosterAssignment.create({
          data: {
            organizationId: input.organizationId,
            employeeId,
            businessDate: new Date(`${ymd}T00:00:00.000Z`),
            shiftTemplateVersionId: ver.id,
            shiftCode: tpl.code,
            startAt,
            endAt,
            requiredSeconds: ver.durationSeconds,
            status: input.publishImmediately ? "PUBLISHED" : "DRAFT",
            overlapAuthorized: input.overlapAuthorized,
            overlapReason: input.overlapReason ?? null,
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

  return { createdCount: created.length, rows: created };
}

export async function publishOrUndoDraftRoster(
  actor: AuthenticatedActor,
  params: {
    organizationId: string;
    dateFrom: string;
    dateTo: string;
    action: "PUBLISH" | "UNDO_DRAFTS" | "COPY_PREVIOUS_WEEK";
  },
) {
  const prisma = getPrisma();
  const fromObj = new Date(`${params.dateFrom}T00:00:00.000Z`);
  const toObj = new Date(`${params.dateTo}T00:00:00.000Z`);

  if (params.action === "PUBLISH") {
    const res = await prisma.rosterAssignment.updateMany({
      where: {
        organizationId: params.organizationId,
        status: "DRAFT",
        businessDate: { gte: fromObj, lte: toObj },
      },
      data: {
        status: "PUBLISHED",
        publishedAt: new Date(),
        publishedBy: actor.userId,
      },
    });
    await recordAudit({
      organizationId: params.organizationId,
      actorId: actor.userId,
      action: "roster.publish",
      entityType: "RosterAssignment",
      after: { count: res.count, dateFrom: params.dateFrom, dateTo: params.dateTo },
    });
    return { affected: res.count };
  }

  if (params.action === "UNDO_DRAFTS") {
    const res = await prisma.rosterAssignment.deleteMany({
      where: {
        organizationId: params.organizationId,
        status: "DRAFT",
        businessDate: { gte: fromObj, lte: toObj },
      },
    });
    await recordAudit({
      organizationId: params.organizationId,
      actorId: actor.userId,
      action: "roster.undo_drafts",
      entityType: "RosterAssignment",
      after: { deletedDrafts: res.count },
    });
    return { affected: res.count };
  }

  // COPY_PREVIOUS_WEEK: copies assignments from [dateFrom - 7d .. dateTo - 7d] as DRAFT
  const prevFrom = new Date(fromObj.getTime() - 7 * 86_400_000);
  const prevTo = new Date(toObj.getTime() - 7 * 86_400_000);
  const sourceRows = await prisma.rosterAssignment.findMany({
    where: {
      organizationId: params.organizationId,
      status: { in: ["PUBLISHED", "DRAFT"] },
      businessDate: { gte: prevFrom, lte: prevTo },
    },
  });

  let copied = 0;
  for (const r of sourceRows) {
    const targetBus = new Date(r.businessDate.getTime() + 7 * 86_400_000);
    const targetStart = new Date(r.startAt.getTime() + 7 * 86_400_000);
    const targetEnd = new Date(r.endAt.getTime() + 7 * 86_400_000);
    const conflict = await prisma.rosterAssignment.findFirst({
      where: {
        employeeId: r.employeeId,
        status: { not: "CANCELLED" },
        startAt: { lt: targetEnd },
        endAt: { gt: targetStart },
      },
    });
    if (conflict) continue;
    await prisma.rosterAssignment.create({
      data: {
        organizationId: r.organizationId,
        employeeId: r.employeeId,
        businessDate: targetBus,
        shiftTemplateVersionId: r.shiftTemplateVersionId,
        shiftCode: r.shiftCode,
        startAt: targetStart,
        endAt: targetEnd,
        requiredSeconds: r.requiredSeconds,
        status: "DRAFT",
        createdBy: actor.userId,
      },
    });
    copied += 1;
  }

  return { affected: copied };
}
