import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import { recordAudit } from "@/modules/audit/service";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import {
  BreakPolicyConfigSchema,
  OvertimePolicyConfigSchema,
  PolicyConfigSchema,
} from "@/shared/contracts/attendance";

// =============================================================================
// §13 & §14 Attendance Policy, Break/Overtime Components, Precedence Assignments
// & Temporary Overrides
// =============================================================================

export const SavePolicySchema = z.object({
  policyId: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  code: z.string().min(2).max(60),
  name: z.string().min(2).max(160),
  nameAr: z.string().max(160).nullable().optional(),
  description: z.string().max(500).nullable().optional(),
  config: PolicyConfigSchema,
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-01-01"),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  activateImmediately: z.boolean().default(true),
  skipAutoRecalculation: z.boolean().optional(),
  changeNote: z.string().max(300).optional(),
});

export async function saveAttendancePolicyVersion(
  actor: AuthenticatedActor,
  input: z.infer<typeof SavePolicySchema>,
) {
  const prisma = getPrisma();
  const effFrom = new Date(`${input.effectiveFrom}T00:00:00.000Z`);
  const effTo = input.effectiveTo
    ? new Date(`${input.effectiveTo}T00:00:00.000Z`)
    : null;

  const saved = await prisma.$transaction(async (tx) => {
    let pol = input.policyId
      ? await tx.attendancePolicy.findUnique({ where: { id: input.policyId } })
      : null;

    if (!pol) {
      pol = await tx.attendancePolicy.create({
        data: {
          organizationId: input.organizationId,
          code: input.code.trim().toUpperCase(),
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          description: input.description ?? null,
          attendanceType: input.config.attendanceType,
          currentVersion: 1,
          createdBy: actor.userId,
        },
      });
    } else {
      pol = await tx.attendancePolicy.update({
        where: { id: pol.id },
        data: {
          name: input.name.trim(),
          nameAr: input.nameAr ?? null,
          description: input.description ?? null,
          attendanceType: input.config.attendanceType,
          currentVersion: { increment: 1 },
        },
      });
    }

    if (input.activateImmediately) {
      // Supersede prior ACTIVE versions only where effective dates overlap;
      // previously calculated attendance results retain their policyVersionId (§14)!
      await tx.attendancePolicyVersion.updateMany({
        where: { policyId: pol.id, status: "ACTIVE" },
        data: { status: "SUPERSEDED" },
      });
    }

    const ver = await tx.attendancePolicyVersion.create({
      data: {
        policyId: pol.id,
        version: pol.currentVersion,
        status: input.activateImmediately ? "ACTIVE" : "DRAFT",
        config: input.config as unknown as Prisma.InputJsonValue,
        effectiveFrom: effFrom,
        effectiveTo: effTo,
        changeNote: input.changeNote ?? null,
        createdBy: actor.userId,
        activatedBy: input.activateImmediately ? actor.userId : null,
        activatedAt: input.activateImmediately ? new Date() : null,
      },
    });

    return { policy: pol, version: ver };
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "policy.save_version",
    entityType: "AttendancePolicy",
    entityId: saved.policy.id,
    after: saved,
  });

  if (input.activateImmediately && !input.skipAutoRecalculation) {
    await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "POLICY_CHANGE",
      policyId: saved.policy.id,
      dateFrom: input.effectiveFrom,
      dateTo: input.effectiveTo ?? "2099-12-31",
      requestedBy: actor.userId,
    });
  }

  return saved;
}

