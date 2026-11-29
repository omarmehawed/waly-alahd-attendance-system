import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { enqueueInPrismaTx, QUEUES } from "@/infrastructure/queue/boss";
import { getEnv } from "@/lib/env";
import { recordAudit } from "@/modules/audit/service";
import { HR_LOCKED_FIELDS } from "@/modules/employees/service";
import {
  decryptSecret,
  encryptSecret,
  sha256Hex,
  signPayload,
  verifySignedPayload,
} from "@/security/crypto";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";

// =============================================================================
// §02 & §24 Complete Hospital HR Integration Center & Signed Webhooks
// -----------------------------------------------------------------------------
//  - Never polls HMS continuously; never connects directly to HMS database.
//  - Supports server-side encrypted HMS API URL + API Key + HMAC Secret,
//    on-demand connection test, controlled initial full sync (external HMS API
//    or signed HMS export package), signed lifecycle webhooks (created, updated,
//    deactivated, reactivated, transferred), on-demand reconciliation, failed
//    webhook recovery, and identity mapping conflict resolution.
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

export function sanitizeHrData(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!FORBIDDEN_HR_KEYS.has(k.toLowerCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

async function resolveWebhookSecretForOrg(organizationId?: string): Promise<string> {
  if (organizationId) {
    const prisma = getPrisma();
    const conn = await prisma.hospitalHrConnection.findUnique({
      where: { organizationId },
      select: { webhookSecretEncrypted: true },
    });
    if (conn?.webhookSecretEncrypted) {
      return decryptSecret(conn.webhookSecretEncrypted);
    }
  }
  return getEnv().HOSPITAL_WEBHOOK_SECRET;
}

export async function receiveSignedHrWebhook(params: {
  timestampHeader: string | null;
  signatureHeader: string | null;
  rawBody: string;
  overrideSecretForTest?: string;
  processImmediately?: boolean;
}) {
  let parsedPreview: { organization_code?: string } = {};
  try {
    parsedPreview = JSON.parse(params.rawBody) as { organization_code?: string };
  } catch {
    throw new AppError("INVALID_JSON", "Invalid webhook JSON body", 400);
  }

  const prisma = getPrisma();
  let orgIdForSecret: string | undefined;
  if (!params.overrideSecretForTest && parsedPreview.organization_code) {
    const orgRow = await prisma.organization.findUnique({
      where: { code: parsedPreview.organization_code },
      select: { id: true },
    });
    orgIdForSecret = orgRow?.id;
  }

  const secret =
    params.overrideSecretForTest ??
    (await resolveWebhookSecretForOrg(orgIdForSecret));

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

export async function upsertHrMasterCatalogEntity(
  organizationId: string,
  kind: "BRANCH" | "DEPARTMENT" | "JOB_TITLE",
  rawData: Record<string, unknown>,
) {
  const prisma = getPrisma();
  const d = sanitizeHrData(rawData);

  if (kind === "BRANCH") {
    const extId = String(d.branch_id ?? d.id ?? "").trim();
    const code = String(d.code ?? `BR-${extId || Date.now()}`).trim().toUpperCase();
    return prisma.branch.upsert({
      where: { organizationId_code: { organizationId, code } },
      update: {
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
      },
      create: {
        organizationId,
        code,
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        externalId: extId || null,
      },
    });
  }

  if (kind === "DEPARTMENT") {
    const extId = String(d.department_id ?? d.id ?? "").trim();
    const code = String(d.code ?? `DEP-${extId || Date.now()}`).trim().toUpperCase();
    const branch = d.branch_id
      ? await prisma.branch.findFirst({
          where: { organizationId, externalId: String(d.branch_id) },
          select: { id: true },
        })
      : null;

    return prisma.department.upsert({
      where: { organizationId_code: { organizationId, code } },
      update: {
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        branchId: branch?.id ?? undefined,
        externalId: extId || null,
        hrOwned: true,
      },
      create: {
        organizationId,
        code,
        nameEn: String(d.name_en ?? d.name ?? code),
        nameAr: String(d.name_ar ?? d.name ?? code),
        branchId: branch?.id ?? null,
        externalId: extId || null,
        hrOwned: true,
      },
    });
  }

  const extId = String(d.hr_job_title_id ?? d.id ?? "").trim();
  const code = String(d.code ?? `JT-${extId || Date.now()}`).trim().toUpperCase();
  return prisma.jobTitle.upsert({
    where: { organizationId_code: { organizationId, code } },
    update: {
      nameEn: String(d.name_en ?? d.name ?? code),
      nameAr: String(d.name_ar ?? d.name ?? code),
      externalId: extId || null,
      hrOwned: true,
    },
    create: {
      organizationId,
      code,
      nameEn: String(d.name_en ?? d.name ?? code),
      nameAr: String(d.name_ar ?? d.name ?? code),
      externalId: extId || null,
      hrOwned: true,
    },
  });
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

  try {
    const d = payload.data;
    const incomingVer = BigInt(payload.event_version);

    if (payload.event_type.startsWith("branch.")) {
      await upsertHrMasterCatalogEntity(org.id, "BRANCH", d);
    } else if (payload.event_type.startsWith("department.")) {
      await upsertHrMasterCatalogEntity(org.id, "DEPARTMENT", d);
    } else if (payload.event_type.startsWith("job_title.")) {
      await upsertHrMasterCatalogEntity(org.id, "JOB_TITLE", d);
    } else {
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
      if (outcome === "CONFLICT") {
        await prisma.webhookInbox.update({
          where: { id: inbox.id },
          data: {
            status: "FAILED",
            attempts: { increment: 1 },
            error: "Employee code collision recorded in HR Sync Conflicts",
          },
        });
        return { status: "CONFLICT" };
      }
    }

    await prisma.webhookInbox.update({
      where: { id: inbox.id },
      data: {
        status: "PROCESSED",
        attempts: { increment: 1 },
        error: null,
        processedAt: new Date(),
      },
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
  } catch (err) {
    await prisma.webhookInbox.update({
      where: { id: inbox.id },
      data: {
        status: "FAILED",
        attempts: { increment: 1 },
        error: err instanceof Error ? err.message : String(err),
      },
    });
    throw err;
  }
}

function inferWorkModeFromHrPayload(
  d: Record<string, unknown>,
): "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN" {
  const rawMode = String(
    d.work_schedule_mode ?? d.schedule_type ?? d.shift_system ?? "",
  )
    .trim()
    .toUpperCase();
  if (rawMode.includes("OPEN")) return "OPEN";
  if (rawMode.includes("FLEX")) return "FLEXIBLE";
  return "SCHEDULED_ROSTER";
}

export async function upsertEmployeeFromHrContract(
  organizationId: string,
  rawPayload: Record<string, unknown>,
  eventVersion: bigint,
  eventType = "employee.updated",
  eventId?: string,
  syncRunId?: string,
): Promise<"CREATED" | "UPDATED" | "APPLIED" | "IGNORED_STALE" | "CONFLICT"> {
  const prisma = getPrisma();
  const d = sanitizeHrData(rawPayload);

  const hospitalStaffId = String(d.hospital_staff_id ?? d.id ?? "").trim();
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

  // Detect employee_code collision with an existing standalone/different employee!
  const codeCollision = await prisma.employee.findUnique({
    where: {
      organizationId_employeeCode: { organizationId, employeeCode },
    },
  });
  if (codeCollision && codeCollision.id !== existing?.id) {
    if (
      codeCollision.hospitalStaffId &&
      codeCollision.hospitalStaffId !== hospitalStaffId
    ) {
      await prisma.hrSyncConflict.create({
        data: {
          organizationId,
          syncRunId: syncRunId ?? null,
          hospitalStaffId,
          employeeCode,
          existingEmployeeId: codeCollision.id,
          incomingPayload: d as Prisma.InputJsonValue,
          conflictKind: "DUPLICATE_EXTERNAL_ID",
        },
      });
      return "CONFLICT";
    }
    if (!codeCollision.hospitalStaffId) {
      await prisma.hrSyncConflict.create({
        data: {
          organizationId,
          syncRunId: syncRunId ?? null,
          hospitalStaffId,
          employeeCode,
          existingEmployeeId: codeCollision.id,
          incomingPayload: d as Prisma.InputJsonValue,
          conflictKind: "CODE_COLLISION",
        },
      });
      return "CONFLICT";
    }
  }

  // Resolve optional branch/department/jobTitle by externalId or code if provided
  const [branch, dept, jobTitle] = await Promise.all([
    d.branch_id
      ? prisma.branch.findFirst({
          where: {
            organizationId,
            OR: [
              { externalId: String(d.branch_id) },
              { code: String(d.branch_id).toUpperCase() },
            ],
          },
        })
      : null,
    d.department_id
      ? prisma.department.findFirst({
          where: {
            organizationId,
            OR: [
              { externalId: String(d.department_id) },
              { code: String(d.department_id).toUpperCase() },
            ],
          },
        })
      : null,
    d.hr_job_title_id
      ? prisma.jobTitle.findFirst({
          where: {
            organizationId,
            OR: [
              { externalId: String(d.hr_job_title_id) },
              { code: String(d.hr_job_title_id).toUpperCase() },
            ],
          },
        })
      : null,
  ]);

  const statusStr = String(d.status ?? "active").toLowerCase();
  const isReactivated = eventType === "employee.reactivated";
  const isDeactivated =
    !isReactivated &&
    (eventType === "employee.deactivated" ||
      statusStr === "inactive" ||
      statusStr === "terminated" ||
      statusStr === "suspended");

  const empStatus = isDeactivated
    ? statusStr === "suspended"
      ? ("SUSPENDED" as const)
      : ("TERMINATED" as const)
    : d.employment_status === "ON_LEAVE"
      ? ("ON_LEAVE" as const)
      : ("ACTIVE" as const);

  const effectiveToday = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
  );

  await prisma.$transaction(async (tx) => {
    const nextBranchId = branch?.id ?? existing?.branchId ?? null;
    const nextDeptId = dept?.id ?? existing?.departmentId ?? null;
    const nextJobId = jobTitle?.id ?? existing?.jobTitleId ?? null;

    const orgAssignmentChanged =
      !existing ||
      existing.branchId !== nextBranchId ||
      existing.departmentId !== nextDeptId ||
      existing.jobTitleId !== nextJobId ||
      eventType === "employee.transferred";

    const inferredWorkMode = inferWorkModeFromHrPayload(d);
    const expectedMonthlyHours = Number(d.expected_hours_per_month ?? 0);
    const monthlyRequiredSeconds =
      expectedMonthlyHours > 0 ? Math.round(expectedMonthlyHours * 3600) : null;

    const emp = existing
      ? await tx.employee.update({
          where: { id: existing.id },
          data: {
            employeeCode,
            fullName,
            fullNameAr: d.full_name_ar
              ? String(d.full_name_ar)
              : existing.fullNameAr,
            branchId: nextBranchId,
            departmentId: nextDeptId,
            jobTitleId: nextJobId,
            staffType: d.staff_type ? String(d.staff_type) : existing.staffType,
            employmentStatus: empStatus,
            isActive: !isDeactivated,
            terminationDate: isDeactivated ? new Date() : null,
            origin: "HOSPITAL_HR",
            hrOwnedFields: [...HR_LOCKED_FIELDS],
            hrEventVersion: eventVersion,
            hrUpdatedAt: d.updated_at
              ? new Date(String(d.updated_at))
              : new Date(),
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
            branchId: nextBranchId,
            departmentId: nextDeptId,
            jobTitleId: nextJobId,
            staffType: d.staff_type ? String(d.staff_type) : null,
            hireDate: d.hire_date
              ? new Date(`${String(d.hire_date).slice(0, 10)}T00:00:00Z`)
              : null,
            employmentStatus: empStatus,
            isActive: !isDeactivated,
            workMode: inferredWorkMode,
            requiredMonthlySeconds: monthlyRequiredSeconds,
            scheduleEffectiveFrom: d.schedule_effective_from
              ? new Date(`${String(d.schedule_effective_from).slice(0, 10)}T00:00:00Z`)
              : effectiveToday,
            origin: "HOSPITAL_HR",
            hrOwnedFields: [...HR_LOCKED_FIELDS],
            hrEventVersion: eventVersion,
            hrUpdatedAt: d.updated_at
              ? new Date(String(d.updated_at))
              : new Date(),
            lastSyncedAt: new Date(),
          },
        });

    await tx.employeeExternalIdentity.upsert({
      where: {
        system_externalId: {
          system: "HOSPITAL_HR",
          externalId: hospitalStaffId,
        },
      },
      update: { employeeId: emp.id },
      create: {
        employeeId: emp.id,
        system: "HOSPITAL_HR",
        externalId: hospitalStaffId,
      },
    });

    if (!existing) {
      await tx.employeeWorkArrangement.create({
        data: {
          organizationId,
          employeeId: emp.id,
          workMode: inferredWorkMode,
          requiredMonthlySeconds: monthlyRequiredSeconds,
          effectiveFrom: emp.scheduleEffectiveFrom ?? effectiveToday,
          source: "HR_SYNC",
          reason: "Initial Hospital HR synchronization",
        },
      });
    }

    if (orgAssignmentChanged) {
      await tx.employeeOrgAssignment.updateMany({
        where: { employeeId: emp.id, effectiveTo: null },
        data: { effectiveTo: effectiveToday },
      });
      await tx.employeeOrgAssignment.create({
        data: {
          employeeId: emp.id,
          branchId: nextBranchId,
          departmentId: nextDeptId,
          jobTitleId: nextJobId,
          effectiveFrom: effectiveToday,
          source: eventId ? "HR_WEBHOOK" : "HR_SYNC",
        },
      });
    }

    if (
      !existing ||
      existing.isActive !== !isDeactivated ||
      existing.employmentStatus !== empStatus
    ) {
      await tx.employeeStatusHistory.create({
        data: {
          employeeId: emp.id,
          fromStatus: existing?.employmentStatus ?? null,
          toStatus: empStatus,
          isActive: !isDeactivated,
          effectiveAt: new Date(),
          source: eventId ? "HR_WEBHOOK" : "HR_SYNC",
          reason: eventType,
          hrEventId: eventId ?? null,
        },
      });
    }
  });

  return existing ? "UPDATED" : "CREATED";
}

export async function syncBulkHrEmployees(params: {
  organizationId: string;
  employees: Array<Record<string, unknown>>;
}) {
  let applied = 0;
  let created = 0;
  let updated = 0;
  let skippedStale = 0;
  let conflicts = 0;
  let failed = 0;

  for (const row of params.employees) {
    try {
      const ver = BigInt(Number(row.event_version ?? 1));
      const res = await upsertEmployeeFromHrContract(
        params.organizationId,
        row,
        ver,
        "employee.updated",
      );
      if (res === "CREATED") {
        applied += 1;
        created += 1;
      } else if (res === "UPDATED" || res === "APPLIED") {
        applied += 1;
        updated += 1;
      } else if (res === "CONFLICT") {
        conflicts += 1;
      } else {
        skippedStale += 1;
      }
    } catch {
      failed += 1;
    }
  }
  return {
    total: params.employees.length,
    applied,
    created,
    updated,
    skippedStale,
    conflicts,
    failed,
  };
}

// =============================================================================
// §02 Production Hospital HR Connection, Initial Sync, Reconciliation & Recovery
// =============================================================================

export const SaveHrConnectionSchema = z.object({
  organizationId: z.string().uuid(),
  apiBaseUrl: z.string().url().nullable().optional(),
  authHeaderName: z.string().min(2).max(80).default("Authorization"),
  apiKey: z.string().max(500).optional(), // omit or empty => keep existing encrypted secret
  webhookSecret: z.string().min(16).max(500).optional(),
  syncBranches: z.boolean().default(true),
  syncDepartments: z.boolean().default(true),
  syncJobTitles: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

export async function saveHospitalHrConnection(
  actor: AuthenticatedActor,
  input: z.infer<typeof SaveHrConnectionSchema>,
) {
  assertPermission(actor, "integrations:manage", {
    organizationId: input.organizationId,
  });
  const prisma = getPrisma();
  const existing = await prisma.hospitalHrConnection.findUnique({
    where: { organizationId: input.organizationId },
  });

  const apiKeyPatch =
    input.apiKey && input.apiKey.trim().length > 0
      ? {
          apiKeyEncrypted: encryptSecret(input.apiKey.trim()),
          apiKeyFingerprint: `sha256:${sha256Hex(input.apiKey.trim()).slice(0, 12)}`,
        }
      : {};

  const webhookSecretPatch =
    input.webhookSecret && input.webhookSecret.trim().length >= 16
      ? {
          webhookSecretEncrypted: encryptSecret(input.webhookSecret.trim()),
          webhookSecretFingerprint: `sha256:${sha256Hex(input.webhookSecret.trim()).slice(0, 12)}`,
        }
      : {};

  const saved = existing
    ? await prisma.hospitalHrConnection.update({
        where: { organizationId: input.organizationId },
        data: {
          apiBaseUrl: input.apiBaseUrl ?? existing.apiBaseUrl,
          authHeaderName: input.authHeaderName,
          syncBranches: input.syncBranches,
          syncDepartments: input.syncDepartments,
          syncJobTitles: input.syncJobTitles,
          enabled: input.enabled,
          updatedBy: actor.userId,
          ...apiKeyPatch,
          ...webhookSecretPatch,
        },
      })
    : await prisma.hospitalHrConnection.create({
        data: {
          organizationId: input.organizationId,
          apiBaseUrl: input.apiBaseUrl ?? null,
          authHeaderName: input.authHeaderName,
          syncBranches: input.syncBranches,
          syncDepartments: input.syncDepartments,
          syncJobTitles: input.syncJobTitles,
          enabled: input.enabled,
          updatedBy: actor.userId,
          ...apiKeyPatch,
          ...webhookSecretPatch,
        },
      });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "hr_connection.save",
    entityType: "HospitalHrConnection",
    entityId: saved.id,
    after: {
      apiBaseUrl: saved.apiBaseUrl,
      enabled: saved.enabled,
      hasApiKey: Boolean(saved.apiKeyEncrypted),
      hasWebhookSecret: Boolean(saved.webhookSecretEncrypted),
    },
  });

  return {
    id: saved.id,
    organizationId: saved.organizationId,
    apiBaseUrl: saved.apiBaseUrl,
    authHeaderName: saved.authHeaderName,
    apiKeyFingerprint: saved.apiKeyFingerprint,
    webhookSecretFingerprint: saved.webhookSecretFingerprint,
    syncBranches: saved.syncBranches,
    syncDepartments: saved.syncDepartments,
    syncJobTitles: saved.syncJobTitles,
    enabled: saved.enabled,
    lastTestedAt: saved.lastTestedAt,
    lastTestStatus: saved.lastTestStatus,
    lastTestMessage: saved.lastTestMessage,
    lastSyncAt: saved.lastSyncAt,
    lastSyncSummary: saved.lastSyncSummary,
  };
}

export async function testHospitalHrConnection(
  actor: AuthenticatedActor,
  organizationId: string,
) {
  assertPermission(actor, "integrations:manage", { organizationId });
  const prisma = getPrisma();
  const conn = await prisma.hospitalHrConnection.findUnique({
    where: { organizationId },
  });

  if (!conn?.apiBaseUrl) {
    return {
      ok: false,
      status: "NOT_CONFIGURED",
      message: "External Hospital HR API URL has not been configured yet.",
    };
  }

  const baseUrl = conn.apiBaseUrl.replace(/\/+$/, "");
  const healthUrl = `${baseUrl}/api/attendance-bridge/v1/health`;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (conn.apiKeyEncrypted) {
    const rawKey = decryptSecret(conn.apiKeyEncrypted);
    headers[conn.authHeaderName || "Authorization"] =
      conn.authHeaderName.toLowerCase() === "authorization" &&
      !rawKey.toLowerCase().startsWith("bearer ")
        ? `Bearer ${rawKey}`
        : rawKey;
  }
  if (conn.webhookSecretEncrypted) {
    const secret = decryptSecret(conn.webhookSecretEncrypted);
    const ts = Math.floor(Date.now() / 1000);
    headers["X-Timestamp"] = String(ts);
    headers["X-Signature"] = signPayload(secret, ts, "");
  }

  let testStatus = "UNREACHABLE";
  let testMessage = "";
  let ok = false;

  try {
    const resp = await fetch(healthUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (resp.ok) {
      ok = true;
      testStatus = "CONNECTED";
      testMessage = `Connected successfully (HTTP ${resp.status})`;
    } else if (resp.status === 401 || resp.status === 403) {
      testStatus = "AUTH_FAILED";
      testMessage = `Authentication rejected by Hospital HR endpoint (HTTP ${resp.status})`;
    } else {
      testStatus = "ERROR";
      testMessage = `Hospital HR endpoint returned HTTP ${resp.status}`;
    }
  } catch (err) {
    testStatus = "UNREACHABLE";
    testMessage =
      err instanceof Error ? err.message : "Network connection failed";
  }

  await prisma.hospitalHrConnection.update({
    where: { organizationId },
    data: {
      lastTestedAt: new Date(),
      lastTestStatus: testStatus,
      lastTestMessage: testMessage,
    },
  });

  await recordAudit({
    organizationId,
    actorId: actor.userId,
    action: "hr_connection.test",
    entityType: "HospitalHrConnection",
    entityId: conn.id,
    after: { testStatus, testMessage },
  });

  return { ok, status: testStatus, message: testMessage };
}

export const InitialHrSyncSchema = z.object({
  organizationId: z.string().uuid(),
  mode: z.enum(["EXTERNAL_API", "SIGNED_EXPORT_PACKAGE"]),
  exportPackageJson: z.string().optional(),
  signatureHeader: z.string().optional(),
  timestampHeader: z.string().optional(),
});

interface HmsExportBundle {
  contract_version?: string;
  organization_code?: string;
  exported_at?: string;
  branches?: Array<Record<string, unknown>>;
  departments?: Array<Record<string, unknown>>;
  job_titles?: Array<Record<string, unknown>>;
  employees?: Array<Record<string, unknown>>;
}

async function fetchHmsJson<T>(
  url: string,
  headers: Record<string, string>,
): Promise<T> {
  const resp = await fetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new AppError(
      "HMS_API_ERROR",
      `Hospital HR API request failed (${resp.status}) at ${url}`,
      502,
    );
  }
  return (await resp.json()) as T;
}

export async function executeInitialOrControlledHrSync(
  actor: AuthenticatedActor,
  input: z.infer<typeof InitialHrSyncSchema>,
) {
  assertPermission(actor, "integrations:manage", {
    organizationId: input.organizationId,
  });
  const prisma = getPrisma();
  const conn = await prisma.hospitalHrConnection.findUnique({
    where: { organizationId: input.organizationId },
  });

  let bundle: HmsExportBundle = {};

  if (input.mode === "SIGNED_EXPORT_PACKAGE") {
    if (!input.exportPackageJson?.trim()) {
      throw new AppError(
        "PACKAGE_REQUIRED",
        "Export package JSON content is required for package synchronization",
        422,
      );
    }
    if (input.signatureHeader && input.timestampHeader) {
      const secret = await resolveWebhookSecretForOrg(input.organizationId);
      const sig = verifySignedPayload({
        secret,
        timestampHeader: input.timestampHeader,
        signatureHeader: input.signatureHeader,
        rawBody: input.exportPackageJson,
      });
      if (!sig.valid) {
        throw new AppError(
          "EXPORT_SIGNATURE_INVALID",
          `Export package signature rejected: ${sig.reason}`,
          401,
        );
      }
    }
    bundle = JSON.parse(input.exportPackageJson) as HmsExportBundle;
  } else {
    if (!conn?.apiBaseUrl) {
      throw new AppError(
        "HMS_NOT_CONFIGURED",
        "Configure the external Hospital HR API URL before running live API synchronization",
        409,
      );
    }
    const baseUrl = conn.apiBaseUrl.replace(/\/+$/, "");
    const headers: Record<string, string> = { Accept: "application/json" };
    if (conn.apiKeyEncrypted) {
      const rawKey = decryptSecret(conn.apiKeyEncrypted);
      headers[conn.authHeaderName || "Authorization"] =
        conn.authHeaderName.toLowerCase() === "authorization" &&
        !rawKey.toLowerCase().startsWith("bearer ")
          ? `Bearer ${rawKey}`
          : rawKey;
    }

    const [brRes, depRes, jtRes] = await Promise.all([
      conn.syncBranches
        ? fetchHmsJson<{ data?: Array<Record<string, unknown>> }>(
            `${baseUrl}/api/attendance-bridge/v1/branches`,
            headers,
          ).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
      conn.syncDepartments
        ? fetchHmsJson<{ data?: Array<Record<string, unknown>> }>(
            `${baseUrl}/api/attendance-bridge/v1/departments`,
            headers,
          )
        : Promise.resolve({ data: [] }),
      conn.syncJobTitles
        ? fetchHmsJson<{ data?: Array<Record<string, unknown>> }>(
            `${baseUrl}/api/attendance-bridge/v1/job-titles`,
            headers,
          )
        : Promise.resolve({ data: [] }),
    ]);

    const employees: Array<Record<string, unknown>> = [];
    let cursor: string | null = null;
    let pageGuard = 0;
    while (pageGuard < 100) {
      pageGuard += 1;
      const qs: string = cursor
        ? `?cursor=${encodeURIComponent(cursor)}&limit=500`
        : "?limit=500";
      const page: {
        data?: Array<Record<string, unknown>>;
        next_cursor?: string | null;
      } = await fetchHmsJson<{
        data?: Array<Record<string, unknown>>;
        next_cursor?: string | null;
      }>(`${baseUrl}/api/attendance-bridge/v1/employees${qs}`, headers);
      employees.push(...(page.data ?? []));
      if (!page.next_cursor) break;
      cursor = page.next_cursor;
    }

    bundle = {
      branches: brRes.data ?? [],
      departments: depRes.data ?? [],
      job_titles: jtRes.data ?? [],
      employees,
    };
  }

  let branchesSynced = 0;
  let departmentsSynced = 0;
  let jobTitlesSynced = 0;

  for (const br of bundle.branches ?? []) {
    await upsertHrMasterCatalogEntity(input.organizationId, "BRANCH", br);
    branchesSynced += 1;
  }
  for (const dep of bundle.departments ?? []) {
    await upsertHrMasterCatalogEntity(input.organizationId, "DEPARTMENT", dep);
    departmentsSynced += 1;
  }
  for (const jt of bundle.job_titles ?? []) {
    await upsertHrMasterCatalogEntity(input.organizationId, "JOB_TITLE", jt);
    jobTitlesSynced += 1;
  }

  const empStats = await syncBulkHrEmployees({
    organizationId: input.organizationId,
    employees: bundle.employees ?? [],
  });

  const recon = await prisma.reconciliationRun.create({
    data: {
      kind: "HR_EMPLOYEES",
      status: empStats.failed > 0 ? "PARTIAL" : "SUCCEEDED",
      requestedBy: actor.userId,
      completedAt: new Date(),
      summary: {
        mode: input.mode,
        branchesSynced,
        departmentsSynced,
        jobTitlesSynced,
        ...empStats,
      } as Prisma.InputJsonValue,
    },
  });

  const summaryPayload = {
    reconciliationRunId: recon.id,
    mode: input.mode,
    syncedAt: new Date().toISOString(),
    branchesSynced,
    departmentsSynced,
    jobTitlesSynced,
    ...empStats,
  };

  await prisma.hospitalHrConnection.upsert({
    where: { organizationId: input.organizationId },
    update: {
      lastSyncAt: new Date(),
      lastSyncSummary: summaryPayload as Prisma.InputJsonValue,
      updatedBy: actor.userId,
    },
    create: {
      organizationId: input.organizationId,
      enabled: true,
      lastSyncAt: new Date(),
      lastSyncSummary: summaryPayload as Prisma.InputJsonValue,
      updatedBy: actor.userId,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "hr_sync.initial_or_batch",
    entityType: "ReconciliationRun",
    entityId: recon.id,
    after: summaryPayload,
  });

  return summaryPayload;
}

export async function reconcileHrDirectoryOnDemand(
  actor: AuthenticatedActor,
  organizationId: string,
) {
  assertPermission(actor, "integrations:manage", { organizationId });
  const prisma = getPrisma();

  const [
    hrActive,
    hrInactive,
    standaloneUnlinked,
    openConflicts,
    failedWebhooks,
  ] = await Promise.all([
    prisma.employee.count({
      where: { organizationId, origin: "HOSPITAL_HR", isActive: true },
    }),
    prisma.employee.count({
      where: { organizationId, origin: "HOSPITAL_HR", isActive: false },
    }),
    prisma.employee.count({
      where: { organizationId, hospitalStaffId: null },
    }),
    prisma.hrSyncConflict.count({
      where: { organizationId, status: "OPEN" },
    }),
    prisma.webhookInbox.count({
      where: { provider: "HOSPITAL_HR", status: "FAILED" },
    }),
  ]);

  const summary = {
    importedEmployees: hrActive + hrInactive,
    activeHrEmployees: hrActive,
    inactiveEmployees: hrInactive,
    missingExternalLinkEmployees: standaloneUnlinked,
    conflictingIdentities: openConflicts,
    failedWebhookRecords: failedWebhooks,
    checkedAt: new Date().toISOString(),
  };

  const run = await prisma.reconciliationRun.create({
    data: {
      kind: "HR_EMPLOYEES",
      status: openConflicts > 0 || failedWebhooks > 0 ? "PARTIAL" : "SUCCEEDED",
      requestedBy: actor.userId,
      completedAt: new Date(),
      summary: summary as Prisma.InputJsonValue,
    },
  });

  await recordAudit({
    organizationId,
    actorId: actor.userId,
    action: "hr_sync.reconcile",
    entityType: "ReconciliationRun",
    entityId: run.id,
    after: summary,
  });

  return { runId: run.id, ...summary };
}

export async function retryFailedHrWebhook(
  actor: AuthenticatedActor,
  inboxId: string,
) {
  assertPermission(actor, "integrations:manage");
  const prisma = getPrisma();
  const inbox = await prisma.webhookInbox.findUnique({ where: { id: inboxId } });
  if (!inbox) throw new AppError("NOT_FOUND", "Webhook event not found", 404);

  await prisma.webhookInbox.update({
    where: { id: inbox.id },
    data: { status: "RECEIVED", error: null },
  });

  return applyHrWebhookEvent(inbox.id);
}

export const ResolveHrConflictSchema = z.object({
  conflictId: z.string().uuid(),
  resolution: z.enum(["LINK_EXISTING", "IGNORE"]),
  note: z.string().max(400).optional(),
});

export async function resolveHrSyncConflict(
  actor: AuthenticatedActor,
  input: z.infer<typeof ResolveHrConflictSchema>,
) {
  const prisma = getPrisma();
  const conflict = await prisma.hrSyncConflict.findUnique({
    where: { id: input.conflictId },
  });
  if (!conflict) throw new AppError("NOT_FOUND", "Conflict not found", 404);

  assertPermission(actor, "integrations:manage", {
    organizationId: conflict.organizationId,
  });

  if (input.resolution === "LINK_EXISTING" && conflict.existingEmployeeId) {
    await prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: conflict.existingEmployeeId! },
        data: {
          hospitalStaffId: conflict.hospitalStaffId,
          origin: "HOSPITAL_HR",
          hrOwnedFields: [...HR_LOCKED_FIELDS],
          lastSyncedAt: new Date(),
        },
      });
      await tx.employeeExternalIdentity.upsert({
        where: {
          system_externalId: {
            system: "HOSPITAL_HR",
            externalId: conflict.hospitalStaffId,
          },
        },
        update: { employeeId: conflict.existingEmployeeId! },
        create: {
          employeeId: conflict.existingEmployeeId!,
          system: "HOSPITAL_HR",
          externalId: conflict.hospitalStaffId,
        },
      });
      await tx.hrSyncConflict.update({
        where: { id: conflict.id },
        data: {
          status: "LINKED",
          resolutionNote: input.note ?? "Linked standalone employee to HMS identity",
          resolvedBy: actor.userId,
          resolvedAt: new Date(),
        },
      });
    });

    // Now apply full HR payload fields onto the newly linked employee
    const payload = conflict.incomingPayload as Record<string, unknown>;
    await upsertEmployeeFromHrContract(
      conflict.organizationId,
      payload,
      BigInt(Number(payload.event_version ?? 1)),
      "employee.updated",
    );
  } else {
    await prisma.hrSyncConflict.update({
      where: { id: conflict.id },
      data: {
        status: "IGNORED",
        resolutionNote: input.note ?? "Ignored by administrator",
        resolvedBy: actor.userId,
        resolvedAt: new Date(),
      },
    });
  }

  await recordAudit({
    organizationId: conflict.organizationId,
    actorId: actor.userId,
    action: "hr_sync.resolve_conflict",
    entityType: "HrSyncConflict",
    entityId: conflict.id,
    after: { resolution: input.resolution },
  });

  return { resolved: true, resolution: input.resolution };
}

