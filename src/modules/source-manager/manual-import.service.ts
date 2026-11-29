import ExcelJS from "exceljs";
import Papa from "papaparse";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { recordAudit } from "@/modules/audit/service";
import {
  computeEventFingerprint,
  ingestRawPunchBatch,
} from "@/modules/raw-events/ingestion.service";
import { processEmployeeAttendanceWindow, processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { sha256Hex } from "@/security/crypto";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";
import {
  formatLocalDate,
  localDateRangeToHalfOpenUtc,
  parseSourceTimestamp,
  utcToLocalParts,
} from "@/shared/time/timezone";

// =============================================================================
// §07 Source C, §08 & §23.3 14-Step Manual File Import Engine
// -----------------------------------------------------------------------------
//  - Supports DAT, LOG, TXT, CSV, XLSX, and ZKBio Time transaction exports.
//  - Preview works WITHOUT activating MANUAL_FILE_IMPORT (isPreviewOnly = true).
//  - Commit requires MANUAL_FILE_IMPORT active mode and explicit declared
//    coverage window + devices (§08)!
//  - Never silently infers missing device identity or unknown direction (§07)!
//  - Uses SHA-256 fileHash + stable rowIdentity = sha256(fileHash:rowNumber)
//    so reimporting identical or overlapping files NEVER duplicates sessions!
//  - Supports full authorized reversal (`reverseImportBatch`)!
// =============================================================================

export const MAX_IMPORT_BYTES = 25 * 1024 * 1024; // 25 MiB bounded upload guard (§20)

export const PreviewImportSchema = z
  .object({
    organizationId: z.string().uuid(),
    fileName: z.string().min(1).max(255),
    contentBase64: z.string().min(1).max(36 * 1024 * 1024),
    format: z.enum(["AUTO", "DAT", "LOG", "TXT", "CSV", "XLSX"]).default("AUTO"),
    templateId: z.string().uuid().nullable().optional(),
    timezone: z.string().default("Africa/Cairo"),
    defaultDeviceId: z.string().uuid().nullable().optional(), // explicit admin choice ONLY
    coverageFromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    coverageToDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    coverageFromIso: z.string().datetime({ offset: true }).optional(),
    coverageToIso: z.string().datetime({ offset: true }).optional(),
    coverageDeviceIds: z.array(z.string().uuid()).default([]),
    columnMapping: z
      .object({
        pin: z.union([z.string(), z.number()]),
        timestamp: z.union([z.string(), z.number()]),
        rawStatus: z.union([z.string(), z.number()]).optional(),
        verifyMethod: z.union([z.string(), z.number()]).optional(),
        deviceSerial: z.union([z.string(), z.number()]).optional(),
        externalEventId: z.union([z.string(), z.number()]).optional(),
      })
      .optional(),
  })
  .refine(
    (v) =>
      Boolean(
        (v.coverageFromDate && v.coverageToDate) ||
          (v.coverageFromIso && v.coverageToIso),
      ),
    { message: "Coverage date range is required" },
  );

function detectFormat(fileName: string): "DAT" | "LOG" | "TXT" | "CSV" | "XLSX" {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".xlsx") return "XLSX";
  if (ext === ".csv") return "CSV";
  if (ext === ".dat") return "DAT";
  if (ext === ".log") return "LOG";
  return "TXT";
}

async function parseRowsFromBuffer(
  buf: Buffer,
  format: "DAT" | "LOG" | "TXT" | "CSV" | "XLSX",
): Promise<Array<{ raw: string; cols: Record<string, string> | string[] }>> {
  if (format === "XLSX") {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const headers: string[] = [];
    ws.getRow(1).eachCell((cell, colNumber) => {
      headers[colNumber - 1] = String(cell.value ?? `col_${colNumber}`).trim();
    });
    const out: Array<{ raw: string; cols: Record<string, string> }> = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        const val = row.getCell(idx + 1).value;
        obj[h] =
          val instanceof Date
            ? val.toISOString()
            : val !== null && val !== undefined
              ? String(val).trim()
              : "";
      });
      out.push({ raw: JSON.stringify(obj), cols: obj });
    });
    return out;
  }

  const text = buf.toString("utf8");
  if (format === "DAT" || format === "LOG") {
    return text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => ({
        raw: line,
        cols: line.includes("\t") ? line.split("\t") : line.split(/\s{2,}|\s+/),
      }));
  }

  const parsed = Papa.parse<Record<string, string>>(text.trim(), {
    header: true,
    skipEmptyLines: true,
  });
  if (parsed.meta.fields && parsed.meta.fields.length > 1) {
    return parsed.data.map((r) => ({ raw: JSON.stringify(r), cols: r }));
  }

  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => ({ raw: line, cols: line.split(/[,\t]/) }));
}

