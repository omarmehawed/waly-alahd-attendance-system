import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { changeEmployeeWorkArrangement } from "@/modules/employees/service";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import { recordAudit } from "@/modules/audit/service";
import { assertEmployeeAccess, assertPermission } from "@/security/rbac";

export const BulkEmployeeConfigSchema = z.object({
  organizationId: z.string().uuid(),
  employeeIds: z.array(z.string().uuid()).min(1).max(500),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(3).max(300).default("Bulk attendance configuration"),
  previewOnly: z.boolean().default(false),
  fields: z.object({
    workMode: z.enum(["FIXED_HOURS", "SCHEDULED_ROSTER", "FLEXIBLE", "OPEN"]).optional(),
    policyId: z.string().uuid().nullable().optional(),
    rosterGroupId: z.string().uuid().nullable().optional(),
    calendarId: z.string().uuid().nullable().optional(),
    requiredDailySeconds: z.number().int().min(0).max(86_400).nullable().optional(),
    requiredWeeklySeconds: z.number().int().min(0).max(604_800).nullable().optional(),
    requiredMonthlySeconds: z.number().int().min(0).max(2_678_400).nullable().optional(),
  }),
});

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/employees/bulk-config",
    permission: "employees:manage",
    bodySchema: BulkEmployeeConfigSchema,
  },
  async ({ actor, body }) => {
    assertPermission(actor, "employees:manage");
    const prisma = getPrisma();

    // Verify access to every selected employee
    for (const empId of body.employeeIds) {
      await assertEmployeeAccess(actor, "employees:manage", empId);
    }

    const employees = await prisma.employee.findMany({
      where: { id: { in: body.employeeIds }, organizationId: body.organizationId },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        fullNameAr: true,
        workMode: true,
        rosterGroupId: true,
        calendarId: true,
        requiredDailySeconds: true,
        requiredWeeklySeconds: true,
        requiredMonthlySeconds: true,
      },
    });

    // Check locked periods overlapping effectiveFrom
    const lockedPeriods = await prisma.attendancePeriod.findMany({
      where: {
        organizationId: body.organizationId,
        lockState: "LOCKED",
        dateTo: { gte: new Date(`${body.effectiveFrom}T00:00:00.000Z`) },
      },
      select: { code: true, dateFrom: true, dateTo: true },
    });

    const selectedFieldNames = Object.entries(body.fields)
      .filter(([, v]) => v !== undefined)
      .map(([k]) => k);

    if (body.previewOnly) {
      return {
        previewOnly: true,
        affectedCount: employees.length,
        selectedFields: selectedFieldNames,
        effectiveFrom: body.effectiveFrom,
        lockedPeriodWarnings: lockedPeriods.map((p) => p.code),
        employees: employees.map((e) => ({
          id: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          fullNameAr: e.fullNameAr,
          currentWorkMode: e.workMode,
          proposedWorkMode: body.fields.workMode ?? e.workMode,
        })),
      };
    }

    let updatedCount = 0;
    const f = body.fields;

    for (const emp of employees) {
      // Never touch Hospital-owned master fields (name, nationalId, hospitalStaffId, email, phone)!
      const empPatch: Record<string, unknown> = {};
      if (f.rosterGroupId !== undefined) empPatch.rosterGroupId = f.rosterGroupId;
      if (f.calendarId !== undefined) empPatch.calendarId = f.calendarId;
      if (f.requiredDailySeconds !== undefined) empPatch.requiredDailySeconds = f.requiredDailySeconds;
      if (f.requiredWeeklySeconds !== undefined) empPatch.requiredWeeklySeconds = f.requiredWeeklySeconds;
      if (f.requiredMonthlySeconds !== undefined) empPatch.requiredMonthlySeconds = f.requiredMonthlySeconds;

      if (Object.keys(empPatch).length > 0) {
        await prisma.employee.update({
          where: { id: emp.id },
          data: empPatch,
        });
      }

      if (f.policyId !== undefined && f.policyId !== null) {
        await prisma.policyAssignment.create({
          data: {
            organizationId: body.organizationId,
            policyId: f.policyId,
            scopeType: "EMPLOYEE",
            scopeId: emp.id,
            effectiveFrom: new Date(`${body.effectiveFrom}T00:00:00.000Z`),
            createdBy: actor.userId,
          },
        });
      }

      if (
        f.workMode !== undefined ||
        f.policyId !== undefined ||
        f.requiredDailySeconds !== undefined ||
        f.requiredWeeklySeconds !== undefined ||
        f.requiredMonthlySeconds !== undefined
      ) {
        await changeEmployeeWorkArrangement(actor, emp.id, {
          workMode: f.workMode ?? emp.workMode,
          effectiveFrom: body.effectiveFrom,
          policyId: f.policyId ?? undefined,
          requiredDailySeconds: f.requiredDailySeconds ?? undefined,
          requiredWeeklySeconds: f.requiredWeeklySeconds ?? undefined,
          requiredMonthlySeconds: f.requiredMonthlySeconds ?? undefined,
          reason: body.reason,
        });
      }
      updatedCount += 1;
    }

    const todayYmd = new Date().toISOString().slice(0, 10);
    const recalcEnd = todayYmd >= body.effectiveFrom ? todayYmd : body.effectiveFrom;
    const recalculation = await triggerEventDrivenRecalculation({
      organizationId: body.organizationId,
      triggerReason: "WORK_MODE_CHANGE",
      employeeIds: employees.map((e) => e.id),
      dateFrom: body.effectiveFrom,
      dateTo: recalcEnd,
      requestedBy: actor.userId,
    });

    await recordAudit({
      organizationId: body.organizationId,
      actorId: actor.userId,
      action: "employees.bulk_attendance_config",
      entityType: "Employee",
      entityId: body.organizationId,
      after: {
        updatedCount,
        selectedFields: selectedFieldNames,
        effectiveFrom: body.effectiveFrom,
        reason: body.reason,
      },
    });

    return {
      previewOnly: false,
      updatedCount,
      selectedFields: selectedFieldNames,
      recalculation,
    };
  },
);