export async function getHospitalHrIntegrationOverview(organizationId: string) {
  const prisma = getPrisma();
  const [
    conn,
    hrImportedCount,
    hrUpdatedCount,
    hrInactiveCount,
    missingHmsIdCount,
    conflicts,
    failedWebhookCount,
    reconciliationRuns,
  ] = await Promise.all([
    prisma.hospitalHrConnection.findUnique({ where: { organizationId } }),
    prisma.employee.count({ where: { organizationId, origin: "HOSPITAL_HR" } }),
    prisma.employee.count({
      where: { organizationId, origin: "HOSPITAL_HR", version: { gt: 1 } },
    }),
    prisma.employee.count({
      where: { organizationId, origin: "HOSPITAL_HR", isActive: false },
    }),
    prisma.employee.count({
      where: { organizationId, hospitalStaffId: null },
    }),
    prisma.hrSyncConflict.findMany({
      where: { organizationId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.webhookInbox.count({
      where: { provider: "HOSPITAL_HR", status: "FAILED" },
    }),
    prisma.reconciliationRun.findMany({
      where: { kind: "HR_EMPLOYEES" },
      orderBy: { startedAt: "desc" },
      take: 20,
    }),
  ]);

  return {
    connection: conn
      ? {
          id: conn.id,
          apiBaseUrl: conn.apiBaseUrl,
          authHeaderName: conn.authHeaderName,
          hasApiKey: Boolean(conn.apiKeyEncrypted),
          apiKeyFingerprint: conn.apiKeyFingerprint,
          hasWebhookSecret: Boolean(conn.webhookSecretEncrypted),
          webhookSecretFingerprint: conn.webhookSecretFingerprint,
          syncBranches: conn.syncBranches,
          syncDepartments: conn.syncDepartments,
          syncJobTitles: conn.syncJobTitles,
          enabled: conn.enabled,
          lastTestedAt: conn.lastTestedAt,
          lastTestStatus: conn.lastTestStatus,
          lastTestMessage: conn.lastTestMessage,
          lastSyncAt: conn.lastSyncAt,
          lastSyncSummary: conn.lastSyncSummary,
        }
      : null,
    stats: {
      lastSuccessfulSyncAt: conn?.lastSyncAt ?? null,
      importedEmployees: hrImportedCount,
      updatedEmployees: hrUpdatedCount,
      inactiveEmployees: hrInactiveCount,
      missingEmployees: missingHmsIdCount,
      conflictingIdentities: conflicts.filter((c) => c.status === "OPEN").length,
      failedRecords: failedWebhookCount,
    },
    conflicts,
    reconciliationRuns,
  };
}
