import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import { buildScopeFilter, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §05 Organization, Branches & Organizational Structure Services
// =============================================================================

export const OrganizationUpdateSchema = z.object({
  nameEn: z.string().min(2).max(200).optional(),
  nameAr: z.string().min(2).max(200).optional(),
  logoPath: z.string().max(500).nullable().optional(),
  legalName: z.string().max(250).nullable().optional(),
  commercialRegNo: z.string().max(100).nullable().optional(),
  taxNo: z.string().max(100).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  city: z.string().max(120).nullable().optional(),
  country: z.string().min(2).max(60).optional(),
  phone: z.string().max(60).nullable().optional(),
  email: z.string().email().nullable().optional(),
  website: z.string().max(250).nullable().optional(),
  timezone: z.string().min(3).max(80).optional(),
  defaultLocale: z.enum(["ar", "en"]).optional(),
  dateFormat: z.string().max(40).optional(),
  timeFormat: z.string().max(40).optional(),
  weekStartsOn: z.number().int().min(0).max(6).optional(),
  workingDays: z.array(z.number().int().min(0).max(6)).optional(),
  defaultWorkStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  defaultWorkEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  defaultPolicyId: z.string().uuid().nullable().optional(),
  defaultCalendarId: z.string().uuid().nullable().optional(),
  attendancePeriodType: z
    .enum(["MONTHLY", "SEMI_MONTHLY", "WEEKLY", "CUSTOM"])
    .optional(),
  attendancePeriodStartDay: z.number().int().min(1).max(28).optional(),
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
  businessDayBoundary: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  reportHeader: z.string().max(500).nullable().optional(),
  reportFooter: z.string().max(500).nullable().optional(),
  reportBranding: z.record(z.string(), z.unknown()).optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
});

export async function getPrimaryOrganization(actor: AuthenticatedActor) {
  const prisma = getPrisma();
  const scopeWhere = buildScopeFilter(actor, "organizations:view", {
    orgField: "id",
    branchField: null,
    departmentField: null,
  });
  const org = await prisma.organization.findFirst({
    where: scopeWhere,
    orderBy: { createdAt: "asc" },
  });
  if (!org) {
    throw new AppError("ORG_NOT_FOUND", "No accessible organization found", 404);
  }
  return org;
}

export async function updateOrganizationInfo(
  actor: AuthenticatedActor,
  organizationId: string,
  input: z.infer<typeof OrganizationUpdateSchema>,
) {
  const prisma = getPrisma();
  const existing = await prisma.organization.findUnique({
    where: { id: organizationId },
  });
  if (!existing) throw new AppError("NOT_FOUND", "Organization not found", 404);

  // §28 Avoid unnecessary DB writes when values have not changed!
  const changedEntries = Object.entries(input).filter(([k, v]) => {
    if (v === undefined) return false;
    const prev = (existing as Record<string, unknown>)[k];
    return JSON.stringify(prev) !== JSON.stringify(v);
  });

  if (changedEntries.length === 0) return existing;

  const updated = await prisma.organization.update({
    where: { id: organizationId },
    data: {
      ...(Object.fromEntries(changedEntries) as Record<string, unknown>),
      version: { increment: 1 },
    } as Prisma.OrganizationUpdateInput,
  });

  await recordAudit({
    organizationId,
    actorId: actor.userId,
    action: "organization.info.update",
    entityType: "Organization",
    entityId: organizationId,
    before: existing,
    after: updated,
    ipAddress: actor.ipAddress,
    userAgent: actor.userAgent,
  });

  return updated;
}

// -----------------------------------------------------------------------------
// Branches
// -----------------------------------------------------------------------------
export const BranchSchema = z.object({
  organizationId: z.string().uuid(),
  code: z.string().min(1).max(40),
  nameEn: z.string().min(2).max(160),
  nameAr: z.string().min(2).max(160),
  address: z.string().max(400).nullable().optional(),
  managerEmployeeId: z.string().uuid().nullable().optional(),
  timezone: z.string().max(80).nullable().optional(),
  phone: z.string().max(60).nullable().optional(),
  defaultPolicyId: z.string().uuid().nullable().optional(),
  calendarId: z.string().uuid().nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
});

export async function listBranches(actor: AuthenticatedActor, organizationId?: string) {
  const prisma = getPrisma();
  const scope = buildScopeFilter(actor, "branches:view", {
    orgField: "organizationId",
    branchField: "id",
    departmentField: null,
  });

  const branches = await prisma.branch.findMany({
    where: {
      ...scope,
      ...(organizationId ? { organizationId } : {}),
    },
    include: {
      _count: { select: { departments: true, devices: true } },
    },
    orderBy: { code: "asc" },
  });

  return branches;
}

export async function upsertBranch(
  actor: AuthenticatedActor,
  id: string | null,
  input: z.infer<typeof BranchSchema>,
) {
  const prisma = getPrisma();
  if (!id) {
    const created = await prisma.branch.create({
      data: {
        organizationId: input.organizationId,
        code: input.code.trim().toUpperCase(),
        nameEn: input.nameEn,
        nameAr: input.nameAr,
        address: input.address ?? null,
        managerEmployeeId: input.managerEmployeeId ?? null,
        timezone: input.timezone ?? null,
        phone: input.phone ?? null,
        defaultPolicyId: input.defaultPolicyId ?? null,
        calendarId: input.calendarId ?? null,
        status: input.status ?? "ACTIVE",
      },
    });
    await recordAudit({
      organizationId: created.organizationId,
      branchId: created.id,
      actorId: actor.userId,
      action: "branch.create",
      entityType: "Branch",
      entityId: created.id,
      after: created,
    });
    return created;
  }

  const before = await prisma.branch.findUnique({ where: { id } });
  if (!before) throw new AppError("NOT_FOUND", "Branch not found", 404);

  const updated = await prisma.branch.update({
    where: { id },
    data: {
      code: input.code.trim().toUpperCase(),
      nameEn: input.nameEn,
      nameAr: input.nameAr,
      address: input.address ?? null,
      managerEmployeeId: input.managerEmployeeId ?? null,
      timezone: input.timezone ?? null,
      phone: input.phone ?? null,
      defaultPolicyId: input.defaultPolicyId ?? null,
      calendarId: input.calendarId ?? null,
      ...(input.status ? { status: input.status } : {}),
      version: { increment: 1 },
    },
  });

  await recordAudit({
    organizationId: updated.organizationId,
    branchId: updated.id,
    actorId: actor.userId,
    action: "branch.update",
    entityType: "Branch",
    entityId: updated.id,
    before,
    after: updated,
  });
  return updated;
}

// -----------------------------------------------------------------------------
// Departments, Teams, Employee Groups & Job Titles (Table + Tree Hierarchy)
// -----------------------------------------------------------------------------
export const DepartmentSchema = z.object({
  organizationId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().min(1).max(40),
  nameEn: z.string().min(2).max(160),
  nameAr: z.string().min(2).max(160),
  kind: z.enum(["DEPARTMENT", "SUB_DEPARTMENT", "UNIT"]).default("DEPARTMENT"),
  managerEmployeeId: z.string().uuid().nullable().optional(),
  defaultPolicyId: z.string().uuid().nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]).optional(),
});

