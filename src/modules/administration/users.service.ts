import { randomUUID } from "node:crypto";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getBoss } from "@/infrastructure/queue/boss";
import { hashPassword } from "@/security/crypto";
import { PERMISSIONS_CATALOG } from "@/security/permissions-catalog";
import { computeAuditEntryHash, recordAudit } from "@/modules/audit/service";
import { AppError } from "@/shared/api/kit";
import type { AuthenticatedActor } from "@/security/rbac";

// =============================================================================
// §16, §28, §29 Administration: Users, Custom Roles, Scoped Assignments,
// Session Revocation, Audit Chain Verifier, Config History & Queue/DLQ Control
// =============================================================================

export async function listUsersRolesAndPermissions() {
  const prisma = getPrisma();
  const now = new Date();

  const [users, roles, activeSessions] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        roleAssignments: {
          include: {
            role: { select: { id: true, code: true, nameEn: true, nameAr: true } },
          },
        },
      },
    }),
    prisma.role.findMany({
      orderBy: [{ isSystem: "desc" }, { code: "asc" }],
      include: {
        permissions: {
          include: { permission: { select: { code: true } } },
        },
        _count: { select: { assignments: true } },
      },
    }),
    prisma.session.findMany({
      where: { expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        userId: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
    }),
  ]);

  const sessionCountByUser = new Map<string, number>();
  for (const s of activeSessions) {
    sessionCountByUser.set(s.userId, (sessionCountByUser.get(s.userId) ?? 0) + 1);
  }

  return {
    users: users.map((u) => ({
      ...u,
      activeSessionCount: sessionCountByUser.get(u.id) ?? 0,
    })),
    roles: roles.map((r) => ({
      id: r.id,
      code: r.code,
      nameEn: r.nameEn,
      nameAr: r.nameAr,
      description: r.description,
      isSystem: r.isSystem,
      assignmentsCount: r._count.assignments,
      permissionCodes: r.permissions.map((rp) => rp.permission.code),
    })),
    permissionsCatalog: PERMISSIONS_CATALOG,
    activeSessions,
  };
}

export async function createAdminControlledUser(
  actor: AuthenticatedActor,
  input: {
    email: string;
    name: string;
    displayNameAr?: string;
    password: string;
    locale?: "ar" | "en";
    employeeId?: string | null;
    mustChangePassword?: boolean;
    assignments: Array<{
      roleCode: string;
      scopeType: "SYSTEM" | "ORGANIZATION" | "BRANCH" | "DEPARTMENT";
      organizationId?: string | null;
      branchId?: string | null;
      departmentId?: string | null;
    }>;
  },
) {
  if (input.password.length < 10) {
    throw new AppError(
      "WEAK_PASSWORD",
      "Password must be at least 10 characters long",
      422,
    );
  }

  const prisma = getPrisma();
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });
  if (existing) {
    throw new AppError("EMAIL_EXISTS", "A user with this email already exists", 409);
  }

  const roles = await prisma.role.findMany({
    where: { code: { in: input.assignments.map((a) => a.roleCode) } },
  });
  const roleByCode = new Map(roles.map((r) => [r.code, r]));

  for (const a of input.assignments) {
    if (!roleByCode.has(a.roleCode)) {
      throw new AppError("ROLE_NOT_FOUND", `Unknown role '${a.roleCode}'`, 404);
    }
    if (a.roleCode === "SUPER_ADMIN" && !actor.isSuperAdmin) {
      throw new AppError(
        "FORBIDDEN_ESCALATION",
        "Only a Super Administrator can grant SUPER_ADMIN",
        403,
      );
    }
  }

  const passwordHash = await hashPassword(input.password);
  const userId = randomUUID();

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        id: userId,
        email: normalizedEmail,
        name: input.name.trim(),
        displayNameAr: input.displayNameAr?.trim() ?? null,
        emailVerified: true,
        locale: input.locale ?? "ar",
        isSuperAdmin: input.assignments.some((a) => a.roleCode === "SUPER_ADMIN"),
        employeeId: input.employeeId ?? null,
        mustChangePassword: input.mustChangePassword ?? true,
        status: "ACTIVE",
      },
    });

    await tx.account.create({
      data: {
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      },
    });

    for (const a of input.assignments) {
      const role = roleByCode.get(a.roleCode)!;
      await tx.userRoleAssignment.create({
        data: {
          userId,
          roleId: role.id,
          scopeType: a.scopeType,
          organizationId: a.organizationId ?? null,
          branchId: a.branchId ?? null,
          departmentId: a.departmentId ?? null,
          createdBy: actor.userId,
        },
      });
    }

    return user;
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.user.create",
    entityType: "User",
    entityId: created.id,
    after: {
      email: created.email,
      name: created.name,
      assignments: input.assignments,
    },
  });

  return created;
}

