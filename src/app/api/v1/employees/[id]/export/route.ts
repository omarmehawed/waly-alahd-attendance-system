import ExcelJS from "exceljs";
import Papa from "papaparse";
import { NextResponse } from "next/server";
import { z } from "zod";
import { apiHandler, AppError } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { assertEmployeeAccess, assertPermission } from "@/security/rbac";
import { localDateRangeToHalfOpenUtc } from "@/shared/time/timezone";

function fmtHm(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

async function renderHtmlToPdf(html: string): Promise<Buffer> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_EXECUTABLE_PATH ??
      "/snap/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "14mm", right: "12mm", bottom: "14mm", left: "12mm" },
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees/[id]/export",
    permission: "employees:view",
    querySchema: z.object({
      kind: z.enum(["schedule", "statement", "biometric", "sessions"]).default("statement"),
      format: z.enum(["xlsx", "csv", "pdf", "html"]).default("xlsx"),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      includeDrafts: z.enum(["true", "false"]).default("false"),
      locale: z.enum(["ar", "en"]).default("ar"),
    }),
  },
  async ({ actor, params, query }) => {
    const prisma = getPrisma();
    const id = params.id!;
    await assertEmployeeAccess(actor, "employees:view", id);
    assertPermission(actor, "reports:view");

    const emp = await prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        organizationId: true,
        employeeCode: true,
        fullName: true,
        fullNameAr: true,
        branchId: true,
        departmentId: true,
        jobTitleId: true,
        workMode: true,
      },
    });
    if (!emp) throw new AppError("NOT_FOUND", "Employee not found", 404);

    const [org, dept, jobTitle] = await Promise.all([
      prisma.organization.findUnique({ where: { id: emp.organizationId } }),
      emp.departmentId ? prisma.department.findUnique({ where: { id: emp.departmentId } }) : null,
      emp.jobTitleId ? prisma.jobTitle.findUnique({ where: { id: emp.jobTitleId } }) : null,
    ]);
    const isAr = query.locale === "ar";
    const tz = org?.timezone ?? "Africa/Cairo";
    const fromDate = new Date(`${query.dateFrom}T00:00:00.000Z`);
    const toDate = new Date(`${query.dateTo}T00:00:00.000Z`);

    let title = "";
    let headers: string[] = [];
    let rows: Array<Array<string | number>> = [];
    let summaryFooter = "";

    if (query.kind === "schedule") {
      const statusFilter =
        query.includeDrafts === "true" ? ["PUBLISHED", "DRAFT"] : ["PUBLISHED"];
      const [assignments, leaves] = await Promise.all([
        prisma.rosterAssignment.findMany({
          where: {
            employeeId: emp.id,
            status: { in: statusFilter as never },
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { businessDate: "asc" },
        }),
        prisma.employeeLeave.findMany({
          where: {
            employeeId: emp.id,
            status: "APPROVED",
            dateFrom: { lte: toDate },
            dateTo: { gte: fromDate },
          },
        }),
      ]);
      title = isAr
        ? `جدول ورديات الموظف — ${emp.fullNameAr ?? emp.fullName}`
        : `Employee Shift Schedule — ${emp.fullName}`;
      headers = isAr
        ? ["التاريخ", "نوع اليوم", "الوردية", "بداية الوردية", "نهاية الوردية", "الساعات المجدولة", "الحالة"]
        : ["Date", "Day Type", "Shift", "Start", "End", "Scheduled Hours", "Status"];
      let totalSec = 0;
      for (const a of assignments) {
        totalSec += a.requiredSeconds;
        rows.push([
          a.businessDate.toISOString().slice(0, 10),
          a.cellType,
          a.shiftCode ?? "—",
          a.startAt ? a.startAt.toISOString().slice(0, 16).replace("T", " ") : "—",
          a.endAt ? a.endAt.toISOString().slice(0, 16).replace("T", " ") : "—",
          fmtHm(a.requiredSeconds),
          a.status,
        ]);
      }
      for (const l of leaves) {
        rows.push([
          `${l.dateFrom.toISOString().slice(0, 10)} → ${l.dateTo.toISOString().slice(0, 10)}`,
          "APPROVED_LEAVE",
          isAr ? "إجازة معتمدة" : "Approved Leave",
          "—",
          "—",
          "00:00",
          l.status,
        ]);
      }
      summaryFooter = isAr
        ? `إجمالي الساعات المجدولة: ${fmtHm(totalSec)} | الحالة: ${query.includeDrafts === "true" ? "يشمل مسودات" : "جدول منشور رسمي"}`
        : `Total Scheduled Duration: ${fmtHm(totalSec)} | Scope: ${query.includeDrafts === "true" ? "Includes Drafts" : "Published Official Schedule"}`;
    } else if (query.kind === "statement") {
      const [results, legacy] = await Promise.all([
        prisma.attendanceResult.findMany({
          where: {
            employeeId: emp.id,
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { businessDate: "asc" },
        }),
        prisma.legacyAttendanceSnapshot.findMany({
          where: {
            employeeId: emp.id,
            isDeletedOrCancelled: false,
            businessDate: { gte: fromDate, lte: toDate },
          },
          orderBy: { businessDate: "asc" },
        }),
      ]);
      const canonicalDates = new Set(results.map((r) => r.businessDate.toISOString().slice(0, 10)));
      title = isAr
        ? `كشف حضور الموظف التفصيلي — ${emp.fullNameAr ?? emp.fullName}`
        : `Employee Attendance Statement — ${emp.fullName}`;
      headers = isAr
        ? ["التاريخ", "الوردية", "أول دخول", "آخر خروج", "ساعات العمل", "الساعات المطلوبة", "تأخير (د)", "إضافي معتمد", "الحالة", "المصدر"]
        : ["Date", "Shift", "First In", "Last Out", "Worked", "Required", "Late (m)", "Approved OT", "Status", "Origin"];

      let sumWorked = 0;
      let sumReq = 0;
      for (const r of results) {
        sumWorked += r.workedSeconds;
        sumReq += r.requiredSeconds;
        rows.push([
          r.businessDate.toISOString().slice(0, 10),
          r.shiftCode ?? "—",
          r.actualFirstIn ? r.actualFirstIn.toISOString().slice(0, 16).replace("T", " ") : "—",
          r.actualLastOut ? r.actualLastOut.toISOString().slice(0, 16).replace("T", " ") : "—",
          fmtHm(r.workedSeconds),
          fmtHm(r.requiredSeconds),
          Math.round(r.lateSeconds / 60),
          fmtHm(r.approvedOvertimeSeconds),
          r.attendanceStatus,
          "CANONICAL",
        ]);
      }
      for (const l of legacy) {
        const ymd = l.businessDate.toISOString().slice(0, 10);
        if (canonicalDates.has(ymd)) continue;
        sumWorked += l.originalWorkedSeconds;
        sumReq += l.originalRequiredSeconds;
        rows.push([
          ymd,
          "—",
          l.originalCheckIn ? l.originalCheckIn.toISOString().slice(0, 16).replace("T", " ") : "—",
          l.originalCheckOut ? l.originalCheckOut.toISOString().slice(0, 16).replace("T", " ") : "—",
          fmtHm(l.originalWorkedSeconds),
          fmtHm(l.originalRequiredSeconds),
          Math.round(l.originalLateSeconds / 60),
          fmtHm(l.originalOvertimeSeconds),
          l.originalStatus,
          "LEGACY_SNAPSHOT",
        ]);
      }
      rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      summaryFooter = isAr
        ? `إجمالي ساعات العمل: ${fmtHm(sumWorked)} / المطلوب: ${fmtHm(sumReq)}`
        : `Total Worked: ${fmtHm(sumWorked)} / Required: ${fmtHm(sumReq)}`;
    } else if (query.kind === "biometric") {
      const { startUtc, endUtc } = localDateRangeToHalfOpenUtc(query.dateFrom, query.dateTo, tz, "00:00");
      const raw = await prisma.rawPunchEvent.findMany({
        where: { resolvedEmployeeId: emp.id, occurredAt: { gte: startUtc, lt: endUtc } },
        orderBy: { occurredAt: "asc" },
      });
      title = isAr
        ? `سجل حركات البصمة — ${emp.fullNameAr ?? emp.fullName}`
        : `Employee Biometric History — ${emp.fullName}`;
      headers = isAr
        ? ["الوقت الأصلي", "الوقت (UTC)", "رقم البصمة", "المصدر", "الحالة الخام", "حالة المعالجة"]
        : ["Original Timestamp", "UTC Timestamp", "PIN", "Source", "Raw Status", "Processing Status"];
      for (const r of raw) {
        rows.push([
          r.originalTimestamp,
          r.occurredAt.toISOString(),
          r.devicePin,
          r.sourceKind,
          r.rawStatus ?? "—",
          r.processingStatus,
        ]);
      }
    } else {
      const sessions = await prisma.workSession.findMany({
        where: { employeeId: emp.id, businessDate: { gte: fromDate, lte: toDate } },
        orderBy: [{ businessDate: "asc" }, { startAt: "asc" }],
      });
      title = isAr
        ? `تقرير جلسات العمل — ${emp.fullNameAr ?? emp.fullName}`
        : `Employee Work Sessions — ${emp.fullName}`;
      headers = isAr
        ? ["يوم العمل", "الدخول", "الخروج", "المدة", "الحالة"]
        : ["Business Date", "Start", "End", "Duration", "Status"];
      for (const s of sessions) {
        rows.push([
          s.businessDate.toISOString().slice(0, 10),
          s.startAt ? s.startAt.toISOString().slice(0, 16).replace("T", " ") : "—",
          s.endAt ? s.endAt.toISOString().slice(0, 16).replace("T", " ") : "—",
          fmtHm(s.durationSeconds),
          s.status,
        ]);
      }
    }

    const fileBase = `${emp.employeeCode}-${query.kind}-${query.dateFrom}-to-${query.dateTo}`;

    if (query.format === "csv") {
      const csv = Papa.unparse({ fields: headers, data: rows });
      return new NextResponse(`\uFEFF${csv}`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${fileBase}.csv"`,
        },
      });
    }

    if (query.format === "xlsx") {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(query.kind.toUpperCase());
      ws.views = [{ rightToLeft: isAr }];
      ws.addRow([org?.nameAr ?? org?.nameEn ?? "Waly Al Ahd Hospital"]);
      ws.addRow([title, `${query.dateFrom} → ${query.dateTo}`]);
      ws.addRow([]);
      ws.addRow(headers);
      for (const r of rows) ws.addRow(r);
      if (summaryFooter) {
        ws.addRow([]);
        ws.addRow([summaryFooter]);
      }
      const buf = await wb.xlsx.writeBuffer();
      return new NextResponse(Buffer.from(buf), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${fileBase}.xlsx"`,
        },
      });
    }

    const html = `<!DOCTYPE html>
<html lang="${query.locale}" dir="${isAr ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
  body { font-family: "Cairo", "Segoe UI", Tahoma, sans-serif; color: #0f172a; margin: 20px; font-size: 12px; }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #047857; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 18px; margin: 0 0 4px 0; color: #064e3b; }
  .meta { color: #475569; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: ${isAr ? "right" : "left"}; }
  th { background: #ecfdf5; color: #065f46; font-weight: 700; }
  .footer { margin-top: 14px; font-weight: 700; color: #065f46; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${org?.nameAr ?? org?.nameEn ?? "مستشفى ولي العهد"}</h1>
      <div>${title}</div>
    </div>
    <div class="meta">
      <div>${isAr ? "الكود:" : "Code:"} ${emp.employeeCode}</div>
      <div>${isAr ? "القسم:" : "Dept:"} ${dept ? (isAr ? dept.nameAr : dept.nameEn) : "—"}</div>
      <div>${isAr ? "المسمى:" : "Title:"} ${jobTitle ? (isAr ? jobTitle.nameAr : jobTitle.nameEn) : "—"}</div>
      <div>${query.dateFrom} → ${query.dateTo}</div>
    </div>
  </div>
  <table>
    <thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>
      ${rows.map((r) => `<tr>${r.map((c) => `<td>${String(c)}</td>`).join("")}</tr>`).join("")}
    </tbody>
  </table>
  ${summaryFooter ? `<div class="footer">${summaryFooter}</div>` : ""}
</body>
</html>`;

    if (query.format === "html") {
      return new NextResponse(html, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    const pdfBuf = await renderHtmlToPdf(html);
    return new NextResponse(new Uint8Array(pdfBuf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileBase}.pdf"`,
      },
    });
  },
);
