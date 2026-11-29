import { headers } from "next/headers";
import { getAuth } from "@/security/auth";
import { getPrisma } from "@/infrastructure/db/prisma";

// =============================================================================
// §16 & §29 Granular Scoped RBAC Authorization Engine
// -----------------------------------------------------------------------------
// Enforces permission + organization/branch/department scope across API, DB
// queries, background jobs, reports, exports, notifications, and SSE.
// =============================================================================

export interface AuthorizationScope {
  scopeType: "SYSTEM" | "ORGANIZATION" | "BRANCH" | "DEPARTMENT";
  organizationId: string | null;
  branchId: string | null;
  departmentId: string | null;
}

export interface AuthenticatedActor {
  userId: string;
  email: string;
  name: string;
  locale: string;
  isSuperAdmin: boolean;
  employeeId: string | null;
  sessionId: string;
  ipAddress: string | null;
  userAgent: string | null;
  roles: string[];
  /** permissionCode -> list of scopes where this permission is granted */
  grants: Map<string, AuthorizationScope[]>;
}

export interface TargetScope {
  organizationId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
}

export class AuthorizationError extends Error {
  readonly statusCode: number;
  readonly code: string;
  constructor(message: string, statusCode = 403, code = "FORBIDDEN") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function scopeCoversTarget(
  grant: AuthorizationScope,
  target?: TargetScope,
): boolean {
  if (grant.scopeType === "SYSTEM") return true;
  if (!target) {
    // Caller did not specify a narrower target; user has the permission in at
    // least one scope — repository queries MUST still apply buildScopeFilter().
    return true;
  }
  if (grant.scopeType === "ORGANIZATION") {
    if (
      target.organizationId &&
      grant.organizationId &&
      grant.organizationId !== target.organizationId
    ) {
      return false;
    }
    return Boolean(grant.organizationId);
  }
  if (grant.scopeType === "BRANCH") {
    if (
      target.organizationId &&
      grant.organizationId &&
      grant.organizationId !== target.organizationId
    ) {
      return false;
    }
    if (target.branchId && grant.branchId !== target.branchId) {
      return false;
    }
    return Boolean(grant.branchId);
  }
  if (grant.scopeType === "DEPARTMENT") {
    if (
      target.organizationId &&
      grant.organizationId &&
      grant.organizationId !== target.organizationId
    ) {
      return false;
    }
    if (target.branchId && grant.branchId && grant.branchId !== target.branchId) {
      return false;
    }
    if (target.departmentId && grant.departmentId !== target.departmentId) {
      return false;
    }
    return Boolean(grant.departmentId);
  }
  return false;
}

export async function loadActorByUserId(
  userId: string,
  meta?: {
    sessionId?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  },
): Promise<AuthenticatedActor | null> {
  const prisma = getPrisma();
  const now = new Date();
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      roleAssignments: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: true },
              },
            },
          },
        },
      },
    },
  });

  if (!user || user.status !== "ACTIVE" || user.banned) return null;

  const grants = new Map<string, AuthorizationScope[]>();
  const roleCodes = new Set<string>();

  for (const assignment of user.roleAssignments) {
    if (assignment.validFrom && assignment.validFrom > now) continue;
    if (assignment.validTo && assignment.validTo < now) continue;

    roleCodes.add(assignment.role.code);
    const scopeType =
      assignment.scopeType === "SYSTEM" ||
      assignment.scopeType === "ORGANIZATION" ||
      assignment.scopeType === "BRANCH" ||
      assignment.scopeType === "DEPARTMENT"
        ? assignment.scopeType
        : "ORGANIZATION";

    const scope: AuthorizationScope = {
      scopeType,
      organizationId: assignment.organizationId,
      branchId: assignment.branchId,
      departmentId: assignment.departmentId,
    };

    for (const rp of assignment.role.permissions) {
      const code = rp.permission.code;
      const list = grants.get(code) ?? [];
      list.push(scope);
      grants.set(code, list);
    }
  }

  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    locale: user.locale,
    isSuperAdmin: user.isSuperAdmin || roleCodes.has("SUPER_ADMIN"),
    employeeId: user.employeeId,
    sessionId: meta?.sessionId ?? "internal",
    ipAddress: meta?.ipAddress ?? null,
    userAgent: meta?.userAgent ?? null,
    roles: [...roleCodes],
    grants,
  };
}

export async function getOptionalSessionActor(
  reqHeaders?: Headers,
): Promise<AuthenticatedActor | null> {
  const auth = getAuth();
  const hdrs = reqHeaders ?? (await headers());
  const session = await auth.api.getSession({ headers: hdrs });
  if (!session?.user || !session.session) return null;
  return loadActorByUserId(session.user.id, {
    sessionId: session.session.id,
    ipAddress: session.session.ipAddress ?? hdrs.get("x-forwarded-for"),
    userAgent: session.session.userAgent ?? hdrs.get("user-agent"),
  });
}

