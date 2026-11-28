import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import { getEnv } from "@/lib/env";
import { recordAudit } from "@/modules/audit/service";
import { validatePeriodPayrollReadiness } from "@/modules/recalculation/service";
import {
  encryptSecret,
  generateApiKey,
  sha256Hex,
  signPayload,
} from "@/security/crypto";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §25 Hospital Payroll Batched Summary Export, Transactional Outbox & API Keys
// -----------------------------------------------------------------------------
//  - Exports ONE batched summary per approved/locked attendance period + version.
//  - Idempotent key `periodId:v<version>` prevents duplicate payroll exports (§33.55)!
//  - Never sends raw biometric events; never calculates salaries (§25)!
// =============================================================================

export async function prepareAndQueuePayrollExport(
  actor: AuthenticatedActor,
  periodId: string,
) {
  const prisma = getPrisma();
  const period = await prisma.attendancePeriod.findUnique({
    where: { id: periodId },
  });
  if (!period) throw new AppError("NOT_FOUND", "Period not found", 404);

  assertPermission(actor, "payroll:export", {
    organizationId: period.organizationId,
  });

  if (
    period.status !== "APPROVED" &&
    period.status !== "LOCKED" &&
    period.status !== "EXPORTED"
  ) {
    throw new AppError(
      "PERIOD_NOT_APPROVED",
      `Period '${period.code}' must be APPROVED or LOCKED before payroll export (current: ${period.status})`,
      409,
    );
  }

  const readiness = await validatePeriodPayrollReadiness(period.id);
  if (!readiness.ready) {
    throw new AppError(
      "PAYROLL_READINESS_FAILED",
      `Payroll readiness validation failed: ${readiness.blockers.join("; ")}`,
      409,
      { readiness },
    );
  }

  const idempotencyKey = `${period.id}:v${period.version}`;

  // §33.55 Duplicate payroll export prevention!
  const existingBatch = await prisma.payrollExportBatch.findUnique({
    where: { idempotencyKey },
    include: { items: true },
  });
  if (existingBatch) {
    return {
      batch: existingBatch,
      duplicatePrevented: true,
      itemCount: existingBatch.itemCount,
    };
  }

  const [employees, results, leaves, leaveTypes] = await Promise.all([
    prisma.employee.findMany({
      where: { organizationId: period.organizationId },
    }),
    prisma.attendanceResult.findMany({
      where: {
        organizationId: period.organizationId,
        businessDate: { gte: period.dateFrom, lte: period.dateTo },
      },
    }),
    prisma.employeeLeave.findMany({
      where: {
        organizationId: period.organizationId,
        status: "APPROVED",
        dateFrom: { lte: period.dateTo },
        dateTo: { gte: period.dateFrom },
      },
    }),
    prisma.leaveType.findMany({
      where: { organizationId: period.organizationId },
    }),
  ]);

  const leavePaidMap = new Map(leaveTypes.map((lt) => [lt.id, lt.isPaid]));

  const summaryItems = employees.map((emp) => {
    const empResults = results.filter((r) => r.employeeId === emp.id);
    const empLeaves = leaves.filter((l) => l.employeeId === emp.id);

    const requiredSeconds = empResults.reduce((a, r) => a + r.requiredSeconds, 0);
    const actualWorkedSeconds = empResults.reduce((a, r) => a + r.workedSeconds, 0);
    // Exclude unapproved estimates from approved payroll hours (§13)!
    const approvedWorkSeconds = empResults
      .filter((r) => !r.isEstimated || r.approvalState === "APPROVED")
      .reduce((a, r) => a + r.paidWorkedSeconds, 0);

    const attendanceDays = empResults.filter((r) => r.workedSeconds > 0).length;
    const absenceDays = empResults.filter((r) => r.attendanceStatus === "ABSENT").length;
    const lateSeconds = empResults.reduce((a, r) => a + r.lateSeconds, 0);
    const lateShiftCount = empResults.filter((r) => r.lateSeconds > 0).length;
    const earlyDepartureSeconds = empResults.reduce(
      (a, r) => a + r.earlyDepartureSeconds,
      0,
    );
    const missingSeconds = empResults.reduce((a, r) => a + r.missingSeconds, 0);
    const approvedOvertimeSeconds = empResults.reduce(
      (a, r) => a + r.approvedOvertimeSeconds,
      0,
    );

    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    for (const lv of empLeaves) {
      const days =
        Math.floor(
          (Math.min(lv.dateTo.getTime(), period.dateTo.getTime()) -
            Math.max(lv.dateFrom.getTime(), period.dateFrom.getTime())) /
            86_400_000,
        ) + 1;
      if (days <= 0) continue;
      if (leavePaidMap.get(lv.leaveTypeId) ?? true) paidLeaveDays += days;
      else unpaidLeaveDays += days;
    }

    return {
      employeeId: emp.id,
      hospitalStaffId: emp.hospitalStaffId,
      summary: {
        hospital_staff_id: emp.hospitalStaffId,
        employee_code: emp.employeeCode,
        attendance_period: period.code,
        period_from: period.dateFrom.toISOString().slice(0, 10),
        period_to: period.dateTo.toISOString().slice(0, 10),
        required_work_seconds: requiredSeconds,
        actual_work_seconds: actualWorkedSeconds,
        approved_work_seconds: approvedWorkSeconds,
        scheduled_duty_seconds: requiredSeconds,
        attendance_days: attendanceDays,
        absence_days: absenceDays,
        paid_leave_days: paidLeaveDays,
        unpaid_leave_days: unpaidLeaveDays,
        late_arrival_seconds: lateSeconds,
        number_of_late_shifts: lateShiftCount,
        early_departure_seconds: earlyDepartureSeconds,
        missing_seconds: missingSeconds,
        approved_overtime_seconds: approvedOvertimeSeconds,
        attendance_approval_status: "APPROVED",
        period_version: period.version,
      },
    };
  });

  const checksum = sha256Hex(JSON.stringify(summaryItems));

  const createdBatch = await prisma.$transaction(async (tx) => {
    const batch = await tx.payrollExportBatch.create({
      data: {
        organizationId: period.organizationId,
        periodId: period.id,
        periodVersion: period.version,
        idempotencyKey,
        status: "PREPARED",
        itemCount: summaryItems.length,
        contractVersion: "v1",
        checksum,
        createdBy: actor.userId,
      },
    });

    if (summaryItems.length > 0) {
      await tx.payrollExportItem.createMany({
        data: summaryItems.map((it) => ({
          batchId: batch.id,
          employeeId: it.employeeId,
          hospitalStaffId: it.hospitalStaffId,
          summary: it.summary as Prisma.InputJsonValue,
        })),
      });
    }

    const outbox = await tx.integrationOutbox.create({
      data: {
        topic: "PAYROLL_EXPORT",
        aggregateId: batch.id,
        idempotencyKey: `payroll:${idempotencyKey}`,
        payload: {
          export_batch_id: batch.id,
          idempotency_key: idempotencyKey,
          contract_version: "v1",
          attendance_period: period.code,
          period_version: period.version,
          checksum,
          summaries: summaryItems.map((s) => s.summary),
        } as Prisma.InputJsonValue,
        status: "PENDING",
      },
    });

    await tx.attendancePeriod.update({
      where: { id: period.id },
      data: { status: "EXPORTED", exportedAt: new Date() },
    });

    await enqueueInPrismaTx(tx, QUEUES.PROC_OUTBOX, { outboxId: outbox.id });
    return batch;
  });

  await recordAudit({
    organizationId: period.organizationId,
    actorId: actor.userId,
    action: "payroll.export_batch.prepare",
    entityType: "PayrollExportBatch",
    entityId: createdBatch.id,
    after: { idempotencyKey, itemCount: summaryItems.length, checksum },
  });

  return {
    batch: createdBatch,
    duplicatePrevented: false,
    itemCount: summaryItems.length,
  };
}