function readMappedField(
  cols: Record<string, string> | string[],
  selector: string | number | undefined,
): string | null {
  if (selector === undefined) return null;
  if (Array.isArray(cols)) {
    const idx = typeof selector === "number" ? selector : Number(selector);
    return Number.isFinite(idx) ? cols[idx]?.trim() ?? null : null;
  }
  const key = String(selector);
  return cols[key]?.trim() ?? null;
}

export async function createAndPreviewImportBatch(
  actor: AuthenticatedActor,
  input: z.infer<typeof PreviewImportSchema>,
) {
  const buf = Buffer.from(input.contentBase64, "base64");
  if (buf.byteLength > MAX_IMPORT_BYTES) {
    throw new AppError(
      "IMPORT_FILE_TOO_LARGE",
      `Import file exceeds maximum bounded size (${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB)`,
      413,
    );
  }
  const fileHash = sha256Hex(buf);
  const format =
    input.format === "AUTO" ? detectFormat(input.fileName) : input.format;

  const env = getEnv();
  const importDir = path.resolve(env.STORAGE_DIR, "imports");
  await mkdir(importDir, { recursive: true });
  const storagePath = path.join(importDir, `${Date.now()}-${fileHash.slice(0, 12)}-${path.basename(input.fileName)}`);
  await writeFile(storagePath, buf);

  const prisma = getPrisma();
  const template = input.templateId
    ? await prisma.importTemplate.findUnique({ where: { id: input.templateId } })
    : null;

  const defaultMapping =
    input.columnMapping ??
    (template?.columnMapping as z.infer<typeof PreviewImportSchema>["columnMapping"]) ??
    (format === "DAT" || format === "LOG"
      ? { pin: 0, timestamp: 1, rawStatus: 2, verifyMethod: 3 }
      : {
          pin: "emp_code",
          timestamp: "punch_time",
          rawStatus: "punch_state",
          verifyMethod: "verify_type",
          deviceSerial: "terminal_sn",
          externalEventId: "id",
        });

  const rawRows = await parseRowsFromBuffer(buf, format);

  // Preload devices, mappings, and employees for preview validation
  const [devices, mappings, employees, priorSameHashBatch] = await Promise.all([
    prisma.device.findMany({ where: { organizationId: input.organizationId } }),
    prisma.employeeDeviceMapping.findMany({
      where: { organizationId: input.organizationId, validTo: null },
    }),
    prisma.employee.findMany({
      where: { organizationId: input.organizationId },
      select: { id: true, employeeCode: true },
    }),
    prisma.importBatch.findFirst({
      where: {
        organizationId: input.organizationId,
        fileHash,
        stage: "COMPLETED",
      },
      select: { id: true, createdAt: true },
    }),
  ]);

  const devBySerial = new Map(
    devices
      .filter((d) => d.serialNumber)
      .map((d) => [d.serialNumber!, d.id]),
  );
  const empByCode = new Map(employees.map((e) => [e.employeeCode, e.id]));
  const mapByScopePin = new Map(
    mappings.map((m) => [`${m.scopeKey}|${m.pin}`, m.employeeId]),
  );

  let validRows = 0;
  let invalidRows = 0;
  let duplicateRows = 0;
  let unknownEmployees = 0;
  let unknownDevices = 0;
  let missingTimestamps = 0;
  const affectedEmployees = new Set<string>();
  const affectedDates = new Set<string>();
  const seenFingerprintsInFile = new Set<string>();

  const batchRowsToInsert: Array<{
    rowNumber: number;
    rowIdentity: string;
    raw: string;
    parsed: Prisma.InputJsonValue;
    status: string;
    errors: string[];
    fingerprint: string | null;
  }> = [];

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i]!;
    const rowNumber = i + 1;
    const rowIdentity = sha256Hex(`${fileHash}:${rowNumber}`);
    const errors: string[] = [];

    const pin =
      readMappedField(r.cols, defaultMapping.pin) ??
      (!Array.isArray(r.cols) ? r.cols.pin ?? r.cols.PIN ?? null : null);
    const ts =
      readMappedField(r.cols, defaultMapping.timestamp) ??
      (!Array.isArray(r.cols) ? r.cols.timestamp ?? r.cols.time ?? null : null);
    const rawStatus =
      readMappedField(r.cols, defaultMapping.rawStatus) ??
      (!Array.isArray(r.cols) ? r.cols.status ?? null : null);
    const verifyMethod = readMappedField(r.cols, defaultMapping.verifyMethod);
    const deviceSerial =
      readMappedField(r.cols, defaultMapping.deviceSerial) ??
      (!Array.isArray(r.cols) ? r.cols.device_serial ?? null : null);
    const externalEventId = readMappedField(
      r.cols,
      defaultMapping.externalEventId,
    );

    if (!pin) errors.push("Missing employee/device PIN");
    if (!ts) {
      errors.push("Missing timestamp");
      missingTimestamps += 1;
    }

    // Device resolution: NEVER silently infer missing device (§07)!
    const resolvedDeviceId = deviceSerial
      ? devBySerial.get(deviceSerial) ?? null
      : input.defaultDeviceId ?? null;

    if (!resolvedDeviceId) {
      errors.push(
        deviceSerial
          ? `Unknown device serial '${deviceSerial}'`
          : "Missing device column and no explicit default device selected",
      );
      unknownDevices += 1;
    }

    let occurredUtc: Date | null = null;
    if (ts) {
      try {
        occurredUtc = parseSourceTimestamp(ts, input.timezone).utc;
        affectedDates.add(
          formatLocalDate(utcToLocalParts(occurredUtc, input.timezone)),
        );
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "Invalid timestamp");
      }
    }

    // Employee resolution check for preview visibility
    let resolvedEmpId: string | null = null;
    if (pin) {
      if (resolvedDeviceId) {
        resolvedEmpId =
          mapByScopePin.get(`D:${resolvedDeviceId}|${pin}`) ?? null;
      }
      if (!resolvedEmpId) {
        resolvedEmpId =
          mapByScopePin.get(`N:MANUAL_FILE_IMPORT|${pin}`) ??
          empByCode.get(pin) ??
          null;
      }
      if (!resolvedEmpId) {
        unknownEmployees += 1;
      } else {
        affectedEmployees.add(resolvedEmpId);
      }
    }

    let fingerprint: string | null = null;
    let status = "VALID";

    if (errors.length > 0) {
      status = "INVALID";
      invalidRows += 1;
    } else if (pin && occurredUtc) {
      fingerprint = computeEventFingerprint({
        deviceId: resolvedDeviceId,
        deviceSerial,
        devicePin: pin,
        occurredAtUtc: occurredUtc,
        rawStatus,
      });

      if (seenFingerprintsInFile.has(fingerprint)) {
        status = "DUPLICATE_IN_FILE";
        duplicateRows += 1;
      } else {
        seenFingerprintsInFile.add(fingerprint);
        // Check if exact fingerprint already exists in DB
        const existingFp = await prisma.rawPunchEvent.findFirst({
          where: {
            organizationId: input.organizationId,
            fingerprint,
          },
          select: { id: true },
        });
        if (existingFp) {
          status = priorSameHashBatch
            ? "DUPLICATE_EXISTING"
            : "CANDIDATE_DUPLICATE";
          duplicateRows += 1;
        } else {
          validRows += 1;
        }
      }
    }

    batchRowsToInsert.push({
      rowNumber,
      rowIdentity,
      raw: r.raw,
      parsed: {
        pin,
        timestamp: ts,
        rawStatus,
        verifyMethod,
        deviceSerial,
        deviceId: resolvedDeviceId,
        externalEventId,
      } as Prisma.InputJsonValue,
      status,
      errors,
      fingerprint,
    });
  }

  const stats = {
    alreadyImportedFileBatchId: priorSameHashBatch?.id ?? null,
    totalRows: rawRows.length,
    validRows,
    invalidRows,
    duplicateRows,
    unknownEmployees,
    unknownDevices,
    missingTimestamps,
    affectedEmployeeCount: affectedEmployees.size,
    affectedDates: [...affectedDates].sort(),
  };

  const orgRow = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { timezone: true, businessDayBoundary: true },
  });
  const effectiveTz = input.timezone || orgRow?.timezone || "Africa/Cairo";
  const effectiveBoundary = orgRow?.businessDayBoundary ?? "00:00";

  // §19 Convert local date boundaries to exact half-open UTC `[local start, next day local start)`
  let resolvedCoverageFrom: Date;
  let resolvedCoverageTo: Date;
  if (input.coverageFromDate && input.coverageToDate) {
    const interval = localDateRangeToHalfOpenUtc(
      input.coverageFromDate,
      input.coverageToDate,
      effectiveTz,
      effectiveBoundary,
    );
    resolvedCoverageFrom = interval.startUtc;
    resolvedCoverageTo = interval.endUtc;
  } else {
    resolvedCoverageFrom = new Date(input.coverageFromIso!);
    resolvedCoverageTo = new Date(input.coverageToIso!);
  }
  if (resolvedCoverageTo <= resolvedCoverageFrom) {
    throw new AppError(
      "INVALID_COVERAGE_RANGE",
      "Declared coverage end boundary must be after coverage start boundary",
      422,
    );
  }

  const batch = await prisma.importBatch.create({
    data: {
      organizationId: input.organizationId,
      fileName: input.fileName,
      fileSize: buf.byteLength,
      fileHash,
      storagePath,
      detectedFormat: format,
      templateId: input.templateId ?? null,
      mapping: defaultMapping as Prisma.InputJsonValue,
      timezone: effectiveTz,
      defaultDeviceId: input.defaultDeviceId ?? null,
      coverageFrom: resolvedCoverageFrom,
      coverageTo: resolvedCoverageTo,
      coverageDeviceIds: input.coverageDeviceIds,
      stage: "PREVIEWED",
      isPreviewOnly: true,
      stats: stats as Prisma.InputJsonValue,
      totalRows: rawRows.length,
      validRows,
      invalidRows,
      duplicateRows,
      uploadedBy: actor.userId,
    },
  });

  // Insert rows in bounded chunks of 500 (§06)
  for (let offset = 0; offset < batchRowsToInsert.length; offset += 500) {
    const chunk = batchRowsToInsert.slice(offset, offset + 500);
    await prisma.importBatchRow.createMany({
      data: chunk.map((c) => ({ ...c, batchId: batch.id })),
    });
  }

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "manual_import.preview",
    entityType: "ImportBatch",
    entityId: batch.id,
    after: stats,
  });

  return { batchId: batch.id, fileHash, format, stats };
}

