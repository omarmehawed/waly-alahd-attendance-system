import crypto from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { getEnv } from "@/lib/env";
import { triggerEventDrivenRecalculation } from "@/modules/attendance-engine/auto-recalculate.service";
import {
  processEmployeeAttendanceWindow,
  processIngestedRawEvents,
} from "@/modules/attendance-engine/processor.service";
import { recordAudit } from "@/modules/audit/service";
import {
  computeEventFingerprint,
  ingestRawPunchBatch,
} from "@/modules/raw-events/ingestion.service";
import { authorizeAcquisitionIngestion } from "@/modules/source-manager/lock";
import {
  detectFormat,
  MAX_IMPORT_BYTES,
  parseRowsFromBuffer,
} from "@/modules/source-manager/manual-import.service";
import { sha256Hex } from "@/security/crypto";
import { assertPermission, type AuthenticatedActor } from "@/security/rbac";
import { AppError } from "@/shared/api/kit";
import {
  ENGINE_VERSION,
  type CanonicalRawEvent,
  type CoverageWindow,
} from "@/shared/contracts/attendance";
import {
  enumerateDatesInclusive,
  formatLocalDate,
  localDateRangeToHalfOpenUtc,
  parseSourceTimestamp,
  utcToLocalParts,
} from "@/shared/time/timezone";

// =============================================================================
// Two-Stage Employee-Centered Import Review Service
// -----------------------------------------------------------------------------
//  STAGE A — createImportDraft:
//    - Independent startDate & endDate per uploaded device file.
//    - Validates file device serial against selected device (blocks confirmed mismatch!).
//    - Extracts only candidate rows within [startDate, endDate] PLUS flags related
//      cross-midnight boundary events (e.g. next-day 02:00 exit for 14:00->02:00 shift).
//    - Groups transactions by verified resolved employee identity across different
//      per-device PINs; isolates unknown/ambiguous PINs without discarding them.
//    - NEVER writes to production attendance or raw_punch_events!
//
//  STAGE B — Review, Edit, Exclude, Accept/Reject, Final Revalidate & Commit:
//    - On-demand canonical Attendance Engine preview (`preview: true`) with before/after diff.
//    - Candidate edits stored as isolated `proposedEdits` (invalidates prior acceptance).
//    - Exclusions (`excludedRowIdentities`) & Undo Delete without modifying production.
//    - Independent employee decisions (`PENDING_REVIEW | ACCEPTED | REJECTED`).
//    - Final commit enforces zero `PENDING_REVIEW` employees, persists parent
//      `ImportSession` + per-device `ImportBatch`es + `ImportBatchEventContribution`s +
//      approved batch-scoped `AttendanceAdjustment`s + `replayPayload` so future
//      Git-style Revert & Reapply preserve all review decisions!
// =============================================================================