export function hasPermission(
  actor: AuthenticatedActor,
  permission: string,
  target?: TargetScope,
): boolean {
  if (actor.isSuperAdmin) return true;
  const scopes = actor.grants.get(permission);
  if (!scopes || scopes.length === 0) return false;
  return scopes.some((s) => scopeCoversTarget(s, target));
}

export function assertPermission(
  actor: AuthenticatedActor | null,
  permission: string,
  target?: TargetScope,
): AuthenticatedActor {
  if (!actor) {
    throw new AuthorizationError("Authentication required", 401, "UNAUTHENTICATED");
  }
  if (!hasPermission(actor, permission, target)) {
    throw new AuthorizationError(
      `Missing permission '${permission}' for requested scope`,
      403,
      "FORBIDDEN",
    );
  }
  return actor;
}

/**
 * Produces a mandatory Prisma `where` clause constraining queries to the
 * actor's authorized organization/branch/department scopes for a permission.
 */
export function buildScopeFilter(
  actor: AuthenticatedActor,
  permission: string,
  fields: {
    orgField?: string;
    branchField?: string | null;
    departmentField?: string | null;
  } = {},
): Record<string, unknown> {
  const orgField = fields.orgField ?? "organizationId";
  const branchField =
    fields.branchField === undefined ? "branchId" : fields.branchField;
  const departmentField =
    fields.departmentField === undefined
      ? "departmentId"
      : fields.departmentField;

  if (actor.isSuperAdmin) return {};

  const scopes = actor.grants.get(permission) ?? [];
  if (scopes.length === 0) {
    return { [orgField]: "00000000-0000-0000-0000-000000000000" };
  }
  if (scopes.some((s) => s.scopeType === "SYSTEM")) return {};

  const orClauses: Record<string, unknown>[] = [];
  for (const s of scopes) {
    if (s.scopeType === "ORGANIZATION" && s.organizationId) {
      orClauses.push({ [orgField]: s.organizationId });
    } else if (s.scopeType === "BRANCH" && s.branchId) {
      const clause: Record<string, unknown> = {};
      if (s.organizationId) clause[orgField] = s.organizationId;
      if (branchField) clause[branchField] = s.branchId;
      orClauses.push(clause);
    } else if (s.scopeType === "DEPARTMENT" && s.departmentId) {
      const clause: Record<string, unknown> = {};
      if (s.organizationId) clause[orgField] = s.organizationId;
      if (departmentField) clause[departmentField] = s.departmentId;
      else if (branchField && s.branchId) clause[branchField] = s.branchId;
      orClauses.push(clause);
    }
  }

  if (orClauses.length === 0) {
    return { [orgField]: "00000000-0000-0000-0000-000000000000" };
  }
  return orClauses.length === 1 ? orClauses[0]! : { OR: orClauses };
}

/**
 * §20 Loads an employee's authoritative org/branch/department scope and asserts
 * that `actor` holds `permission` over that specific employee.
 */
export async function assertEmployeeAccess(
  actor: AuthenticatedActor,
  permission: string,
  employeeId: string,
) {
  const prisma = getPrisma();
  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      organizationId: true,
      branchId: true,
      departmentId: true,
      employeeCode: true,
    },
  });
  if (!emp) {
    throw new AuthorizationError("Target employee not found", 404, "NOT_FOUND");
  }
  assertPermission(actor, permission, {
    organizationId: emp.organizationId,
    branchId: emp.branchId,
    departmentId: emp.departmentId,
  });
  return emp;
}

/**
 * §20 Validates that EVERY employee in `employeeIds` belongs to `organizationId`
 * (if specified) and falls within `actor`'s authorized branch/department scope.
 */
export async function assertEmployeesBatchAccess(
  actor: AuthenticatedActor,
  permission: string,
  employeeIds: string[],
  expectedOrganizationId?: string,
) {
  const uniqueIds = [...new Set(employeeIds)];
  if (uniqueIds.length === 0) return [];
  const prisma = getPrisma();
  const emps = await prisma.employee.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      organizationId: true,
      branchId: true,
      departmentId: true,
      employeeCode: true,
    },
  });
  if (emps.length !== uniqueIds.length) {
    throw new AuthorizationError(
      "One or more target employees do not exist",
      404,
      "NOT_FOUND",
    );
  }
  for (const emp of emps) {
    if (expectedOrganizationId && emp.organizationId !== expectedOrganizationId) {
      throw new AuthorizationError(
        `Employee '${emp.employeeCode}' belongs to a different organization`,
        403,
        "CROSS_ORG_FORBIDDEN",
      );
    }
    assertPermission(actor, permission, {
      organizationId: emp.organizationId,
      branchId: emp.branchId,
      departmentId: emp.departmentId,
    });
  }
  return emps;
}
