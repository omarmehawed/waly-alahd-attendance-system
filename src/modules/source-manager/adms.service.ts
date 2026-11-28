import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import { ingestRawPunchBatch } from "@/modules/raw-events/ingestion.service";

// =============================================================================
// §05, §07 Source B, §16 & §23.2 Lightweight ZKTeco ADMS Push Protocol Engine
// -----------------------------------------------------------------------------
//  - Handles `/iclock/cdata`, `/iclock/getrequest`, `/iclock/devicecmd`,
//    `/iclock/ping` for multiple devices keyed by per-device Serial Number `SN`.
//  - Heartbeats NEVER execute attendance calculations, NEVER query employees,
//    and NEVER write a DB row per heartbeat!
//  - Uses bounded-TTL (max 60s) in-memory device & mode caches so security/mode
//    changes take effect reliably without stale indefinite state (§16)!
//  - Never acknowledges attendance logs (`OK:<n>`) before durable PostgreSQL
//    transaction commit!
//  - When ADMS_PUSH is NOT active, returns HTTP 503 (never `OK`) so retired
//    devices keep unpersisted records safely in device memory (§05)!
// =============================================================================

interface CachedDeviceInfo {
  id: string;
  organizationId: string;
  branchId: string | null;
  code: string;
  serialNumber: string;
  timezone: string;
  isActive: boolean;
  acquisitionPaused: boolean;
  connectionState: string;
}

interface InMemoryHeartbeatEntry {
  serial: string;
  deviceId: string | null;
  lastSeenMs: number;
  ipAddress: string | null;
  firmwareInfo: string | null;
  heartbeatsSinceFlush: number;
  dirty: boolean;
}

class AdmsRuntimeState {
  private deviceCache = new Map<string, { item: CachedDeviceInfo | null; expiresAt: number }>();
  private modeCache: { mode: string; configVersion: number; expiresAt: number } | null = null;
  private heartbeats = new Map<string, InMemoryHeartbeatEntry>();
  private retiredTrafficBySerial = new Map<string, { count: number; lastSeenIso: string }>();

  invalidateAll(): void {
    this.deviceCache.clear();
    this.modeCache = null;
  }

  async getActiveMode(): Promise<{ mode: string; configVersion: number }> {
    const now = Date.now();
    if (this.modeCache && this.modeCache.expiresAt > now) {
      return { mode: this.modeCache.mode, configVersion: this.modeCache.configVersion };
    }
    const prisma = getPrisma();
    const row = await prisma.activeSourceConfiguration.findUnique({
      where: { id: 1 },
    });
    const mode = row?.mode ?? "DISABLED";
    const configVersion = row?.configVersion ?? 1;
    // Max 15s TTL so mode changes propagate rapidly even across processes (§16)
    this.modeCache = { mode, configVersion, expiresAt: now + 15_000 };
    return { mode, configVersion };
  }

  async getDeviceBySerial(serial: string): Promise<CachedDeviceInfo | null> {
    const clean = serial.trim();
    const now = Date.now();
    const cached = this.deviceCache.get(clean);
    if (cached && cached.expiresAt > now) return cached.item;

    const prisma = getPrisma();
    const [dev, org] = await Promise.all([
      prisma.device.findUnique({ where: { serialNumber: clean } }),
      prisma.organization.findFirst({ select: { timezone: true } }),
    ]);

    const item: CachedDeviceInfo | null = dev
      ? {
          id: dev.id,
          organizationId: dev.organizationId,
          branchId: dev.branchId,
          code: dev.code,
          serialNumber: clean,
          timezone: dev.timezone ?? org?.timezone ?? "Africa/Cairo",
          isActive: dev.isActive && dev.status === "ACTIVE",
          acquisitionPaused: dev.acquisitionPaused,
          connectionState: dev.connectionState,
        }
      : null;

    this.deviceCache.set(clean, { item, expiresAt: now + 30_000 });
    return item;
  }

  recordHeartbeatInMemory(params: {
    serial: string;
    deviceId: string | null;
    ipAddress: string | null;
    firmwareInfo?: string | null;
  }): void {
    const prev = this.heartbeats.get(params.serial);
    this.heartbeats.set(params.serial, {
      serial: params.serial,
      deviceId: params.deviceId,
      lastSeenMs: Date.now(),
      ipAddress: params.ipAddress,
      firmwareInfo: params.firmwareInfo ?? prev?.firmwareInfo ?? null,
      heartbeatsSinceFlush: (prev?.heartbeatsSinceFlush ?? 0) + 1,
      dirty: true,
    });
  }