export async function updateUserAccess(
  actor: AuthenticatedActor,
  input: {
    userId: string;
    status?: "ACTIVE" | "INACTIVE" | "ARCHIVED";
    banned?: boolean;
    banReason?: string | null;
    assignments?: Array<{
      roleCode: string;
      scopeType: "SYSTEM" | "ORGANIZATION" | "BRANCH" | "DEPARTMENT";
      organizationId?: string | null;
      branchId?: string | null;
      departmentId?: string | null;
    }>;
  },
) {
  const prisma = getPrisma();
  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    include: { roleAssignments: { include: { role: true } } },
  });
  if (!target) {
    throw new AppError("USER_NOT_FOUND", "User not found", 404);
  }
  if (target.isSuperAdmin && !actor.isSuperAdmin) {
    throw new AppError(
      "FORBIDDEN",
      "Cannot modify a Super Administrator account",
      403,
    );
  }

  let revokedSessions = 0;

  await prisma.$transaction(async (tx) => {
    if (input.status !== undefined || input.banned !== undefined) {
      await tx.user.update({
        where: { id: input.userId },
        data: {
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.banned !== undefined
            ? { banned: input.banned, banReason: input.banReason ?? null }
            : {}),
        },
      });

      if (input.status !== "ACTIVE" || input.banned === true) {
        const res = await tx.session.deleteMany({
          where: { userId: input.userId },
        });
        revokedSessions = res.count;
      }
    }

    if (input.assignments) {
      const roles = await tx.role.findMany({
        where: { code: { in: input.assignments.map((a) => a.roleCode) } },
      });
      const roleByCode = new Map(roles.map((r) => [r.code, r]));

      for (const a of input.assignments) {
        if (!roleByCode.has(a.roleCode)) {
          throw new AppError("ROLE_NOT_FOUND", `Unknown role '${a.roleCode}'`, 404);
        }
        if (a.roleCode === "SUPER_ADMIN" && !actor.isSuperAdmin) {
          throw new AppError(
            "FORBIDDEN_ESCALATION",
            "Only a Super Administrator can grant SUPER_ADMIN",
            403,
          );
        }
      }

      await tx.userRoleAssignment.deleteMany({
        where: { userId: input.userId },
      });
      for (const a of input.assignments) {
        const role = roleByCode.get(a.roleCode)!;
        await tx.userRoleAssignment.create({
          data: {
            userId: input.userId,
            roleId: role.id,
            scopeType: a.scopeType,
            organizationId: a.organizationId ?? null,
            branchId: a.branchId ?? null,
            departmentId: a.departmentId ?? null,
            createdBy: actor.userId,
          },
        });
      }
      await tx.user.update({
        where: { id: input.userId },
        data: {
          isSuperAdmin: input.assignments.some((a) => a.roleCode === "SUPER_ADMIN"),
        },
      });
    }
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.user.update_access",
    entityType: "User",
    entityId: input.userId,
    before: {
      status: target.status,
      banned: target.banned,
      roles: target.roleAssignments.map((r) => r.role.code),
    },
    after: { ...input, revokedSessions },
  });

  return { userId: input.userId, revokedSessions };
}