export const CreateImportDraftSchema = z.object({
  organizationId: z.string().uuid(),
  title: z.string().max(180).optional(),
  timezone: z.string().default("Africa/Cairo"),
  files: z
    .array(
      z.object({
        deviceId: z.string().uuid(),
        fileName: z.string().min(1).max(255),
        contentBase64: z.string().min(1).max(36 * 1024 * 1024),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        format: z
          .enum(["AUTO", "DAT", "LOG", "TXT", "CSV", "XLSX"])
          .default("AUTO"),
        allowUnverifiedDeviceWarning: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(20),
});

export interface DraftCandidateRow {
  rowIdentity: string;
  fileIndex: number;
  rowNumber: number;
  deviceId: string;
  deviceCode: string;
  deviceName: string;
  deviceMode: string;
  pin: string;
  resolvedEmployeeId: string | null;
  resolvedVia: string | null;
  originalTimestamp: string;
  occurredAtUtc: string;
  localDate: string;
  rawStatus: string | null;
  verifyMethod: string | null;
  resolvedDirection: "CHECK_IN" | "CHECK_OUT" | "UNKNOWN";
  fingerprint: string;
  scopeKind: "IN_RANGE" | "BOUNDARY_NEXT_DAY" | "BOUNDARY_PREV_DAY" | "OUT_OF_RANGE";
  status:
    | "VALID"
    | "INVALID"
    | "DUPLICATE_IN_FILE"
    | "DUPLICATE_EXISTING"
    | "CROSS_SOURCE_OVERLAP"
    | "UNKNOWN_EMPLOYEE";
  errors: string[];
  raw: string;
}

export interface DraftFileDescriptor {
  fileIndex: number;
  deviceId: string;
  deviceCode: string;
  deviceName: string;
  deviceMode: string;
  deviceSerialExpected: string | null;
  detectedDeviceSerial: string | null;
  deviceVerificationStatus: "VERIFIED_MATCH" | "UNVERIFIED_WARNING" | "MISMATCH_BLOCKED";
  fileName: string;
  fileSize: number;
  fileHash: string;
  storagePath: string;
  format: string;
  startDate: string;
  endDate: string;
  detectedMinTimestamp: string | null;
  detectedMaxTimestamp: string | null;
  totalRowsInFile: number;
  inRangeRows: number;
  boundaryRows: number;
  outOfRangeSkippedRows: number;
  invalidRows: number;
  duplicateRows: number;
  unknownPinRows: number;
  candidateRows: DraftCandidateRow[];
}

export interface DraftEmployeeDecision {
  status: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
  modified: boolean;
  rejectionReason?: string | null;
  decidedAt?: string | null;
  decidedBy?: string | null;
}

export interface DraftProposedEdit {
  id: string;
  employeeId: string;
  businessDate: string;
  kind:
    | "MANUAL_CHECK_IN"
    | "MANUAL_CHECK_OUT"
    | "EDIT_PUNCH_TIME"
    | "MANUAL_SESSION";
  targetRowIdentity?: string | null;
  originalValue?: Record<string, unknown> | null;
  proposedValue: Record<string, unknown>;
  reason: string;
  createdBy: string;
  createdAt: string;
}

function resolveDirectionFromDeviceAndStatus(
  deviceMode: string,
  rawStatus: string | null,
): "CHECK_IN" | "CHECK_OUT" | "UNKNOWN" {
  if (deviceMode === "CHECK_IN_ONLY" || deviceMode === "DEPARTMENT_ENTRY") {
    return "CHECK_IN";
  }
  if (deviceMode === "CHECK_OUT_ONLY" || deviceMode === "DEPARTMENT_EXIT") {
    return "CHECK_OUT";
  }
  const s = (rawStatus ?? "").trim().toLowerCase();
  if (s === "0" || s === "in" || s === "check_in" || s === "checkin" || s === "i") {
    return "CHECK_IN";
  }
  if (s === "1" || s === "out" || s === "check_out" || s === "checkout" || s === "o") {
    return "CHECK_OUT";
  }
  return "UNKNOWN";
}

function extractField(
  cols: Record<string, string> | string[],
  candidates: string[],
  fallbackIndex: number,
): string | null {
  if (Array.isArray(cols)) {
    const val = cols[fallbackIndex];
    return val && val.trim() ? val.trim() : null;
  }
  const entries = Object.entries(cols);
  for (const key of candidates) {
    const found = entries.find(([k]) => k.toLowerCase().trim() === key);
    if (found && found[1]?.trim()) return found[1].trim();
  }
  const vals = Object.values(cols);
  return vals[fallbackIndex]?.trim() || null;
}

export async function createImportDraft(
  actor: AuthenticatedActor,
  rawInput: z.input<typeof CreateImportDraftSchema>,
) {
  assertPermission(actor, "imports:preview");
  const input = CreateImportDraftSchema.parse(rawInput);
  const prisma = getPrisma();
  const env = getEnv();

  const deviceIds = [...new Set(input.files.map((f) => f.deviceId))];
  const devices = await prisma.device.findMany({
    where: {
      organizationId: input.organizationId,
      id: { in: deviceIds },
      isActive: true,
      status: "ACTIVE",
    },
  });
  const devMap = new Map(devices.map((d) => [d.id, d]));

  for (const f of input.files) {
    const dev = devMap.get(f.deviceId);
    if (!dev) {
      throw new AppError(
        "INVALID_DEVICE",
        `Device ${f.deviceId} is not active or not found in organization.`,
        400,
      );
    }
    if (!dev.manualImportEnabled) {
      throw new AppError(
        "DEVICE_IMPORT_DISABLED",
        `Device ${dev.code} (${dev.name}) is not enabled for manual attendance import.`,
        400,
      );
    }
    if (f.startDate > f.endDate) {
      throw new AppError(
        "INVALID_DATE_RANGE",
        `Start date ${f.startDate} must be on or before end date ${f.endDate} for ${f.fileName}.`,
        400,
      );
    }
  }

  // Load verified device-scoped PIN mappings and active employees for resolution
  const [employees, mappings] = await Promise.all([
    prisma.employee.findMany({
      where: { organizationId: input.organizationId },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        fullNameAr: true,
        departmentId: true,
        workMode: true,
      },
    }),
    prisma.employeeDeviceMapping.findMany({
      where: { organizationId: input.organizationId },
      orderBy: { validFrom: "desc" },
    }),
  ]);

  const empByCode = new Map(employees.map((e) => [e.employeeCode.trim().toLowerCase(), e]));
  const mappingsByScopeAndPin = new Map<string, typeof mappings>();
  for (const m of mappings) {
    const k = `${m.scopeKey}::${m.pin.trim()}`;
    const arr = mappingsByScopeAndPin.get(k) ?? [];
    arr.push(m);
    mappingsByScopeAndPin.set(k, arr);
  }

  const resolveEmployee = (
    deviceId: string,
    pin: string,
    occurredAt: Date,
  ): { employeeId: string | null; via: string | null } => {
    const cleanPin = pin.trim();
    const devMatches = mappingsByScopeAndPin.get(`D:${deviceId}::${cleanPin}`) ?? [];
    for (const m of devMatches) {
      if (m.validFrom <= occurredAt && (!m.validTo || m.validTo > occurredAt)) {
        return { employeeId: m.employeeId, via: "DEVICE_PIN_MAPPING" };
      }
    }
    const exactEmp = empByCode.get(cleanPin.toLowerCase());
    if (exactEmp) {
      return { employeeId: exactEmp.id, via: "EXACT_EMPLOYEE_CODE" };
    }
    return { employeeId: null, via: null };
  };

  const importDir = path.join(env.STORAGE_DIR, "import-drafts");
  await mkdir(importDir, { recursive: true });

  const fileDescriptors: DraftFileDescriptor[] = [];
  const allCandidateFingerprints: string[] = [];

  for (let fileIndex = 0; fileIndex < input.files.length; fileIndex += 1) {
    const f = input.files[fileIndex]!;
    const dev = devMap.get(f.deviceId)!;
    const buf = Buffer.from(f.contentBase64, "base64");
    if (buf.length > MAX_IMPORT_BYTES) {
      throw new AppError("PAYLOAD_TOO_LARGE", `File ${f.fileName} exceeds 25 MiB limit`, 413);
    }

    const fileHash = sha256Hex(buf);
    const fmt = f.format === "AUTO" ? detectFormat(f.fileName) : f.format;
    const storagePath = path.join(importDir, `${fileHash.slice(0, 16)}-${f.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
    await writeFile(storagePath, buf);

    const parsedRaw = await parseRowsFromBuffer(buf, fmt);
    const tz = dev.timezone || input.timezone || "Africa/Cairo";
    const { startUtc, endUtc } = localDateRangeToHalfOpenUtc(f.startDate, f.endDate, tz, "00:00");
    // Boundary window: -18h before startUtc and +18h after endUtc to capture cross-midnight shifts!
    const boundaryPrevStartUtc = new Date(startUtc.getTime() - 18 * 3600_000);
    const boundaryNextEndUtc = new Date(endUtc.getTime() + 18 * 3600_000);

    const detectedSerialCounts = new Map<string, number>();
    let minTs: Date | null = null;
    let maxTs: Date | null = null;
    let inRangeRows = 0;
    let boundaryRows = 0;
    let outOfRangeSkippedRows = 0;
    let invalidRows = 0;
    let duplicateRows = 0;
    let unknownPinRows = 0;
    const seenInFile = new Set<string>();
    const candidateRows: DraftCandidateRow[] = [];

    for (let idx = 0; idx < parsedRaw.length; idx += 1) {
      const item = parsedRaw[idx]!;
      const rowNumber = idx + 1;
      const pin = extractField(
        item.cols,
        ["pin", "emp_code", "employee_code", "userid", "user_id", "badge", "enroll_id", "ac-no", "id"],
        0,
      );
      const tsStr = extractField(
        item.cols,
        ["punch_time", "timestamp", "time", "datetime", "checktime", "occurred_at", "date_time"],
        1,
      );
      const rawStatus = extractField(
        item.cols,
        ["punch_state", "status", "state", "direction", "checktype", "in_out_mode"],
        2,
      );
      const verifyMethod = extractField(
        item.cols,
        ["verify_type", "verify_method", "verify", "method"],
        3,
      );
      const rowSerial = extractField(
        item.cols,
        ["terminal_sn", "device_sn", "serial_number", "sn", "device_serial"],
        99,
      );

      if (rowSerial) {
        detectedSerialCounts.set(rowSerial, (detectedSerialCounts.get(rowSerial) ?? 0) + 1);
      }

      const rowIdentity = sha256Hex(`${fileHash}:${rowNumber}`);
      if (!pin || !tsStr) {
        invalidRows += 1;
        candidateRows.push({
          rowIdentity,
          fileIndex,
          rowNumber,
          deviceId: dev.id,
          deviceCode: dev.code,
          deviceName: dev.name,
          deviceMode: dev.mode,
          pin: pin ?? "",
          resolvedEmployeeId: null,
          resolvedVia: null,
          originalTimestamp: tsStr ?? "",
          occurredAtUtc: "",
          localDate: "",
          rawStatus,
          verifyMethod,
          resolvedDirection: resolveDirectionFromDeviceAndStatus(dev.mode, rawStatus),
          fingerprint: "",
          scopeKind: "IN_RANGE",
          status: "INVALID",
          errors: ["Missing PIN or timestamp"],
          raw: item.raw,
        });
        continue;
      }

      let occurredAt: Date;
      try {
        occurredAt = parseSourceTimestamp(tsStr, tz).utc;
      } catch {
        invalidRows += 1;
        candidateRows.push({
          rowIdentity,
          fileIndex,
          rowNumber,
          deviceId: dev.id,
          deviceCode: dev.code,
          deviceName: dev.name,
          deviceMode: dev.mode,
          pin,
          resolvedEmployeeId: null,
          resolvedVia: null,
          originalTimestamp: tsStr,
          occurredAtUtc: "",
          localDate: "",
          rawStatus,
          verifyMethod,
          resolvedDirection: resolveDirectionFromDeviceAndStatus(dev.mode, rawStatus),
          fingerprint: "",
          scopeKind: "IN_RANGE",
          status: "INVALID",
          errors: [`Invalid timestamp format: ${tsStr}`],
          raw: item.raw,
        });
        continue;
      }

      if (!minTs || occurredAt < minTs) minTs = occurredAt;
      if (!maxTs || occurredAt > maxTs) maxTs = occurredAt;

      let scopeKind: DraftCandidateRow["scopeKind"] = "OUT_OF_RANGE";
      if (occurredAt >= startUtc && occurredAt < endUtc) {
        scopeKind = "IN_RANGE";
      } else if (occurredAt >= endUtc && occurredAt <= boundaryNextEndUtc) {
        scopeKind = "BOUNDARY_NEXT_DAY";
      } else if (occurredAt >= boundaryPrevStartUtc && occurredAt < startUtc) {
        scopeKind = "BOUNDARY_PREV_DAY";
      }

      if (scopeKind === "OUT_OF_RANGE") {
        outOfRangeSkippedRows += 1;
        continue;
      }

      const localDate = formatLocalDate(utcToLocalParts(occurredAt, tz));
      const direction = resolveDirectionFromDeviceAndStatus(dev.mode, rawStatus);
      const fingerprint = computeEventFingerprint({
        deviceId: dev.id,
        deviceSerial: dev.serialNumber,
        devicePin: pin,
        occurredAtUtc: occurredAt,
        rawStatus,
      });

      const resolved = resolveEmployee(dev.id, pin, occurredAt);
      let status: DraftCandidateRow["status"] = "VALID";
      const errors: string[] = [];

      if (seenInFile.has(fingerprint)) {
        status = "DUPLICATE_IN_FILE";
        duplicateRows += 1;
      } else {
        seenInFile.add(fingerprint);
        if (!resolved.employeeId) {
          status = "UNKNOWN_EMPLOYEE";
          unknownPinRows += 1;
          errors.push(`Unmapped employee PIN '${pin}' on device ${dev.code}`);
        }
      }

      if (scopeKind === "IN_RANGE") inRangeRows += 1;
      else boundaryRows += 1;

      allCandidateFingerprints.push(fingerprint);
      candidateRows.push({
        rowIdentity,
        fileIndex,
        rowNumber,
        deviceId: dev.id,
        deviceCode: dev.code,
        deviceName: dev.name,
        deviceMode: dev.mode,
        pin,
        resolvedEmployeeId: resolved.employeeId,
        resolvedVia: resolved.via,
        originalTimestamp: tsStr,
        occurredAtUtc: occurredAt.toISOString(),
        localDate,
        rawStatus,
        verifyMethod,
        resolvedDirection: direction,
        fingerprint,
        scopeKind,
        status,
        errors,
        raw: item.raw,
      });
    }

    // §03 Device identity verification
    let detectedDeviceSerial: string | null = null;
    if (detectedSerialCounts.size > 0) {
      detectedDeviceSerial = [...detectedSerialCounts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    }

    let deviceVerificationStatus: DraftFileDescriptor["deviceVerificationStatus"] =
      "UNVERIFIED_WARNING";
    if (detectedDeviceSerial && dev.serialNumber) {
      if (detectedDeviceSerial.trim().toLowerCase() === dev.serialNumber.trim().toLowerCase()) {
        deviceVerificationStatus = "VERIFIED_MATCH";
      } else {
        deviceVerificationStatus = "MISMATCH_BLOCKED";
        throw new AppError(
          "DEVICE_IDENTITY_MISMATCH",
          `File '${f.fileName}' contains device serial '${detectedDeviceSerial}', which does not match selected device ${dev.code} (expected '${dev.serialNumber}'). Swap the files or select the correct device.`,
          422,
          {
            fileName: f.fileName,
            selectedDeviceCode: dev.code,
            expectedSerial: dev.serialNumber,
            detectedSerial: detectedDeviceSerial,
          },
        );
      }
    }

    fileDescriptors.push({
      fileIndex,
      deviceId: dev.id,
      deviceCode: dev.code,
      deviceName: dev.name,
      deviceMode: dev.mode,
      deviceSerialExpected: dev.serialNumber,
      detectedDeviceSerial,
      deviceVerificationStatus,
      fileName: f.fileName,
      fileSize: buf.length,
      fileHash,
      storagePath,
      format: fmt,
      startDate: f.startDate,
      endDate: f.endDate,
      detectedMinTimestamp: minTs ? minTs.toISOString() : null,
      detectedMaxTimestamp: maxTs ? maxTs.toISOString() : null,
      totalRowsInFile: parsedRaw.length,
      inRangeRows,
      boundaryRows,
      outOfRangeSkippedRows,
      invalidRows,
      duplicateRows,
      unknownPinRows,
      candidateRows,
    });
  }

  // Flag duplicates against already-active production events
  if (allCandidateFingerprints.length > 0) {
    const existingEvents = await prisma.rawPunchEvent.findMany({
      where: {
        organizationId: input.organizationId,
        fingerprint: { in: [...new Set(allCandidateFingerprints)] },
      },
      select: { fingerprint: true, sourceKind: true, importBatchId: true },
    });
    const existingByFp = new Map<string, Set<string>>();
    for (const ev of existingEvents) {
      const s = existingByFp.get(ev.fingerprint) ?? new Set();
      s.add(ev.sourceKind);
      existingByFp.set(ev.fingerprint, s);
    }

    for (const fd of fileDescriptors) {
      for (const row of fd.candidateRows) {
        if (row.status === "VALID" && existingByFp.has(row.fingerprint)) {
          const srcs = existingByFp.get(row.fingerprint)!;
          if (srcs.has("MANUAL_FILE_IMPORT")) {
            row.status = "DUPLICATE_EXISTING";
            fd.duplicateRows += 1;
          } else {
            row.status = "CROSS_SOURCE_OVERLAP";
          }
        }
      }
    }
  }

  // Initialize independent PENDING_REVIEW decisions for every resolved employee
  const employeeDecisions: Record<string, DraftEmployeeDecision> = {};
  const includedBoundaryRowIdentities: string[] = [];
  for (const fd of fileDescriptors) {
    for (const row of fd.candidateRows) {
      if (row.resolvedEmployeeId && !employeeDecisions[row.resolvedEmployeeId]) {
        employeeDecisions[row.resolvedEmployeeId] = {
          status: "PENDING_REVIEW",
          modified: false,
        };
      }
      // Pre-select next-day CHECK_OUT boundary rows for review inclusion
      if (
        row.scopeKind === "BOUNDARY_NEXT_DAY" &&
        row.resolvedDirection === "CHECK_OUT" &&
        row.resolvedEmployeeId
      ) {
        includedBoundaryRowIdentities.push(row.rowIdentity);
      }
    }
  }

  const draft = await prisma.importDraft.create({
    data: {
      organizationId: input.organizationId,
      status: "REVIEWING",
      title:
        input.title ??
        `Import Review (${fileDescriptors.map((f) => `${f.deviceCode}: ${f.startDate}..${f.endDate}`).join(" | ")})`,
      timezone: input.timezone,
      files: fileDescriptors as unknown as Prisma.InputJsonValue,
      employeeDecisions: employeeDecisions as unknown as Prisma.InputJsonValue,
      proposedEdits: [] as unknown as Prisma.InputJsonValue,
      excludedRowIdentities: [],
      includedBoundaryRowIdentities,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    },
  });

  await recordAudit({
    organizationId: input.organizationId,
    actorId: actor.userId,
    action: "import_draft.create",
    entityType: "ImportDraft",
    entityId: draft.id,
    after: {
      filesCount: fileDescriptors.length,
      resolvedEmployees: Object.keys(employeeDecisions).length,
    },
  });

  return {
    draftId: draft.id,
    status: draft.status,
    title: draft.title,
    files: fileDescriptors.map(({ candidateRows: _omit, ...meta }) => meta),
    resolvedEmployeesCount: Object.keys(employeeDecisions).length,
  };
}

export async function getImportDraftSummary(
  actor: AuthenticatedActor,
  draftId: string,
  query: {
    page?: number;
    pageSize?: number;
    search?: string;
    departmentId?: string;
    reviewStatus?: string;
  } = {},
) {
  assertPermission(actor, "imports:preview");
  const prisma = getPrisma();
  const draft = await prisma.importDraft.findUnique({ where: { id: draftId } });
  if (!draft) throw new AppError("NOT_FOUND", "Import draft not found", 404);

  const files = (draft.files as unknown as DraftFileDescriptor[]) ?? [];
  const decisions =
    (draft.employeeDecisions as unknown as Record<string, DraftEmployeeDecision>) ?? {};
  const proposedEdits = (draft.proposedEdits as unknown as DraftProposedEdit[]) ?? [];
  const excludedSet = new Set(draft.excludedRowIdentities);
  const includedBoundarySet = new Set(draft.includedBoundaryRowIdentities);

  const empIds = Object.keys(decisions);
  const [employees, departments] = await Promise.all([
    empIds.length > 0
      ? prisma.employee.findMany({
          where: { id: { in: empIds } },
          select: {
            id: true,
            employeeCode: true,
            fullName: true,
            fullNameAr: true,
            departmentId: true,
            workMode: true,
          },
        })
      : Promise.resolve([]),
    prisma.department.findMany({
      where: { organizationId: draft.organizationId },
      select: { id: true, code: true, nameEn: true, nameAr: true },
    }),
  ]);
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const deptMap = new Map(departments.map((d) => [d.id, d]));

  // Aggregate per-employee metrics
  type EmpAgg = {
    employeeId: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
    departmentId: string | null;
    departmentName: string | null;
    workMode: string;
    pins: Set<string>;
    dates: Set<string>;
    checkInCount: number;
    checkOutCount: number;
    excludedCount: number;
    boundaryCount: number;
    editCount: number;
    duplicateCount: number;
    warnings: string[];
    reviewStatus: "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
    modified: boolean;
    rejectionReason: string | null;
  };

  const aggMap = new Map<string, EmpAgg>();
  const unresolvedPins: Array<{
    pin: string;
    deviceCode: string;
    deviceName: string;
    count: number;
    sampleTimestamp: string;
  }> = [];
  const unresolvedMap = new Map<string, (typeof unresolvedPins)[number]>();

  let totalTransactions = 0;
  let checkInTotal = 0;
  let checkOutTotal = 0;
  let duplicateTotal = 0;
  let invalidTotal = 0;
  let unknownPinTotal = 0;

  for (const fd of files) {
    for (const row of fd.candidateRows) {
      totalTransactions += 1;
      if (row.status === "INVALID") {
        invalidTotal += 1;
        continue;
      }
      if (row.status === "UNKNOWN_EMPLOYEE" || !row.resolvedEmployeeId) {
        unknownPinTotal += 1;
        const uk = `${row.deviceCode}::${row.pin}`;
        const cur = unresolvedMap.get(uk);
        if (cur) cur.count += 1;
        else {
          const entry = {
            pin: row.pin,
            deviceCode: row.deviceCode,
            deviceName: row.deviceName,
            count: 1,
            sampleTimestamp: row.originalTimestamp,
          };
          unresolvedMap.set(uk, entry);
          unresolvedPins.push(entry);
        }
        continue;
      }

      if (row.resolvedDirection === "CHECK_IN") checkInTotal += 1;
      if (row.resolvedDirection === "CHECK_OUT") checkOutTotal += 1;
      if (row.status === "DUPLICATE_IN_FILE" || row.status === "DUPLICATE_EXISTING") {
        duplicateTotal += 1;
      }

      let agg = aggMap.get(row.resolvedEmployeeId);
      if (!agg) {
        const emp = empMap.get(row.resolvedEmployeeId);
        const dept = emp?.departmentId ? deptMap.get(emp.departmentId) : null;
        const dec = decisions[row.resolvedEmployeeId] ?? {
          status: "PENDING_REVIEW" as const,
          modified: false,
        };
        agg = {
          employeeId: row.resolvedEmployeeId,
          employeeCode: emp?.employeeCode ?? row.pin,
          fullName: emp?.fullName ?? row.pin,
          fullNameAr: emp?.fullNameAr ?? null,
          departmentId: emp?.departmentId ?? null,
          departmentName: dept ? dept.nameAr || dept.nameEn : null,
          workMode: emp?.workMode ?? "SCHEDULED_ROSTER",
          pins: new Set(),
          dates: new Set(),
          checkInCount: 0,
          checkOutCount: 0,
          excludedCount: 0,
          boundaryCount: 0,
          editCount: 0,
          duplicateCount: 0,
          warnings: [],
          reviewStatus: dec.status,
          modified: dec.modified,
          rejectionReason: dec.rejectionReason ?? null,
        };
        aggMap.set(row.resolvedEmployeeId, agg);
      }

      agg.pins.add(`${row.deviceCode}:${row.pin}`);
      const isExcluded = excludedSet.has(row.rowIdentity);
      const isBoundary = row.scopeKind !== "IN_RANGE";
      if (isBoundary) agg.boundaryCount += 1;
      if (isExcluded) {
        agg.excludedCount += 1;
      } else if (!isBoundary || includedBoundarySet.has(row.rowIdentity)) {
        if (row.localDate) agg.dates.add(row.localDate);
        if (row.resolvedDirection === "CHECK_IN") agg.checkInCount += 1;
        if (row.resolvedDirection === "CHECK_OUT") agg.checkOutCount += 1;
        if (row.status === "DUPLICATE_IN_FILE" || row.status === "DUPLICATE_EXISTING") {
          agg.duplicateCount += 1;
        }
      }
    }
  }

  for (const edit of proposedEdits) {
    const agg = aggMap.get(edit.employeeId);
    if (agg) agg.editCount += 1;
  }

  const allEmployeeRows = [...aggMap.values()].map((a) => {
    const missingPunchApprox = Math.abs(a.checkInCount - a.checkOutCount);
    if (missingPunchApprox > 0) {
      a.warnings.push(`Unbalanced punches (${a.checkInCount} IN / ${a.checkOutCount} OUT)`);
    }
    return {
      employeeId: a.employeeId,
      employeeCode: a.employeeCode,
      fullName: a.fullName,
      fullNameAr: a.fullNameAr,
      departmentId: a.departmentId,
      departmentName: a.departmentName,
      workMode: a.workMode,
      pins: [...a.pins],
      attendanceDays: a.dates.size,
      checkInCount: a.checkInCount,
      checkOutCount: a.checkOutCount,
      missingPunchCount: missingPunchApprox,
      excludedCount: a.excludedCount,
      boundaryCount: a.boundaryCount,
      editCount: a.editCount,
      duplicateCount: a.duplicateCount,
      warnings: a.warnings,
      reviewStatus: a.reviewStatus,
      modified: a.modified,
      rejectionReason: a.rejectionReason,
    };
  });

  // Overall progress metrics (across ALL employees, not just filtered page)
  const acceptedCount = allEmployeeRows.filter((e) => e.reviewStatus === "ACCEPTED").length;
  const rejectedCount = allEmployeeRows.filter((e) => e.reviewStatus === "REJECTED").length;
  const pendingCount = allEmployeeRows.filter((e) => e.reviewStatus === "PENDING_REVIEW").length;
  const modifiedCount = allEmployeeRows.filter((e) => e.modified).length;

  // Apply search, department & review status filters
  let filtered = allEmployeeRows;
  if (query.search?.trim()) {
    const q = query.search.trim().toLowerCase();
    filtered = filtered.filter(
      (e) =>
        e.employeeCode.toLowerCase().includes(q) ||
        e.fullName.toLowerCase().includes(q) ||
        (e.fullNameAr ?? "").toLowerCase().includes(q) ||
        e.pins.some((p) => p.toLowerCase().includes(q)),
    );
  }
  if (query.departmentId && query.departmentId !== "ALL") {
    filtered = filtered.filter((e) => e.departmentId === query.departmentId);
  }
  if (query.reviewStatus && query.reviewStatus !== "ALL") {
    filtered = filtered.filter((e) => e.reviewStatus === query.reviewStatus);
  }

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
  const totalFiltered = filtered.length;
  const pagedEmployees = filtered.slice((page - 1) * pageSize, page * pageSize);

  return {
    id: draft.id,
    organizationId: draft.organizationId,
    status: draft.status,
    title: draft.title,
    timezone: draft.timezone,
    activeEmployeeId: draft.activeEmployeeId,
    committedSessionId: draft.committedSessionId,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    files: files.map(({ candidateRows: _omit, ...meta }) => meta),
    departments,
    kpis: {
      totalEmployees: allEmployeeRows.length,
      acceptedEmployees: acceptedCount,
      rejectedEmployees: rejectedCount,
      pendingEmployees: pendingCount,
      modifiedEmployees: modifiedCount,
      totalTransactions,
      checkInTransactions: checkInTotal,
      checkOutTransactions: checkOutTotal,
      duplicateTransactions: duplicateTotal,
      invalidRows: invalidTotal,
      unknownEmployeePins: unknownPinTotal,
      excludedTransactions: draft.excludedRowIdentities.length,
      proposedCorrections: proposedEdits.length,
      progressPct:
        allEmployeeRows.length > 0
          ? Math.round(((acceptedCount + rejectedCount) / allEmployeeRows.length) * 100)
          : 100,
    },
    employees: pagedEmployees,
    allEmployeeIds: allEmployeeRows.map((e) => e.employeeId),
    pagination: {
      page,
      pageSize,
      total: totalFiltered,
      totalPages: Math.max(1, Math.ceil(totalFiltered / pageSize)),
    },
    unresolvedPins,
  };
}

/**
 * §07 On-Demand Employee Import Preview using the Canonical Attendance Engine
 * in isolated non-committing mode (`preview: true`) with before/after comparison!
 */
export async function getImportDraftEmployeePreview(
  actor: AuthenticatedActor,
  draftId: string,
  employeeId: string,
) {
  assertPermission(actor, "imports:preview");
  const prisma = getPrisma();
  const draft = await prisma.importDraft.findUnique({ where: { id: draftId } });
  if (!draft) throw new AppError("NOT_FOUND", "Import draft not found", 404);

  const files = (draft.files as unknown as DraftFileDescriptor[]) ?? [];
  const decisions =
    (draft.employeeDecisions as unknown as Record<string, DraftEmployeeDecision>) ?? {};
  const proposedEdits = ((draft.proposedEdits as unknown as DraftProposedEdit[]) ?? []).filter(
    (e) => e.employeeId === employeeId,
  );
  const excludedSet = new Set(draft.excludedRowIdentities);
  const includedBoundarySet = new Set(draft.includedBoundaryRowIdentities);

  const emp = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      organizationId: true,
      employeeCode: true,
      fullName: true,
      fullNameAr: true,
      workMode: true,
      departmentId: true,
      branchId: true,
    },
  });
  if (!emp) throw new AppError("NOT_FOUND", "Employee not found", 404);

  // Collect all candidate rows belonging to this employee
  const empRows: DraftCandidateRow[] = [];
  const dateStarts: string[] = [];
  const dateEnds: string[] = [];
  for (const fd of files) {
    dateStarts.push(fd.startDate);
    dateEnds.push(fd.endDate);
    for (const row of fd.candidateRows) {
      if (row.resolvedEmployeeId === employeeId) {
        empRows.push(row);
      }
    }
  }
  const dateFrom = dateStarts.sort()[0] ?? new Date().toISOString().slice(0, 10);
  const dateTo = dateEnds.sort().reverse()[0] ?? dateFrom;

  // Build candidate CanonicalRawEvents (excluding excluded rows and unselected boundaries)
  const editedRowTargets = new Set(
    proposedEdits
      .filter((e) => e.kind === "EDIT_PUNCH_TIME" && e.targetRowIdentity)
      .map((e) => e.targetRowIdentity!),
  );
  const editByRowTarget = new Map(
    proposedEdits
      .filter((e) => e.kind === "EDIT_PUNCH_TIME" && e.targetRowIdentity)
      .map((e) => [e.targetRowIdentity!, e]),
  );

  const candidateRawEvents: CanonicalRawEvent[] = [];
  for (const row of empRows) {
    if (excludedSet.has(row.rowIdentity)) continue;
    if (row.scopeKind !== "IN_RANGE" && !includedBoundarySet.has(row.rowIdentity)) continue;
    if (row.status === "INVALID" || row.status === "DUPLICATE_IN_FILE") continue;

    let occurredAtUtc = row.occurredAtUtc;
    let rawStatus = row.rawStatus;
    if (editedRowTargets.has(row.rowIdentity)) {
      const ed = editByRowTarget.get(row.rowIdentity)!;
      if (typeof ed.proposedValue.occurredAtUtc === "string") {
        occurredAtUtc = ed.proposedValue.occurredAtUtc;
      }
      if (typeof ed.proposedValue.rawStatus === "string") {
        rawStatus = ed.proposedValue.rawStatus;
      }
    }

    candidateRawEvents.push({
      id: `draft:${row.rowIdentity.slice(0, 24)}`,
      organizationId: draft.organizationId,
      sourceKind: "MANUAL_FILE_IMPORT",
      sourceConfigVersion: 1,
      externalEventId: null,
      deviceId: row.deviceId,
      deviceSerial: null,
      deviceExternalId: null,
      devicePin: row.pin,
      originalTimestamp: row.originalTimestamp,
      occurredAtUtc,
      sourceTimezone: draft.timezone,
      receivedAtUtc: draft.createdAt.toISOString(),
      rawStatus,
      verifyMethod: row.verifyMethod,
      workCode: null,
      fingerprint: row.fingerprint,
      isManual: editedRowTargets.has(row.rowIdentity),
      excludedManually: false,
      qualityFlags: [],
    });
  }

  // Build candidate manual adjustments for MANUAL_CHECK_IN / MANUAL_CHECK_OUT / MANUAL_SESSION
  const candidateAdjustments: Array<{
    adjustmentId: string;
    kind: "MANUAL_CHECK_IN" | "MANUAL_CHECK_OUT";
    businessDate: string;
    value: Record<string, unknown>;
  }> = [];
  for (const ed of proposedEdits) {
    if (ed.kind === "MANUAL_CHECK_IN" || ed.kind === "MANUAL_CHECK_OUT") {
      candidateAdjustments.push({
        adjustmentId: ed.id,
        kind: ed.kind,
        businessDate: ed.businessDate,
        value: ed.proposedValue,
      });
    } else if (ed.kind === "MANUAL_SESSION") {
      if (typeof ed.proposedValue.checkInUtc === "string") {
        candidateAdjustments.push({
          adjustmentId: `${ed.id}:in`,
          kind: "MANUAL_CHECK_IN",
          businessDate: ed.businessDate,
          value: { occurredAtUtc: ed.proposedValue.checkInUtc },
        });
      }
      if (typeof ed.proposedValue.checkOutUtc === "string") {
        candidateAdjustments.push({
          adjustmentId: `${ed.id}:out`,
          kind: "MANUAL_CHECK_OUT",
          businessDate: ed.businessDate,
          value: { occurredAtUtc: ed.proposedValue.checkOutUtc },
        });
      }
    }
  }

  // Build candidate coverage windows from the uploaded files
  const candidateCoverageWindows: CoverageWindow[] = files.map((fd, i) => {
    const { startUtc, endUtc } = localDateRangeToHalfOpenUtc(
      fd.startDate,
      fd.endDate,
      draft.timezone,
      "00:00",
    );
    return {
      segmentId: `draft-cov-${i}`,
      deviceId: fd.deviceId,
      branchId: null,
      sourceKind: "MANUAL_FILE_IMPORT",
      rangeStartUtc: startUtc.toISOString(),
      rangeEndUtc: endUtc.toISOString(),
      completeness: "RECEIVED",
    };
  });

  // Execute pure isolated canonical preview (ZERO DB writes!)
  const [previewRun, existingResults] = await Promise.all([
    processEmployeeAttendanceWindow({
      organizationId: draft.organizationId,
      employeeId: emp.id,
      dateFrom,
      dateTo,
      calculationRunId: `preview:${draft.id}`,
      preview: true,
      candidateRawEvents,
      candidateAdjustments,
      candidateCoverageWindows,
    }),
    prisma.attendanceResult.findMany({
      where: {
        employeeId: emp.id,
        businessDate: {
          gte: new Date(`${dateFrom}T00:00:00.000Z`),
          lte: new Date(`${dateTo}T00:00:00.000Z`),
        },
      },
      orderBy: { businessDate: "asc" },
    }),
  ]);

  const existingByDate = new Map(
    existingResults.map((r) => [r.businessDate.toISOString().slice(0, 10), r]),
  );

  const comparison = previewRun.output.results.map((proposed) => {
    const before = existingByDate.get(proposed.businessDate) ?? null;
    return {
      businessDate: proposed.businessDate,
      before: before
        ? {
            attendanceStatus: before.attendanceStatus,
            workedSeconds: before.workedSeconds,
            lateSeconds: before.lateSeconds,
            earlyDepartureSeconds: before.earlyDepartureSeconds,
            overtimeSeconds: before.overtimeSeconds,
            actualFirstIn: before.actualFirstIn?.toISOString() ?? null,
            actualLastOut: before.actualLastOut?.toISOString() ?? null,
            lockState: before.lockState,
          }
        : null,
      after: {
        resultKey: proposed.resultKey,
        shiftCode: proposed.shiftCode,
        scheduledStartUtc: proposed.scheduledStartUtc,
        scheduledEndUtc: proposed.scheduledEndUtc,
        actualFirstInUtc: proposed.actualFirstInUtc,
        actualLastOutUtc: proposed.actualLastOutUtc,
        requiredSeconds: proposed.requiredSeconds,
        workedSeconds: proposed.workedSeconds,
        lateSeconds: proposed.lateSeconds,
        earlyDepartureSeconds: proposed.earlyDepartureSeconds,
        overtimeSeconds: proposed.overtimeSeconds,
        approvedOvertimeSeconds: proposed.approvedOvertimeSeconds,
        missingSeconds: proposed.missingSeconds,
        attendanceStatus: proposed.attendanceStatus,
        calculationStatus: proposed.calculationStatus,
        completeness: proposed.completeness,
        hasManualAdjustments: proposed.hasManualAdjustments,
        sessions: proposed.sessions,
        narrative: proposed.narrative,
      },
      changed:
        !before ||
        before.workedSeconds !== proposed.workedSeconds ||
        before.attendanceStatus !== proposed.attendanceStatus ||
        before.lateSeconds !== proposed.lateSeconds,
    };
  });

  return {
    draftId: draft.id,
    employee: emp,
    dateFrom,
    dateTo,
    decision: decisions[employeeId] ?? { status: "PENDING_REVIEW", modified: false },
    candidateRows: empRows.map((r) => ({
      ...r,
      excluded: excludedSet.has(r.rowIdentity),
      boundaryIncluded: r.scopeKind === "IN_RANGE" ? true : includedBoundarySet.has(r.rowIdentity),
      edited: editedRowTargets.has(r.rowIdentity),
    })),
    proposedEdits,
    comparison,
    exceptions: previewRun.output.exceptions,
  };
}

export const UpdateImportDraftActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("PROPOSE_EDIT"),
    employeeId: z.string().uuid(),
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    kind: z.enum(["MANUAL_CHECK_IN", "MANUAL_CHECK_OUT", "EDIT_PUNCH_TIME", "MANUAL_SESSION"]),
    targetRowIdentity: z.string().nullable().optional(),
    originalValue: z.record(z.string(), z.unknown()).nullable().optional(),
    proposedValue: z.record(z.string(), z.unknown()),
    reason: z.string().min(3).max(400),
  }),
  z.object({
    action: z.literal("REMOVE_EDIT"),
    editId: z.string().min(1),
    employeeId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("EXCLUDE_ROWS"),
    employeeId: z.string().uuid(),
    rowIdentities: z.array(z.string()).min(1),
  }),
  z.object({
    action: z.literal("UNDO_EXCLUDE_ROWS"),
    employeeId: z.string().uuid(),
    rowIdentities: z.array(z.string()).min(1),
  }),
  z.object({
    action: z.literal("TOGGLE_BOUNDARY_ROW"),
    employeeId: z.string().uuid(),
    rowIdentity: z.string().min(1),
    include: z.boolean(),
  }),
  z.object({
    action: z.literal("SET_EMPLOYEE_DECISION"),
    employeeId: z.string().uuid(),
    status: z.enum(["PENDING_REVIEW", "ACCEPTED", "REJECTED"]),
    rejectionReason: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal("BULK_ACCEPT_READY"),
  }),
  z.object({
    action: z.literal("SAVE_PROGRESS"),
    activeEmployeeId: z.string().uuid().nullable().optional(),
    title: z.string().max(180).optional(),
  }),
  z.object({
    action: z.literal("DISCARD_DRAFT"),
    reason: z.string().max(300).optional(),
  }),
]);

export async function updateImportDraftAction(
  actor: AuthenticatedActor,
  draftId: string,
  input: z.infer<typeof UpdateImportDraftActionSchema>,
) {
  assertPermission(actor, "imports:preview");
  const prisma = getPrisma();
  const draft = await prisma.importDraft.findUnique({ where: { id: draftId } });
  if (!draft) throw new AppError("NOT_FOUND", "Import draft not found", 404);
  if (draft.status === "COMMITTED" || draft.status === "DISCARDED") {
    throw new AppError("DRAFT_CLOSED", `Import draft is already ${draft.status}`, 409);
  }

  const decisions = {
    ...((draft.employeeDecisions as unknown as Record<string, DraftEmployeeDecision>) ?? {}),
  };
  let proposedEdits = [...((draft.proposedEdits as unknown as DraftProposedEdit[]) ?? [])];
  const excludedSet = new Set(draft.excludedRowIdentities);
  const includedBoundarySet = new Set(draft.includedBoundaryRowIdentities);
  let activeEmployeeId = draft.activeEmployeeId;
  let title = draft.title;
  let nextStatus = draft.status;

  const invalidateAcceptance = (empId: string) => {
    const prev = decisions[empId] ?? { status: "PENDING_REVIEW" as const, modified: false };
    decisions[empId] = {
      ...prev,
      status: prev.status === "ACCEPTED" ? "PENDING_REVIEW" : prev.status,
      modified: true,
    };
  };

  if (input.action === "PROPOSE_EDIT") {
    const edit: DraftProposedEdit = {
      id: crypto.randomUUID(),
      employeeId: input.employeeId,
      businessDate: input.businessDate,
      kind: input.kind,
      targetRowIdentity: input.targetRowIdentity ?? null,
      originalValue: input.originalValue ?? null,
      proposedValue: input.proposedValue,
      reason: input.reason,
      createdBy: actor.userId,
      createdAt: new Date().toISOString(),
    };
    proposedEdits.push(edit);
    invalidateAcceptance(input.employeeId);
  } else if (input.action === "REMOVE_EDIT") {
    proposedEdits = proposedEdits.filter((e) => e.id !== input.editId);
    invalidateAcceptance(input.employeeId);
  } else if (input.action === "EXCLUDE_ROWS") {
    for (const rid of input.rowIdentities) excludedSet.add(rid);
    invalidateAcceptance(input.employeeId);
  } else if (input.action === "UNDO_EXCLUDE_ROWS") {
    for (const rid of input.rowIdentities) excludedSet.delete(rid);
    invalidateAcceptance(input.employeeId);
  } else if (input.action === "TOGGLE_BOUNDARY_ROW") {
    if (input.include) includedBoundarySet.add(input.rowIdentity);
    else includedBoundarySet.delete(input.rowIdentity);
    invalidateAcceptance(input.employeeId);
  } else if (input.action === "SET_EMPLOYEE_DECISION") {
    if (input.status === "REJECTED" && (!input.rejectionReason || input.rejectionReason.trim().length < 3)) {
      throw new AppError("VALIDATION_ERROR", "Rejection reason (min 3 characters) is required", 400);
    }
    const prev = decisions[input.employeeId] ?? { status: "PENDING_REVIEW" as const, modified: false };
    decisions[input.employeeId] = {
      status: input.status,
      modified: prev.modified,
      rejectionReason: input.status === "REJECTED" ? (input.rejectionReason ?? null) : null,
      decidedAt: input.status === "PENDING_REVIEW" ? null : new Date().toISOString(),
      decidedBy: input.status === "PENDING_REVIEW" ? null : actor.userId,
    };
    activeEmployeeId = input.employeeId;
  } else if (input.action === "BULK_ACCEPT_READY") {
    const files = (draft.files as unknown as DraftFileDescriptor[]) ?? [];
    const empWithInvalid = new Set<string>();
    for (const fd of files) {
      for (const r of fd.candidateRows) {
        if (r.resolvedEmployeeId && r.status === "INVALID") {
          empWithInvalid.add(r.resolvedEmployeeId);
        }
      }
    }
    const nowIso = new Date().toISOString();
    for (const [empId, dec] of Object.entries(decisions)) {
      if (dec.status === "PENDING_REVIEW" && !empWithInvalid.has(empId)) {
        decisions[empId] = {
          ...dec,
          status: "ACCEPTED",
          decidedAt: nowIso,
          decidedBy: actor.userId,
        };
      }
    }
  } else if (input.action === "SAVE_PROGRESS") {
    if (input.activeEmployeeId !== undefined) activeEmployeeId = input.activeEmployeeId;
    if (input.title !== undefined) title = input.title;
  } else if (input.action === "DISCARD_DRAFT") {
    nextStatus = "DISCARDED";
  }

  const updated = await prisma.importDraft.update({
    where: { id: draft.id },
    data: {
      status: nextStatus,
      title,
      activeEmployeeId,
      employeeDecisions: decisions as unknown as Prisma.InputJsonValue,
      proposedEdits: proposedEdits as unknown as Prisma.InputJsonValue,
      excludedRowIdentities: [...excludedSet],
      includedBoundaryRowIdentities: [...includedBoundarySet],
      updatedBy: actor.userId,
    },
  });

  return {
    draftId: updated.id,
    status: updated.status,
    activeEmployeeId: updated.activeEmployeeId,
    excludedCount: updated.excludedRowIdentities.length,
    editsCount: proposedEdits.length,
    decisions,
  };
}

/**
 * §12 Final Review & Confirmation Summary + Pre-Commit Revalidation
 */
export async function getImportDraftFinalSummary(
  actor: AuthenticatedActor,
  draftId: string,
) {
  assertPermission(actor, "imports:preview");
  const prisma = getPrisma();
  const draft = await prisma.importDraft.findUnique({ where: { id: draftId } });
  if (!draft) throw new AppError("NOT_FOUND", "Import draft not found", 404);

  const files = (draft.files as unknown as DraftFileDescriptor[]) ?? [];
  const decisions =
    (draft.employeeDecisions as unknown as Record<string, DraftEmployeeDecision>) ?? {};
  const proposedEdits = (draft.proposedEdits as unknown as DraftProposedEdit[]) ?? [];
  const excludedSet = new Set(draft.excludedRowIdentities);
  const includedBoundarySet = new Set(draft.includedBoundaryRowIdentities);

  const empEntries = Object.entries(decisions);
  const acceptedIds = new Set(empEntries.filter(([, d]) => d.status === "ACCEPTED").map(([id]) => id));
  const rejectedIds = new Set(empEntries.filter(([, d]) => d.status === "REJECTED").map(([id]) => id));
  const pendingIds = empEntries.filter(([, d]) => d.status === "PENDING_REVIEW").map(([id]) => id);
  const acceptedWithEdits = new Set(
    proposedEdits.filter((e) => acceptedIds.has(e.employeeId)).map((e) => e.employeeId),
  ).size;

  let originalCandidateTransactions = 0;
  let acceptedTransactions = 0;
  let excludedTransactions = 0;
  let duplicateTransactions = 0;
  const affectedDates = new Set<string>();

  for (const fd of files) {
    for (const d of enumerateDatesInclusive(fd.startDate, fd.endDate)) {
      affectedDates.add(d);
    }
    for (const r of fd.candidateRows) {
      originalCandidateTransactions += 1;
      if (r.status === "DUPLICATE_IN_FILE" || r.status === "DUPLICATE_EXISTING") {
        duplicateTransactions += 1;
      }
      if (!r.resolvedEmployeeId || !acceptedIds.has(r.resolvedEmployeeId)) {
        continue;
      }
      if (excludedSet.has(r.rowIdentity)) {
        excludedTransactions += 1;
        continue;
      }
      if (r.scopeKind !== "IN_RANGE" && !includedBoundarySet.has(r.rowIdentity)) {
        continue;
      }
      if (r.status === "VALID" || r.status === "CROSS_SOURCE_OVERLAP") {
        acceptedTransactions += 1;
        if (r.localDate) affectedDates.add(r.localDate);
      }
    }
  }

  const sortedDates = [...affectedDates].sort();
  const minDate = sortedDates[0] ?? null;
  const maxDate = sortedDates[sortedDates.length - 1] ?? null;

  const lockedPeriods =
    minDate && maxDate
      ? await prisma.attendancePeriod.findMany({
          where: {
            organizationId: draft.organizationId,
            lockState: "LOCKED",
            dateFrom: { lte: new Date(`${maxDate}T00:00:00.000Z`) },
            dateTo: { gte: new Date(`${minDate}T00:00:00.000Z`) },
          },
          select: { id: true, code: true, name: true, dateFrom: true, dateTo: true },
        })
      : [];

  // §12 Revalidate whether relevant production data changed while this draft was under review
  const acceptedIdList = [...acceptedIds];
  const [newProdEventsCount, updatedRostersCount] =
    acceptedIdList.length > 0 && minDate && maxDate
      ? await Promise.all([
          prisma.rawPunchEvent.count({
            where: {
              organizationId: draft.organizationId,
              resolvedEmployeeId: { in: acceptedIdList },
              receivedAt: { gt: draft.createdAt },
            },
          }),
          prisma.rosterAssignment.count({
            where: {
              organizationId: draft.organizationId,
              employeeId: { in: acceptedIdList },
              businessDate: {
                gte: new Date(`${minDate}T00:00:00.000Z`),
                lte: new Date(`${maxDate}T00:00:00.000Z`),
              },
              updatedAt: { gt: draft.createdAt },
            },
          }),
        ])
      : [0, 0];
  const productionChangedDuringReview = newProdEventsCount > 0 || updatedRostersCount > 0;

  const coverageWarnings: string[] = [];
  if (rejectedIds.size > 0) {
    coverageWarnings.push(
      `${rejectedIds.size} rejected employee(s) will not have data imported from this draft; their period remains unverified for missing punches.`,
    );
  }
  if (excludedTransactions > 0) {
    coverageWarnings.push(
      `${excludedTransactions} candidate transaction(s) were explicitly excluded during review.`,
    );
  }
  const hasEntry = files.some((f) => f.deviceMode === "CHECK_IN_ONLY" || f.deviceMode === "DEPARTMENT_ENTRY");
  const hasExit = files.some((f) => f.deviceMode === "CHECK_OUT_ONLY" || f.deviceMode === "DEPARTMENT_EXIT");
  if (hasEntry && !hasExit) {
    coverageWarnings.push("Check-Out device file (OUT-01) is not included in this draft; coverage remains PARTIAL.");
  } else if (hasExit && !hasEntry) {
    coverageWarnings.push("Check-In device file (IN-01) is not included in this draft; coverage remains PARTIAL.");
  }

  const blockers: string[] = [];
  if (pendingIds.length > 0) {
    blockers.push(`${pendingIds.length} employee(s) are still PENDING_REVIEW. Accept or Reject all pending employees before committing.`);
  }
  if (lockedPeriods.length > 0) {
    blockers.push(`Overlaps locked attendance period(s): ${lockedPeriods.map((p) => p.code).join(", ")}.`);
  }

  if (productionChangedDuringReview) {
    coverageWarnings.push(
      `Production data changed during review (${newProdEventsCount} new punch(es), ${updatedRostersCount} updated shift(s)). Review affected previews before committing.`,
    );
  }

  return {
    draftId: draft.id,
    status: draft.status,
    canCommit: blockers.length === 0 && draft.status === "REVIEWING",
    blockers,
    productionChangedDuringReview,
    newProdEventsDuringReview: newProdEventsCount,
    updatedRostersDuringReview: updatedRostersCount,
    totalEmployees: empEntries.length,
    acceptedEmployees: acceptedIds.size,
    acceptedEmployeesWithCorrections: acceptedWithEdits,
    rejectedEmployees: rejectedIds.size,
    pendingEmployees: pendingIds.length,
    originalCandidateTransactions,
    acceptedTransactions,
    excludedTransactions,
    proposedManualCorrections: proposedEdits.filter((e) => acceptedIds.has(e.employeeId)).length,
    duplicateTransactions,
    affectedDates: sortedDates,
    lockedPeriods: lockedPeriods.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      dateFrom: p.dateFrom.toISOString().slice(0, 10),
      dateTo: p.dateTo.toISOString().slice(0, 10),
    })),
    coverageWarnings,
  };
}

/**
 * §13 & §14 Stage B Final Commit:
 * Commits ONLY accepted employee transactions, approved edits, and selected boundary events;
 * persists full `ImportSession` + per-device `ImportBatch`es + `ImportBatchEventContribution`s +
 * `replayPayload` so future Git-style Revert & Reapply preserve all review decisions!
 */
export async function commitImportDraft(
  actor: AuthenticatedActor,
  draftId: string,
) {
  assertPermission(actor, "imports:commit");
  const prisma = getPrisma();
  const draft = await prisma.importDraft.findUnique({ where: { id: draftId } });
  if (!draft) throw new AppError("NOT_FOUND", "Import draft not found", 404);
  if (draft.status === "COMMITTED") {
    return {
      draftId: draft.id,
      sessionId: draft.committedSessionId,
      alreadyCommitted: true,
    };
  }
  if (draft.status !== "REVIEWING") {
    throw new AppError("INVALID_STATE", `Cannot commit draft in status ${draft.status}`, 409);
  }

  const finalSummary = await getImportDraftFinalSummary(actor, draftId);
  if (!finalSummary.canCommit) {
    throw new AppError(
      "COMMIT_BLOCKED",
      finalSummary.blockers.join(" "),
      409,
      { blockers: finalSummary.blockers, finalSummary },
    );
  }

  await authorizeAcquisitionIngestion(prisma, "MANUAL_FILE_IMPORT");

  const files = (draft.files as unknown as DraftFileDescriptor[]) ?? [];
  const decisions =
    (draft.employeeDecisions as unknown as Record<string, DraftEmployeeDecision>) ?? {};
  const proposedEdits = (draft.proposedEdits as unknown as DraftProposedEdit[]) ?? [];
  const excludedSet = new Set(draft.excludedRowIdentities);
  const includedBoundarySet = new Set(draft.includedBoundaryRowIdentities);
  const acceptedEmpIds = new Set(
    Object.entries(decisions)
      .filter(([, d]) => d.status === "ACCEPTED")
      .map(([id]) => id),
  );
  const rejectedEmpIds = Object.entries(decisions)
    .filter(([, d]) => d.status === "REJECTED")
    .map(([id]) => id);

  const editedPunchMap = new Map(
    proposedEdits
      .filter((e) => e.kind === "EDIT_PUNCH_TIME" && e.targetRowIdentity && acceptedEmpIds.has(e.employeeId))
      .map((e) => [e.targetRowIdentity!, e]),
  );

  // Lock draft to COMMITTING to prevent duplicate clicks
  await prisma.importDraft.update({
    where: { id: draft.id },
    data: { status: "COMMITTING", updatedBy: actor.userId },
  });

  const now = new Date();
  const sessionId = crypto.randomUUID();
  const manualSource = await prisma.integrationSource.findFirst({
    where: { kind: "MANUAL_FILE_IMPORT" },
    select: { id: true },
  });
  const activeCfg = await prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } });

  try {
    await prisma.importSession.create({
      data: {
        id: sessionId,
        organizationId: draft.organizationId,
        importDraftId: draft.id,
        title: draft.title ?? `Reviewed Import (${files.length} files)`,
        status: "IMPORTING",
        createdBy: draft.createdBy ?? actor.userId,
        confirmedBy: actor.userId,
        confirmedAt: now,
        lastOperationAt: now,
        metadata: {
          acceptedEmployees: acceptedEmpIds.size,
          rejectedEmployees: rejectedEmpIds.length,
          excludedTransactions: draft.excludedRowIdentities.length,
          proposedCorrections: proposedEdits.filter((e) => acceptedEmpIds.has(e.employeeId)).length,
        },
      },
    });

    const createdBatchIds: string[] = [];
    const allInsertedEventIds: string[] = [];
    let totalAcceptedEvents = 0;

    for (const fd of files) {
      const { startUtc, endUtc } = localDateRangeToHalfOpenUtc(
        fd.startDate,
        fd.endDate,
        draft.timezone,
        "00:00",
      );

      const batch = await prisma.importBatch.create({
        data: {
          organizationId: draft.organizationId,
          kind: "ATTENDANCE",
          fileName: fd.fileName,
          fileSize: fd.fileSize,
          fileHash: fd.fileHash,
          storagePath: fd.storagePath,
          detectedFormat: fd.format,
          timezone: draft.timezone,
          defaultDeviceId: fd.deviceId,
          importSessionGroupId: sessionId,
          importDraftId: draft.id,
          declaredStartDate: fd.startDate,
          declaredEndDate: fd.endDate,
          detectedMinTimestamp: fd.detectedMinTimestamp ? new Date(fd.detectedMinTimestamp) : null,
          detectedMaxTimestamp: fd.detectedMaxTimestamp ? new Date(fd.detectedMaxTimestamp) : null,
          detectedDeviceSerial: fd.detectedDeviceSerial,
          deviceVerificationStatus: fd.deviceVerificationStatus,
          coverageFrom: startUtc,
          coverageTo: endUtc,
          coverageDeviceIds: [fd.deviceId],
          stage: "PROCESSING",
          operationState: "IMPORTING",
          isPreviewOnly: false,
          sourceConfigVersion: activeCfg?.configVersion ?? 1,
          totalRows: fd.totalRowsInFile,
          validRows: fd.inRangeRows + fd.boundaryRows,
          invalidRows: fd.invalidRows,
          duplicateRows: fd.duplicateRows,
          uploadedBy: draft.createdBy ?? actor.userId,
          confirmedBy: actor.userId,
          confirmedAt: now,
          lastOperationAt: now,
          replayPayload: {
            draftId: draft.id,
            acceptedEmployeeIds: [...acceptedEmpIds],
            rejectedEmployeeIds: rejectedEmpIds,
            excludedRowIdentities: draft.excludedRowIdentities,
            includedBoundaryRowIdentities: draft.includedBoundaryRowIdentities,
            approvedEdits: proposedEdits.filter((e) => acceptedEmpIds.has(e.employeeId)),
          } as unknown as Prisma.InputJsonValue,
        },
      });
      createdBatchIds.push(batch.id);

      // Select ONLY rows belonging to ACCEPTED employees, not excluded, and within range or selected boundary
      const eligibleRows = fd.candidateRows.filter((r) => {
        if (!r.resolvedEmployeeId || !acceptedEmpIds.has(r.resolvedEmployeeId)) return false;
        if (excludedSet.has(r.rowIdentity)) return false;
        if (r.scopeKind !== "IN_RANGE" && !includedBoundarySet.has(r.rowIdentity)) return false;
        if (r.status === "INVALID" || r.status === "DUPLICATE_IN_FILE") return false;
        return true;
      });

      // Check existing same-source events by fingerprint for cross-batch contribution linking (§09)
      const fps = eligibleRows.map((r) => r.fingerprint).filter(Boolean);
      const existingSameSource =
        fps.length > 0
          ? await prisma.rawPunchEvent.findMany({
              where: {
                organizationId: draft.organizationId,
                sourceKind: "MANUAL_FILE_IMPORT",
                fingerprint: { in: fps },
              },
              select: { id: true, fingerprint: true },
            })
          : [];
      const existingFpMap = new Map(existingSameSource.map((e) => [e.fingerprint, e.id]));

      if (existingSameSource.length > 0) {
        await prisma.importBatchEventContribution.createMany({
          data: existingSameSource.map((e) => ({
            organizationId: draft.organizationId,
            importBatchId: batch.id,
            rawEventId: e.id,
            isActive: true,
            sourceKind: "MANUAL_FILE_IMPORT" as const,
          })),
          skipDuplicates: true,
        });
      }

      const toIngest = eligibleRows
        .filter((r) => !existingFpMap.has(r.fingerprint))
        .map((r) => {
          const edited = editedPunchMap.get(r.rowIdentity);
          const effectiveTs =
            edited && typeof edited.proposedValue.occurredAtUtc === "string"
              ? edited.proposedValue.occurredAtUtc
              : r.originalTimestamp;
          const effectiveStatus =
            edited && typeof edited.proposedValue.rawStatus === "string"
              ? edited.proposedValue.rawStatus
              : r.rawStatus;
          return {
            organizationId: draft.organizationId,
            sourceKind: "MANUAL_FILE_IMPORT" as const,
            integrationSourceId: manualSource?.id ?? null,
            externalEventId: null,
            deviceId: r.deviceId,
            deviceSerial: fd.deviceSerialExpected ?? fd.detectedDeviceSerial ?? null,
            devicePin: r.pin,
            originalTimestamp: effectiveTs,
            sourceTimezone: draft.timezone,
            rawStatus: effectiveStatus,
            verifyMethod: r.verifyMethod,
            payload: {
              originalTimestamp: r.originalTimestamp,
              editedDuringReview: Boolean(edited),
              editReason: edited?.reason ?? null,
              rowIdentity: r.rowIdentity,
            },
            importBatchId: batch.id,
            importRowIdentity: r.rowIdentity,
          };
        });

      let batchInserted = 0;
      if (toIngest.length > 0) {
        const res = await ingestRawPunchBatch(toIngest);
        batchInserted = res.inserted;
        totalAcceptedEvents += res.inserted;
        allInsertedEventIds.push(...res.insertedEventIds);
        if (res.insertedEventIds.length > 0) {
          await prisma.importBatchEventContribution.createMany({
            data: res.insertedEventIds.map((rawEventId) => ({
              organizationId: draft.organizationId,
              importBatchId: batch.id,
              rawEventId,
              isActive: true,
              sourceKind: "MANUAL_FILE_IMPORT" as const,
            })),
            skipDuplicates: true,
          });
        }
      }

      // Coverage segment (`RECEIVED` or `PARTIAL` if rejections/exclusions exist per §15!)
      const hasReviewGaps =
        rejectedEmpIds.length > 0 || draft.excludedRowIdentities.length > 0;
      await prisma.dataCoverageSegment.create({
        data: {
          organizationId: draft.organizationId,
          deviceId: fd.deviceId,
          sourceKind: "MANUAL_FILE_IMPORT",
          rangeStart: startUtc,
          rangeEnd: endUtc,
          completeness: hasReviewGaps ? "PARTIAL" : "RECEIVED",
          importBatchId: batch.id,
          declaredBy: actor.userId,
          evidence: {
            draftId: draft.id,
            acceptedEmployees: acceptedEmpIds.size,
            rejectedEmployees: rejectedEmpIds.length,
            excludedTransactions: draft.excludedRowIdentities.length,
          },
        },
      });

      await prisma.importBatch.update({
        where: { id: batch.id },
        data: {
          stage: "COMPLETED",
          operationState: "APPLIED",
          insertedEvents: batchInserted,
          lastOperationAt: new Date(),
        },
      });

      await prisma.importOperationLog.create({
        data: {
          organizationId: draft.organizationId,
          importSessionId: sessionId,
          importBatchId: batch.id,
          operation: "IMPORT",
          status: "SUCCEEDED",
          actorId: actor.userId,
          reason: `Committed reviewed import draft (${fd.fileName})`,
          affectedEmployees: acceptedEmpIds.size,
          affectedTransactions: batchInserted + existingSameSource.length,
          affectedDates: finalSummary.affectedDates,
          completedAt: new Date(),
        },
      });
    }

    // Persist approved manual adjustments (MANUAL_CHECK_IN / MANUAL_CHECK_OUT / MANUAL_SESSION)
    // tagged with importBatchId & importSessionId so Revert deactivates and Reapply restores them!
    const primaryBatchId = createdBatchIds[0] ?? null;
    for (const ed of proposedEdits) {
      if (!acceptedEmpIds.has(ed.employeeId)) continue;
      if (ed.kind === "MANUAL_CHECK_IN" || ed.kind === "MANUAL_CHECK_OUT") {
        await prisma.attendanceAdjustment.create({
          data: {
            organizationId: draft.organizationId,
            employeeId: ed.employeeId,
            kind: ed.kind,
            businessDate: new Date(`${ed.businessDate}T00:00:00.000Z`),
            status: "APPLIED",
            previousValue: (ed.originalValue ?? undefined) as Prisma.InputJsonValue | undefined,
            proposedValue: ed.proposedValue as Prisma.InputJsonValue,
            finalValue: ed.proposedValue as Prisma.InputJsonValue,
            reason: ed.reason,
            importBatchId: primaryBatchId,
            importSessionId: sessionId,
            requestedBy: ed.createdBy,
            appliedAt: now,
          },
        });
      } else if (ed.kind === "MANUAL_SESSION") {
        if (typeof ed.proposedValue.checkInUtc === "string") {
          await prisma.attendanceAdjustment.create({
            data: {
              organizationId: draft.organizationId,
              employeeId: ed.employeeId,
              kind: "MANUAL_CHECK_IN",
              businessDate: new Date(`${ed.businessDate}T00:00:00.000Z`),
              status: "APPLIED",
              proposedValue: { occurredAtUtc: ed.proposedValue.checkInUtc },
              finalValue: { occurredAtUtc: ed.proposedValue.checkInUtc },
              reason: ed.reason,
              importBatchId: primaryBatchId,
              importSessionId: sessionId,
              requestedBy: ed.createdBy,
              appliedAt: now,
            },
          });
        }
        if (typeof ed.proposedValue.checkOutUtc === "string") {
          await prisma.attendanceAdjustment.create({
            data: {
              organizationId: draft.organizationId,
              employeeId: ed.employeeId,
              kind: "MANUAL_CHECK_OUT",
              businessDate: new Date(`${ed.businessDate}T00:00:00.000Z`),
              status: "APPLIED",
              proposedValue: { occurredAtUtc: ed.proposedValue.checkOutUtc },
              finalValue: { occurredAtUtc: ed.proposedValue.checkOutUtc },
              reason: ed.reason,
              importBatchId: primaryBatchId,
              importSessionId: sessionId,
              requestedBy: ed.createdBy,
              appliedAt: now,
            },
          });
        }
      }
    }

    // Run canonical Attendance Engine over ONLY accepted employees & affected dates!
    if (allInsertedEventIds.length > 0 && allInsertedEventIds.length <= 2000) {
      await processIngestedRawEvents({
        organizationId: draft.organizationId,
        rawEventIds: allInsertedEventIds,
      });
    }
    if (acceptedEmpIds.size > 0 && finalSummary.affectedDates.length > 0) {
      await triggerEventDrivenRecalculation({
        organizationId: draft.organizationId,
        triggerReason: "MANUAL_IMPORT",
        employeeIds: [...acceptedEmpIds],
        dateFrom: finalSummary.affectedDates[0]!,
        dateTo: finalSummary.affectedDates[finalSummary.affectedDates.length - 1]!,
        requestedBy: actor.userId,
      });
    }

    const doneAt = new Date();
    await prisma.$transaction([
      prisma.importSession.update({
        where: { id: sessionId },
        data: { status: "APPLIED", lastOperationAt: doneAt },
      }),
      prisma.importDraft.update({
        where: { id: draft.id },
        data: {
          status: "COMMITTED",
          committedSessionId: sessionId,
          committedBy: actor.userId,
          committedAt: doneAt,
          updatedBy: actor.userId,
        },
      }),
    ]);

    await recordAudit({
      organizationId: draft.organizationId,
      actorId: actor.userId,
      action: "import_draft.commit",
      entityType: "ImportSession",
      entityId: sessionId,
      after: {
        draftId: draft.id,
        batchIds: createdBatchIds,
        acceptedEmployees: acceptedEmpIds.size,
        rejectedEmployees: rejectedEmpIds.length,
        totalAcceptedEvents,
      },
    });

    return {
      draftId: draft.id,
      sessionId,
      batchIds: createdBatchIds,
      acceptedEmployees: acceptedEmpIds.size,
      rejectedEmployees: rejectedEmpIds.length,
      insertedEvents: totalAcceptedEvents,
    };
  } catch (err) {
    await prisma.importDraft.update({
      where: { id: draft.id },
      data: { status: "REVIEWING" },
    });
    throw err;
  }
}