export async function dispatchPendingOutboxMessages(
  fetchImpl: typeof fetch = fetch,
): Promise<{ sent: number; deferred: number }> {
  const prisma = getPrisma();
  const env = getEnv();
  const now = new Date();

  const due = await prisma.integrationOutbox.findMany({
    where: {
      status: { in: ["PENDING", "FAILED"] },
      attempts: { lt: 8 },
      nextAttemptAt: { lte: now },
    },
    orderBy: { createdAt: "asc" },
    take: 20,
  });

  let sent = 0;
  let deferred = 0;

  for (const msg of due) {
    if (msg.topic === "PAYROLL_EXPORT") {
      if (!env.HOSPITAL_PAYROLL_API_URL) {
        // External HMS endpoint not yet configured: keep safely prepared without retry storm!
        deferred += 1;
        continue;
      }

      const rawBody = JSON.stringify(msg.payload);
      const tsSec = Math.floor(Date.now() / 1000);
      const sig = env.HOSPITAL_WEBHOOK_SECRET
        ? signPayload(env.HOSPITAL_WEBHOOK_SECRET, tsSec, rawBody)
        : "";

      try {
        const res = await fetchImpl(env.HOSPITAL_PAYROLL_API_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": msg.idempotencyKey,
            ...(env.HOSPITAL_PAYROLL_API_TOKEN
              ? { Authorization: `Bearer ${env.HOSPITAL_PAYROLL_API_TOKEN}` }
              : {}),
            ...(sig
              ? { "X-Timestamp": String(tsSec), "X-Signature": sig }
              : {}),
          },
          body: rawBody,
        });

        if (res.ok) {
          await prisma.$transaction([
            prisma.integrationOutbox.update({
              where: { id: msg.id },
              data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } },
            }),
            prisma.payrollExportBatch.updateMany({
              where: { id: msg.aggregateId },
              data: { status: "SENT", sentAt: new Date() },
            }),
          ]);
          sent += 1;
        } else {
          throw new Error(`Payroll API HTTP ${res.status}`);
        }
      } catch (err) {
        const nextAttempts = msg.attempts + 1;
        const backoffMs = Math.min(3600_000, 15_000 * 2 ** nextAttempts);
        await prisma.$transaction([
          prisma.integrationOutbox.update({
            where: { id: msg.id },
            data: {
              status: nextAttempts >= 8 ? "DEAD" : "FAILED",
              attempts: nextAttempts,
              nextAttemptAt: new Date(Date.now() + backoffMs),
              lastError: err instanceof Error ? err.message : String(err),
            },
          }),
          prisma.payrollExportBatch.updateMany({
            where: { id: msg.aggregateId },
            data: {
              status: "FAILED",
              attempts: nextAttempts,
              lastError: err instanceof Error ? err.message : String(err),
            },
          }),
        ]);
        deferred += 1;
      }
    }
  }

  return { sent, deferred };
}

