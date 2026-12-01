import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { upsertDevice, queueDeviceCommand } from "@/modules/devices/service";
import { saveAndValidateRule, rollbackRuleToVersion } from "@/modules/device-rules/service";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p2",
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

describe("P2 Devices, Capability-Gated Commands & 10-Stage Rule Engine", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("tracks immutable device configuration versions, blocks physical commands in MANUAL_FILE_IMPORT mode, enforces destructive command safeguards, and detects rule conflicts + supports rollback", async () => {
    const { prisma } = initDb("web");
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P2-${Date.now()}`,
        nameEn: "P2 Hospital",
        nameAr: "مستشفى P2",
      },
    });

    const dev = await upsertDevice(adminActor, {
      organizationId: org.id,
      code: "GATE-A",
      name: "Gate A",
      manufacturer: "ZKTeco",
      serialNumber: `SN-P2-${Date.now()}`,
      timezone: "Africa/Cairo",
      mode: "CHECK_IN_ONLY",
    });
    expect(dev.currentConfigVersion).toBe(1);

    // Changing mode increments config version and preserves prior version
    const updatedDev = await upsertDevice(adminActor, {
      id: dev.id,
      organizationId: org.id,
      code: "GATE-A",
      name: "Gate A",
      manufacturer: "ZKTeco",
      serialNumber: dev.serialNumber,
      timezone: "Africa/Cairo",
      mode: "CHECK_OUT_ONLY",
    });
    expect(updatedDev.currentConfigVersion).toBe(2);
    const versions = await prisma.deviceConfigurationVersion.findMany({
      where: { deviceId: dev.id },
    });
    expect(versions.length).toBe(2);

    // Physical commands MUST be rejected when autoSyncEnabled is false (§03 & §10)
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: "MANUAL_FILE_IMPORT",
        autoSyncEnabled: false,
        manualImportEnabled: true,
        configVersion: 20,
      },
    });
    await expect(
      queueDeviceCommand(adminActor, { deviceId: dev.id, command: "SYNC_TIME" }),
    ).rejects.toThrow(/MANUAL_FILE_IMPORT|Automatic/i);

    // Enable complementary ZKBIO_TIME autoSyncEnabled and mark SYNC_DEVICE_TIME capability SUPPORTED -> command queued as QUEUED
    await prisma.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        mode: "ZKBIO_TIME",
        autoSyncEnabled: true,
        manualImportEnabled: true,
        configVersion: 21,
      },
    });
    await prisma.deviceCapability.update({
      where: {
        deviceId_capability: { deviceId: dev.id, capability: "SYNC_DEVICE_TIME" },
      },
      data: { status: "SUPPORTED" },
    });
    const cmd = await queueDeviceCommand(adminActor, {
      deviceId: dev.id,
      command: "SYNC_TIME",
    });
    expect(cmd.status).toBe("QUEUED");
    expect(cmd.protocolCommand).toContain("SET OPTIONS DateTime=");

    // Destructive command without explicit confirmation MUST fail (§29)
    await expect(
      queueDeviceCommand(adminActor, {
        deviceId: dev.id,
        command: "CLEAR_DEVICE_LOGS",
      }),
    ).rejects.toThrow(/confirmation/i);

    // Rule Engine: Save v1 -> Save v2 -> Reject conflicting rule at equal precedence & priority -> Rollback to v1
    const r1 = await saveAndValidateRule(adminActor, {
      organizationId: org.id,
      code: "DIR_MORNING",
      name: "Morning In",
      stage: "DEVICE_DIRECTION",
      priority: 50,
      enabled: true,
      conditions: {
        kind: "LEAF",
        field: "device.code",
        operator: "eq",
        value: "GATE-A",
      },
      actions: [{ type: "SET_DIRECTION", direction: "IN" }],
      activateImmediately: true,
      assignments: [],
    });
    expect(r1.version.version).toBe(1);

    // Conflicting rule at same stage + precedence + priority (50) emitting OUT MUST be rejected!
    await expect(
      saveAndValidateRule(adminActor, {
        organizationId: org.id,
        code: "DIR_CONFLICT",
        name: "Conflicting Out",
        stage: "DEVICE_DIRECTION",
        priority: 50,
        enabled: true,
        conditions: {
          kind: "LEAF",
          field: "device.code",
          operator: "eq",
          value: "GATE-A",
        },
        actions: [{ type: "SET_DIRECTION", direction: "OUT" }],
        activateImmediately: true,
        assignments: [],
      }),
    ).rejects.toThrow(/CONFLICT/i);

    // Save v2 of r1 and then roll back to v1
    const r1v2 = await saveAndValidateRule(adminActor, {
      ruleId: r1.rule.id,
      organizationId: org.id,
      code: "DIR_MORNING",
      name: "Morning In Updated",
      stage: "DEVICE_DIRECTION",
      priority: 40,
      enabled: true,
      conditions: {
        kind: "LEAF",
        field: "device.code",
        operator: "eq",
        value: "GATE-A",
      },
      actions: [{ type: "SET_DIRECTION", direction: "IN" }],
      activateImmediately: true,
      assignments: [],
    });
    expect(r1v2.version.version).toBe(2);

    const rolled = await rollbackRuleToVersion(adminActor, r1.rule.id, 1);
    expect(rolled.version).toBe(1);
    expect(rolled.status).toBe("ACTIVE");
  });
});
