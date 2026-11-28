import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { recordAudit } from "@/modules/audit/service";
import { processEmployeeAttendanceWindow } from "@/modules/attendance-engine/processor.service";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";

// =============================================================================
// §19 Exceptions Center & §20 Manual Corrections + Multi-Level Approval Workflows
// =============================================================================

export const ActOnExceptionSchema = z.object({
  exceptionIds: z.array(z.string().uuid()).min(1).max(200),
  action: z.enum(["RESOLVE", "ASSIGN", "ESCALATE", "IGNORE_WITH_REASON"]),
  assignedTo: z.string().optional(),
  note: z.string().min(2).max(500),
});

export async function actOnExceptions(
  actor: AuthenticatedActor,
  input: z.infer<typeof ActOnExceptionSchema>,
) {
  const prisma = getPrisma();
  const nextStatus =
    input.action === "RESOLVE"
      ? "RESOLVED"
      : input.action === "ASSIGN"
        ? "ASSIGNED"
        : input.action === "ESCALATE"
          ? "ESCALATED"
          : "IGNORED";

  await prisma.$transaction(async (tx) => {
    for (const id of input.exceptionIds) {
      await tx.attendanceException.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(input.assignedTo ? { assignedTo: input.assignedTo } : {}),
          ...(input.action === "ESCALATE"
            ? { escalationLevel: { increment: 1 } }
            : {}),
          ...(nextStatus === "RESOLVED" || nextStatus === "IGNORED"
            ? {
                resolvedBy: actor.userId,
                resolvedAt: new Date(),
                resolutionNote: input.note,
              }
            : {}),
        },
      });
      await tx.exceptionEvent.create({
        data: {
          exceptionId: id,
          action: input.action,
          note: input.note,
          actorId: actor.userId,
        },
      });
    }
  });

  await recordAudit({
    actorId: actor.userId,
    action: `exception.${input.action.toLowerCase()}`,
    entityType: "AttendanceException",
    after: { count: input.exceptionIds.length, note: input.note },
  });

  return { updatedCount: input.exceptionIds.length, status: nextStatus };
}

export const CreateAdjustmentRequestSchema = z.object({
  organizationId: z.string().uuid(),
  employeeId: z.string().uuid(),
  kind: z.enum([
    "MANUAL_CHECK_IN",
    "MANUAL_CHECK_OUT",
    "MANUAL_SESSION",
    "TIME_CORRECTION",
    "MISSING_PUNCH",
    "APPROVED_OVERTIME",
    "ABSENCE_ADJUSTMENT",
    "APPROVED_LATE",
    "APPROVED_EARLY_DEPARTURE",
    "LEAVE_CORRECTION",
    "MAPPING_CORRECTION",
    "POST_LOCK_ADJUSTMENT",
  ]),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  proposedValue: z.record(z.string(), z.unknown()),
  reason: z.string().min(3).max(500),
  evidence: z.record(z.string(), z.unknown()).optional(),
  workflowId: z.string().uuid().optional(),
});

export async function submitAdjustmentRequest(
  actor: AuthenticatedActor,
  input: z.infer<typeof CreateAdjustmentRequestSchema>,
) {
  const prisma = getPrisma();
  const busDateObj = new Date(`${input.businessDate}T00:00:00.000Z`);

  // Check if business date falls in a LOCKED period: if so, force POST_LOCK_ADJUSTMENT flag!
  const lockedPeriod = await prisma.attendancePeriod.findFirst({
    where: {
      organizationId: input.organizationId,
      lockState: "LOCKED",
      dateFrom: { lte: busDateObj },
      dateTo: { gte: busDateObj },
    },
  });

  const existingResult = await prisma.attendanceResult.findFirst({
    where: { employeeId: input.employeeId, businessDate: busDateObj },
  });

  // Load multi-level workflow (or create default 1-step HR approval)
  const workflow = input.workflowId
    ? await prisma.approvalWorkflow.findUnique({ where: { id: input.workflowId } })
    : await prisma.approvalWorkflow.findFirst({
        where: {
          organizationId: input.organizationId,
          subjectType: "ADJUSTMENT",
          isDefault: true,
        },
      });

  const stepsDef =
    (workflow?.steps as Array<{
      level: number;
      approverType: string;
      roleCode?: string;
    }>) ?? [{ level: 1, approverType: "HR", roleCode: "HR_MANAGER" }];

  const created = await prisma.$transaction(async (tx) => {
    const adj = await tx.attendanceAdjustment.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        kind: lockedPeriod ? "POST_LOCK_ADJUSTMENT" : input.kind,
        businessDate: busDateObj,
        status: "PENDING",
        previousValue: existingResult
          ? ({
              workedSeconds: existingResult.workedSeconds,
              attendanceStatus: existingResult.attendanceStatus,
              overtimeSeconds: existingResult.overtimeSeconds,
            } as Prisma.InputJsonValue)
          : undefined,
        proposedValue: {
          ...input.proposedValue,
          originalRequestedKind: input.kind,
        } as Prisma.InputJsonValue,
        reason: input.reason,
        evidence: (input.evidence ?? {}) as Prisma.InputJsonValue,
        targetResultId: existingResult?.id ?? null,
        requestedBy: actor.userId,
      },
    });

    const req = await tx.approvalRequest.create({
      data: {
        organizationId: input.organizationId,
        workflowId: workflow?.id ?? null,
        subjectType: "ADJUSTMENT",
        subjectId: adj.id,
        employeeId: input.employeeId,
        status: "PENDING",
        currentLevel: 1,
        requestedBy: actor.userId,
        summary: `${input.kind} on ${input.businessDate}: ${input.reason}`,
      },
    });

    for (const s of stepsDef) {
      await tx.approvalStep.create({
        data: {
          requestId: req.id,
          level: s.level,
          approverType: s.approverType,
          approverRoleCode: s.roleCode ?? null,
          status: "PENDING",
        },
      });
    }

    await tx.attendanceAdjustment.update({
      where: { id: adj.id },
      data: { approvalRequestId: req.id },
    });

    return { adjustment: adj, approvalRequest: req };
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "adjustment.submit",
    entityType: "AttendanceAdjustment",
    entityId: created.adjustment.id,
    after: created,
  });

  return created;
}

