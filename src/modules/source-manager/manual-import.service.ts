import ExcelJS from "exceljs";
import Papa from "papaparse";
import crypto from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import { recordAudit } from "@/modules/audit/service";
import {
  computeEventFingerprint,
  ingestRawPunchBatch,
} from "@/modules/raw-events/ingestion.service";
import { processEmployeeAttendanceWindow, processIngestedRawEvents } from "@/modules/attendance-engine/processor.service";
import { authorizeAcquisitionIngestion } from "@/modules/source-manager/lock";
import { sha256Hex } from "@/security/crypto";
import type { AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import { ENGINE_VERSION } from "@/shared/contracts/attendance";
import {
  enumerateDatesInclusive,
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

export function mapImportStageToOperationState(
  stage: string,
  explicitState?: string | null,
):
  | "PREVIEWED"
  | "IMPORTING"
  | "APPLIED"
  | "REVERTING"
  | "REVERTED"
  | "REAPPLYING"
  | "FAILED"
  | "REVIEW_REQUIRED" {
  if (
    explicitState === "PREVIEWED" ||
    explicitState === "IMPORTING" ||
    explicitState === "APPLIED" ||
    explicitState === "REVERTING" ||
    explicitState === "REVERTED" ||
    explicitState === "REAPPLYING" ||
    explicitState === "FAILED" ||
    explicitState === "REVIEW_REQUIRED"
  ) {
    return explicitState;
  }
  switch (stage) {
    case "COMPLETED":
      return "APPLIED";
    case "REVERSED":
      return "REVERTED";
    case "PROCESSING":
    case "CONFIRMED":
      return "IMPORTING";
    case "REVERTING":
      return "REVERTING";
    case "REAPPLYING":
      return "REAPPLYING";
    case "FAILED":
      return "FAILED";
    case "REVIEW_REQUIRED":
      return "REVIEW_REQUIRED";
    default:
      return "PREVIEWED";
  }
}

export function detectFormat(fileName: string): "DAT" | "LOG" | "TXT" | "CSV" | "XLSX" {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".xlsx") return "XLSX";
  if (ext === ".csv") return "CSV";
  if (ext === ".dat") return "DAT";
  if (ext === ".log") return "LOG";
  return "TXT";
}

export async function parseRowsFromBuffer(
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
  const normalizeDelimitedCols = (parts: string[]): string[] => {
    const trimmed = parts.map((p) => p.trim());
    // Join split ZKTeco space-separated date + time columns (`2026-12-01` + `08:00:00`)
    if (
      trimmed.length >= 3 &&
      /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(trimmed[1] ?? "") &&
      /^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed[2] ?? "")
    ) {
      return [
        trimmed[0] ?? "",
        `${trimmed[1]} ${trimmed[2]}`,
        ...trimmed.slice(3),
      ];
    }
    return trimmed;
  };

  if (format === "DAT" || format === "LOG") {
    return text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => ({
        raw: line,
        cols: line.includes("\t")
          ? normalizeDelimitedCols(line.split("\t"))
          : normalizeDelimitedCols(line.split(/\s{2,}|\s+/)),
      }));
  }

  const parsed = Papa.parse<Record<string, string>>(text.trim(), {
    header: true,
    skipEmptyLines: true,
  });
  if (
    parsed.meta.fields &&
    parsed.meta.fields.length > 1 &&
    !parsed.meta.fields.some((f) => /^\d{4}[-/]\d{2}[-/]\d{2}/.test(f))
  ) {
    return parsed.data.map((r) => ({ raw: JSON.stringify(r), cols: r }));
  }

  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => ({
      raw: line,
      cols: line.includes(",")
        ? normalizeDelimitedCols(line.split(","))
        : line.includes("\t")
          ? normalizeDelimitedCols(line.split("\t"))
          : normalizeDelimitedCols(line.split(/\s{2,}|\s+/)),
    }));
}