  recordRetiredSourceTraffic(serial: string): void {
    const cur = this.retiredTrafficBySerial.get(serial);
    this.retiredTrafficBySerial.set(serial, {
      count: (cur?.count ?? 0) + 1,
      lastSeenIso: new Date().toISOString(),
    });
  }

  getDiagnostics() {
    return {
      trackedHeartbeats: [...this.heartbeats.values()],
      retiredSourceTraffic: Object.fromEntries(this.retiredTrafficBySerial),
    };
  }

  /**
   * Flushes dirty in-memory heartbeats to PostgreSQL in a single bounded pass
   * and logs `DeviceHealthLog` ONLY on ONLINE <-> OFFLINE state transitions!
   * Note (§23.2): Device online heartbeats NEVER mark DataCoverage VERIFIED_COMPLETE!
   */
  async flushHeartbeatsToDb(): Promise<number> {
    const prisma = getPrisma();
    let flushed = 0;
    for (const entry of this.heartbeats.values()) {
      if (!entry.dirty || !entry.deviceId) continue;
      const dev = await prisma.device.findUnique({
        where: { id: entry.deviceId },
        select: { id: true, connectionState: true },
      });
      if (!dev) continue;

      const transitioned = dev.connectionState !== "ONLINE";
      await prisma.device.update({
        where: { id: dev.id },
        data: {
          connectionState: "ONLINE",
          lastHeartbeatAt: new Date(entry.lastSeenMs),
          ...(entry.ipAddress ? { ipAddress: entry.ipAddress } : {}),
          ...(entry.firmwareInfo ? { firmwareVersion: entry.firmwareInfo } : {}),
        },
      });

      if (transitioned) {
        await prisma.deviceHealthLog.create({
          data: {
            deviceId: dev.id,
            kind: "TRANSITION",
            fromState: dev.connectionState,
            toState: "ONLINE",
            heartbeats: entry.heartbeatsSinceFlush,
          },
        });
      }

      entry.dirty = false;
      entry.heartbeatsSinceFlush = 0;
      flushed += 1;
    }
    return flushed;
  }
}

const globalForAdms = globalThis as unknown as {
  __walyAdmsState?: AdmsRuntimeState;
};

export const admsState =
  globalForAdms.__walyAdmsState ??
  (globalForAdms.__walyAdmsState = new AdmsRuntimeState());

/**
 * Parses ZKTeco ADMS tab-separated ATTLOG lines:
 *   `<PIN>\t<YYYY-MM-DD HH:mm:ss>\t<Status>\t<Verify>\t<WorkCode>\t<Reserved1>\t<Reserved2>`
 */
export function parseAdmsAttLogBody(rawText: string): Array<{
  pin: string;
  timestamp: string;
  rawStatus: string | null;
  verifyMethod: string | null;
  workCode: string | null;
}> {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const out = [];
  for (const line of lines) {
    const cols = line.split("\t");
    if (cols.length < 2) continue;
    const pin = cols[0]!.trim();
    const timestamp = cols[1]!.trim();
    if (!pin || !timestamp) continue;
    out.push({
      pin,
      timestamp,
      rawStatus: cols[2]?.trim() || null,
      verifyMethod: cols[3]?.trim() || null,
      workCode: cols[4]?.trim() || null,
    });
  }
  return out;
}

