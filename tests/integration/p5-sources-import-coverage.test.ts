import os from "node:os";
import path from "node:path";
import { rmSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import { registerLocalZkbioAgent, switchActiveSource } from "@/modules/source-manager/service";
import { authenticateAndIngestZkbioAgentBatch } from "@/modules/source-manager/zkbio.service";
import {
  admsState,
  handleAdmsCdataPost,
  handleAdmsDeviceCmdPost,
  handleAdmsGetRequest,
} from "@/modules/source-manager/adms.service";
import {
  confirmAndExecuteImportBatch,
  createAndPreviewImportBatch,
  reverseImportBatch,
} from "@/modules/source-manager/manual-import.service";
import { confirmDataCoverageCompleteness } from "@/modules/source-manager/coverage.service";
import { queueDeviceCommand } from "@/modules/devices/service";
import { ZkbioLocalBufferAgent } from "../../agents/zkbio-local-agent/src/main";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p5",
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

describe("P5 Exclusive Source Switching, ADMS Protocol, ZKBio SQLite Agent, Manual Import & Data Coverage", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("handles ADMS multi-device push + command ack + retired-source 503, ZKBio SQLite offline buffering + signed upload, manual DAT import + reimport dedup + reversal, and VERIFIED_COMPLETE coverage upgrade", async () => {
    const { prisma } = initDb("web");
    const org = await prisma.organization.create({
      data: {
        code: `ORG-P5-${Date.now()}`,
        nameEn: "P5 Hospital",
        nameAr: "مستشفى P5",
        timezone: "Africa/Cairo",
      },
    });
    const emp = await prisma.employee.create({
      data: {
        organizationId: org.id,
        employeeCode: "P5-100",
        fullName: "Youssef Samir",
      },
    });
    const snIn = `SN-ADMS-IN-${Date.now()}`;
    const snOut = `SN-ADMS-OUT-${Date.now()}`;
    const devIn = await prisma.device.create({
      data: {
        organizationId: org.id,
        code: "ADMS-IN",
        name: "ADMS Entry",
        serialNumber: snIn,
        mode: "CHECK_IN_ONLY",
        timezone: "Africa/Cairo",
      },
    });
    const devOut = await prisma.device.create({
      data: {
        organizationId: org.id,
        code: "ADMS-OUT",
        name: "ADMS Exit",
        serialNumber: snOut,
        mode: "CHECK_OUT_ONLY",
        timezone: "Africa/Cairo",
      },
    });
    await prisma.deviceCapability.create({
      data: {
        deviceId: devIn.id,
        capability: "SYNC_DEVICE_TIME",
        status: "SUPPORTED",
      },
    });
    await prisma.employeeDeviceMapping.createMany({
      data: [
        {
          organizationId: org.id,
          employeeId: emp.id,
          scopeType: "DEVICE",
          deviceId: devIn.id,
          scopeKey: `D:${devIn.id}`,
          pin: "100",
          validFrom: new Date("2025-01-01T00:00:00Z"),
        },
        {
          organizationId: org.id,
          employeeId: emp.id,
          scopeType: "DEVICE",
          deviceId: devOut.id,
          scopeKey: `D:${devOut.id}`,
          pin: "100",
          validFrom: new Date("2025-01-01T00:00:00Z"),
        },
      ],
    });

    // 1. Switch exclusively to ADMS_PUSH
    const swAdms = await switchActiveSource(adminActor, {
      targetMode: "ADMS_PUSH",
      reason: "Enable ADMS push for test",
    });
    admsState.invalidateAll();
    expect(swAdms.active.mode).toBe("ADMS_PUSH");

    // Queue command -> delivered via /iclock/getrequest -> confirmed via /iclock/devicecmd!
    const queuedCmd = await queueDeviceCommand(adminActor, {
      deviceId: devIn.id,
      command: "SYNC_TIME",
    });
    const getReq = await handleAdmsGetRequest({
      serial: snIn,
      info: "Ver 6.60",
      ipAddress: "10.0.0.12",
    });
    expect(getReq.status).toBe(200);
    expect(getReq.body).toContain(`C:${queuedCmd.sequence}:`);

    await handleAdmsDeviceCmdPost({
      serial: snIn,
      rawBody: `ID=${queuedCmd.sequence}&Return=0&CMD=SET OPTIONS`,
    });
    const confirmedCmd = await prisma.deviceCommand.findUnique({
      where: { id: queuedCmd.id },
    });
    expect(confirmedCmd?.status).toBe("SUCCEEDED");

    // Multi-device ATTLOG reception (devIn + devOut)
    const cdata1 = await handleAdmsCdataPost({
      serial: snIn,
      table: "ATTLOG",
      rawBody: "100\t2026-11-17 08:00:00\t0\t1\n",
      ipAddress: "10.0.0.12",
    });
    expect(cdata1.status).toBe(200);
    expect(cdata1.body.trim()).toBe("OK: 1");

    const cdata2 = await handleAdmsCdataPost({
      serial: snOut,
      table: "ATTLOG",
      rawBody: "100\t2026-11-17 16:00:00\t1\t1\n",
      ipAddress: "10.0.0.13",
    });
    expect(cdata2.status).toBe(200);

    // 2. Switch from ADMS_PUSH -> ZKBIO_TIME (§33.46)
    await switchActiveSource(adminActor, {
      targetMode: "ZKBIO_TIME",
      reason: "Cut over to ZKBio Time local agent",
    });
    admsState.invalidateAll();

    // Old ADMS device sending logs after cutover MUST get HTTP 503 (never `OK`!) (§05, §33.48)
    const retiredPush = await handleAdmsCdataPost({
      serial: snIn,
      table: "ATTLOG",
      rawBody: "100\t2026-11-18 08:00:00\t0\t1\n",
      ipAddress: "10.0.0.12",
    });
    expect(retiredPush.status).toBe(503);
    expect(retiredPush.body).not.toContain("OK");

    // Register local ZKBio agent + test SQLite offline buffer -> cloud upload (§33.39)
    const agentCred = await registerLocalZkbioAgent(adminActor, {
      organizationId: org.id,
      name: "Test-Hospital-Agent",
    });
    const tmpSqlite = path.join(os.tmpdir(), `waly-agent-${Date.now()}.db`);
    const localAgent = new ZkbioLocalBufferAgent({
      sqlitePath: tmpSqlite,
      organizationId: org.id,
      cloudIngestUrl: "https://cloud.local/api/v1/ingest/zkbio",
      agentApiKey: agentCred.agentApiKeyOnce,
      agentHmacSecret: agentCred.agentHmacSecretOnce,
      zkbioApiUrl: "http://zkbio.local",
      zkbioApiToken: "tok",
    });

    // Offline outage: cloud fetch fails -> batch stays safely in SQLite!
    const extTxId = `501-${Date.now()}`;
    localAgent.enqueueOfflineBatch(extTxId, [
      {
        id: extTxId,
        emp_code: "100",
        punch_time: "2026-11-18 08:05:00",
        punch_state: "0",
        terminal_sn: snIn,
        timezone: "Africa/Cairo",
      },
    ]);
    expect(localAgent.getPendingBatchCount()).toBe(1);

    const offlineAt = Date.now() - 45_000;
    const failFlush = await localAgent.flushBufferedBatches(async () => {
      throw new Error("Internet offline");
    }, offlineAt);
    expect(failFlush.uploadedBatches).toBe(0);
    expect(failFlush.remainingBatches).toBe(1);

    // Reconnect after ~30s backoff window (within 300s HMAC replay window) -> signed upload succeeds!
    const okFlush = await localAgent.flushBufferedBatches(
      (async (_url, init) => {
        const hdrs = init?.headers as Record<string, string>;
        await authenticateAndIngestZkbioAgentBatch({
          agentKeyHeader: hdrs["X-Agent-Key"] ?? null,
          timestampHeader: hdrs["X-Timestamp"] ?? null,
          signatureHeader: hdrs["X-Signature"] ?? null,
          rawBody: String(init?.body ?? ""),
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
      Date.now(),
    );
    expect(okFlush.uploadedBatches).toBe(1);
    expect(okFlush.remainingBatches).toBe(0);
    localAgent.close();
    rmSync(tmpSqlite, { force: true });

    // 3. Switch from ZKBIO_TIME -> MANUAL_FILE_IMPORT (§33.47, §33.42, §33.44)
    await switchActiveSource(adminActor, {
      targetMode: "MANUAL_FILE_IMPORT",
      reason: "Switch to manual file import",
    });

    const datContent = Buffer.from(
      "100\t2026-11-19 08:00:00\t0\t1\n100\t2026-11-19 16:00:00\t1\t1\n",
      "utf8",
    ).toString("base64");

    const preview1 = await createAndPreviewImportBatch(adminActor, {
      organizationId: org.id,
      fileName: "gate.dat",
      contentBase64: datContent,
      format: "DAT",
      timezone: "Africa/Cairo",
      defaultDeviceId: devIn.id,
      coverageFromIso: "2026-11-19T00:00:00.000Z",
      coverageToIso: "2026-11-20T22:00:00.000Z",
      coverageDeviceIds: [devIn.id],
    });
    expect(preview1.stats.validRows).toBe(2);

    const commit1 = await confirmAndExecuteImportBatch(
      adminActor,
      preview1.batchId,
    );
    expect(commit1.insertedEvents).toBe(2);

    // Reimporting the IDENTICAL file inserts 0 duplicate events (§07, §23.3)!
    const preview2 = await createAndPreviewImportBatch(adminActor, {
      organizationId: org.id,
      fileName: "gate-copy.dat",
      contentBase64: datContent,
      format: "DAT",
      timezone: "Africa/Cairo",
      defaultDeviceId: devIn.id,
      coverageFromIso: "2026-11-19T00:00:00.000Z",
      coverageToIso: "2026-11-20T22:00:00.000Z",
      coverageDeviceIds: [devIn.id],
    });
    const commit2 = await confirmAndExecuteImportBatch(
      adminActor,
      preview2.batchId,
    );
    expect(commit2.insertedEvents).toBe(0);

    // Confirm VERIFIED_COMPLETE coverage over 2026-11-22 (Sunday workday with 0 punches) -> becomes ABSENT!
    await confirmDataCoverageCompleteness(adminActor, {
      organizationId: org.id,
      dateFrom: "2026-11-22",
      dateTo: "2026-11-22",
      reason: "All gate files verified complete",
      recalculatePendingEmployees: true,
    });
    const day22 = await prisma.attendanceResult.findFirst({
      where: {
        employeeId: emp.id,
        businessDate: new Date("2026-11-22T00:00:00Z"),
      },
    });
    expect(day22?.attendanceStatus).toBe("ABSENT");
    expect(day22?.completeness).toBe("VERIFIED_COMPLETE");

    // Authorized Reversal of Batch 1 (§07 Step 14)
    const rev = await reverseImportBatch(
      adminActor,
      preview1.batchId,
      "Test reversal",
    );
    expect(rev.recomputedEmployees).toBe(1);

    // Historical events from ADMS & ZKBio remain 100% preserved across all switches (§33.50)!
    const preservedAdmsCount = await prisma.rawPunchEvent.count({
      where: { organizationId: org.id, sourceKind: "ADMS_PUSH" },
    });
    const preservedZkbioCount = await prisma.rawPunchEvent.count({
      where: { organizationId: org.id, sourceKind: "ZKBIO_TIME" },
    });
    expect(preservedAdmsCount).toBe(2);
    expect(preservedZkbioCount).toBe(1);
  });
});