export const AssignPolicySchema = z.object({
  organizationId: z.string().uuid(),
  policyId: z.string().uuid(),
  scopeType: z.enum([
    "EMPLOYEE",
    "EMPLOYEE_GROUP",
    "TEAM",
    "DEPARTMENT",
    "BRANCH",
    "ORGANIZATION",
  ]),
  scopeId: z.string().uuid(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default("2026-01-01"),
  effectiveTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  skipAutoRecalculation: z.boolean().optional(),
});

export async function assignAttendancePolicy(
  actor: AuthenticatedActor,
  input: z.infer<typeof AssignPolicySchema>,
) {
  const prisma = getPrisma();
  const effFrom = new Date(`${input.effectiveFrom}T00:00:00.000Z`);
  const effTo = input.effectiveTo
    ? new Date(`${input.effectiveTo}T00:00:00.000Z`)
    : null;

  // Reject conflicting assignment on exact same scope + overlapping dates!
  const conflict = await prisma.policyAssignment.findFirst({
    where: {
      organizationId: input.organizationId,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      policyId: { not: input.policyId },
      effectiveFrom: effTo ? { lte: effTo } : undefined,
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: effFrom } }],
    },
  });

  if (conflict) {
    throw new AppError(
      "POLICY_ASSIGNMENT_CONFLICT",
      `Scope ${input.scopeType}:${input.scopeId} already has an overlapping policy assignment`,
      409,
    );
  }

  const created = await prisma.policyAssignment.create({
    data: {
      organizationId: input.organizationId,
      policyId: input.policyId,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      effectiveFrom: effFrom,
      effectiveTo: effTo,
      createdBy: actor.userId,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "policy.assign",
    entityType: "PolicyAssignment",
    entityId: created.id,
    after: created,
  });

  if (!input.skipAutoRecalculation) {
    await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "POLICY_CHANGE",
      policyId: input.policyId,
      ...(input.scopeType === "EMPLOYEE" ? { employeeIds: [input.scopeId] } : {}),
      ...(input.scopeType === "DEPARTMENT" ? { departmentId: input.scopeId } : {}),
      ...(input.scopeType === "BRANCH" ? { branchId: input.scopeId } : {}),
      dateFrom: input.effectiveFrom,
      dateTo: input.effectiveTo ?? "2099-12-31",
      requestedBy: actor.userId,
    });
  }

  return created;
}

export const CreateTemporaryOverrideSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  policyId: z.string().uuid().nullable().optional(),
  overrides: PolicyConfigSchema.partial().optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().min(3).max(400),
  approveImmediately: z.boolean().default(true),
});

export async function createTemporaryOverride(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateTemporaryOverrideSchema>,
) {
  const prisma = getPrisma();
  const created = await prisma.temporaryPolicyOverride.create({
    data: {
      organizationId: input.organizationId,
      employeeId: input.employeeId,
      policyId: input.policyId ?? null,
      overrides: (input.overrides ?? {}) as Prisma.InputJsonValue,
      dateFrom: new Date(`${input.dateFrom}T00:00:00.000Z`),
      dateTo: new Date(`${input.dateTo}T00:00:00.000Z`),
      reason: input.reason,
      status: input.approveImmediately ? "APPROVED" : "PENDING",
      createdBy: actor.userId,
      approvedBy: input.approveImmediately ? actor.userId : null,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "policy.temporary_override",
    entityType: "TemporaryPolicyOverride",
    entityId: created.id,
    after: created,
  });

  if (input.approveImmediately) {
    await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "POLICY_CHANGE",
      employeeIds: [input.employeeId],
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      requestedBy: actor.userId,
    });
  }

  return created;
}

export async function upsertBreakOrOvertimePolicy(
  actor: AuthenticatedActor,
  params:
    | {
        kind: "BREAK";
        organizationId: string;
        code: string;
        name: string;
        config: z.infer<typeof BreakPolicyConfigSchema>;
      }
    | {
        kind: "OVERTIME";
        organizationId: string;
        code: string;
        name: string;
        config: z.infer<typeof OvertimePolicyConfigSchema>;
      },
) {
  const prisma = getPrisma();
  if (params.kind === "BREAK") {
    const res = await prisma.breakPolicy.upsert({
      where: {
        organizationId_code: {
          organizationId: params.organizationId,
          code: params.code.toUpperCase(),
        },
      },
      update: {
        name: params.name,
        config: params.config as unknown as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
      create: {
        organizationId: params.organizationId,
        code: params.code.toUpperCase(),
        name: params.name,
        config: params.config as unknown as Prisma.InputJsonValue,
      },
    });
    await recordAudit({
      organizationId: params.organizationId,
      actorId: actor.userId,
      action: "break_policy.upsert",
      entityType: "BreakPolicy",
      entityId: res.id,
      after: res,
    });
    return res;
  }

  const res = await prisma.overtimePolicy.upsert({
    where: {
      organizationId_code: {
        organizationId: params.organizationId,
        code: params.code.toUpperCase(),
      },
    },
    update: {
      name: params.name,
      config: params.config as unknown as Prisma.InputJsonValue,
      version: { increment: 1 },
    },
    create: {
      organizationId: params.organizationId,
      code: params.code.toUpperCase(),
      name: params.name,
      config: params.config as unknown as Prisma.InputJsonValue,
    },
  });
  await recordAudit({
    organizationId: params.organizationId,
    actorId: actor.userId,
    action: "overtime_policy.upsert",
    entityType: "OvertimePolicy",
    entityId: res.id,
    after: res,
  });
  return res;
}