export const DecideApprovalStepSchema = z.object({
  requestId: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED", "DELEGATE"]),
  delegatedToUserId: z.string().optional(),
  comment: z.string().min(2).max(500),
});

export async function decideApprovalRequest(
  actor: AuthenticatedActor,
  input: z.infer<typeof DecideApprovalStepSchema>,
) {
  const prisma = getPrisma();
  const req = await prisma.approvalRequest.findUnique({
    where: { id: input.requestId },
    include: { steps: { orderBy: { level: "asc" } } },
  });
  if (!req) throw new AppError("NOT_FOUND", "Approval request not found", 404);
  if (req.status !== "PENDING") {
    throw new AppError("ALREADY_DECIDED", `Request is already ${req.status}`, 409);
  }

  const currentStep = req.steps.find((s) => s.level === req.currentLevel);
  if (!currentStep) {
    throw new AppError("INVALID_STEP", "Current approval step missing", 500);
  }

  if (input.decision === "DELEGATE") {
    if (!input.delegatedToUserId) {
      throw new AppError("VALIDATION_ERROR", "delegatedToUserId required", 422);
    }
    const del = await prisma.approvalStep.update({
      where: { id: currentStep.id },
      data: {
        delegatedTo: input.delegatedToUserId,
        comment: input.comment,
      },
    });
    return { status: "DELEGATED", step: del };
  }

  if (input.decision === "REJECTED") {
    await prisma.$transaction([
      prisma.approvalStep.update({
        where: { id: currentStep.id },
        data: {
          status: "REJECTED",
          decidedBy: actor.userId,
          decidedAt: new Date(),
          comment: input.comment,
        },
      }),
      prisma.approvalRequest.update({
        where: { id: req.id },
        data: { status: "REJECTED", decidedAt: new Date() },
      }),
      prisma.attendanceAdjustment.updateMany({
        where: { id: req.subjectId },
        data: { status: "REJECTED" },
      }),
    ]);

    await recordAudit({
      organizationId: req.organizationId,
      actorId: actor.userId,
      action: "approval.reject",
      entityType: "ApprovalRequest",
      entityId: req.id,
      after: { comment: input.comment },
    });
    return { status: "REJECTED" };
  }

  // APPROVED on current level: advance to next level or finalize!
  const nextStep = req.steps.find((s) => s.level > req.currentLevel);

  if (nextStep) {
    await prisma.$transaction([
      prisma.approvalStep.update({
        where: { id: currentStep.id },
        data: {
          status: "APPROVED",
          decidedBy: actor.userId,
          decidedAt: new Date(),
          comment: input.comment,
        },
      }),
      prisma.approvalRequest.update({
        where: { id: req.id },
        data: { currentLevel: nextStep.level },
      }),
    ]);
    return { status: "ADVANCED_TO_NEXT_LEVEL", nextLevel: nextStep.level };
  }

  // Final level approved! Apply adjustment and recalculate employee-date window!
  const adj = await prisma.attendanceAdjustment.findUnique({
    where: { id: req.subjectId },
  });

  await prisma.$transaction([
    prisma.approvalStep.update({
      where: { id: currentStep.id },
      data: {
        status: "APPROVED",
        decidedBy: actor.userId,
        decidedAt: new Date(),
        comment: input.comment,
      },
    }),
    prisma.approvalRequest.update({
      where: { id: req.id },
      data: { status: "APPROVED", decidedAt: new Date() },
    }),
    ...(adj
      ? [
          prisma.attendanceAdjustment.update({
            where: { id: adj.id },
            data: {
              status: "APPROVED",
              finalValue: adj.proposedValue as Prisma.InputJsonValue,
              appliedAt: new Date(),
            },
          }),
        ]
      : []),
  ]);

  if (adj && adj.kind !== "POST_LOCK_ADJUSTMENT") {
    const ymd = adj.businessDate.toISOString().slice(0, 10);
    const run = await prisma.calculationRun.create({
      data: {
        organizationId: adj.organizationId,
        kind: "RECALCULATION",
        trigger: `APPROVED_ADJUSTMENT:${adj.id}`,
        engineVersion: ENGINE_VERSION,
        requestedBy: actor.userId,
      },
    });
    await processEmployeeAttendanceWindow({
      organizationId: adj.organizationId,
      employeeId: adj.employeeId,
      dateFrom: ymd,
      dateTo: ymd,
      calculationRunId: run.id,
    });
    await prisma.calculationRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", employeesTotal: 1, employeesDone: 1, completedAt: new Date() },
    });
  }

  await recordAudit({
    organizationId: req.organizationId,
    actorId: actor.userId,
    action: "approval.approve_final",
    entityType: "ApprovalRequest",
    entityId: req.id,
    after: { adjustmentId: adj?.id, comment: input.comment },
  });

  return { status: "APPROVED" };
}
