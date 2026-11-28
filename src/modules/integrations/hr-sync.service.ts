import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import { getEnv } from "@/lib/env";
import { recordAudit } from "@/modules/audit/service";
import { HR_LOCKED_FIELDS } from "@/modules/employees/service";
import { verifySignedPayload } from "@/security/crypto";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §24 & §02 Q1 Independent Hospital HR Synchronization & Signed Webhooks
// -----------------------------------------------------------------------------
//  - Never polls HMS continuously; never connects to HMS database.
//  - Enforces HMAC-SHA256 + timestamp replay protection + unique eventId
//    idempotency + monotonic `event_version` ordering (out-of-order safe!).
//  - Strips forbidden PII/financial fields (national ID, salary, patient data).
// =============================================================================

export const HrEventTypeSchema = z.enum([
  "employee.created",
  "employee.updated",
  "employee.deactivated",
  "employee.reactivated",
  "employee.transferred",
  "department.created",
  "department.updated",
  "branch.created",
  "branch.updated",
  "job_title.created",
  "job_title.updated",
]);

export const HrWebhookEnvelopeSchema = z.object({
  event_id: z.string().min(4).max(120),
  event_type: HrEventTypeSchema,
  event_version: z.number().int().min(1),
  occurred_at: z.string(),
  organization_code: z.string().optional(),
  data: z.record(z.string(), z.unknown()),
});

const FORBIDDEN_HR_KEYS = new Set([
  "national_id",
  "ssn",
  "salary",
  "basic_salary",
  "net_salary",
  "patient_id",
  "medical_record",
  "fingerprint_template",
]);