export interface DepartmentTreeNode {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  branchId: string | null;
  parentId: string | null;
  hrOwned: boolean;
  status: string;
  children: DepartmentTreeNode[];
}

export function buildDepartmentTree(
  flat: Array<{
    id: string;
    code: string;
    nameEn: string;
    nameAr: string;
    kind: string;
    branchId: string | null;
    parentId: string | null;
    hrOwned: boolean;
    status: string;
  }>,
): DepartmentTreeNode[] {
  const byId = new Map<string, DepartmentTreeNode>();
  for (const d of flat) {
    byId.set(d.id, { ...d, children: [] });
  }
  const roots: DepartmentTreeNode[] = [];
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId)) {
      byId.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export async function upsertDepartment(
  actor: AuthenticatedActor,
  id: string | null,
  input: z.infer<typeof DepartmentSchema>,
) {
  const prisma = getPrisma();
  if (id) {
    const existing = await prisma.department.findUnique({ where: { id } });
    if (!existing) throw new AppError("NOT_FOUND", "Department not found", 404);
    if (
      existing.hrOwned &&
      (existing.code !== input.code || existing.nameEn !== input.nameEn)
    ) {
      throw new AppError(
        "HR_OWNED_LOCKED",
        "Department identity is owned by Hospital HR; only attendance policy/manager assignments may be edited locally",
        409,
      );
    }
    const updated = await prisma.department.update({
      where: { id },
      data: {
        branchId: input.branchId ?? existing.branchId,
        parentId: input.parentId ?? null,
        code: existing.hrOwned ? existing.code : input.code.trim().toUpperCase(),
        nameEn: existing.hrOwned ? existing.nameEn : input.nameEn,
        nameAr: existing.hrOwned ? existing.nameAr : input.nameAr,
        kind: input.kind,
        managerEmployeeId: input.managerEmployeeId ?? null,
        defaultPolicyId: input.defaultPolicyId ?? null,
        ...(input.status ? { status: input.status } : {}),
        version: { increment: 1 },
      },
    });
    await recordAudit({
      organizationId: updated.organizationId,
      branchId: updated.branchId,
      actorId: actor.userId,
      action: "department.update",
      entityType: "Department",
      entityId: updated.id,
      before: existing,
      after: updated,
    });
    return updated;
  }

  const created = await prisma.department.create({
    data: {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      parentId: input.parentId ?? null,
      code: input.code.trim().toUpperCase(),
      nameEn: input.nameEn,
      nameAr: input.nameAr,
      kind: input.kind,
      managerEmployeeId: input.managerEmployeeId ?? null,
      defaultPolicyId: input.defaultPolicyId ?? null,
      status: input.status ?? "ACTIVE",
    },
  });
  await recordAudit({
    organizationId: created.organizationId,
    branchId: created.branchId,
    actorId: actor.userId,
    action: "department.create",
    entityType: "Department",
    entityId: created.id,
    after: created,
  });
  return created;
}
