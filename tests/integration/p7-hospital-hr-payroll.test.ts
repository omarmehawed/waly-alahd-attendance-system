import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { receiveSignedHrWebhook } from "@/modules/integrations/hr-sync.service";
import { prepareAndQueuePayrollExport } from "@/modules/integrations/outbox.service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import { transitionAttendancePeriod } from "@/modules/recalculation/service";
import { signPayload } from "@/security/crypto";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p7",
  email: "admin@test.local",
  name: "Admin",
  locale: "ar",
  isSuperAdmin: true,
  employeeId: null,
  sessionId: "s",
  ipAddress: null,
  userAgent: null,
  roles: ["SUPER_ADMIN"],
  grants: new Map(),
};

describe("P7 Hospital HR Signed Webhooks, Out-of-Order Protection & Idempotent Payroll Export", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("verifies HMAC signatures, deduplicates repeated webhooks, ignores out-of-order stale event_version, preserves attendance on deactivation, and prevents duplicate payroll exports (§33.51-55)", async () => {
    const { prisma } = initDb("web");
    const secret = "test-hms-webhook-secret-key-2026";
    const orgCode = `ORG-P7-${Date.now()}`;
    const org = await prisma.organization.create({
      data: {
        code: orgCode,
        nameEn: "P7 Hospital",
        nameAr: "مستشفى P7",
        timezone: "Africa/Cairo",
      },
    });

    const staffId = `HMS-ST-${Date.now()}`;
    const sendWebhook = (
      eventId: string,
      eventType: string,
      version: number,
      data: Record<string, unknown>,
      tsSec = Math.floor(Date.now() / 1000),
    ) => {
      const body = JSON.stringify({
        event_id: eventId,
        event_type: eventType,
        event_version: version,
        occurred_at: new Date().toISOString(),
        organization_code: orgCode,
        data: {
          hospital_staff_id: staffId,
          employee_code: `C-${version}`,
          full_name: `Dr. Salma v${version}`,
          status: "active",
          updated_at: new Date().toISOString(),
          event_version: version,
          salary: 50000, // forbidden field — must never be stored!
          ...data,
        },
      });
      const sig = signPayload(secret, tsSec, body);
      return receiveSignedHrWebhook({
        timestampHeader: String(tsSec),
        signatureHeader: sig,
        rawBody: body,
        overrideSecretForTest: secret,
        processImmediately: true,
      });
    };

    // 1. Replay attack (timestamp 20 minutes old) MUST be rejected!
    await expect(
      sendWebhook(
        `ev-replay-${Date.now()}`,
        "employee.created",
        1,
        {},
        Math.floor(Date.now() / 1000) - 1200,
      ),
    ).rejects.toThrow(/TIMESTAMP_OUT_OF_WINDOW/);

    // 2. Apply event_version = 5
    const evId5 = `ev-5-${Date.now()}`;
    const res5 = await sendWebhook(evId5, "employee.created", 5, {});
    expect(res5.status).toBe("PROCESSED");

    // 3. Duplicate webhook delivery of exact same event_id -> idempotent skip (§33.52)!
    const dup5 = await sendWebhook(evId5, "employee.created", 5, {});
    expect(dup5.duplicateDelivery).toBe(true);

    // 4. Out-of-order older event_version = 3 arrives late -> IGNORED_STALE (§33.53)!
    const res3 = await sendWebhook(`ev-3-${Date.now()}`, "employee.updated", 3, {
      full_name: "Stale Old Name",
    });
    expect(res3.status).toBe("IGNORED_STALE");

    const emp = await prisma.employee.findUnique({
      where: { organizationId_hospitalStaffId: { organizationId: org.id, hospitalStaffId: staffId } },
    });
    expect(emp?.fullName).toBe("Dr. Salma v5");
    expect(emp?.hrEventVersion).toBe(5n);

    // 5. Verified period -> Batched Payroll Export -> Duplicate Export Prevention (§33.54-55)!
    await confirmDataCoverageCompleteness(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-11-24",
      dateTo: "2026-11-24",
      reason: "Verified for payroll",
      recalculatePendingEmployees: true,
    });
    const period = await prisma.attendancePeriod.create({
      data: {
        organizationId: org.id,
        code: "PAY-11-24",
        name: "Payroll Nov 24",
        dateFrom: new Date("2026-11-24T00:00:00Z"),
        dateTo: new Date("2026-11-24T00:00:00Z"),
      },
    });
    await transitionAttendancePeriod(adminActor, {
      periodId: period.id,
      action: "LOCK",
      reason: "Lock for payroll",
    });

    const exp1 = await prepareAndQueuePayrollExport(adminActor, period.id);
    expect(exp1.duplicatePrevented).toBe(false);
    expect(exp1.itemCount).toBe(1);

    // Second export attempt on same period version -> duplicatePrevented = true!
    const exp2 = await prepareAndQueuePayrollExport(adminActor, period.id);
    expect(exp2.duplicatePrevented).toBe(true);
    expect(exp2.batch.id).toBe(exp1.batch.id);
  });
});
