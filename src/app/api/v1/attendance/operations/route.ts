import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { applyDirectAuthorizedCorrection } from "@/modules/exceptions/service";
import { assertPermission, buildScopeFilter } from "@/security/rbac";

const EXCEL_WORKBOOK_VERSION = "WALY_CORR_V1";

function monthBounds(month?: string) {
  const m =
    month && /^\d{4}-\d{2}$/.test(month)
      ? month
      : new Date().toISOString().slice(0, 7);
  const [yStr, mStr] = m.split("-");
  const lastDay = new Date(Date.UTC(Number(yStr), Number(mStr), 0)).getUTCDate();
  return {
    month: m,
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`,
  };
}

function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/attendance/operations",
    permission: "attendance:view",
    querySchema: z.object({
      view: z.enum(["departments", "monthly_summary", "excel_template"]),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      branchId: z.string().uuid().optional(),
      departmentId: z.string().uuid().optional(),
      workMode: z.string().optional(),
      status: z.string().optional(),
      search: z.string().optional(),
      export: z.enum(["xlsx"]).optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(25),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "attendance:view");

    // =========================================================================
    // 1. DEPARTMENT ATTENDANCE VIEW (§10)
    // =========================================================================
    if (query.view === "departments") {
      const targetDate = query.date ?? new Date().toISOString().slice(0, 10);
      const dateObj = new Date(`${targetDate}T00:00:00.000Z`);

      const [employees, departments, branches, results, sessions] = await Promise.all([
        prisma.employee.findMany({
          where: {
            ...scope,
            isActive: true,
            ...(query.branchId ? { branchId: query.branchId } : {}),
            ...(query.departmentId ? { departmentId: query.departmentId } : {}),
          },
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            fullNameAr: true,
            branchId: true,
            departmentId: true,
            workMode: true,
          },
          orderBy: { fullName: "asc" },
        }),
        prisma.department.findMany({
          select: { id: true, code: true, nameEn: true, nameAr: true },
        }),
        prisma.branch.findMany({
          select: { id: true, code: true, nameEn: true, nameAr: true },
        }),
        prisma.attendanceResult.findMany({
          where: { businessDate: dateObj },
        }),
        prisma.workSession.findMany({
          where: { businessDate: dateObj },
        }),
      ]);

      const deptMap = new Map(departments.map((d) => [d.id, d]));
      const resultByEmp = new Map<string, (typeof results)[number]>();
      for (const r of results) {
        if (!resultByEmp.has(r.employeeId)) resultByEmp.set(r.employeeId, r);
      }
      const missingPunchEmpIds = new Set(
        sessions
          .filter(
            (s) =>
              s.status === "INCOMPLETE_MISSING_IN" ||
              s.status === "INCOMPLETE_MISSING_OUT",
          )
          .map((s) => s.employeeId),
      );

      type DeptGroup = {
        departmentId: string;
        departmentNameEn: string;
        departmentNameAr: string;
        scheduled: number;
        recordedAttendance: number;
        confirmedAbsence: number;
        lateArrivals: number;
        earlyDepartures: number;
        missingPunches: number;
        onLeave: number;
        offDays: number;
        openMode: number;
        pendingData: number;
        incompleteCoverage: number;
        employees: Array<{
          employeeId: string;
          employeeCode: string;
          fullName: string;
          fullNameAr: string | null;
          workMode: string;
          shiftCode: string | null;
          actualFirstIn: string | null;
          actualLastOut: string | null;
          workedSeconds: number;
          attendanceStatus: string;
          completeness: string;
        }>;
      };

      const groupMap = new Map<string, DeptGroup>();
      const searchLower = query.search?.trim().toLowerCase() ?? "";

      for (const emp of employees) {
        if (
          searchLower &&
          !emp.fullName.toLowerCase().includes(searchLower) &&
          !(emp.fullNameAr ?? "").toLowerCase().includes(searchLower) &&
          !emp.employeeCode.toLowerCase().includes(searchLower)
        ) {
          continue;
        }
        const dKey = emp.departmentId ?? "UNASSIGNED";
        const dept = emp.departmentId ? deptMap.get(emp.departmentId) : null;
        let g = groupMap.get(dKey);
        if (!g) {
          g = {
            departmentId: dKey,
            departmentNameEn: dept?.nameEn ?? "Unassigned Department",
            departmentNameAr: dept?.nameAr ?? "بدون قسم محدد",
            scheduled: 0,
            recordedAttendance: 0,
            confirmedAbsence: 0,
            lateArrivals: 0,
            earlyDepartures: 0,
            missingPunches: 0,
            onLeave: 0,
            offDays: 0,
            openMode: 0,
            pendingData: 0,
            incompleteCoverage: 0,
            employees: [],
          };
          groupMap.set(dKey, g);
        }

        const r = resultByEmp.get(emp.id);
        const status = r?.attendanceStatus ?? "PENDING_DATA";
        const comp = r?.completeness ?? "NOT_RECEIVED";

        if (emp.workMode === "OPEN") g.openMode += 1;
        if (r?.shiftCode || (r?.requiredSeconds ?? 0) > 0) g.scheduled += 1;
        if ((r?.workedSeconds ?? 0) > 0 || status === "PRESENT" || status === "LATE") {
          g.recordedAttendance += 1;
        }
        if (status === "ABSENT") g.confirmedAbsence += 1;
        if ((r?.lateSeconds ?? 0) > 0) g.lateArrivals += 1;
        if ((r?.earlyDepartureSeconds ?? 0) > 0) g.earlyDepartures += 1;
        if (missingPunchEmpIds.has(emp.id) || status === "INCOMPLETE") g.missingPunches += 1;
        if (status === "ON_LEAVE") g.onLeave += 1;
        if (status === "OFF_DAY" || status === "WEEKEND") g.offDays += 1;
        if (status === "PENDING_DATA" || status === "AWAITING_SHIFT") g.pendingData += 1;
        if (comp !== "VERIFIED_COMPLETE") g.incompleteCoverage += 1;

        g.employees.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          fullNameAr: emp.fullNameAr,
          workMode: emp.workMode,
          shiftCode: r?.shiftCode ?? null,
          actualFirstIn: r?.actualFirstIn?.toISOString() ?? null,
          actualLastOut: r?.actualLastOut?.toISOString() ?? null,
          workedSeconds: r?.workedSeconds ?? 0,
          attendanceStatus: status,
          completeness: comp,
        });
      }

      const deptList = [...groupMap.values()].sort((a, b) =>
        a.departmentNameEn.localeCompare(b.departmentNameEn),
      );

      if (query.export === "xlsx") {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet(`Dept-${targetDate}`);
        ws.addRow([
          "Department",
          "Scheduled",
          "Recorded Attendance",
          "Confirmed Absence",
          "Late Arrivals",
          "Early Departures",
          "Missing Punches",
          "On Leave",
          "Off Days",
          "Pending Data",
        ]);
        for (const d of deptList) {
          ws.addRow([
            d.departmentNameAr,
            d.scheduled,
            d.recordedAttendance,
            d.confirmedAbsence,
            d.lateArrivals,
            d.earlyDepartures,
            d.missingPunches,
            d.onLeave,
            d.offDays,
            d.pendingData,
          ]);
        }
        const buf = await wb.xlsx.writeBuffer();
        return new NextResponse(Buffer.from(buf), {
          headers: {
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="department-attendance-${targetDate}.xlsx"`,
          },
        });
      }

      return {
        view: "departments",
        date: targetDate,
        departments: deptList,
        catalogDepartments: departments,
        catalogBranches: branches,
      };
    }

    // =========================================================================
    // 2. ALL-EMPLOYEE MONTHLY ATTENDANCE SUMMARY (§11)
    // =========================================================================
    const { month, from, to } = monthBounds(query.month);
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const toDate = new Date(`${to}T00:00:00.000Z`);

    if (query.view === "monthly_summary") {
      const [employees, departments, branches, results, legacy, sessions] =
        await Promise.all([
          prisma.employee.findMany({
            where: {
              ...scope,
              isActive: true,
              ...(query.branchId ? { branchId: query.branchId } : {}),
              ...(query.departmentId ? { departmentId: query.departmentId } : {}),
              ...(query.workMode && query.workMode !== "ALL"
                ? { workMode: query.workMode as never }
                : {}),
            },
            select: {
              id: true,
              employeeCode: true,
              fullName: true,
              fullNameAr: true,
              branchId: true,
              departmentId: true,
              workMode: true,
            },
            orderBy: { employeeCode: "asc" },
          }),
          prisma.department.findMany({
            select: { id: true, nameEn: true, nameAr: true },
          }),
          prisma.branch.findMany({
            select: { id: true, nameEn: true, nameAr: true },
          }),
          prisma.attendanceResult.findMany({
            where: { businessDate: { gte: fromDate, lte: toDate } },
          }),
          prisma.legacyAttendanceSnapshot.findMany({
            where: {
              isDeletedOrCancelled: false,
              businessDate: { gte: fromDate, lte: toDate },
            },
          }),
          prisma.workSession.findMany({
            where: {
              businessDate: { gte: fromDate, lte: toDate },
              status: { in: ["INCOMPLETE_MISSING_IN", "INCOMPLETE_MISSING_OUT"] },
            },
            select: { employeeId: true },
          }),
        ]);

      const deptMap = new Map(departments.map((d) => [d.id, d]));
      const branchMap = new Map(branches.map((b) => [b.id, b]));
      const resultsByEmp = new Map<string, typeof results>();
      for (const r of results) {
        const arr = resultsByEmp.get(r.employeeId) ?? [];
        arr.push(r);
        resultsByEmp.set(r.employeeId, arr);
      }
      const legacyByEmp = new Map<string, typeof legacy>();
      for (const l of legacy) {
        if (!l.employeeId) continue;
        const arr = legacyByEmp.get(l.employeeId) ?? [];
        arr.push(l);
        legacyByEmp.set(l.employeeId, arr);
      }
      const missingPunchCounts = new Map<string, number>();
      for (const s of sessions) {
        missingPunchCounts.set(s.employeeId, (missingPunchCounts.get(s.employeeId) ?? 0) + 1);
      }

      const searchLower = query.search?.trim().toLowerCase() ?? "";
      const allRows = [];

      for (const emp of employees) {
        if (
          searchLower &&
          !emp.employeeCode.toLowerCase().includes(searchLower) &&
          !emp.fullName.toLowerCase().includes(searchLower) &&
          !(emp.fullNameAr ?? "").toLowerCase().includes(searchLower)
        ) {
          continue;
        }
        const empRes = resultsByEmp.get(emp.id) ?? [];
        const empLeg = legacyByEmp.get(emp.id) ?? [];
        const canonicalDates = new Set(
          empRes.map((r) => r.businessDate.toISOString().slice(0, 10)),
        );

        const reqDays = new Set<string>();
        const attDays = new Set<string>();
        const absDays = new Set<string>();
        const leaveDays = new Set<string>();
        const offDays = new Set<string>();
        const pendingDays = new Set<string>();

        let scheduledShifts = 0;
        let lateCount = 0;
        let lateSec = 0;
        let earlyCount = 0;
        let reqSec = 0;
        let actualSec = 0;
        let missingSec = 0;
        let apprOtSec = 0;
        let lockedCount = 0;

        for (const r of empRes) {
          const ymd = r.businessDate.toISOString().slice(0, 10);
          if (r.shiftCode) scheduledShifts += 1;
          if (r.requiredSeconds > 0) reqDays.add(ymd);
          if (r.workedSeconds > 0 || r.attendanceStatus === "PRESENT" || r.attendanceStatus === "LATE") {
            attDays.add(ymd);
          }
          if (r.attendanceStatus === "ABSENT") absDays.add(ymd);
          if (r.attendanceStatus === "ON_LEAVE") leaveDays.add(ymd);
          if (r.attendanceStatus === "OFF_DAY" || r.attendanceStatus === "WEEKEND") offDays.add(ymd);
          if (r.attendanceStatus === "PENDING_DATA" || r.attendanceStatus === "AWAITING_SHIFT") {
            pendingDays.add(ymd);
          }
          if (r.lateSeconds > 0) {
            lateCount += 1;
            lateSec += r.lateSeconds;
          }
          if (r.earlyDepartureSeconds > 0) earlyCount += 1;
          reqSec += r.requiredSeconds;
          actualSec += r.workedSeconds;
          missingSec += r.missingSeconds;
          apprOtSec += r.approvedOvertimeSeconds;
          if (r.lockState === "LOCKED") lockedCount += 1;
        }

        // Merge non-overlapping legacy snapshots without double-counting (§18)
        for (const l of empLeg) {
          const ymd = l.businessDate.toISOString().slice(0, 10);
          if (canonicalDates.has(ymd)) continue;
          if (l.originalRequiredSeconds > 0) reqDays.add(ymd);
          if (l.originalWorkedSeconds > 0) attDays.add(ymd);
          if (l.originalStatus.toUpperCase().includes("ABSENT")) absDays.add(ymd);
          if (l.originalLateSeconds > 0) {
            lateCount += 1;
            lateSec += l.originalLateSeconds;
          }
          reqSec += l.originalRequiredSeconds;
          actualSec += l.originalWorkedSeconds;
          apprOtSec += l.originalOvertimeSeconds;
          if (l.legacyPayrollFinalized) lockedCount += 1;
        }

        const dept = emp.departmentId ? deptMap.get(emp.departmentId) : null;
        const br = emp.branchId ? branchMap.get(emp.branchId) : null;
        const hasNoData = empRes.length === 0 && empLeg.length === 0;

        allRows.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          fullNameAr: emp.fullNameAr,
          departmentNameEn: dept?.nameEn ?? "—",
          departmentNameAr: dept?.nameAr ?? "—",
          branchNameEn: br?.nameEn ?? "—",
          branchNameAr: br?.nameAr ?? "—",
          workMode: emp.workMode,
          scheduledShifts,
          requiredWorkingDays: reqDays.size,
          attendanceDays: attDays.size,
          confirmedAbsenceDays: absDays.size,
          leaveDays: leaveDays.size,
          offDays: offDays.size,
          lateArrivalCount: lateCount,
          totalLateMinutes: Math.round(lateSec / 60),
          earlyDepartureCount: earlyCount,
          missingPunches: missingPunchCounts.get(emp.id) ?? 0,
          requiredSeconds: reqSec,
          actualSeconds: actualSec,
          missingSeconds: missingSec,
          approvedOvertimeSeconds: apprOtSec,
          pendingDataDays: hasNoData ? -1 : pendingDays.size,
          noDataReceived: hasNoData,
          approvalStatus:
            lockedCount > 0 && lockedCount === empRes.length + empLeg.length
              ? "LOCKED"
              : hasNoData
                ? "NO_DATA"
                : "OPEN",
        });
      }

      if (query.export === "xlsx") {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet(`Monthly-${month}`);
        ws.addRow([
          "Employee Code",
          "Employee Name",
          "Department",
          "Work Mode",
          "Attendance Days",
          "Confirmed Absence",
          "Leave Days",
          "Late Count",
          "Late Minutes",
          "Missing Punches",
          "Required Hours",
          "Actual Hours",
          "Approved OT",
          "Status",
        ]);
        for (const r of allRows) {
          ws.addRow([
            r.employeeCode,
            r.fullNameAr ?? r.fullName,
            r.departmentNameAr,
            r.workMode,
            r.attendanceDays,
            r.confirmedAbsenceDays,
            r.leaveDays,
            r.lateArrivalCount,
            r.totalLateMinutes,
            r.missingPunches,
            fmtHm(r.requiredSeconds),
            fmtHm(r.actualSeconds),
            fmtHm(r.approvedOvertimeSeconds),
            r.approvalStatus,
          ]);
        }
        const buf = await wb.xlsx.writeBuffer();
        return new NextResponse(Buffer.from(buf), {
          headers: {
            "Content-Type":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "Content-Disposition": `attachment; filename="monthly-summary-${month}.xlsx"`,
          },
        });
      }

      const totals = allRows.reduce(
        (acc, r) => ({
          employees: acc.employees + 1,
          attendanceDays: acc.attendanceDays + r.attendanceDays,
          confirmedAbsenceDays: acc.confirmedAbsenceDays + r.confirmedAbsenceDays,
          lateArrivalCount: acc.lateArrivalCount + r.lateArrivalCount,
          missingPunches: acc.missingPunches + r.missingPunches,
          requiredSeconds: acc.requiredSeconds + r.requiredSeconds,
          actualSeconds: acc.actualSeconds + r.actualSeconds,
          approvedOvertimeSeconds: acc.approvedOvertimeSeconds + r.approvedOvertimeSeconds,
        }),
        {
          employees: 0,
          attendanceDays: 0,
          confirmedAbsenceDays: 0,
          lateArrivalCount: 0,
          missingPunches: 0,
          requiredSeconds: 0,
          actualSeconds: 0,
          approvedOvertimeSeconds: 0,
        },
      );

      const total = allRows.length;
      const paged = allRows.slice(
        (query.page - 1) * query.pageSize,
        query.page * query.pageSize,
      );

      return {
        view: "monthly_summary",
        month,
        dateFrom: from,
        dateTo: to,
        totals,
        rows: paged,
        pagination: {
          page: query.page,
          pageSize: query.pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
        },
        catalogDepartments: departments,
        catalogBranches: branches,
      };
    }

    // =========================================================================
    // 3. EXCEL CORRECTION WORKBOOK TEMPLATE EXPORT (§15)
    // =========================================================================
    const results = await prisma.attendanceResult.findMany({
      where: {
        businessDate: { gte: fromDate, lte: toDate },
        ...(query.departmentId ? { departmentId: query.departmentId } : {}),
        lockState: { not: "LOCKED" },
      },
      orderBy: [{ employeeId: "asc" }, { businessDate: "asc" }],
      take: 1500,
    });
    const empIds = [...new Set(results.map((r) => r.employeeId))];
    const emps =
      empIds.length > 0
        ? await prisma.employee.findMany({
            where: { id: { in: empIds } },
            select: { id: true, employeeCode: true, fullName: true, fullNameAr: true },
          })
        : [];
    const empMap = new Map(emps.map((e) => [e.id, e]));

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("AttendanceCorrections");
    ws.addRow([
      "workbookVersion",
      "employeeId",
      "employeeCode",
      "employeeName",
      "businessDate",
      "currentRevision",
      "currentFirstIn",
      "currentLastOut",
      "currentStatus",
      "correctedCheckInIso",
      "correctedCheckOutIso",
      "correctedStatus",
      "reason",
    ]);
    for (const r of results) {
      const emp = empMap.get(r.employeeId);
      ws.addRow([
        EXCEL_WORKBOOK_VERSION,
        r.employeeId,
        emp?.employeeCode ?? "",
        emp?.fullNameAr ?? emp?.fullName ?? "",
        r.businessDate.toISOString().slice(0, 10),
        r.revision,
        r.actualFirstIn?.toISOString() ?? "",
        r.actualLastOut?.toISOString() ?? "",
        r.attendanceStatus,
        "",
        "",
        "",
        "",
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buf), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="attendance-corrections-template-${month}.xlsx"`,
      },
    });
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/attendance/operations",
    permission: "attendance:view",
    bodySchema: z.discriminatedUnion("op", [
      z.object({
        op: z.literal("PREVIEW_EXCEL_CORRECTIONS"),
        contentBase64: z.string().min(1).max(20 * 1024 * 1024),
      }),
      z.object({
        op: z.literal("APPLY_EXCEL_CORRECTIONS"),
        organizationId: z.string().uuid(),
        items: z
          .array(
            z.object({
              employeeId: z.string().uuid(),
              businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              kind: z.enum(["MANUAL_CHECK_IN", "MANUAL_CHECK_OUT", "OVERRIDE_STATUS"]),
              proposedValue: z.record(z.string(), z.unknown()),
              reason: z.string().min(3).max(400),
            }),
          )
          .min(1)
          .max(500),
      }),
    ]),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();

    if (body.op === "PREVIEW_EXCEL_CORRECTIONS") {
      const buf = Buffer.from(body.contentBase64, "base64");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
      const ws = wb.worksheets[0];
      if (!ws) throw new AppError("INVALID_WORKBOOK", "Workbook has no sheets", 400);

      const headers: string[] = [];
      ws.getRow(1).eachCell((cell, colNumber) => {
        headers[colNumber - 1] = String(cell.value ?? "").trim();
      });

      const proposals: Array<{
        rowNumber: number;
        employeeId: string;
        employeeCode: string;
        employeeName: string;
        businessDate: string;
        kind: "MANUAL_CHECK_IN" | "MANUAL_CHECK_OUT" | "OVERRIDE_STATUS";
        beforeValue: string;
        afterValue: string;
        proposedValue: Record<string, unknown>;
        reason: string;
        staleConflict: boolean;
        lockedConflict: boolean;
      }> = [];

      const rawRows: Array<{ rowNumber: number; obj: Record<string, string> }> = [];
      ws.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          const v = row.getCell(idx + 1).value;
          obj[h] = v instanceof Date ? v.toISOString() : v !== null && v !== undefined ? String(v).trim() : "";
        });
        rawRows.push({ rowNumber, obj });
      });

      for (const { rowNumber, obj } of rawRows) {
        if (obj.workbookVersion && obj.workbookVersion !== EXCEL_WORKBOOK_VERSION) {
          throw new AppError(
            "INVALID_WORKBOOK_VERSION",
            `Row ${rowNumber}: unsupported workbook version '${obj.workbookVersion}'. Export a fresh template.`,
            400,
          );
        }
        const empId = obj.employeeId;
        const bDate = obj.businessDate;
        const reason = obj.reason || "Excel workbook attendance correction";
        if (!empId || !bDate) continue;

        const hasIn = Boolean(obj.correctedCheckInIso);
        const hasOut = Boolean(obj.correctedCheckOutIso);
        const hasStatus = Boolean(obj.correctedStatus);
        if (!hasIn && !hasOut && !hasStatus) continue;

        const current = await prisma.attendanceResult.findFirst({
          where: {
            employeeId: empId,
            businessDate: new Date(`${bDate}T00:00:00.000Z`),
          },
        });
        const expectedRev = Number(obj.currentRevision || 0);
        const staleConflict = Boolean(current && expectedRev > 0 && current.revision !== expectedRev);
        const lockedConflict = current?.lockState === "LOCKED";

        if (hasIn) {
          proposals.push({
            rowNumber,
            employeeId: empId,
            employeeCode: obj.employeeCode ?? "",
            employeeName: obj.employeeName ?? "",
            businessDate: bDate,
            kind: "MANUAL_CHECK_IN",
            beforeValue: obj.currentFirstIn || "—",
            afterValue: obj.correctedCheckInIso!,
            proposedValue: { occurredAtUtc: new Date(obj.correctedCheckInIso!).toISOString() },
            reason,
            staleConflict,
            lockedConflict,
          });
        }
        if (hasOut) {
          proposals.push({
            rowNumber,
            employeeId: empId,
            employeeCode: obj.employeeCode ?? "",
            employeeName: obj.employeeName ?? "",
            businessDate: bDate,
            kind: "MANUAL_CHECK_OUT",
            beforeValue: obj.currentLastOut || "—",
            afterValue: obj.correctedCheckOutIso!,
            proposedValue: { occurredAtUtc: new Date(obj.correctedCheckOutIso!).toISOString() },
            reason,
            staleConflict,
            lockedConflict,
          });
        }
        if (hasStatus) {
          proposals.push({
            rowNumber,
            employeeId: empId,
            employeeCode: obj.employeeCode ?? "",
            employeeName: obj.employeeName ?? "",
            businessDate: bDate,
            kind: "OVERRIDE_STATUS",
            beforeValue: obj.currentStatus || "—",
            afterValue: obj.correctedStatus!,
            proposedValue: { attendanceStatus: obj.correctedStatus! },
            reason,
            staleConflict,
            lockedConflict,
          });
        }
      }

      return {
        workbookVersion: EXCEL_WORKBOOK_VERSION,
        proposalsCount: proposals.length,
        staleConflicts: proposals.filter((p) => p.staleConflict).length,
        lockedConflicts: proposals.filter((p) => p.lockedConflict).length,
        proposals,
      };
    }

    // APPLY_EXCEL_CORRECTIONS
    assertPermission(actor, "adjustments:create");
    const applied = [];
    for (const item of body.items) {
      const res = await applyDirectAuthorizedCorrection(actor, {
        organizationId: body.organizationId,
        employeeId: item.employeeId,
        businessDate: item.businessDate,
        kind:
          item.kind === "OVERRIDE_STATUS" ? "ABSENCE_ADJUSTMENT" : item.kind,
        proposedValue: item.proposedValue,
        reason: item.reason,
        resolveOpenExceptionsForDay: true,
      });
      applied.push(res);
    }

    return { appliedCount: applied.length };
  },
);
