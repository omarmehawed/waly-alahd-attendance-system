import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import {
  changeEmployeeWorkArrangement,
  ChangeWorkArrangementSchema,
  updateEmployee,
  UpdateEmployeeSchema,
} from "@/modules/employees/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertEmployeeAccess } from "@/security/rbac";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees/[id]",
    permission: "employees:view",
  },
  async ({ actor, params }) => {
    const prisma = getPrisma();
    const id = params.id!;
    await assertEmployeeAccess(actor, "employees:view", id);

    const emp = await prisma.employee.findUnique({
      where: { id },
      include: {
        deviceMappings: { orderBy: { validFrom: "desc" } },
        statusHistory: { orderBy: { effectiveAt: "desc" }, take: 30 },
        orgAssignments: { orderBy: { effectiveFrom: "desc" }, take: 30 },
        workArrangements: { orderBy: { effectiveFrom: "desc" }, take: 30 },
        groups: { include: { group: true } },
      },
    });
    if (!emp) throw new AppError("NOT_FOUND", "Employee not found", 404);

    const [
      branch,
      department,
      jobTitle,
      rosterGroup,
      calendar,
      policyAssignments,
      rosters,
      dailyResults,
      legacySnapshots,
      rawPunches,
      sessions,
      leaves,
      exceptions,
      adjustments,
      audits,
      catalogPolicies,
      catalogRosterGroups,
      catalogCalendars,
      catalogShiftTemplates,
      catalogDevices,
    ] = await Promise.all([
      emp.branchId
        ? prisma.branch.findUnique({ where: { id: emp.branchId } })
        : null,
      emp.departmentId
        ? prisma.department.findUnique({ where: { id: emp.departmentId } })
        : null,
      emp.jobTitleId
        ? prisma.jobTitle.findUnique({ where: { id: emp.jobTitleId } })
        : null,
      emp.rosterGroupId
        ? prisma.rosterGroup.findUnique({ where: { id: emp.rosterGroupId } })
        : null,
      emp.calendarId
        ? prisma.workCalendar.findUnique({ where: { id: emp.calendarId } })
        : null,
      prisma.policyAssignment.findMany({
        where: {
          organizationId: emp.organizationId,
          OR: [
            { scopeType: "EMPLOYEE", scopeId: emp.id },
            ...(emp.departmentId
              ? [{ scopeType: "DEPARTMENT" as const, scopeId: emp.departmentId }]
              : []),
            ...(emp.branchId
              ? [{ scopeType: "BRANCH" as const, scopeId: emp.branchId }]
              : []),
            { scopeType: "ORGANIZATION", scopeId: emp.organizationId },
          ],
        },
        include: { policy: true },
        orderBy: { effectiveFrom: "desc" },
      }),
      prisma.rosterAssignment.findMany({
        where: { employeeId: emp.id, status: { not: "CANCELLED" } },
        orderBy: { businessDate: "desc" },
        take: 60,
      }),
      prisma.attendanceResult.findMany({
        where: { employeeId: emp.id },
        orderBy: { businessDate: "desc" },
        take: 90,
      }),
      prisma.legacyAttendanceSnapshot.findMany({
        where: { employeeId: emp.id, isDeletedOrCancelled: false },
        orderBy: { businessDate: "desc" },
        take: 120,
      }),
      prisma.rawPunchEvent.findMany({
        where: { resolvedEmployeeId: emp.id },
        orderBy: { occurredAt: "desc" },
        take: 60,
      }),
      prisma.workSession.findMany({
        where: { employeeId: emp.id },
        orderBy: { businessDate: "desc" },
        take: 60,
      }),
      prisma.employeeLeave.findMany({
        where: { employeeId: emp.id },
        orderBy: { dateFrom: "desc" },
        take: 40,
      }),
      prisma.attendanceException.findMany({
        where: { employeeId: emp.id },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.attendanceAdjustment.findMany({
        where: { employeeId: emp.id },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.auditLog.findMany({
        where: { entityId: emp.id },
        orderBy: { createdAt: "desc" },
        take: 40,
      }),
      prisma.attendancePolicy.findMany({
        where: { organizationId: emp.organizationId, status: "ACTIVE" },
        orderBy: { code: "asc" },
      }),
      prisma.rosterGroup.findMany({
        where: { organizationId: emp.organizationId, status: "ACTIVE" },
        orderBy: { code: "asc" },
      }),
      prisma.workCalendar.findMany({
        where: { organizationId: emp.organizationId, status: "ACTIVE" },
        orderBy: { code: "asc" },
      }),
      prisma.shiftTemplate.findMany({
        where: { organizationId: emp.organizationId, status: "ACTIVE" },
        orderBy: { code: "asc" },
      }),
      prisma.device.findMany({
        where: { organizationId: emp.organizationId, status: "ACTIVE" },
        select: { id: true, code: true, name: true },
        orderBy: { code: "asc" },
      }),
    ]);

    return {
      ...emp,
      branch,
      department,
      jobTitle,
      rosterGroup,
      calendar,
      policyAssignments,
      rosters,
      dailyResults,
      legacySnapshots,
      rawPunches,
      sessions,
      leaves,
      exceptions,
      adjustments,
      audits,
      catalogs: {
        policies: catalogPolicies,
        rosterGroups: catalogRosterGroups,
        calendars: catalogCalendars,
        shiftTemplates: catalogShiftTemplates,
        devices: catalogDevices,
      },
    };
  },
);

export const PATCH = apiHandler(
  {
    routePattern: "PATCH /api/v1/employees/[id]",
    permission: "employees:manage",
    bodySchema: UpdateEmployeeSchema,
  },
  async ({ actor, params, body }) => {
    return updateEmployee(actor, params.id!, body);
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/employees/[id]",
    permission: "employees:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("CHANGE_ARRANGEMENT"),
        data: ChangeWorkArrangementSchema,
      }),
      z.object({
        op: z.literal("EXPORT_STATEMENT_CSV"),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
      z.object({
        op: z.literal("EXPORT_SCHEDULE_CSV"),
        dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
    ]),
  },
  async ({ actor, params, body }) => {
    const id = params.id!;

    if (body.op === "CHANGE_ARRANGEMENT") {
      return changeEmployeeWorkArrangement(actor, id, body.data);
    }

    const empScope = await assertEmployeeAccess(actor, "employees:view", id);
    const prisma = getPrisma();

    if (body.op === "EXPORT_STATEMENT_CSV") {
      const results = await prisma.attendanceResult.findMany({
        where: {
          employeeId: id,
          ...(body.dateFrom || body.dateTo
            ? {
                businessDate: {
                  ...(body.dateFrom
                    ? { gte: new Date(`${body.dateFrom}T00:00:00Z`) }
                    : {}),
                  ...(body.dateTo
                    ? { lte: new Date(`${body.dateTo}T00:00:00Z`) }
                    : {}),
                },
              }
            : {}),
        },
        orderBy: { businessDate: "asc" },
      });

      const lines = [
        "employee_code,business_date,status,shift_code,required_hours,worked_hours,late_minutes,early_departure_minutes,overtime_hours,approval_state",
        ...results.map((r) =>
          [
            empScope.employeeCode,
            r.businessDate.toISOString().slice(0, 10),
            r.attendanceStatus,
            r.shiftCode ?? "",
            (r.requiredSeconds / 3600).toFixed(2),
            (r.workedSeconds / 3600).toFixed(2),
            Math.round(r.lateSeconds / 60),
            Math.round(r.earlyDepartureSeconds / 60),
            (r.overtimeSeconds / 3600).toFixed(2),
            r.approvalState,
          ].join(","),
        ),
      ];

      return new NextResponse("\uFEFF" + lines.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="statement-${empScope.employeeCode}.csv"`,
        },
      });
    }

    const schedules = await prisma.rosterAssignment.findMany({
      where: {
        employeeId: id,
        status: { not: "CANCELLED" },
        ...(body.dateFrom || body.dateTo
          ? {
              businessDate: {
                ...(body.dateFrom
                  ? { gte: new Date(`${body.dateFrom}T00:00:00Z`) }
                  : {}),
                ...(body.dateTo
                  ? { lte: new Date(`${body.dateTo}T00:00:00Z`) }
                  : {}),
              },
            }
          : {}),
      },
      orderBy: { businessDate: "asc" },
    });

    const lines = [
      "employee_code,business_date,cell_type,shift_code,start_utc,end_utc,required_hours,status,is_parallel,note",
      ...schedules.map((s) =>
        [
          empScope.employeeCode,
          s.businessDate.toISOString().slice(0, 10),
          s.cellType,
          s.shiftCode ?? "",
          s.startAt ? s.startAt.toISOString() : "",
          s.endAt ? s.endAt.toISOString() : "",
          (s.requiredSeconds / 3600).toFixed(2),
          s.status,
          s.isParallel ? "YES" : "NO",
          JSON.stringify(s.note ?? ""),
        ].join(","),
      ),
    ];

    return new NextResponse("\uFEFF" + lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="schedule-${empScope.employeeCode}.csv"`,
      },
    });
  },
);
