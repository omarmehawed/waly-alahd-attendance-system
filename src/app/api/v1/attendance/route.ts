import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { buildScopeFilter } from "@/security/rbac";
import { processEmployeeAttendanceWindow } from "@/modules/attendance-engine/processor.service";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/attendance",
    permission: "attendance:view",
    querySchema: z.object({
      mode: z
        .enum([
          "daily",
          "monthly_matrix",
          "sessions",
          "transactions",
          "review_queue",
        ])
        .default("daily"),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      employeeId: z.string().uuid().optional(),
      branchId: z.string().uuid().optional(),
      departmentId: z.string().uuid().optional(),
      status: z.string().optional(),
      anomaly: z
        .enum(["LATE", "EARLY", "ABSENT", "OVERTIME", "MISSING", "INCOMPLETE"])
        .optional(),
      limit: z.coerce.number().int().min(1).max(500).default(150),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "attendance:view");

    const todayYmd = new Date().toISOString().slice(0, 10);
    const fromYmd = query.dateFrom ?? todayYmd.slice(0, 8) + "01";
    const toYmd = query.dateTo ?? todayYmd;
    const fromObj = new Date(`${fromYmd}T00:00:00.000Z`);
    const toObj = new Date(`${toYmd}T00:00:00.000Z`);

    if (query.mode === "sessions") {
      const scopedEmployees = actor.isSuperAdmin
        ? null
        : await prisma.employee.findMany({
            where: {
              ...scope,
              ...(query.employeeId ? { id: query.employeeId } : {}),
            },
            select: { id: true },
            take: 2000,
          });
      const sessions = await prisma.workSession.findMany({
        where: {
          businessDate: { gte: fromObj, lte: toObj },
          ...(query.employeeId ? { employeeId: query.employeeId } : {}),
          ...(scopedEmployees
            ? { employeeId: { in: scopedEmployees.map((e) => e.id) } }
            : {}),
        },
        orderBy: [{ businessDate: "desc" }, { startAt: "desc" }],
        take: query.limit,
      });
      return { sessions };
    }

    if (query.mode === "transactions") {
      const padEnd = new Date(`${toYmd}T23:59:59.999Z`);
      const raws = await prisma.rawPunchEvent.findMany({
        where: {
          occurredAt: { gte: fromObj, lte: padEnd },
          ...(query.employeeId ? { resolvedEmployeeId: query.employeeId } : {}),
        },
        orderBy: { occurredAt: "desc" },
        take: query.limit,
      });
      const txEmpIds = [
        ...new Set(
          raws
            .map((r) => r.resolvedEmployeeId)
            .filter((x): x is string => Boolean(x)),
        ),
      ];
      const txDevIds = [
        ...new Set(
          raws.map((r) => r.deviceId).filter((x): x is string => Boolean(x)),
        ),
      ];
      const [txEmps, txDevs] = await Promise.all([
        txEmpIds.length > 0
          ? prisma.employee.findMany({
              where: { id: { in: txEmpIds } },
              select: {
                id: true,
                employeeCode: true,
                fullName: true,
                fullNameAr: true,
              },
            })
          : [],
        txDevIds.length > 0
          ? prisma.device.findMany({
              where: { id: { in: txDevIds } },
              select: { id: true, code: true, name: true, mode: true },
            })
          : [],
      ]);
      const eMap = new Map(txEmps.map((e) => [e.id, e]));
      const dMap = new Map(txDevs.map((d) => [d.id, d]));
      return {
        transactions: raws.map((r) => ({
          id: r.id,
          occurredAt: r.occurredAt,
          originalTimestamp: r.originalTimestamp,
          devicePin: r.devicePin,
          sourceKind: r.sourceKind,
          rawStatus: r.rawStatus,
          processingStatus: r.processingStatus,
          employee: r.resolvedEmployeeId
            ? eMap.get(r.resolvedEmployeeId) ?? null
            : null,
          device: r.deviceId ? dMap.get(r.deviceId) ?? null : null,
        })),
      };
    }

    const anomalyFilter =
      query.anomaly === "LATE"
        ? { lateSeconds: { gt: 0 } }
        : query.anomaly === "EARLY"
          ? { earlyDepartureSeconds: { gt: 0 } }
          : query.anomaly === "ABSENT"
            ? { attendanceStatus: "ABSENT" as const }
            : query.anomaly === "OVERTIME"
              ? { overtimeSeconds: { gt: 0 } }
              : query.anomaly === "MISSING"
                ? { missingSeconds: { gt: 0 } }
                : query.anomaly === "INCOMPLETE"
                  ? { attendanceStatus: "INCOMPLETE" as const }
                  : {};

    const reviewFilter =
      query.mode === "review_queue"
        ? {
            OR: [
              {
                attendanceStatus: {
                  in: ["INCOMPLETE", "AWAITING_SHIFT", "PENDING_DATA"] as never,
                },
              },
              { exceptionCount: { gt: 0 } },
              { calculationStatus: "REVIEW_REQUIRED" as const },
            ],
          }
        : {};

    const results = await prisma.attendanceResult.findMany({
      where: {
        ...scope,
        businessDate: { gte: fromObj, lte: toObj },
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        ...(query.branchId ? { branchId: query.branchId } : {}),
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        ...(query.status ? { attendanceStatus: query.status as never } : {}),
        ...anomalyFilter,
        ...reviewFilter,
      },
      include: {
        provenance: true,
      },
      orderBy: [{ businessDate: "desc" }, { computedAt: "desc" }],
      take: query.mode === "monthly_matrix" ? 3000 : query.limit,
    });

    const empIds = [...new Set(results.map((r) => r.employeeId))];
    const [employees, branches, depts, legacySnapshots] = await Promise.all([
      empIds.length > 0
        ? prisma.employee.findMany({
            where: { id: { in: empIds } },
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              fullNameAr: true,
              workMode: true,
              branchId: true,
              departmentId: true,
            },
          })
        : [],
      prisma.branch.findMany({
        select: { id: true, code: true, nameAr: true, nameEn: true },
      }),
      prisma.department.findMany({
        select: { id: true, code: true, nameAr: true, nameEn: true },
      }),
      // §17 Include historical LegacyAttendanceSnapshot records for Employee Statements & Historical Reports
      prisma.legacyAttendanceSnapshot.findMany({
        where: {
          businessDate: { gte: fromObj, lte: toObj },
          ...(query.employeeId ? { employeeId: query.employeeId } : {}),
        },
        orderBy: { businessDate: "desc" },
        take: 200,
      }),
    ]);

    const empMap = new Map(employees.map((e) => [e.id, e]));
    const brMap = new Map(branches.map((b) => [b.id, b]));
    const dpMap = new Map(depts.map((d) => [d.id, d]));

    const enriched = results.map((r) => {
      const emp = empMap.get(r.employeeId);
      return {
        ...r,
        businessDateYmd: r.businessDate.toISOString().slice(0, 10),
        employee: emp ?? null,
        branch: r.branchId ? brMap.get(r.branchId) ?? null : null,
        department: r.departmentId ? dpMap.get(r.departmentId) ?? null : null,
      };
    });

    if (query.mode === "monthly_matrix") {
      const byEmployee = new Map<
        string,
        {
          employee: (typeof employees)[number] | undefined;
          cells: Record<string, (typeof enriched)[number]>;
          totals: {
            expectedDays: number;
            presentDays: number;
            absentDays: number;
            leaveDays: number;
            pendingDays: number;
            incompleteDays: number;
            workedSeconds: number;
            overtimeSeconds: number;
            approvedOvertimeSeconds: number;
            lateSeconds: number;
          };
        }
      >();

      for (const item of enriched) {
        let entry = byEmployee.get(item.employeeId);
        if (!entry) {
          entry = {
            employee: empMap.get(item.employeeId),
            cells: {},
            totals: {
              expectedDays: 0,
              presentDays: 0,
              absentDays: 0,
              leaveDays: 0,
              pendingDays: 0,
              incompleteDays: 0,
              workedSeconds: 0,
              overtimeSeconds: 0,
              approvedOvertimeSeconds: 0,
              lateSeconds: 0,
            },
          };
          byEmployee.set(item.employeeId, entry);
        }
        entry.cells[item.businessDateYmd] = item;
        if (item.requiredSeconds > 0) entry.totals.expectedDays += 1;
        if (item.workedSeconds > 0) entry.totals.presentDays += 1;
        if (item.attendanceStatus === "ABSENT") entry.totals.absentDays += 1;
        if (item.attendanceStatus === "ON_LEAVE") entry.totals.leaveDays += 1;
        if (item.attendanceStatus === "PENDING_DATA") entry.totals.pendingDays += 1;
        if (item.attendanceStatus === "INCOMPLETE") entry.totals.incompleteDays += 1;
        entry.totals.workedSeconds += item.workedSeconds;
        entry.totals.overtimeSeconds += item.overtimeSeconds;
        entry.totals.approvedOvertimeSeconds += item.approvedOvertimeSeconds;
        entry.totals.lateSeconds += item.lateSeconds;
      }

      return {
        dateFrom: fromYmd,
        dateTo: toYmd,
        matrix: [...byEmployee.values()],
      };
    }

    return {
      dateFrom: fromYmd,
      dateTo: toYmd,
      rows: enriched,
      legacySnapshots,
    };
  },
);

// Single employee/date window immediate recalculation action from Daily Attendance UI
export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/attendance",
    permission: "recalculation:preview",
    bodySchema: z.object({
      organizationId: z.string().uuid(),
      employeeId: z.string().uuid(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      preview: z.boolean().default(false),
    }),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    const run = await prisma.calculationRun.create({
      data: {
        organizationId: body.organizationId,
        kind: body.preview ? "PREVIEW" : "RECALCULATION",
        trigger: "UI_SINGLE_EMPLOYEE",
        isPreview: body.preview,
        engineVersion: ENGINE_VERSION,
        requestedBy: actor.userId,
      },
    });
    const out = await processEmployeeAttendanceWindow({
      organizationId: body.organizationId,
      employeeId: body.employeeId,
      dateFrom: body.dateFrom,
      dateTo: body.dateTo,
      calculationRunId: run.id,
      preview: body.preview,
    });
    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesTotal: 1,
        employeesDone: 1,
        resultsChanged: out.summary.changedCount,
        completedAt: new Date(),
      },
    });
    return out.summary;
  },
);