export async function upsertCustomRole(
  actor: AuthenticatedActor,
  input: {
    code: string;
    nameEn: string;
    nameAr: string;
    description?: string;
    permissionCodes: string[];
  },
) {
  const code = input.code.trim().toUpperCase();
  if (code === "SUPER_ADMIN") {
    throw new AppError(
      "PROTECTED_SYSTEM_ROLE",
      "SUPER_ADMIN role permissions cannot be restricted",
      403,
    );
  }

  const prisma = getPrisma();
  const perms = await prisma.permission.findMany({
    where: { code: { in: input.permissionCodes } },
  });

  const role = await prisma.$transaction(async (tx) => {
    const existing = await tx.role.findUnique({ where: { code } });
    const saved = await tx.role.upsert({
      where: { code },
      update: {
        nameEn: input.nameEn.trim(),
        nameAr: input.nameAr.trim(),
        description: input.description ?? null,
      },
      create: {
        code,
        nameEn: input.nameEn.trim(),
        nameAr: input.nameAr.trim(),
        description: input.description ?? null,
        isSystem: existing?.isSystem ?? false,
      },
    });

    await tx.rolePermission.deleteMany({ where: { roleId: saved.id } });
    for (const p of perms) {
      await tx.rolePermission.create({
        data: { roleId: saved.id, permissionId: p.id },
      });
    }
    return saved;
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.role.upsert",
    entityType: "Role",
    entityId: role.id,
    after: { code, permissionCount: perms.length },
  });

  return role;
}

export async function revokeSessions(
  actor: AuthenticatedActor,
  input: { sessionId?: string; userId?: string },
) {
  const prisma = getPrisma();
  let deleted = 0;
  if (input.sessionId) {
    const res = await prisma.session.deleteMany({
      where: { id: input.sessionId },
    });
    deleted = res.count;
  } else if (input.userId) {
    const res = await prisma.session.deleteMany({
      where: { userId: input.userId },
    });
    deleted = res.count;
  } else {
    throw new AppError(
      "MISSING_TARGET",
      "Provide sessionId or userId to revoke",
      400,
    );
  }

  await recordAudit({
    actorId: actor.userId,
    action: "admin.session.revoke",
    entityType: "Session",
    entityId: input.sessionId ?? input.userId ?? null,
    after: { deleted },
  });

  return { deleted };
}

export async function verifyAuditLogHashChain(limit = 500) {
  const prisma = getPrisma();
  const rows = await prisma.auditLog.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(limit, 1), 5000),
  });

  if (rows.length === 0) {
    return {
      verifiedCount: 0,
      valid: true,
      headHash: null,
      brokenEntries: [] as Array<{ id: string; reason: string }>,
    };
  }

  const byHash = new Map(rows.map((r) => [r.hash, r]));
  const referencedPrev = new Set(
    rows.map((r) => r.prevHash).filter((h): h is string => Boolean(h)),
  );
  // Head = latest entry not referenced as prevHash inside the window
  const head = rows.find((r) => !referencedPrev.has(r.hash)) ?? rows[0]!;

  const brokenEntries: Array<{ id: string; reason: string }> = [];
  let visited = 0;
  let cursor: (typeof rows)[number] | undefined = head;
  const seenIds = new Set<string>();

  while (cursor) {
    if (seenIds.has(cursor.id)) {
      brokenEntries.push({ id: cursor.id, reason: "Cycle detected in audit chain" });
      break;
    }
    seenIds.add(cursor.id);
    visited += 1;

    const meta = (cursor.metadata ?? {}) as Record<string, unknown>;
    if (meta._cjson === 1) {
      const recomputed = computeAuditEntryHash({
        prevHash: cursor.prevHash ?? "GENESIS",
        actorId: cursor.actorId ?? null,
        actorType: cursor.actorType,
        action: cursor.action,
        entityType: cursor.entityType,
        entityId: cursor.entityId ?? null,
        createdAtIso: cursor.createdAt.toISOString(),
        after: cursor.after ?? null,
      });
      if (recomputed !== cursor.hash) {
        brokenEntries.push({
          id: cursor.id,
          reason: "Entry SHA-256 hash mismatch against canonical payload",
        });
      }
    }

    if (!cursor.prevHash || cursor.prevHash === "GENESIS") {
      break;
    }
    const parent = byHash.get(cursor.prevHash);
    if (!parent) {
      // Check if parent exists beyond `limit` window in DB
      const dbParent = await prisma.auditLog.findFirst({
        where: { hash: cursor.prevHash },
        select: { id: true },
      });
      if (!dbParent) {
        brokenEntries.push({
          id: cursor.id,
          reason: `Missing parent hash ${cursor.prevHash} in audit chain`,
        });
      }
      break;
    }
    cursor = parent;
  }

  return {
    verifiedCount: visited,
    valid: brokenEntries.length === 0,
    headHash: head.hash,
    brokenEntries,
  };
}