export async function createOrRotateApiCredential(
  actor: AuthenticatedActor,
  params: {
    organizationId?: string;
    name: string;
    kind: "HOSPITAL_HR" | "PAYROLL" | "LOCAL_AGENT" | "GENERIC";
    scopes: string[];
    rotateCredentialId?: string;
  },
) {
  const prisma = getPrisma();
  const key = generateApiKey("wak");
  const hmacRaw = generateApiKey("wak_sig").rawKey;

  const created = await prisma.$transaction(async (tx) => {
    if (params.rotateCredentialId) {
      await tx.apiCredential.update({
        where: { id: params.rotateCredentialId },
        data: { status: "INACTIVE", revokedAt: new Date() },
      });
    }
    return tx.apiCredential.create({
      data: {
        organizationId: params.organizationId ?? null,
        name: params.name,
        kind: params.kind,
        keyPrefix: key.keyPrefix,
        keyHash: key.keyHash,
        secretEncrypted: encryptSecret(hmacRaw),
        scopes: params.scopes,
        rotatedFromId: params.rotateCredentialId ?? null,
        createdBy: actor.userId,
      },
    });
  });

  await recordAudit({
    organizationId: params.organizationId,
    actorId: actor.userId,
    action: params.rotateCredentialId ? "api_credential.rotate" : "api_credential.create",
    entityType: "ApiCredential",
    entityId: created.id,
    after: { keyPrefix: created.keyPrefix, kind: created.kind },
  });

  return {
    id: created.id,
    keyPrefix: created.keyPrefix,
    apiKeyOnce: key.rawKey,
    signingSecretOnce: hmacRaw,
  };
}