function autoResolveObjectField(
  cols: Record<string, string>,
  candidates: string[],
): string | null {
  for (const key of candidates) {
    if (cols[key] !== undefined && cols[key].trim() !== "") {
      return cols[key].trim();
    }
  }
  const lowerMap = new Map(
    Object.entries(cols).map(([k, v]) => [k.trim().toLowerCase(), v]),
  );
  for (const key of candidates) {
    const val = lowerMap.get(key.toLowerCase());
    if (val !== undefined && val.trim() !== "") {
      return val.trim();
    }
  }
  return null;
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
  input: z.infer<typeof PreviewImportSchema> & {
    importSessionGroupId?: string | null;
    saveDeviceProfile?: boolean;
  },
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
  const defaultDev = input.defaultDeviceId
    ? await prisma.device.findUnique({ where: { id: input.defaultDeviceId } })
    : null;
  const effectiveTemplateId =
    input.templateId ?? defaultDev?.defaultImportTemplateId ?? null;
  const template = effectiveTemplateId
    ? await prisma.importTemplate.findUnique({
        where: { id: effectiveTemplateId },
      })
    : null;
  const savedDeviceProfile =
    (defaultDev?.importProfile as
      | { columnMapping?: z.infer<typeof PreviewImportSchema>["columnMapping"] }
      | null
      | undefined) ?? null;

  const defaultMapping =
    input.columnMapping ??
    savedDeviceProfile?.columnMapping ??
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

  // Preload devices, mappings, employees, and locked periods for preview validation
  const [devices, mappings, employees, priorSameHashBatch, lockedPeriods] =
    await Promise.all([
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
      prisma.attendancePeriod.findMany({
        where: { organizationId: input.organizationId, lockState: "LOCKED" },
        select: { dateFrom: true, dateTo: true },
      }),
    ]);

  const lockedDatesSet = new Set<string>();
  for (const lp of lockedPeriods) {
    for (const d of enumerateDatesInclusive(
      lp.dateFrom.toISOString().slice(0, 10),
      lp.dateTo.toISOString().slice(0, 10),
    )) {
      lockedDatesSet.add(d);
    }
  }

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
  let crossSourceDuplicateRows = 0;
  let unknownEmployees = 0;
  let unknownDevices = 0;
  let missingTimestamps = 0;
  let inPeriodRows = 0;
  let beforePeriodRows = 0;
  let afterPeriodRows = 0;
  let lockedConflictCount = 0;
  const unknownPinSet = new Set<string>();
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
      (!Array.isArray(r.cols)
        ? autoResolveObjectField(r.cols, [
            "emp_code",
            "pin",
            "ac_no",
            "ac-no.",
            "badge_number",
            "employee_code",
            "userid",
            "user_id",
            "رقم البصمة",
            "كود الموظف",
          ])
        : r.cols[0]?.trim() ?? null);
    const ts =
      readMappedField(r.cols, defaultMapping.timestamp) ??
      (!Array.isArray(r.cols)
        ? autoResolveObjectField(r.cols, [
            "punch_time",
            "timestamp",
            "time",
            "datetime",
            "date/time",
            "checktime",
            "وقت البصمة",
            "التاريخ والوقت",
          ])
        : r.cols[1]?.trim() ?? null);
    const rawStatus =
      readMappedField(r.cols, defaultMapping.rawStatus) ??
      (!Array.isArray(r.cols)
        ? autoResolveObjectField(r.cols, [
            "punch_state",
            "status",
            "state",
            "checktype",
            "الحالة",
          ])
        : r.cols[2]?.trim() ?? null);
    const verifyMethod =
      readMappedField(r.cols, defaultMapping.verifyMethod) ??
      (!Array.isArray(r.cols)
        ? autoResolveObjectField(r.cols, ["verify_type", "verify", "sensorid"])
        : r.cols[3]?.trim() ?? null);
    const deviceSerial =
      readMappedField(r.cols, defaultMapping.deviceSerial) ??
      (!Array.isArray(r.cols)
        ? autoResolveObjectField(r.cols, ["terminal_sn", "device_serial", "sn"])
        : null);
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
    let occurredLocalYmd: string | null = null;
    if (ts) {
      try {
        occurredUtc = parseSourceTimestamp(ts, input.timezone).utc;
        occurredLocalYmd = formatLocalDate(
          utcToLocalParts(occurredUtc, input.timezone),
        );
        affectedDates.add(occurredLocalYmd);
        if (input.coverageFromDate && input.coverageToDate) {
          if (occurredLocalYmd < input.coverageFromDate) {
            beforePeriodRows += 1;
          } else if (occurredLocalYmd > input.coverageToDate) {
            afterPeriodRows += 1;
          } else {
            inPeriodRows += 1;
          }
        }
        if (lockedDatesSet.has(occurredLocalYmd)) {
          lockedConflictCount += 1;
        }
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
        if (unknownPinSet.size < 25) unknownPinSet.add(pin);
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
          select: { id: true, sourceKind: true },
        });
        if (existingFp) {
          if (existingFp.sourceKind !== "MANUAL_FILE_IMPORT") {
            status = "CANDIDATE_DUPLICATE";
            crossSourceDuplicateRows += 1;
            duplicateRows += 1;
          } else {
            status = priorSameHashBatch
              ? "DUPLICATE_EXISTING"
              : "CANDIDATE_DUPLICATE";
            duplicateRows += 1;
          }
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

  const outOfPeriodCount = beforePeriodRows + afterPeriodRows;
  const stats = {
    alreadyImportedFileBatchId: priorSameHashBatch?.id ?? null,
    totalRows: rawRows.length,
    validRows,
    invalidRows,
    duplicateRows,
    crossSourceDuplicateRows,
    unknownEmployees,
    unknownPinSamples: [...unknownPinSet],
    unknownDevices,
    missingTimestamps,
    inPeriodRows,
    beforePeriodRows,
    afterPeriodRows,
    outOfPeriodCount,
    lockedConflictCount,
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

  // Persist customized import column mapping on the device when requested (§05)
  if (input.saveDeviceProfile && input.defaultDeviceId && input.columnMapping) {
    await prisma.device.update({
      where: { id: input.defaultDeviceId },
      data: {
        importProfile: {
          columnMapping: input.columnMapping,
          format,
          updatedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
  }

  const batch = await prisma.importBatch.create({
    data: {
      organizationId: input.organizationId,
      importSessionGroupId: input.importSessionGroupId ?? null,
      fileName: input.fileName,
      fileSize: buf.byteLength,
      fileHash,
      storagePath,
      detectedFormat: format,
      templateId: effectiveTemplateId,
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
      outOfPeriodCount,
      lockedConflictCount,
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

  // §02, §05 & §08 Manual File Import is ALWAYS available alongside Automatic Sync
  // (blocked only during explicit maintenance freeze or if manualImportEnabled = false)!
  const authz = await authorizeAcquisitionIngestion(
    prisma,
    "MANUAL_FILE_IMPORT",
  );

  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      isPreviewOnly: false,
      stage: "CONFIRMED",
      confirmedBy: actor.userId,
      confirmedAt: new Date(),
      sourceConfigVersion: authz.configVersion,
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

    // Skip rows whose exact fingerprint already exists from an overlapping MANUAL_FILE_IMPORT batch,
    // while allowing cross-method rows (e.g. ZKBIO_TIME -> MANUAL_FILE_IMPORT) through to `ingestRawPunchBatch`
    // so §08 Cross-Method Reconciliation links CONFIRMED_DUPLICATE & preserves both sources' provenance!
    const fps = rows.map((r) => r.fingerprint).filter((x): x is string => Boolean(x));
    const existingSameSourceByFp =
      fps.length > 0
        ? await prisma.rawPunchEvent.findMany({
            where: {
              organizationId: batch.organizationId,
              sourceKind: "MANUAL_FILE_IMPORT",
              fingerprint: { in: fps },
            },
            select: { fingerprint: true, id: true },
          })
        : [];
    const existingSameSourceFpSet = new Set(
      existingSameSourceByFp.map((e) => e.fingerprint),
    );

    // §09 CRITICAL: Record many-to-many contribution provenance for overlapping same-source
    // events so reverting an earlier batch preserves events also delivered by this batch!
    if (existingSameSourceByFp.length > 0) {
      await prisma.importBatchEventContribution.createMany({
        data: existingSameSourceByFp.map((e) => ({
          organizationId: batch.organizationId,
          importBatchId: batch.id,
          rawEventId: e.id,
          isActive: true,
          sourceKind: "MANUAL_FILE_IMPORT" as const,
        })),
        skipDuplicates: true,
      });
    }

    const eventsToIngest = rows
      .filter((r) => !existingSameSourceFpSet.has(r.fingerprint ?? ""))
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
      if (res.insertedEventIds.length > 0) {
        await prisma.importBatchEventContribution.createMany({
          data: res.insertedEventIds.map((rawEventId) => ({
            organizationId: batch.organizationId,
            importBatchId: batch.id,
            rawEventId,
            isActive: true,
            sourceKind: "MANUAL_FILE_IMPORT" as const,
          })),
          skipDuplicates: true,
        });
      }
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

  // Also trigger scoped recalculation across the declared coverage window so zero-punch days
  // and cross-method provenance updates reflect the newly imported coverage!
  if (batch.coverageFrom && batch.coverageTo) {
    const covFromYmd = formatLocalDate(
      utcToLocalParts(batch.coverageFrom, batch.timezone || "Africa/Cairo"),
    );
    const covToYmd = formatLocalDate(
      utcToLocalParts(
        new Date(batch.coverageTo.getTime() - 1000),
        batch.timezone || "Africa/Cairo",
      ),
    );
    await triggerEventDrivenRecalculation({
      organizationId: batch.organizationId,
      triggerReason: "MANUAL_IMPORT",
      dateFrom: covFromYmd,
      dateTo: covToYmd,
      requestedBy: actorId ?? batch.confirmedBy ?? null,
    });
  }

  const now = new Date();
  await prisma.importBatch.update({
    where: { id: batch.id },
    data: {
      stage: "COMPLETED",
      operationState: "APPLIED",
      insertedEvents: totalInserted,
      lastOperationAt: now,
    },
  });

  await prisma.importOperationLog.create({
    data: {
      organizationId: batch.organizationId,
      importSessionId: batch.importSessionGroupId ?? null,
      importBatchId: batch.id,
      operation: "IMPORT",
      status: "SUCCEEDED",
      actorId: actorId ?? batch.confirmedBy ?? null,
      reason: "Confirmed manual attendance file import",
      affectedTransactions: totalInserted,
      completedAt: now,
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

async function computeBatchAffectedScope(batchIds: string[]) {
  const prisma = getPrisma();
  const batches = await prisma.importBatch.findMany({
    where: { id: { in: batchIds } },
  });
  if (batches.length === 0) {
    throw new AppError("NOT_FOUND", "Import batch not found", 404);
  }
  const orgId = batches[0]!.organizationId;
  const tz = batches[0]!.timezone || "Africa/Cairo";

  const [contribs, directRaw, batchAdjustments] = await Promise.all([
    prisma.importBatchEventContribution.findMany({
      where: { importBatchId: { in: batchIds } },
      select: { importBatchId: true, rawEventId: true, isActive: true },
    }),
    prisma.rawPunchEvent.findMany({
      where: { importBatchId: { in: batchIds } },
      select: { id: true, resolvedEmployeeId: true, occurredAt: true, sourceTimezone: true },
    }),
    prisma.attendanceAdjustment.findMany({
      where: { importBatchId: { in: batchIds } },
      select: { id: true, employeeId: true, businessDate: true, status: true },
    }),
  ]);

  const rawIdSet = new Set<string>([
    ...contribs.map((c) => c.rawEventId),
    ...directRaw.map((r) => r.id),
  ]);

  const allRaw =
    rawIdSet.size > 0
      ? await prisma.rawPunchEvent.findMany({
          where: { id: { in: [...rawIdSet] } },
          select: {
            id: true,
            resolvedEmployeeId: true,
            occurredAt: true,
            sourceTimezone: true,
            importBatchId: true,
          },
        })
      : [];

  // Detect surviving events from other active batches or ZKBio Time / other sources (§09)
  const [otherContribs, dupLinks] = await Promise.all([
    rawIdSet.size > 0
      ? prisma.importBatchEventContribution.findMany({
          where: {
            rawEventId: { in: [...rawIdSet] },
            importBatchId: { notIn: batchIds },
            isActive: true,
          },
          select: { rawEventId: true },
        })
      : Promise.resolve([]),
    rawIdSet.size > 0
      ? prisma.eventDuplicateLink.findMany({
          where: {
            primaryEventId: { in: [...rawIdSet] },
            status: "CONFIRMED_DUPLICATE",
          },
          select: { primaryEventId: true, duplicateEventId: true },
        })
      : Promise.resolve([]),
  ]);
  const survivingEventIds = new Set<string>([
    ...otherContribs.map((c) => c.rawEventId),
    ...dupLinks.map((d) => d.primaryEventId),
  ]);

  const empIds = new Set<string>();
  const dateSet = new Set<string>();

  for (const r of allRaw) {
    if (r.resolvedEmployeeId) empIds.add(r.resolvedEmployeeId);
    const localYmd = formatLocalDate(utcToLocalParts(r.occurredAt, r.sourceTimezone || tz));
    dateSet.add(localYmd);
    // Include adjacent cross-midnight business dates (-1d / +1d)
    const prevYmd = new Date(r.occurredAt.getTime() - 86_400_000).toISOString().slice(0, 10);
    const nextYmd = new Date(r.occurredAt.getTime() + 86_400_000).toISOString().slice(0, 10);
    dateSet.add(prevYmd);
    dateSet.add(nextYmd);
  }
  for (const adj of batchAdjustments) {
    empIds.add(adj.employeeId);
    dateSet.add(adj.businessDate.toISOString().slice(0, 10));
  }
  for (const b of batches) {
    if (b.declaredStartDate && b.declaredEndDate) {
      for (const d of enumerateDatesInclusive(b.declaredStartDate, b.declaredEndDate)) {
        dateSet.add(d);
      }
    } else if (b.coverageFrom && b.coverageTo) {
      const f = formatLocalDate(utcToLocalParts(b.coverageFrom, b.timezone || tz));
      const t = formatLocalDate(
        utcToLocalParts(new Date(b.coverageTo.getTime() - 1000), b.timezone || tz),
      );
      if (f <= t) {
        for (const d of enumerateDatesInclusive(f, t)) dateSet.add(d);
      }
    }
  }

  const affectedDates = [...dateSet].sort();
  const minDate = affectedDates[0] ?? null;
  const maxDate = affectedDates[affectedDates.length - 1] ?? null;

  // Detect locked periods overlapping affected dates (§12)
  const lockedPeriods =
    minDate && maxDate
      ? await prisma.attendancePeriod.findMany({
          where: {
            organizationId: orgId,
            lockState: "LOCKED",
            dateFrom: { lte: new Date(`${maxDate}T00:00:00.000Z`) },
            dateTo: { gte: new Date(`${minDate}T00:00:00.000Z`) },
          },
          select: { id: true, code: true, name: true, dateFrom: true, dateTo: true },
        })
      : [];

  // Detect unrelated subsequent adjustments that directly reference a raw event in these batches (§06)
  const dependentAdjustments =
    rawIdSet.size > 0
      ? await prisma.attendanceAdjustment.findMany({
          where: {
            organizationId: orgId,
            targetRawEventId: { in: [...rawIdSet] },
            OR: [{ importBatchId: null }, { importBatchId: { notIn: batchIds } }],
            revertedAt: null,
          },
          select: { id: true, employeeId: true, businessDate: true, kind: true, reason: true },
        })
      : [];

  return {
    orgId,
    batches,
    rawIds: [...rawIdSet],
    affectedEmployeeIds: [...empIds],
    affectedDates,
    minDate,
    maxDate,
    lockedPeriods,
    dependentAdjustments,
    survivingCrossSourceCount: survivingEventIds.size,
    batchAdjustmentIds: batchAdjustments.map((a) => a.id),
  };
}

async function syncParentSessionStatus(sessionId: string | null | undefined) {
  if (!sessionId) return;
  const prisma = getPrisma();
  const children = await prisma.importBatch.findMany({
    where: { importSessionGroupId: sessionId },
    select: { stage: true, operationState: true },
  });
  if (children.length === 0) return;
  const states = children.map((c) => mapImportStageToOperationState(c.stage, c.operationState));
  const allReverted = states.every((s) => s === "REVERTED");
  const allApplied = states.every((s) => s === "APPLIED");
  const anyFailed = states.some((s) => s === "FAILED");
  const status = anyFailed
    ? "FAILED"
    : allReverted
      ? "REVERTED"
      : allApplied
        ? "APPLIED"
        : "PARTIALLY_REVERTED";
  await prisma.importSession.updateMany({
    where: { id: sessionId },
    data: { status, lastOperationAt: new Date() },
  });
}

/**
 * §06 & §07 Preview Impact before Revert or Reapply (non-mutating).
 */
export async function previewImportOperationImpact(
  actor: AuthenticatedActor,
  params: { batchId?: string; sessionId?: string; operation: "REVERT" | "REAPPLY" },
) {
  const prisma = getPrisma();
  let batchIds: string[] = [];
  if (params.sessionId) {
    const children = await prisma.importBatch.findMany({
      where: { importSessionGroupId: params.sessionId },
      select: { id: true },
    });
    batchIds = children.map((c) => c.id);
  } else if (params.batchId) {
    batchIds = [params.batchId];
  }
  if (batchIds.length === 0) {
    throw new AppError("NOT_FOUND", "Target import batch or session not found", 404);
  }

  const scope = await computeBatchAffectedScope(batchIds);
  const devices = await prisma.device.findMany({
    where: {
      id: {
        in: scope.batches
          .map((b) => b.defaultDeviceId)
          .filter((x): x is string => Boolean(x)),
      },
    },
    select: { id: true, code: true, name: true, mode: true },
  });
  const devMap = new Map(devices.map((d) => [d.id, d]));

  const hasReplayData = scope.batches.every(
    (b) => scope.rawIds.length > 0 || b.replayPayload !== null || b.insertedEvents >= 0,
  );

  return {
    operation: params.operation,
    sessionId: params.sessionId ?? scope.batches[0]?.importSessionGroupId ?? null,
    batches: scope.batches.map((b) => ({
      id: b.id,
      fileName: b.fileName,
      device: b.defaultDeviceId ? devMap.get(b.defaultDeviceId) ?? null : null,
      declaredStartDate: b.declaredStartDate,
      declaredEndDate: b.declaredEndDate,
      operationState: mapImportStageToOperationState(b.stage, b.operationState),
      insertedEvents: b.insertedEvents,
    })),
    affectedTransactions: scope.rawIds.length,
    affectedEmployees: scope.affectedEmployeeIds.length,
    affectedDates: scope.affectedDates,
    batchAdjustmentsCount: scope.batchAdjustmentIds.length,
    survivingCrossSourceEvents: scope.survivingCrossSourceCount,
    dependentCorrectionsCount: scope.dependentAdjustments.length,
    lockedPeriods: scope.lockedPeriods.map((lp) => ({
      id: lp.id,
      code: lp.code,
      name: lp.name,
      dateFrom: lp.dateFrom.toISOString().slice(0, 10),
      dateTo: lp.dateTo.toISOString().slice(0, 10),
    })),
    blockedByLockedPeriod: scope.lockedPeriods.length > 0,
    canReapply: hasReplayData,
    requestedBy: actor.userId,
  };
}

/**
 * §06 Git-Style Revert of an Import Batch's effective contribution
 * without deleting immutable raw biometric events or unrelated subsequent changes!
 */
export async function reverseImportBatch(
  actor: AuthenticatedActor,
  batchId: string,
  reason: string,
) {
  const prisma = getPrisma();
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new AppError("NOT_FOUND", "Import batch not found", 404);

  const curState = mapImportStageToOperationState(batch.stage, batch.operationState);
  if (curState === "REVERTING" || curState === "REAPPLYING" || curState === "IMPORTING") {
    throw new AppError(
      "OPERATION_IN_PROGRESS",
      `Import batch is currently ${curState}; wait for the active operation to complete.`,
      409,
    );
  }
  if (curState === "REVERTED") {
    return {
      reversedBatchId: batch.id,
      recomputedEmployees: 0,
      alreadyReverted: true,
    };
  }

  const scope = await computeBatchAffectedScope([batch.id]);
  if (scope.lockedPeriods.length > 0) {
    throw new AppError(
      "LOCKED_PERIOD_CONFLICT",
      `Cannot revert import batch because it overlaps locked attendance period(s): ${scope.lockedPeriods.map((p) => p.code).join(", ")}.`,
      409,
      { lockedPeriods: scope.lockedPeriods },
    );
  }

  const now = new Date();
  const opLog = await prisma.importOperationLog.create({
    data: {
      organizationId: batch.organizationId,
      importSessionId: batch.importSessionGroupId ?? null,
      importBatchId: batch.id,
      operation: "REVERT",
      status: "RUNNING",
      actorId: actor.userId,
      reason,
      affectedEmployees: scope.affectedEmployeeIds.length,
      affectedTransactions: scope.rawIds.length,
      affectedDates: scope.affectedDates,
      startedAt: now,
    },
  });

  try {
    // 1. Atomic concurrency transition & deactivation of contributions + batch-specific adjustments + coverage
    await prisma.$transaction([
      prisma.importBatch.update({
        where: { id: batch.id },
        data: {
          stage: "REVERTING",
          operationState: "REVERTING",
          lastOperationAt: now,
        },
      }),
      prisma.importBatchEventContribution.updateMany({
        where: { importBatchId: batch.id },
        data: { isActive: false },
      }),
      prisma.attendanceAdjustment.updateMany({
        where: { importBatchId: batch.id },
        data: { revertedAt: now },
      }),
      prisma.dataCoverageSegment.updateMany({
        where: { importBatchId: batch.id },
        data: { supersededById: batch.id },
      }),
    ]);

    // 2. Flag unrelated subsequent corrections that directly depended on a reverted raw event (§06)
    for (const dep of scope.dependentAdjustments) {
      await prisma.attendanceException.upsert({
        where: { dedupKey: `REVERT_DEP:${batch.id}:${dep.id}` },
        update: { status: "OPEN", updatedAt: now },
        create: {
          organizationId: batch.organizationId,
          type: "REVERT_DEPENDENT_CORRECTION",
          severity: "HIGH",
          status: "OPEN",
          dedupKey: `REVERT_DEP:${batch.id}:${dep.id}`,
          employeeId: dep.employeeId,
          businessDate: dep.businessDate,
          explanation: `Subsequent manual correction (${dep.kind}) depends on an event from reverted import batch ${batch.fileName}. Preserved for authorized review.`,
          suggestedResolution: "Review dependent adjustment or reapply the import batch",
          details: { importBatchId: batch.id, adjustmentId: dep.id, reason: dep.reason },
        },
      });
    }

    // 3. Recompute all affected employees across padded cross-midnight date window using Canonical Engine
    if (scope.affectedEmployeeIds.length > 0 && scope.minDate && scope.maxDate) {
      const run = await prisma.calculationRun.create({
        data: {
          organizationId: batch.organizationId,
          kind: "RECALCULATION",
          trigger: `REVERSE_IMPORT:${batch.id}`,
          engineVersion: ENGINE_VERSION,
          requestedBy: actor.userId,
        },
      });
      for (const empId of scope.affectedEmployeeIds) {
        await processEmployeeAttendanceWindow({
          organizationId: batch.organizationId,
          employeeId: empId,
          dateFrom: scope.minDate,
          dateTo: scope.maxDate,
          calculationRunId: run.id,
        });
      }
      await prisma.calculationRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCEEDED",
          employeesTotal: scope.affectedEmployeeIds.length,
          employeesDone: scope.affectedEmployeeIds.length,
          completedAt: new Date(),
        },
      });
    }

    const doneAt = new Date();
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        stage: "REVERSED",
        operationState: "REVERTED",
        reversedBy: actor.userId,
        reversedAt: doneAt,
        reverseReason: reason,
        revertCount: { increment: 1 },
        lastOperationAt: doneAt,
      },
    });
    await syncParentSessionStatus(batch.importSessionGroupId);

    await prisma.importOperationLog.update({
      where: { id: opLog.id },
      data: {
        status: "SUCCEEDED",
        completedAt: doneAt,
        summary: {
          recomputedEmployees: scope.affectedEmployeeIds.length,
          survivingCrossSourceEvents: scope.survivingCrossSourceCount,
          flaggedDependentCorrections: scope.dependentAdjustments.length,
        },
      },
    });

    await recordAudit({
      organizationId: batch.organizationId,
      actorId: actor.userId,
      action: "manual_import.reverse",
      entityType: "ImportBatch",
      entityId: batch.id,
      after: {
        reason,
        recomputedEmployees: scope.affectedEmployeeIds.length,
        survivingCrossSourceEvents: scope.survivingCrossSourceCount,
      },
    });

    return {
      reversedBatchId: batch.id,
      recomputedEmployees: scope.affectedEmployeeIds.length,
      survivingCrossSourceEvents: scope.survivingCrossSourceCount,
      flaggedDependentCorrections: scope.dependentAdjustments.length,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { stage: "FAILED", operationState: "FAILED", errorMessage: msg },
    });
    await prisma.importOperationLog.update({
      where: { id: opLog.id },
      data: { status: "FAILED", errorMessage: msg, completedAt: new Date() },
    });
    throw err;
  }
}

/**
 * §07 Git-Style Reapply of a previously reverted Import Batch using its preserved
 * approved dataset (exclusions, employee rejections, and recorded adjustments remain intact!).
 */
export async function reapplyImportBatch(
  actor: AuthenticatedActor,
  batchId: string,
  reason: string,
) {
  const prisma = getPrisma();
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw new AppError("NOT_FOUND", "Import batch not found", 404);

  const curState = mapImportStageToOperationState(batch.stage, batch.operationState);
  if (curState === "REVERTING" || curState === "REAPPLYING" || curState === "IMPORTING") {
    throw new AppError(
      "OPERATION_IN_PROGRESS",
      `Import batch is currently ${curState}; wait for the active operation to complete.`,
      409,
    );
  }
  if (curState === "APPLIED") {
    return {
      reappliedBatchId: batch.id,
      recomputedEmployees: 0,
      alreadyApplied: true,
    };
  }
  if (curState !== "REVERTED" && curState !== "FAILED") {
    throw new AppError(
      "INVALID_STATE",
      `Only REVERTED or FAILED batches can be reapplied (current state: ${curState}).`,
      409,
    );
  }

  const scope = await computeBatchAffectedScope([batch.id]);
  if (scope.lockedPeriods.length > 0) {
    throw new AppError(
      "LOCKED_PERIOD_CONFLICT",
      `Cannot reapply import batch because it overlaps locked attendance period(s): ${scope.lockedPeriods.map((p) => p.code).join(", ")}.`,
      409,
      { lockedPeriods: scope.lockedPeriods },
    );
  }

  const now = new Date();
  const opLog = await prisma.importOperationLog.create({
    data: {
      organizationId: batch.organizationId,
      importSessionId: batch.importSessionGroupId ?? null,
      importBatchId: batch.id,
      operation: "REAPPLY",
      status: "RUNNING",
      actorId: actor.userId,
      reason,
      affectedEmployees: scope.affectedEmployeeIds.length,
      affectedTransactions: scope.rawIds.length,
      affectedDates: scope.affectedDates,
      startedAt: now,
    },
  });

  try {
    // 1. Reactivate ONLY the approved event contributions & batch-scoped adjustments
    //    (rejected employees and excluded rows were never added to contributions or adjustments!)
    await prisma.$transaction([
      prisma.importBatch.update({
        where: { id: batch.id },
        data: {
          stage: "REAPPLYING",
          operationState: "REAPPLYING",
          errorMessage: null,
          lastOperationAt: now,
        },
      }),
      prisma.importBatchEventContribution.updateMany({
        where: { importBatchId: batch.id },
        data: { isActive: true },
      }),
      prisma.attendanceAdjustment.updateMany({
        where: { importBatchId: batch.id },
        data: { revertedAt: null },
      }),
      // Restore coverage evidence as RECEIVED (never auto-upgrade to VERIFIED_COMPLETE per §11)
      prisma.dataCoverageSegment.updateMany({
        where: { importBatchId: batch.id },
        data: { supersededById: null, completeness: "RECEIVED" },
      }),
    ]);

    // Ensure legacy batches created before ImportBatchEventContribution also have active rows
    if (scope.rawIds.length > 0) {
      await prisma.importBatchEventContribution.createMany({
        data: scope.rawIds.map((rawEventId) => ({
          organizationId: batch.organizationId,
          importBatchId: batch.id,
          rawEventId,
          isActive: true,
          sourceKind: "MANUAL_FILE_IMPORT" as const,
        })),
        skipDuplicates: true,
      });
    }

    // 2. Recompute affected employees using Canonical Attendance Engine
    if (scope.affectedEmployeeIds.length > 0 && scope.minDate && scope.maxDate) {
      const run = await prisma.calculationRun.create({
        data: {
          organizationId: batch.organizationId,
          kind: "RECALCULATION",
          trigger: `REAPPLY_IMPORT:${batch.id}`,
          engineVersion: ENGINE_VERSION,
          requestedBy: actor.userId,
        },
      });
      for (const empId of scope.affectedEmployeeIds) {
        await processEmployeeAttendanceWindow({
          organizationId: batch.organizationId,
          employeeId: empId,
          dateFrom: scope.minDate,
          dateTo: scope.maxDate,
          calculationRunId: run.id,
        });
      }
      await prisma.calculationRun.update({
        where: { id: run.id },
        data: {
          status: "SUCCEEDED",
          employeesTotal: scope.affectedEmployeeIds.length,
          employeesDone: scope.affectedEmployeeIds.length,
          completedAt: new Date(),
        },
      });
    }

    const doneAt = new Date();
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        stage: "COMPLETED",
        operationState: "APPLIED",
        reapplyCount: { increment: 1 },
        lastOperationAt: doneAt,
      },
    });
    await syncParentSessionStatus(batch.importSessionGroupId);

    await prisma.importOperationLog.update({
      where: { id: opLog.id },
      data: {
        status: "SUCCEEDED",
        completedAt: doneAt,
        summary: {
          recomputedEmployees: scope.affectedEmployeeIds.length,
          restoredTransactions: scope.rawIds.length,
          restoredAdjustments: scope.batchAdjustmentIds.length,
        },
      },
    });

    await recordAudit({
      organizationId: batch.organizationId,
      actorId: actor.userId,
      action: "manual_import.reapply",
      entityType: "ImportBatch",
      entityId: batch.id,
      after: {
        reason,
        recomputedEmployees: scope.affectedEmployeeIds.length,
        restoredTransactions: scope.rawIds.length,
      },
    });

    return {
      reappliedBatchId: batch.id,
      recomputedEmployees: scope.affectedEmployeeIds.length,
      restoredTransactions: scope.rawIds.length,
      restoredAdjustments: scope.batchAdjustmentIds.length,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { stage: "FAILED", operationState: "FAILED", errorMessage: msg },
    });
    await prisma.importOperationLog.update({
      where: { id: opLog.id },
      data: { status: "FAILED", errorMessage: msg, completedAt: new Date() },
    });
    throw err;
  }
}

export async function revertImportSession(
  actor: AuthenticatedActor,
  sessionId: string,
  reason: string,
) {
  const prisma = getPrisma();
  const children = await prisma.importBatch.findMany({
    where: { importSessionGroupId: sessionId },
    orderBy: { createdAt: "asc" },
  });
  if (children.length === 0) {
    throw new AppError("NOT_FOUND", "Import session not found", 404);
  }
  // Pre-validate locked periods across the entire session atomically before mutating any child
  const scope = await computeBatchAffectedScope(children.map((c) => c.id));
  if (scope.lockedPeriods.length > 0) {
    throw new AppError(
      "LOCKED_PERIOD_CONFLICT",
      `Cannot revert import session because it overlaps locked attendance period(s): ${scope.lockedPeriods.map((p) => p.code).join(", ")}.`,
      409,
      { lockedPeriods: scope.lockedPeriods },
    );
  }
  const results = [];
  for (const child of children) {
    const res = await reverseImportBatch(actor, child.id, reason);
    results.push(res);
  }
  await syncParentSessionStatus(sessionId);
  return { sessionId, revertedBatches: results.length, results };
}

export async function reapplyImportSession(
  actor: AuthenticatedActor,
  sessionId: string,
  reason: string,
) {
  const prisma = getPrisma();
  const children = await prisma.importBatch.findMany({
    where: { importSessionGroupId: sessionId },
    orderBy: { createdAt: "asc" },
  });
  if (children.length === 0) {
    throw new AppError("NOT_FOUND", "Import session not found", 404);
  }
  const scope = await computeBatchAffectedScope(children.map((c) => c.id));
  if (scope.lockedPeriods.length > 0) {
    throw new AppError(
      "LOCKED_PERIOD_CONFLICT",
      `Cannot reapply import session because it overlaps locked attendance period(s): ${scope.lockedPeriods.map((p) => p.code).join(", ")}.`,
      409,
      { lockedPeriods: scope.lockedPeriods },
    );
  }
  const results = [];
  for (const child of children) {
    const res = await reapplyImportBatch(actor, child.id, reason);
    results.push(res);
  }
  await syncParentSessionStatus(sessionId);
  return { sessionId, reappliedBatches: results.length, results };
}

/**
 * §04 Server-side paginated Git-style Import History (replaces latest-50 limit!).
 */
export async function listImportHistoryPaginated(params: {
  organizationId?: string;
  page?: number;
  pageSize?: number;
  search?: string;
  deviceId?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const prisma = getPrisma();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const where: Prisma.ImportBatchWhereInput = {};
  if (params.organizationId) where.organizationId = params.organizationId;
  if (params.deviceId) where.defaultDeviceId = params.deviceId;
  if (params.search?.trim()) {
    where.OR = [
      { fileName: { contains: params.search.trim(), mode: "insensitive" } },
      { declaredStartDate: { contains: params.search.trim() } },
      { declaredEndDate: { contains: params.search.trim() } },
    ];
  }
  if (params.status && params.status !== "ALL") {
    if (params.status === "APPLIED") {
      where.OR = [{ operationState: "APPLIED" }, { stage: "COMPLETED" }];
    } else if (params.status === "REVERTED") {
      where.OR = [{ operationState: "REVERTED" }, { stage: "REVERSED" }];
    } else {
      where.operationState = params.status;
    }
  }
  if (params.dateFrom || params.dateTo) {
    where.createdAt = {
      ...(params.dateFrom ? { gte: new Date(`${params.dateFrom}T00:00:00.000Z`) } : {}),
      ...(params.dateTo ? { lte: new Date(`${params.dateTo}T23:59:59.999Z`) } : {}),
    };
  }

  const [total, items, devices, sessions, logs] = await Promise.all([
    prisma.importBatch.count({ where }),
    prisma.importBatch.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.device.findMany({
      select: { id: true, code: true, name: true, mode: true, serialNumber: true },
    }),
    prisma.importSession.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.importOperationLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  const devMap = new Map(devices.map((d) => [d.id, d]));
  const sessionMap = new Map(sessions.map((s) => [s.id, s]));

  const enriched = items.map((b) => {
    const dev = b.defaultDeviceId ? devMap.get(b.defaultDeviceId) ?? null : null;
    const sess = b.importSessionGroupId
      ? sessionMap.get(b.importSessionGroupId) ?? null
      : null;
    return {
      ...b,
      operationState: mapImportStageToOperationState(b.stage, b.operationState),
      device: dev,
      session: sess,
    };
  });

  return {
    items: enriched,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    sessions,
    operationLogs: logs,
  };
}

// =============================================================================
// §05, §08 & §16 Simplified Multi-Device File Import Session (Analyze & Confirm)
// -----------------------------------------------------------------------------
//  - Single unified session across configured hospital devices (IN-01 Entrance,
//    OUT-01 Exit, plus any additional active devices).
//  - Preserves boundary events outside `[periodStartDate, periodEndDate]` (such as
//    Dec 16 02:00 checkouts closing Dec 15 overnight shifts!).
//  - Warns clearly when an Entry or Exit counterpart device file is missing
//    (keeping coverage PARTIAL so zero false absences or premature missing-outs occur!).
//  - Protects locked periods and triggers immediate coalesced attendance calculation!
// =============================================================================

export const AnalyzeMultiDeviceImportSchema = z.object({
  organizationId: z.string().uuid(),
  periodStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  timezone: z.string().default("Africa/Cairo"),
  saveDeviceProfiles: z.boolean().default(true),
  files: z
    .array(
      z.object({
        deviceId: z.string().uuid(),
        fileName: z.string().min(1).max(255),
        contentBase64: z.string().min(1).max(36 * 1024 * 1024),
        format: z
          .enum(["AUTO", "DAT", "LOG", "TXT", "CSV", "XLSX"])
          .default("AUTO"),
        columnMapping: PreviewImportSchema.shape.columnMapping,
      }),
    )
    .min(1)
    .max(20),
});

export interface MultiDeviceImportWarning {
  code:
    | "MISSING_EXIT_DEVICE_FILE"
    | "MISSING_ENTRANCE_DEVICE_FILE"
    | "MISSING_OTHER_ACTIVE_DEVICE"
    | "BOUNDARY_EVENTS_PRESERVED"
    | "LOCKED_PERIOD_CONFLICT"
    | "UNKNOWN_PINS_DETECTED"
    | "IDENTICAL_FILE_REIMPORT"
    | "CROSS_SOURCE_OVERLAP";
  severity: "INFO" | "WARNING" | "CRITICAL";
  deviceCode?: string;
  count?: number;
  samples?: string[];
  messageEn: string;
  messageAr: string;
}

export async function analyzeMultiDeviceImport(
  actor: AuthenticatedActor,
  rawInput: z.input<typeof AnalyzeMultiDeviceImportSchema>,
) {
  const input = AnalyzeMultiDeviceImportSchema.parse(rawInput);
  if (input.periodEndDate < input.periodStartDate) {
    throw new AppError(
      "INVALID_PERIOD_RANGE",
      "Period end date must be on or after period start date",
      422,
    );
  }

  const prisma = getPrisma();
  const activeDevices = await prisma.device.findMany({
    where: { organizationId: input.organizationId, isActive: true },
    orderBy: { code: "asc" },
  });
  const devById = new Map(activeDevices.map((d) => [d.id, d]));

  const sessionGroupId = crypto.randomUUID();
  const uploadedDeviceIds = new Set(input.files.map((f) => f.deviceId));
  const warnings: MultiDeviceImportWarning[] = [];

  // Check missing counterpart devices (§05 & §16)
  for (const dev of activeDevices) {
    if (uploadedDeviceIds.has(dev.id)) continue;
    if (dev.mode === "CHECK_OUT_ONLY" || dev.mode === "DEPARTMENT_EXIT") {
      warnings.push({
        code: "MISSING_EXIT_DEVICE_FILE",
        severity: "WARNING",
        deviceCode: dev.code,
        messageEn: `Exit device ${dev.code} (${dev.name}) has no file selected. Coverage will remain PARTIAL and neither absence nor missing-checkout will be finalized until exit punches are imported.`,
        messageAr: `لم يتم إرفاق ملف جهاز الانصراف ${dev.code} (${dev.name}). ستظل التغطية جزئية (PARTIAL) ولن يتم اعتماد الغياب أو عدم الانصراف نهائياً حتى يتم استيراد بيانات الخروج.`,
      });
    } else if (dev.mode === "CHECK_IN_ONLY" || dev.mode === "DEPARTMENT_ENTRY") {
      warnings.push({
        code: "MISSING_ENTRANCE_DEVICE_FILE",
        severity: "WARNING",
        deviceCode: dev.code,
        messageEn: `Entrance device ${dev.code} (${dev.name}) has no file selected. Coverage will remain PARTIAL until entrance punches are imported.`,
        messageAr: `لم يتم إرفاق ملف جهاز الحضور ${dev.code} (${dev.name}). ستظل التغطية جزئية (PARTIAL) حتى يتم استيراد بيانات الدخول.`,
      });
    } else {
      warnings.push({
        code: "MISSING_OTHER_ACTIVE_DEVICE",
        severity: "INFO",
        deviceCode: dev.code,
        messageEn: `Active device ${dev.code} (${dev.name}) was not included in this import session.`,
        messageAr: `الجهاز النشط ${dev.code} (${dev.name}) غير مرفق في جلسة الاستيراد الحالية.`,
      });
    }
  }

  const fileAnalyses: Array<{
    batchId: string;
    deviceId: string;
    deviceCode: string;
    deviceName: string;
    deviceMode: string;
    fileName: string;
    format: string;
    fileHash: string;
    stats: Record<string, unknown>;
  }> = [];

  let totalRows = 0;
  let totalValidRows = 0;
  let totalInvalidRows = 0;
  let totalDuplicateRows = 0;
  let totalCrossSourceOverlap = 0;
  let totalOutOfPeriod = 0;
  let totalAfterPeriodBoundary = 0;
  let totalBeforePeriodBoundary = 0;
  let totalLockedConflicts = 0;
  let totalUnknownEmployees = 0;
  const allUnknownPinSamples = new Set<string>();

  for (const fileItem of input.files) {
    const dev =
      devById.get(fileItem.deviceId) ??
      (await prisma.device.findUnique({ where: { id: fileItem.deviceId } }));
    if (!dev || dev.organizationId !== input.organizationId) {
      throw new AppError(
        "NOT_FOUND",
        `Device not found for uploaded file '${fileItem.fileName}'`,
        404,
      );
    }

    const preview = await createAndPreviewImportBatch(actor, {
      organizationId: input.organizationId,
      importSessionGroupId: sessionGroupId,
      saveDeviceProfile: input.saveDeviceProfiles,
      fileName: fileItem.fileName,
      contentBase64: fileItem.contentBase64,
      format: fileItem.format,
      timezone: dev.timezone || input.timezone,
      defaultDeviceId: dev.id,
      coverageFromDate: input.periodStartDate,
      coverageToDate: input.periodEndDate,
      coverageDeviceIds: [dev.id],
      columnMapping: fileItem.columnMapping,
    });

    const st = preview.stats;
    totalRows += st.totalRows;
    totalValidRows += st.validRows;
    totalInvalidRows += st.invalidRows;
    totalDuplicateRows += st.duplicateRows;
    totalCrossSourceOverlap += st.crossSourceDuplicateRows;
    totalOutOfPeriod += st.outOfPeriodCount;
    totalAfterPeriodBoundary += st.afterPeriodRows;
    totalBeforePeriodBoundary += st.beforePeriodRows;
    totalLockedConflicts += st.lockedConflictCount;
    totalUnknownEmployees += st.unknownEmployees;
    for (const pin of st.unknownPinSamples) {
      if (allUnknownPinSamples.size < 25) allUnknownPinSamples.add(pin);
    }

    if (st.alreadyImportedFileBatchId) {
      warnings.push({
        code: "IDENTICAL_FILE_REIMPORT",
        severity: "WARNING",
        deviceCode: dev.code,
        messageEn: `File '${fileItem.fileName}' for ${dev.code} has the exact same SHA-256 hash as an already completed import batch and will be safely deduplicated.`,
        messageAr: `الملف '${fileItem.fileName}' للجهاز ${dev.code} مطابق تماماً لملف تم استيراده مسبقاً وسيتم منع تكراره تلقائياً.`,
      });
    }

    fileAnalyses.push({
      batchId: preview.batchId,
      deviceId: dev.id,
      deviceCode: dev.code,
      deviceName: dev.name,
      deviceMode: dev.mode,
      fileName: fileItem.fileName,
      format: preview.format,
      fileHash: preview.fileHash,
      stats: st as unknown as Record<string, unknown>,
    });
  }

  if (totalOutOfPeriod > 0) {
    warnings.push({
      code: "BOUNDARY_EVENTS_PRESERVED",
      severity: "INFO",
      count: totalOutOfPeriod,
      messageEn: `${totalOutOfPeriod} valid transaction(s) fall outside [${input.periodStartDate} → ${input.periodEndDate}] (${totalBeforePeriodBoundary} before, ${totalAfterPeriodBoundary} after) and WILL BE PRESERVED so overnight/extended sessions close accurately without losing boundary punches.`,
      messageAr: `يوجد ${totalOutOfPeriod} حركة خارج النطاق المحدد [${input.periodStartDate} ← ${input.periodEndDate}] (${totalBeforePeriodBoundary} قبل الفترة، ${totalAfterPeriodBoundary} بعد الفترة) وسيتم الاحتفاظ بها لضمان إغلاق الورديات الليلية والممتدة دون فقدان بصمات الحدود.`,
    });
  }

  if (totalLockedConflicts > 0) {
    warnings.push({
      code: "LOCKED_PERIOD_CONFLICT",
      severity: "CRITICAL",
      count: totalLockedConflicts,
      messageEn: `${totalLockedConflicts} transaction(s) fall within a LOCKED attendance period. Locked attendance results will NOT be overwritten; any discrepancies will be routed to the post-lock review queue.`,
      messageAr: `يوجد ${totalLockedConflicts} حركة تقع داخل فترة حضور مقفلة ومعتمدة. لن يتم تعديل النتائج المقفلة تلقائياً، وسيتم تسجيل أي فروق في قائمة مراجعة ما بعد الإقفال.`,
    });
  }

  if (totalUnknownEmployees > 0) {
    warnings.push({
      code: "UNKNOWN_PINS_DETECTED",
      severity: "WARNING",
      count: totalUnknownEmployees,
      samples: [...allUnknownPinSamples],
      messageEn: `${totalUnknownEmployees} row(s) use unmapped device PINs (${[...allUnknownPinSamples].slice(0, 8).join(", ")}). They will be safely quarantined and automatically recovered once PIN mappings are added.`,
      messageAr: `يوجد ${totalUnknownEmployees} سجل بأرقام بصمة غير مربوطة بموظفين (${[...allUnknownPinSamples].slice(0, 8).join("، ")}). سيتم حفظها بأمان في الحجر واستعادتها تلقائياً فور ربط أرقام البصمة.`,
    });
  }

  if (totalCrossSourceOverlap > 0) {
    warnings.push({
      code: "CROSS_SOURCE_OVERLAP",
      severity: "INFO",
      count: totalCrossSourceOverlap,
      messageEn: `${totalCrossSourceOverlap} transaction(s) match records already received via Automatic ZKBio Time Sync. Both provenance records will be preserved with zero double-counting.`,
      messageAr: `تتطابق ${totalCrossSourceOverlap} حركة مع سجلات مستلمة مسبقاً عبر المزامنة التلقائية (ZKBio Time). سيتم حفظ مصدر الطريقتين معاً دون أي ازدواج في حساب الساعات.`,
    });
  }

  return {
    importSessionGroupId: sessionGroupId,
    periodStartDate: input.periodStartDate,
    periodEndDate: input.periodEndDate,
    batchIds: fileAnalyses.map((f) => f.batchId),
    files: fileAnalyses,
    summary: {
      filesCount: fileAnalyses.length,
      totalRows,
      validRows: totalValidRows,
      invalidRows: totalInvalidRows,
      duplicateRows: totalDuplicateRows,
      crossSourceOverlapRows: totalCrossSourceOverlap,
      outOfPeriodBoundaryRows: totalOutOfPeriod,
      lockedConflictRows: totalLockedConflicts,
      unknownEmployeeRows: totalUnknownEmployees,
      hasPartialDeviceCoverageWarning: warnings.some(
        (w) =>
          w.code === "MISSING_EXIT_DEVICE_FILE" ||
          w.code === "MISSING_ENTRANCE_DEVICE_FILE",
      ),
    },
    warnings,
  };
}

export const ConfirmMultiDeviceImportSchema = z.object({
  organizationId: z.string().uuid(),
  importSessionGroupId: z.string().uuid().optional(),
  batchIds: z.array(z.string().uuid()).min(1).max(20),
});

export async function confirmMultiDeviceImport(
  actor: AuthenticatedActor,
  input: z.infer<typeof ConfirmMultiDeviceImportSchema>,
) {
  const prisma = getPrisma();
  await authorizeAcquisitionIngestion(prisma, "MANUAL_FILE_IMPORT");

  const sessionId = input.importSessionGroupId ?? crypto.randomUUID();
  const now = new Date();
  await prisma.importSession.upsert({
    where: { id: sessionId },
    update: {
      status: "APPLIED",
      confirmedBy: actor.userId,
      confirmedAt: now,
      lastOperationAt: now,
    },
    create: {
      id: sessionId,
      organizationId: input.organizationId,
      title: `Multi-Device Import (${input.batchIds.length} files)`,
      status: "APPLIED",
      createdBy: actor.userId,
      confirmedBy: actor.userId,
      confirmedAt: now,
      lastOperationAt: now,
      metadata: { batchIds: input.batchIds },
    },
  });

  await prisma.importBatch.updateMany({
    where: { id: { in: input.batchIds } },
    data: { importSessionGroupId: sessionId },
  });

  const results: Array<{
    batchId: string;
    insertedEvents: number;
    deduplicatedWholeFileAgainstBatchId?: string;
  }> = [];

  let totalInserted = 0;
  const allAffectedDates: string[] = [];

  for (const batchId of input.batchIds) {
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    if (!batch || batch.organizationId !== input.organizationId) {
      throw new AppError("NOT_FOUND", `Import batch ${batchId} not found`, 404);
    }
    const st = (batch.stats ?? {}) as { affectedDates?: string[] };
    if (Array.isArray(st.affectedDates)) {
      allAffectedDates.push(...st.affectedDates);
    }
    if (batch.coverageFrom && batch.coverageTo) {
      allAffectedDates.push(
        formatLocalDate(
          utcToLocalParts(batch.coverageFrom, batch.timezone || "Africa/Cairo"),
        ),
        formatLocalDate(
          utcToLocalParts(
            new Date(batch.coverageTo.getTime() - 1000),
            batch.timezone || "Africa/Cairo",
          ),
        ),
      );
    }
    const execRes = await confirmAndExecuteImportBatch(actor, batchId);
    totalInserted += execRes.insertedEvents;
    results.push(execRes);
  }

  // Final coalesced multi-device recalculation across the entire imported date span
  // (including boundary dates outside the selected period so overnight sessions close cleanly!)
  let recalculation = null;
  if (allAffectedDates.length > 0) {
    const sorted = [...new Set(allAffectedDates)].sort();
    recalculation = await triggerEventDrivenRecalculation({
      organizationId: input.organizationId,
      triggerReason: "MANUAL_IMPORT",
      dateFrom: sorted[0]!,
      dateTo: sorted[sorted.length - 1]!,
      requestedBy: actor.userId,
    });
  }

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "manual_import.multi_device_confirm",
    entityType: "ImportBatch",
    entityId: input.importSessionGroupId ?? input.batchIds[0],
    after: {
      batchIds: input.batchIds,
      totalInserted,
      recalculation,
    },
  });

  return {
    importSessionGroupId: input.importSessionGroupId ?? null,
    batchesCompleted: results.length,
    totalInsertedEvents: totalInserted,
    batches: results,
    recalculation,
  };
}