export async function confirmAndExecuteImportBatch(
  actor: AuthenticatedActor,
  batchId: string,
) {
  const prisma = getPrisma();
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new AppError("NOT_FOUND", "Import batch not found", 404);
  if (batch.stage === "COMPLETED") {
    return { batchId: batch.id, insertedEvents: batch.insertedEvents, idempotentSkip: true };
  }

  // Enforce active source = MANUAL_FILE_IMPORT before committing!
  const active = await prisma.activeSourceConfiguration.findUnique({
    where: { id: 1 },
  });
  if (!active || active.mode !== "MANUAL_FILE_IMPORT") {
    throw new AppError(
      "INACTIVE_SOURCE_REJECTED",
      `Cannot commit manual file import while active source mode is '${active?.mode ?? "DISABLED"}'`,
      409,
    );
  }

  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      isPreviewOnly: false,
      stage: "CONFIRMED",
      confirmedBy: actor.userId,
      confirmedAt: new Date(),
      sourceConfigVersion: active.configVersion,
    },
  });

  return executeConfirmedImportBatch(batch.id, actor.userId);
}

export async function executeConfirmedImportBatch(
  batchId: string,
  actorId?: string,
) {
  const prisma = getPrisma();
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new AppError("NOT_FOUND", "Import batch not found", 404);
  if (batch.stage === "COMPLETED") {
    return { batchId: batch.id, insertedEvents: batch.insertedEvents };
  }

  // Prevent identical-file reimport from duplicating events (§07, §23.3)!
  const priorCompletedSameHash = await prisma.importBatch.findFirst({
    where: {
      organizationId: batch.organizationId,
      fileHash: batch.fileHash,
      stage: "COMPLETED",
      id: { not: batch.id },
    },
  });

  if (priorCompletedSameHash) {
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        stage: "COMPLETED",
        insertedEvents: 0,
      },
    });
    return {
      batchId: batch.id,
      insertedEvents: 0,
      deduplicatedWholeFileAgainstBatchId: priorCompletedSameHash.id,
    };
  }

  const manualSource = await prisma.integrationSource.findUnique({
    where: { kind: "MANUAL_FILE_IMPORT" },
  });

  let cursor = 0;
  let totalInserted = 0;
  const insertedIdsAll: string[] = [];

  while (true) {
    const rows = await prisma.importBatchRow.findMany({
      where: {
        batchId: batch.id,
        rowNumber: { gt: cursor },
        status: { in: ["VALID", "CANDIDATE_DUPLICATE"] },
      },
      orderBy: { rowNumber: "asc" },
      take: 500,
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.rowNumber;

    // Skip rows whose exact fingerprint already exists from an overlapping batch
    // so overlapping export date ranges NEVER inflate worked hours (§23.3)!
    const fps = rows.map((r) => r.fingerprint).filter((x): x is string => Boolean(x));
    const existingByFp =
      fps.length > 0
        ? await prisma.rawPunchEvent.findMany({
            where: {
              organizationId: batch.organizationId,
              fingerprint: { in: fps },
            },
            select: { fingerprint: true, id: true },
          })
        : [];
    const existingFpSet = new Set(existingByFp.map((e) => e.fingerprint));

    const eventsToIngest = rows
      .filter((r) => !existingFpSet.has(r.fingerprint ?? ""))
      .map((r) => {
        const p = r.parsed as Record<string, string | null>;
        return {
          organizationId: batch.organizationId,
          sourceKind: "MANUAL_FILE_IMPORT" as const,
          integrationSourceId: manualSource?.id ?? null,
          externalEventId: p.externalEventId ?? null,
          deviceId: p.deviceId ?? batch.defaultDeviceId ?? null,
          deviceSerial: p.deviceSerial ?? null,
          devicePin: String(p.pin),
          originalTimestamp: String(p.timestamp),
          sourceTimezone: batch.timezone ?? "Africa/Cairo",
          rawStatus: p.rawStatus ?? null,
          verifyMethod: p.verifyMethod ?? null,
          payload: p as Record<string, unknown>,
          importBatchId: batch.id,
          importRowIdentity: r.rowIdentity,
        };
      });

    if (eventsToIngest.length > 0) {
      const res = await ingestRawPunchBatch(eventsToIngest);
      totalInserted += res.inserted;
      insertedIdsAll.push(...res.insertedEventIds);
    }
  }

  // Record explicitly declared Data Coverage (`RECEIVED`, NOT `VERIFIED_COMPLETE` per §23.1!)
  if (batch.coverageFrom && batch.coverageTo && batch.coverageTo > batch.coverageFrom) {
    if (batch.coverageDeviceIds.length > 0) {
      for (const devId of batch.coverageDeviceIds) {
        await prisma.dataCoverageSegment.create({
          data: {
            organizationId: batch.organizationId,
            deviceId: devId,
            sourceKind: "MANUAL_FILE_IMPORT",
            rangeStart: batch.coverageFrom,
            rangeEnd: batch.coverageTo,
            completeness: "RECEIVED",
            importBatchId: batch.id,
            declaredBy: actorId ?? batch.confirmedBy ?? null,
          },
        });
      }
    } else {
      await prisma.dataCoverageSegment.create({
        data: {
          organizationId: batch.organizationId,
          sourceKind: "MANUAL_FILE_IMPORT",
          rangeStart: batch.coverageFrom,
          rangeEnd: batch.coverageTo,
          completeness: "RECEIVED",
          importBatchId: batch.id,
          declaredBy: actorId ?? batch.confirmedBy ?? null,
        },
      });
    }
  }

  // Process newly inserted events immediately when batch is modest so user sees instant report
  if (insertedIdsAll.length > 0 && insertedIdsAll.length <= 2000) {
    await processIngestedRawEvents({
      organizationId: batch.organizationId,
      rawEventIds: insertedIdsAll,
    });
  }

  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      stage: "COMPLETED",
      insertedEvents: totalInserted,
    },
  });

  await recordAudit({
    organizationId: batch.organizationId,
    actorId: actorId ?? batch.confirmedBy ?? null,
    action: "manual_import.commit",
    entityType: "ImportBatch",
    entityId: batch.id,
    after: { insertedEvents: totalInserted },
  });

  return { batchId: batch.id, insertedEvents: totalInserted };
}

