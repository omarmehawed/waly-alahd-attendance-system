import { NextResponse } from "next/server";
import Papa from "papaparse";
import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import { getPrisma } from "@/infrastructure/db/prisma";
import { buildScopeFilter } from "@/security/rbac";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/employees/import-export",
    permission: "employees:import_export",
  },
  async ({ actor }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "employees:import_export");
    const employees = await prisma.employee.findMany({
      where: scope as never,
      orderBy: { employeeCode: "asc" },
      take: 10_000,
    });

    const csv = Papa.unparse(
      employees.map((e) => ({
        employee_code: e.employeeCode,
        hospital_staff_id: e.hospitalStaffId ?? "",
        full_name: e.fullName,
        full_name_ar: e.fullNameAr ?? "",
        employment_status: e.employmentStatus,
        is_active: e.isActive,
        origin: e.origin,
        hire_date: e.hireDate ? e.hireDate.toISOString().slice(0, 10) : "",
      })),
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="employees-export.csv"`,
      },
    });
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/employees/import-export",
    permission: "employees:import_export",
    bodySchema: z.object({
      organizationId: z.string().uuid(),
      csvContent: z.string().min(1),
    }),
    resolveScope: ({ body }) => ({ organizationId: body.organizationId }),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    const parsed = Papa.parse<Record<string, string>>(body.csvContent.trim(), {
      header: true,
      skipEmptyLines: true,
    });

    let created = 0;
    let updated = 0;
    const errors: string[] = [];

    for (let i = 0; i < parsed.data.length; i++) {
      const row = parsed.data[i]!;
      const code = (row.employee_code ?? row.employeeCode ?? "").trim();
      const name = (row.full_name ?? row.fullName ?? "").trim();
      if (!code || !name) {
        errors.push(`Row ${i + 2}: missing employee_code or full_name`);
        continue;
      }

      const existing = await prisma.employee.findUnique({
        where: {
          organizationId_employeeCode: {
            organizationId: body.organizationId,
            employeeCode: code,
          },
        },
      });

      if (existing) {
        if (existing.origin === "HOSPITAL_HR") {
          errors.push(
            `Row ${i + 2}: skipped ${code} because it is authoritative in Hospital HR`,
          );
          continue;
        }
        await prisma.employee.update({
          where: { id: existing.id },
          data: {
            fullName: name,
            fullNameAr: row.full_name_ar ?? existing.fullNameAr,
          },
        });
        updated += 1;
      } else {
        await prisma.employee.create({
          data: {
            organizationId: body.organizationId,
            employeeCode: code,
            fullName: name,
            fullNameAr: row.full_name_ar || null,
            origin: "IMPORT",
          },
        });
        created += 1;
      }
    }

    await recordAudit({
      organizationId: body.organizationId,
      actorId: actor.userId,
      action: "employee.csv_import",
      entityType: "Employee",
      after: { created, updated, errorCount: errors.length },
    });

    return { created, updated, errors };
  },
);