export async function handleAdmsHandshakeGet(params: {
  serial: string | null;
  ipAddress: string | null;
}): Promise<{ status: number; body: string }> {
  const sn = params.serial?.trim();
  if (!sn) return { status: 400, body: "ERROR: MISSING SN" };

  telemetry.recordDeviceRequest(sn);
  telemetry.recordSourceRequest("ADMS_PUSH");

  const { mode } = await admsState.getActiveMode();
  if (mode !== "ADMS_PUSH") {
    admsState.recordRetiredSourceTraffic(sn);
    return { status: 503, body: "ERROR: ADMS SOURCE INACTIVE" };
  }

  const dev = await admsState.getDeviceBySerial(sn);
  if (!dev || !dev.isActive || dev.acquisitionPaused) {
    return { status: 403, body: "ERROR: UNREGISTERED OR PAUSED DEVICE" };
  }

  admsState.recordHeartbeatInMemory({
    serial: sn,
    deviceId: dev.id,
    ipAddress: params.ipAddress,
  });

  const body = [
    `GET OPTION FROM: ${sn}`,
    "ATTLOGStamp=None",
    "OPERLOGStamp=9999",
    "ATTPHOTOStamp=None",
    "ErrorDelay=60",
    "Delay=30",
    "TransTimes=00:00;14:05",
    "TransInterval=2",
    "TransFlag=TransData AttLog\tOpLog\tEnrollUser\tChgUser",
    "Realtime=1",
    "Encrypt=0",
  ].join("\n");

  return { status: 200, body: `${body}\n` };
}

export async function handleAdmsCdataPost(params: {
  serial: string | null;
  table: string | null;
  rawBody: string;
  ipAddress: string | null;
}): Promise<{ status: number; body: string }> {
  const sn = params.serial?.trim();
  if (!sn) return { status: 400, body: "ERROR: MISSING SN" };

  telemetry.recordDeviceRequest(sn);
  telemetry.recordSourceRequest("ADMS_PUSH");

  const { mode, configVersion } = await admsState.getActiveMode();
  if (mode !== "ADMS_PUSH") {
    // §05 CRITICAL: Never acknowledge (`OK`) unpersisted records when source is inactive!
    admsState.recordRetiredSourceTraffic(sn);
    return { status: 503, body: "ERROR: ADMS SOURCE INACTIVE" };
  }

  const dev = await admsState.getDeviceBySerial(sn);
  if (!dev || !dev.isActive || dev.acquisitionPaused) {
    return { status: 403, body: "ERROR: DEVICE UNREGISTERED OR PAUSED" };
  }

  admsState.recordHeartbeatInMemory({
    serial: sn,
    deviceId: dev.id,
    ipAddress: params.ipAddress,
  });

  const tableUpper = (params.table ?? "ATTLOG").toUpperCase();
  const prisma = getPrisma();

  if (tableUpper === "ATTLOG") {
    const rows = parseAdmsAttLogBody(params.rawBody);
    if (rows.length === 0) {
      return { status: 200, body: "OK: 0\n" };
    }

    const admsSource = await prisma.integrationSource.findUnique({
      where: { kind: "ADMS_PUSH" },
    });

    // Durable persistence + atomic job enqueue BEFORE returning `OK:<n>` (§07)!
    const res = await ingestRawPunchBatch(
      rows.map((r) => ({
        organizationId: dev.organizationId,
        sourceKind: "ADMS_PUSH" as const,
        integrationSourceId: admsSource?.id ?? null,
        expectedConfigVersion: configVersion,
        externalEventId: `${sn}:${r.pin}:${r.timestamp}:${r.rawStatus ?? ""}`,
        deviceId: dev.id,
        deviceSerial: sn,
        devicePin: r.pin,
        originalTimestamp: r.timestamp,
        sourceTimezone: dev.timezone,
        rawStatus: r.rawStatus,
        verifyMethod: r.verifyMethod,
        workCode: r.workCode,
        payload: r as unknown as Record<string, unknown>,
      })),
    );

    await prisma.device.update({
      where: { id: dev.id },
      data: { lastTransactionAt: new Date(), connectionState: "ONLINE" },
    });

    return { status: 200, body: `OK: ${res.inserted + res.redelivered}\n` };
  }

  if (tableUpper === "OPERLOG" || tableUpper === "USERINFO") {
    // Parse USER PIN/Name metadata ONLY — strictly discard any FP/FACE template lines (§10, §16)!
    const lines = params.rawBody.split(/\r?\n/).filter(Boolean);
    let savedUsers = 0;
    for (const line of lines) {
      if (line.startsWith("FP ") || line.startsWith("FACE ") || line.startsWith("BIODATA ")) {
        continue; // Biometric templates are NEVER stored!
      }
      if (line.startsWith("USER ")) {
        const pinMatch = /PIN=([^\t\s]+)/.exec(line);
        const nameMatch = /Name=([^\t\r\n]*)/.exec(line);
        const priMatch = /Pri=([^\t\s]+)/.exec(line);
        if (pinMatch?.[1]) {
          await prisma.deviceUser.upsert({
            where: { deviceId_pin: { deviceId: dev.id, pin: pinMatch[1] } },
            update: {
              name: nameMatch?.[1] || undefined,
              privilege: priMatch?.[1] || undefined,
              lastSeenAt: new Date(),
            },
            create: {
              deviceId: dev.id,
              pin: pinMatch[1],
              name: nameMatch?.[1] || null,
              privilege: priMatch?.[1] || null,
              source: "ADMS",
            },
          });
          savedUsers += 1;
        }
      }
    }
    return { status: 200, body: `OK: ${savedUsers}\n` };
  }

  return { status: 200, body: "OK\n" };
}

