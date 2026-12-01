import { z } from "zod";
import { getPrisma } from "@/infrastructure/db/prisma";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import { recordAudit } from "@/modules/audit/service";
import type { AuthenticatedActor } from "@/security/rbac";

// =============================================================================
// Working Calendars, Official Holidays & Authoritative Employee Leaves (§02 Q5)
// =============================================================================

export const CreateHolidaySchema = z.object({
  organizationId: z.string().uuid(),
  calendarId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  name: z.string().min(2).max(160),
  nameAr: z.string().max(160).nullable().optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  isPaid: z.boolean().default(true),
  recurring: z.boolean().default(false),
});

export async function createHoliday(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateHolidaySchema>,
) {
  const prisma = getPrisma();
  const created = await prisma.holiday.create({
    data: {
      organizationId: input.organizationId,
      calendarId: input.calendarId ?? null,
      branchId: input.branchId ?? null,
      name: input.name,
      nameAr: input.nameAr ?? null,
      dateFrom: new Date(`${input.dateFrom}T00:00:00.000Z`),
      dateTo: new Date(`${input.dateTo}T00:00:00.000Z`),
      isPaid: input.isPaid,
      recurring: input.recurring,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    branchId: input.branchId,
    actorId: actor.userId,
    action: "holiday.create",
    entityType: "Holiday",
    entityId: created.id,
    after: created,
  });

  await triggerEventDrivenRecalculation({
    organizationId: input.organizationId,
    triggerReason: "CALENDAR_CHANGE",
    branchId: input.branchId ?? null,
    calendarId: input.calendarId ?? null,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    requestedBy: actor.userId,
  });

  return created;
}

export const CreateEmployeeLeaveSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  leaveTypeId: z.string().uuid(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  partialStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  partialEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  reason: z.string().max(400).nullable().optional(),
  approveImmediately: z.boolean().default(true),
});

export async function createOrApproveEmployeeLeave(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateEmployeeLeaveSchema>,
) {
  const prisma = getPrisma();
  const created = await prisma.employeeLeave.create({
    data: {
      organizationId: input.organizationId,
      employeeId: input.employeeId,
      leaveTypeId: input.leaveTypeId,
      dateFrom: new Date(`${input.dateFrom}T00:00:00.000Z`),
      dateTo: new Date(`${input.dateTo}T00:00:00.000Z`),
      partialStart: input.partialStart ?? null,
      partialEnd: input.partialEnd ?? null,
      reason: input.reason ?? null,
      status: input.approveImmediately ? "APPROVED" : "REQUESTED",
      createdBy: actor.userId,
      decidedBy: input.approveImmediately ? actor.userId : null,
      decidedAt: input.approveImmediately ? new Date() : null,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "employee_leave.create",
    entityType: "EmployeeLeave",
    entityId: created.id,
    after: created,
  });

  if (input.approveImmediately) {
    await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "APPROVED_LEAVE_CHANGE",
      employeeIds: [input.employeeId],
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      requestedBy: actor.userId,
    });
  }

  return created;
}