/**
 * §07 Step 14: Authorized Reversal of an Import Batch's processing effects
 * without deleting immutable raw biometric events!
 */
export async function reverseImportBatch(
  actor: AuthenticatedActor,
  batchId: string,
  reason: string,
) {
  const prisma = getPrisma();
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new AppError("NOT_FOUND", "Import batch not found", 404);

  const affectedRaw = await prisma.rawPunchEvent.findMany({
    where: { importBatchId: batch.id, resolvedEmployeeId: { not: null } },
    select: { resolvedEmployeeId: true, occurredAt: true, sourceTimezone: true },
  });

  await prisma.$transaction([
    prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        stage: "REVERSED",
        reversedBy: actor.userId,
        reversedAt: new Date(),
        reverseReason: reason,
      },
    }),
    prisma.dataCoverageSegment.updateMany({
      where: { importBatchId: batch.id },
      data: { supersededById: batch.id },
    }),
  ]);

  // Recompute affected employees/dates so derived sessions & results exclude the reversed batch!
  const empIds = [
    ...new Set(
      affectedRaw
        .map((r) => r.resolvedEmployeeId)
        .filter((x): x is string => Boolean(x)),
    ),
  ];

  if (empIds.length > 0 && affectedRaw.length > 0) {
    const times = affectedRaw.map((r) => r.occurredAt.getTime());
    const minYmd = new Date(Math.min(...times) - 86_400_000).toISOString().slice(0, 10);
    const maxYmd = new Date(Math.max(...times) + 86_400_000).toISOString().slice(0, 10);
    const run = await prisma.calculationRun.create({
      data: {
        organizationId: batch.organizationId,
        kind: "RECALCULATION",
        trigger: `REVERSE_IMPORT:${batch.id}`,
        engineVersion: ENGINE_VERSION,
        requestedBy: actor.userId,
      },
    });
    for (const empId of empIds) {
      await processEmployeeAttendanceWindow({
        organizationId: batch.organizationId,
        employeeId: empId,
        dateFrom: minYmd,
        dateTo: maxYmd,
        calculationRunId: run.id,
      });
    }
    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesTotal: empIds.length,
        employeesDone: empIds.length,
        completedAt: new Date(),
      },
    });
  }

  await recordAudit({
    organizationId: batch.organizationId,
    actorId: actor.userId,
    action: "manual_import.reverse",
    entityType: "ImportBatch",
    entityId: batch.id,
    after: { reason, recomputedEmployees: empIds.length },
  });

  return { reversedBatchId: batch.id, recomputedEmployees: empIds.length };
}