export async function handleAdmsGetRequest(params: {
  serial: string | null;
  info: string | null;
  ipAddress: string | null;
}): Promise<{ status: number; body: string }> {
  const sn = params.serial?.trim();
  if (!sn) return { status: 400, body: "ERROR" };

  telemetry.recordDeviceRequest(sn);
  telemetry.recordSourceRequest("ADMS_PUSH");

  const { mode, configVersion } = await admsState.getActiveMode();
  if (mode !== "ADMS_PUSH") {
    admsState.recordRetiredSourceTraffic(sn);
    return { status: 503, body: "ERROR: ADMS INACTIVE" };
  }

  const dev = await admsState.getDeviceBySerial(sn);
  if (!dev || !dev.isActive || dev.acquisitionPaused) {
    return { status: 403, body: "ERROR" };
  }

  // Pure in-memory heartbeat update — zero per-heartbeat DB write!
  admsState.recordHeartbeatInMemory({
    serial: sn,
    deviceId: dev.id,
    ipAddress: params.ipAddress,
    firmwareInfo: params.info,
  });

  const prisma = getPrisma();
  const nextCmd = await prisma.deviceCommand.findFirst({
    where: {
      deviceId: dev.id,
      status: "QUEUED",
      sourceConfigVersion: configVersion,
    },
    orderBy: { sequence: "asc" },
  });

  if (!nextCmd || !nextCmd.protocolCommand) {
    return { status: 200, body: "OK\n" };
  }

  await prisma.$transaction([
    prisma.deviceCommand.update({
      where: { id: nextCmd.id },
      data: { status: "SENT", sentAt: new Date(), attempts: { increment: 1 } },
    }),
    prisma.deviceCommandEvent.create({
      data: {
        commandId: nextCmd.id,
        status: "SENT",
        detail: `Delivered over /iclock/getrequest to ${sn}`,
      },
    }),
  ]);

  return { status: 200, body: `${nextCmd.protocolCommand}\n` };
}

export async function handleAdmsDeviceCmdPost(params: {
  serial: string | null;
  rawBody: string;
}): Promise<{ status: number; body: string }> {
  const sn = params.serial?.trim();
  if (!sn) return { status: 400, body: "ERROR" };

  telemetry.recordDeviceRequest(sn);
  const prisma = getPrisma();

  // Body lines: ID=12&Return=0&CMD=DATA
  const lines = params.rawBody.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const qs = new URLSearchParams(line);
    const seq = Number(qs.get("ID"));
    const ret = qs.get("Return");
    if (!Number.isFinite(seq)) continue;

    const cmd = await prisma.deviceCommand.findUnique({
      where: { sequence: seq },
    });
    if (!cmd) continue;

    const succeeded = ret === "0";
    const nextStatus = succeeded ? "SUCCEEDED" : "FAILED";
    await prisma.$transaction([
      prisma.deviceCommand.update({
        where: { id: cmd.id },
        data: {
          status: nextStatus,
          acknowledgedAt: new Date(),
          result: { returnCode: ret, raw: line },
          error: succeeded ? null : `Device returned code ${ret}`,
        },
      }),
      prisma.deviceCommandEvent.create({
        data: {
          commandId: cmd.id,
          status: nextStatus,
          detail: `Confirmed by device ${sn}: Return=${ret}`,
        },
      }),
    ]);
  }

  return { status: 200, body: "OK\n" };
}