export async function getAuditAndConfigHistory(filters?: {
  entityType?: string;
  action?: string;
  actorId?: string;
  limit?: number;
}) {
  const prisma = getPrisma();
  const take = Math.min(Math.max(filters?.limit ?? 100, 1), 500);

  const [
    auditLogs,
    settingChanges,
    sourceVersions,
    deviceVersions,
    policyVersions,
    ruleVersions,
  ] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        ...(filters?.entityType ? { entityType: filters.entityType } : {}),
        ...(filters?.action
          ? { action: { contains: filters.action, mode: "insensitive" } }
          : {}),
        ...(filters?.actorId ? { actorId: filters.actorId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take,
    }),
    prisma.settingChangeHistory.findMany({
      orderBy: { createdAt: "desc" },
      take: 80,
    }),
    prisma.sourceConfigurationVersion.findMany({
      include: { source: { select: { kind: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.deviceConfigurationVersion.findMany({
      include: { device: { select: { code: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.attendancePolicyVersion.findMany({
      include: { policy: { select: { code: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.ruleVersion.findMany({
      include: { rule: { select: { code: true, name: true, stage: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);

  return {
    auditLogs,
    settingChanges,
    sourceVersions,
    deviceVersions,
    policyVersions,
    ruleVersions,
  };
}

export async function listBackgroundQueuesAndJobs() {
  const prisma = getPrisma();
  const [scheduledJobs, jobRuns, dlqJobs, queueCounts] = await Promise.all([
    prisma.scheduledJob.findMany({ orderBy: { name: "asc" } }),
    prisma.backgroundJobRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 80,
    }),
    prisma
      .$queryRaw<
        Array<{
          id: string;
          name: string;
          state: string;
          data: unknown;
          output: unknown;
          created_on: Date;
        }>
      >`
        SELECT id::text, name::text, state::text, data, output, created_on
          FROM pgboss.job
         WHERE name LIKE 'dlq.%' OR state = 'failed'
         ORDER BY created_on DESC
         LIMIT 50
      `
      .catch(() => []),
    prisma
      .$queryRaw<Array<{ name: string; state: string; count: bigint }>>`
        SELECT name::text, state::text, COUNT(*)::bigint AS count
          FROM pgboss.job
         GROUP BY name, state
         ORDER BY name ASC
      `
      .catch(() => []),
  ]);

  return {
    scheduledJobs,
    jobRuns,
    dlqJobs,
    queueCounts: queueCounts.map((q) => ({
      name: q.name,
      state: q.state,
      count: Number(q.count),
    })),
  };
}

export async function redriveDeadLetterJob(
  actor: AuthenticatedActor,
  input: { jobId: string; targetQueue: string },
) {
  const prisma = getPrisma();
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string; data: unknown }>>`
    SELECT id::text, name::text, data
      FROM pgboss.job
     WHERE id::text = ${input.jobId}
     LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    throw new AppError("DLQ_JOB_NOT_FOUND", "Dead-letter job not found", 404);
  }

  const boss = await getBoss({ role: "producer" });
  const newJobId = await boss.send(
    input.targetQueue,
    (row.data ?? {}) as object,
  );

  await recordAudit({
    actorId: actor.userId,
    action: "admin.jobs.redrive",
    entityType: "PgBossJob",
    entityId: input.jobId,
    after: {
      fromQueue: row.name,
      targetQueue: input.targetQueue,
      newJobId,
    },
  });

  return { redrivenFrom: input.jobId, targetQueue: input.targetQueue, newJobId };
}

export async function updateScheduledJobConfig(
  actor: AuthenticatedActor,
  input: { id: string; enabled: boolean; cron?: string },
) {
  const prisma = getPrisma();
  const before = await prisma.scheduledJob.findUnique({ where: { id: input.id } });
  if (!before) {
    throw new AppError("SCHEDULED_JOB_NOT_FOUND", "Scheduled job not found", 404);
  }

  const updated = await prisma.scheduledJob.update({
    where: { id: input.id },
    data: {
      enabled: input.enabled,
      ...(input.cron ? { cron: input.cron } : {}),
    },
  });

  await recordAudit({
    actorId: actor.userId,
    action: "admin.scheduled_job.update",
    entityType: "ScheduledJob",
    entityId: updated.id,
    before,
    after: updated,
  });

  return updated;
}
