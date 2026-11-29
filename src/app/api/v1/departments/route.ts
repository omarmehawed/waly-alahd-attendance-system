import { z } from "zod";
import { apiHandler } from "@/shared/api/kit";
import {
  buildDepartmentTree,
  DepartmentSchema,
  upsertDepartment,
} from "@/modules/organizations/service";
import { getPrisma } from "@/infrastructure/db/prisma";
import { buildScopeFilter } from "@/security/rbac";
import { recordAudit } from "@/modules/audit/service";

export const GET = apiHandler(
  {
    routePattern: "GET /api/v1/departments",
    permission: "departments:view",
    querySchema: z.object({
      organizationId: z.string().uuid().optional(),
      view: z.enum(["flat", "tree"]).optional(),
      includeCatalog: z.coerce.boolean().optional(),
    }),
  },
  async ({ actor, query }) => {
    const prisma = getPrisma();
    const scope = buildScopeFilter(actor, "departments:view", {
      orgField: "organizationId",
      branchField: "branchId",
      departmentField: "id",
    });
    const rows = await prisma.department.findMany({
      where: {
        ...scope,
        ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      },
      include: { branch: { select: { id: true, code: true, nameEn: true, nameAr: true } } },
      orderBy: { code: "asc" },
    });

    if (query.includeCatalog) {
      const orgWhere = query.organizationId
        ? { organizationId: query.organizationId }
        : {};
      const [teams, employeeGroups, jobTitles] = await Promise.all([
        prisma.team.findMany({
          where: orgWhere,
          include: { department: { select: { id: true, code: true, nameEn: true, nameAr: true } } },
          orderBy: { code: "asc" },
        }),
        prisma.employeeGroup.findMany({
          where: orgWhere,
          include: { _count: { select: { members: true } } },
          orderBy: { code: "asc" },
        }),
        prisma.jobTitle.findMany({
          where: orgWhere,
          orderBy: { code: "asc" },
        }),
      ]);
      return {
        rows,
        tree: buildDepartmentTree(rows),
        teams,
        employeeGroups,
        jobTitles,
      };
    }

    if (query.view === "tree") {
      return { rows, tree: buildDepartmentTree(rows) };
    }
    return { rows };
  },
);

export const POST = apiHandler(
  {
    routePattern: "POST /api/v1/departments",
    permission: "departments:manage",
    bodySchema: DepartmentSchema.extend({
      id: z.string().uuid().nullable().optional(),
    }),
    resolveScope: ({ body }) => ({
      organizationId: body.organizationId,
      branchId: body.branchId ?? undefined,
    }),
  },
  async ({ actor, body }) => {
    const { id, ...rest } = body;
    return upsertDepartment(actor, id ?? null, rest);
  },
);

// Teams, Employee Groups & Job Titles consolidated helper endpoint
export const PUT = apiHandler(
  {
    routePattern: "PUT /api/v1/departments",
    permission: "departments:manage",
    bodySchema: z.discriminatedUnion("entity", [
      z.object({
        entity: z.literal("TEAM"),
        id: z.string().uuid().optional(),
        organizationId: z.string().uuid(),
        departmentId: z.string().uuid().nullable().optional(),
        code: z.string().min(1).max(40),
        nameEn: z.string().min(2).max(160),
        nameAr: z.string().min(2).max(160),
      }),
      z.object({
        entity: z.literal("JOB_TITLE"),
        id: z.string().uuid().optional(),
        organizationId: z.string().uuid(),
        code: z.string().min(1).max(40),
        nameEn: z.string().min(2).max(160),
        nameAr: z.string().min(2).max(160),
      }),
      z.object({
        entity: z.literal("EMPLOYEE_GROUP"),
        id: z.string().uuid().optional(),
        organizationId: z.string().uuid(),
        code: z.string().min(1).max(40),
        nameEn: z.string().min(2).max(160),
        nameAr: z.string().min(2).max(160),
        description: z.string().max(400).nullable().optional(),
        memberEmployeeIds: z.array(z.string().uuid()).optional(),
      }),
    ]),
  },
  async ({ actor, body }) => {
    const prisma = getPrisma();
    if (body.entity === "TEAM") {
      const res = body.id
        ? await prisma.team.update({
            where: { id: body.id },
            data: {
              departmentId: body.departmentId ?? null,
              code: body.code.toUpperCase(),
              nameEn: body.nameEn,
              nameAr: body.nameAr,
            },
          })
        : await prisma.team.create({
            data: {
              organizationId: body.organizationId,
              departmentId: body.departmentId ?? null,
              code: body.code.toUpperCase(),
              nameEn: body.nameEn,
              nameAr: body.nameAr,
            },
          });
      await recordAudit({
        organizationId: body.organizationId,
        actorId: actor.userId,
        action: "team.upsert",
        entityType: "Team",
        entityId: res.id,
        after: res,
      });
      return res;
    }

    if (body.entity === "JOB_TITLE") {
      const res = body.id
        ? await prisma.jobTitle.update({
            where: { id: body.id },
            data: {
              code: body.code.toUpperCase(),
              nameEn: body.nameEn,
              nameAr: body.nameAr,
            },
          })
        : await prisma.jobTitle.create({
            data: {
              organizationId: body.organizationId,
              code: body.code.toUpperCase(),
              nameEn: body.nameEn,
              nameAr: body.nameAr,
            },
          });
      await recordAudit({
        organizationId: body.organizationId,
        actorId: actor.userId,
        action: "job_title.upsert",
        entityType: "JobTitle",
        entityId: res.id,
        after: res,
      });
      return res;
    }

    const grp = body.id
      ? await prisma.employeeGroup.update({
          where: { id: body.id },
          data: {
            code: body.code.toUpperCase(),
            nameEn: body.nameEn,
            nameAr: body.nameAr,
            description: body.description ?? null,
          },
        })
      : await prisma.employeeGroup.create({
          data: {
            organizationId: body.organizationId,
            code: body.code.toUpperCase(),
            nameEn: body.nameEn,
            nameAr: body.nameAr,
            description: body.description ?? null,
          },
        });

    if (body.memberEmployeeIds) {
      await prisma.employeeGroupMember.deleteMany({ where: { groupId: grp.id } });
      if (body.memberEmployeeIds.length > 0) {
        await prisma.employeeGroupMember.createMany({
          data: body.memberEmployeeIds.map((empId) => ({
            groupId: grp.id,
            employeeId: empId,
            effectiveFrom: new Date("2026-01-01"),
          })),
        });
      }
    }

    await recordAudit({
      organizationId: body.organizationId,
      actorId: actor.userId,
      action: "employee_group.upsert",
      entityType: "EmployeeGroup",
      entityId: grp.id,
      after: grp,
    });
    return grp;
  },
);