function sanitizeHrData(raw: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!FORBIDDEN_HR_KEYS.has(k.toLowerCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

export async function receiveSignedHrWebhook(params: {
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  overrideSecretForTest?: string;
  processImmediately?: boolean;
}) {
  const secret =
    params.overrideSecretForTest ?? getEnv().HOSPITAL_WEBHOOK_SECRET;
  const sig = verifySignedPayload({
    secret,
    timestampHeader: params.timestampHeader,
    signatureHeader: params.signatureHeader,
    rawBody: params.rawBody,
  });

  if (!sig.valid) {
    throw new AppError(
      "WEBHOOK_SIGNATURE_INVALID",
      `Webhook signature rejected: ${sig.reason}`,
      401,
    );
  }

  const envelope = HrWebhookEnvelopeSchema.parse(JSON.parse(params.rawBody));
  const sanitizedData = sanitizeHrData(envelope.data);
  const prisma = getPrisma();

  // Idempotent duplicate delivery check (§33.52)
  const existing = await prisma.webhookInbox.findUnique({
    where: {
      provider_eventId: {
        provider: "HOSPITAL_HR",
        eventId: envelope.event_id,
      },
    },
  });
  if (existing) {
    return {
      inboxId: existing.id,
      duplicateDelivery: true,
      status: existing.status,
    };
  }

  const inbox = await prisma.$transaction(async (tx) => {
    const row = await tx.webhookInbox.create({
      data: {
        provider: "HOSPITAL_HR",
        eventId: envelope.event_id,
        eventType: envelope.event_type,
        eventVersion: BigInt(envelope.event_version),
        signatureValid: true,
        payload: {
          ...envelope,
          data: sanitizedData,
        } as unknown as Prisma.InputJsonValue,
        status: "RECEIVED",
      },
    });
    if (!params.processImmediately) {
      await enqueueInPrismaTx(tx, QUEUES.PROC_WEBHOOK_HR, { inboxId: row.id });
    }
    return row;
  });

  if (params.processImmediately) {
    const applied = await applyHrWebhookEvent(inbox.id);
    return { inboxId: inbox.id, duplicateDelivery: false, ...applied };
  }

  return { inboxId: inbox.id, duplicateDelivery: false, status: "RECEIVED" };
}

export async function applyHrWebhookEvent(
  inboxId: string,
): Promise<{ status: string }> {
  const prisma = getPrisma();
  const inbox = await prisma.webhookInbox.findUnique({ where: { id: inboxId } });
  if (!inbox || inbox.status === "PROCESSED" || inbox.status === "IGNORED_STALE") {
    return { status: inbox?.status ?? "MISSING" };
  }

  const payload = inbox.payload as {
    event_id: string;
    event_type: z.infer<typeof HrEventTypeSchema>;
    event_version: number;
    organization_code?: string;
    data: Record<string, unknown>;
  };

  const org = payload.organization_code
    ? await prisma.organization.findUnique({
        where: { code: payload.organization_code },
      })
    : await prisma.organization.findFirst({ orderBy: { createdAt: "asc" } });

  if (!org) {
    throw new AppError("ORG_NOT_FOUND", "Target organization not found", 404);
  }

  const d = payload.data;
  const incomingVer = BigInt(payload.event_version);

  if (payload.event_type.startsWith("branch.")) {
    const extId = String(d.branch_id ?? d.id ?? "");
    const code = String(d.code ?? `BR-${extId}`).toUpperCase();
    await prisma.branch.upsert({
      where: { organizationId_code: { organizationId: org.id, code } },
      update: {
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
      },
      create: {
        organizationId: org.id,
        code,
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
      },
    });
  } else if (payload.event_type.startsWith("department.")) {
    const extId = String(d.department_id ?? d.id ?? "");
    const code = String(d.code ?? `DEP-${extId}`).toUpperCase();
    await prisma.department.upsert({
      where: { organizationId_code: { organizationId: org.id, code } },
      update: {
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
        hrOwned: true,
      },
      create: {
        organizationId: org.id,
        code,
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
        hrOwned: true,
      },
    });
  } else if (payload.event_type.startsWith("job_title.")) {
    const extId = String(d.hr_job_title_id ?? d.id ?? "");
    const code = String(d.code ?? `JT-${extId}`).toUpperCase();
    await prisma.jobTitle.upsert({
      where: { organizationId_code: { organizationId: org.id, code } },
      update: {
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
        hrOwned: true,
      },
      create: {
        organizationId: org.id,
        code,
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
        hrOwned: true,
      },
    });
  } else {
    // Employee lifecycle event — apply explicit field mapping + version ordering!
    const outcome = await upsertEmployeeFromHrContract(
      org.id,
      d,
      incomingVer,
      payload.event_type,
      payload.event_id,
    );
    if (outcome === "IGNORED_STALE") {
      await prisma.webhookInbox.update({
        where: { id: inbox.id },
        data: { status: "IGNORED_STALE", processedAt: new Date() },
      });
      return { status: "IGNORED_STALE" };
    }
  }

  await prisma.webhookInbox.update({
    where: { id: inbox.id },
    data: { status: "PROCESSED", processedAt: new Date() },
  });

  await recordAudit({
    organizationId: org.id,
    actorType: "INTEGRATION",
    action: `hr_webhook.${payload.event_type}`,
    entityType: "WebhookInbox",
    entityId: inbox.id,
    after: { eventId: payload.event_id, eventVersion: payload.event_version },
  });

  return { status: "PROCESSED" };
}

export async function upsertEmployeeFromHrContract(
  organizationId: string,
  rawPayload: Record<string, unknown>,
  eventVersion: bigint,
  eventType = "employee.updated",
  eventId?: string,
): Promise<"APPLIED" | "IGNORED_STALE"> {
  const prisma = getPrisma();
  const d = sanitizeHrData(rawPayload);

  const hospitalStaffId = String(d.hospital_staff_id ?? "").trim();
  const employeeCode = String(d.employee_code ?? "").trim();
  const fullName = String(d.full_name ?? "").trim();
  if (!hospitalStaffId || !employeeCode || !fullName) {
    throw new AppError(
      "HR_CONTRACT_INVALID",
      "Missing required hospital_staff_id, employee_code, or full_name",
      422,
    );
  }

  const existing = await prisma.employee.findUnique({
    where: {
      organizationId_hospitalStaffId: { organizationId, hospitalStaffId },
    },
  });

  // §33.53 Out-of-order HR updates: reject stale event_version!
  if (
    existing?.hrEventVersion !== null &&
    existing?.hrEventVersion !== undefined &&
    eventVersion <= existing.hrEventVersion
  ) {
    return "IGNORED_STALE";
  }

  // Resolve optional branch/department/jobTitle by externalId if provided
  const [branch, dept, jobTitle] = await Promise.all([
    d.branch_id
      ? prisma.branch.findFirst({
          where: { organizationId, externalId: String(d.branch_id) },
        })
      : null,
    d.department_id
      ? prisma.department.findFirst({
          where: { organizationId, externalId: String(d.department_id) },
        })
      : null,
    d.hr_job_title_id
      ? prisma.jobTitle.findFirst({
          where: { organizationId, externalId: String(d.hr_job_title_id) },
        })
      : null,
  ]);

  const statusStr = String(d.status ?? "active").toLowerCase();
  const isDeactivated =
    eventType === "employee.deactivated" ||
    statusStr === "inactive" ||
    statusStr === "terminated";

  const empStatus = isDeactivated
    ? ("TERMINATED" as const)
    : d.employment_status === "ON_LEAVE"
      ? ("ON_LEAVE" as const)
      : ("ACTIVE" as const);

  await prisma.$transaction(async (tx) => {
    const emp = existing
      ? await tx.employee.update({
          where: { id: existing.id },
          data: {
            employeeCode,
            fullName,
            fullNameAr: d.full_name_ar ? String(d.full_name_ar) : existing.fullNameAr,
            branchId: branch?.id ?? existing.branchId,
            departmentId: dept?.id ?? existing.departmentId,
            jobTitleId: jobTitle?.id ?? existing.jobTitleId,
            staffType: d.staff_type ? String(d.staff_type) : existing.staffType,
            employmentStatus: empStatus,
            isActive: !isDeactivated,
            terminationDate: isDeactivated ? new Date() : null,
            origin: "HOSPITAL_HR",
            hrOwnedFields: [...HR_LOCKED_FIELDS],
            hrEventVersion: eventVersion,
            hrUpdatedAt: d.updated_at ? new Date(String(d.updated_at)) : new Date(),
            lastSyncedAt: new Date(),
            version: { increment: 1 },
          },
        })
      : await tx.employee.create({
          data: {
            organizationId,
            hospitalStaffId,
            employeeCode,
            fullName,
            fullNameAr: d.full_name_ar ? String(d.full_name_ar) : null,
            branchId: branch?.id ?? null,
            departmentId: dept?.id ?? null,
            jobTitleId: jobTitle?.id ?? null,
            staffType: d.staff_type ? String(d.staff_type) : null,
            hireDate: d.hire_date ? new Date(`${String(d.hire_date)}T00:00:00Z`) : null,
            employmentStatus: empStatus,
            isActive: !isDeactivated,
            origin: "HOSPITAL_HR",
            hrOwnedFields: [...HR_LOCKED_FIELDS],
            hrEventVersion: eventVersion,
            hrUpdatedAt: d.updated_at ? new Date(String(d.updated_at)) : new Date(),
            lastSyncedAt: new Date(),
          },
        });

    await tx.employeeExternalIdentity.upsert({
      where: {
        system_externalId: { system: "HOSPITAL_HR", externalId: hospitalStaffId },
      },
      update: { employeeId: emp.id },
      create: {
        employeeId: emp.id,
        system: "HOSPITAL_HR",
        externalId: hospitalStaffId,
      },
    });

    if (!existing || existing.isActive !== !isDeactivated) {
      await tx.employeeStatusHistory.create({
        data: {
          employeeId: emp.id,
          fromStatus: existing?.employmentStatus ?? null,
          toStatus: empStatus,
          isActive: !isDeactivated,
          effectiveAt: new Date(),
          source: "HR_WEBHOOK",
          hrEventId: eventId ?? null,
        },
      });
    }
  });

  return "APPLIED";
}

export async function syncBulkHrEmployees(params: {
  organizationId: string;
  employees: Array<Record<string, unknown>>;
}) {
  let applied = 0;
  let skippedStale = 0;
  for (const row of params.employees) {
    const ver = BigInt(Number(row.event_version ?? 1));
    const res = await upsertEmployeeFromHrContract(
      params.organizationId,
      row,
      ver,
      "employee.updated",
    );
    if (res === "APPLIED") applied += 1;
    else skippedStale += 1;
  }
  return { total: params.employees.length, applied, skippedStale };
}
