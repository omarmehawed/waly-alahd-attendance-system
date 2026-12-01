import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";
import { telemetry } from "@/infrastructure/telemetry/collector";
import {
  ENGINE_VERSION,
  type CanonicalAttendanceResult,
  type CanonicalEngineInput,
  type CanonicalEngineOutput,
  type CanonicalRawEvent,
  type CoverageWindow,
  type ResolvedDeviceConfiguration,
  type ResolvedEmployeeIdentity,
} from "@/shared/contracts/attendance";
import { evaluateAttendanceWindow } from "@/modules/attendance-engine/engine";
import { computeAffectedBusinessDateRange } from "@/modules/attendance-engine/affected-window";
import { resolvePoliciesForDateRange } from "@/modules/policy-engine/precedence-resolver";
import {
  addDaysYmd,
  enumerateDatesInclusive,
  formatLocalDate,
  localDateAndHhMmToUtc,
  utcToLocalParts,
} from "@/shared/time/timezone";

// =============================================================================
// Database I/O Shell around the Canonical Attendance Engine
// -----------------------------------------------------------------------------
//  - Resolves historical device, mapping, policy, shift, rule, leave, holiday,
//    coverage, and period lock state.
//  - Serializes per-employee calculations via `pg_advisory_xact_lock(hashtext(empId))`.
//  - Supports BOTH committed runs (with rollback snapshots) AND pure preview
//    diffing (`preview = true`) for the Recalculation Center!
// =============================================================================

export interface EmployeeCalculationSummary {
  employeeId: string;
  dateFrom: string;
  dateTo: string;
  changedCount: number;
  newExceptions: number;
  lockedConflicts: number;
  diffs: Array<{
    businessDate: string;
    resultKey: string;
    previous: Partial<CanonicalAttendanceResult> | null;
    proposed: CanonicalAttendanceResult;
  }>;
}

function dateColToYmd(dt: Date): string {
  return dt.toISOString().slice(0, 10);
}

/**
 * Resolves a raw biometric event's device and employee identity as-of
 * `occurredAt` without ever using fuzzy name or suffix heuristics (§12).
 */
export async function resolveRawEventIdentity(
  tx: Prisma.TransactionClient,
  rawEventId: string,
): Promise<{
  employeeId: string | null;
  deviceId: string | null;
  mappingId: string | null;
  exceptionType?: string;
  reason?: string;
}> {
  const raw = await tx.rawPunchEvent.findUnique({ where: { id: rawEventId } });
  if (!raw) return { employeeId: null, deviceId: null, mappingId: null };

  // 1. Resolve device if missing deviceId
  let deviceId = raw.deviceId;
  if (!deviceId && raw.deviceSerial) {
    const dev = await tx.device.findFirst({
      where: {
        organizationId: raw.organizationId,
        serialNumber: raw.deviceSerial,
      },
      select: { id: true },
    });
    if (dev) deviceId = dev.id;
  }
  if (!deviceId && raw.deviceExternalId) {
    const dev = await tx.device.findFirst({
      where: {
        organizationId: raw.organizationId,
        externalSourceId: raw.deviceExternalId,
      },
      select: { id: true },
    });
    if (dev) deviceId = dev.id;
  }

  if (!deviceId && raw.sourceKind !== "MANUAL_CORRECTION" && raw.deviceSerial) {
    return {
      employeeId: null,
      deviceId: null,
      mappingId: null,
      exceptionType: "UNKNOWN_DEVICE",
      reason: `Unregistered device serial '${raw.deviceSerial}'`,
    };
  }

  // 2. Resolve employee via historical EmployeeDeviceMapping as-of occurredAt
  const scopeKeys: string[] = [];
  if (deviceId) {
    scopeKeys.push(`D:${deviceId}`);
    const groups = await tx.deviceGroupMember.findMany({
      where: { deviceId },
      select: { groupId: true },
    });
    for (const g of groups) scopeKeys.push(`G:${g.groupId}`);
  }
  scopeKeys.push(`N:${raw.sourceKind}`);

  const mappings = await tx.employeeDeviceMapping.findMany({
    where: {
      organizationId: raw.organizationId,
      scopeKey: { in: scopeKeys },
      pin: raw.devicePin,
      validFrom: { lte: raw.occurredAt },
      OR: [{ validTo: null }, { validTo: { gt: raw.occurredAt } }],
    },
    orderBy: { validFrom: "desc" },
  });

  // Prefer device-specific mapping over group over namespace
  const rank = (sk: string) =>
    sk.startsWith("D:") ? 1 : sk.startsWith("G:") ? 2 : 3;
  mappings.sort((a, b) => rank(a.scopeKey) - rank(b.scopeKey));

  if (mappings.length > 1 && rank(mappings[0]!.scopeKey) === rank(mappings[1]!.scopeKey)) {
    const distinctEmps = new Set(mappings.map((m) => m.employeeId));
    if (distinctEmps.size > 1) {
      return {
        employeeId: null,
        deviceId,
        mappingId: null,
        exceptionType: "CONFLICTING_EMPLOYEE_MAPPING",
        reason: `Conflicting mappings for PIN '${raw.devicePin}' across same-rank scopes`,
      };
    }
  }

  if (mappings[0]) {
    return {
      employeeId: mappings[0].employeeId,
      deviceId,
      mappingId: mappings[0].id,
    };
  }

  // Exact employee code match (permitted by §12 when verified in organization)
  const exactEmp = await tx.employee.findUnique({
    where: {
      organizationId_employeeCode: {
        organizationId: raw.organizationId,
        employeeCode: raw.devicePin,
      },
    },
    select: { id: true },
  });

  if (exactEmp) {
    return {
      employeeId: exactEmp.id,
      deviceId,
      mappingId: null,
    };
  }

  return {
    employeeId: null,
    deviceId,
    mappingId: null,
    exceptionType: "UNKNOWN_EMPLOYEE",
    reason: `No employee mapping or exact employeeCode match for PIN '${raw.devicePin}'`,
  };
}

export async function processEmployeeAttendanceWindow(params: {
  organizationId: string;
  employeeId: string;
  dateFrom: string;
  dateTo: string;
  calculationRunId: string;
  preview?: boolean;
  allowLockedOverwrite?: boolean;
  evaluationTime?: Date;
  /** Preview-only candidate raw events from Stage B Import Review (never persisted here) */
  candidateRawEvents?: CanonicalRawEvent[];
  /** Preview-only proposed manual adjustments from Stage B Import Review */
  candidateAdjustments?: CanonicalEngineInput["approvedAdjustments"];
  /** Preview-only candidate coverage windows from Stage B Import Review */
  candidateCoverageWindows?: CoverageWindow[];
}): Promise<{
  output: CanonicalEngineOutput;
  summary: EmployeeCalculationSummary;
}> {
  const prisma = getPrisma();
  const evalTime = params.evaluationTime ?? new Date();
  const startedMs = performance.now();

  const res = await prisma.$transaction(async (tx) => {
    // Per-employee transactional serialization lock (§23)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.employeeId}))`;

    const empRow = await tx.employee.findUnique({
      where: { id: params.employeeId },
      include: {
        groups: true,
        deviceMappings: {
          orderBy: { validFrom: "desc" },
          take: 1,
        },
      },
    });
    if (!empRow) {
      throw new Error(`Employee ${params.employeeId} not found`);
    }

    const datesYmd = enumerateDatesInclusive(params.dateFrom, params.dateTo);
    const activeGroupIds = empRow.groups.map((g) => g.groupId);

    const policiesByDate = await resolvePoliciesForDateRange(
      tx,
      {
        organizationId: empRow.organizationId,
        employeeId: empRow.id,
        branchId: empRow.branchId,
        departmentId: empRow.departmentId,
        teamId: empRow.teamId,
        groupIds: activeGroupIds,
      },
      datesYmd,
    );

    const samplePolicy = Object.values(policiesByDate)[0]!;
    const tz = samplePolicy.config.timezone;

    // Load raw events in padded UTC window (-36h .. +36h) to catch cross-midnight & 24h shifts
    const padStartUtc = new Date(
      localDateAndHhMmToUtc(params.dateFrom, "00:00", tz).getTime() -
        36 * 3600_000,
    );
    const padEndUtc = new Date(
      localDateAndHhMmToUtc(params.dateTo, "23:59", tz).getTime() +
        36 * 3600_000,
    );

    const rawRows = await tx.rawPunchEvent.findMany({
      where: {
        organizationId: empRow.organizationId,
        resolvedEmployeeId: empRow.id,
        occurredAt: { gte: padStartUtc, lte: padEndUtc },
      },
      orderBy: { occurredAt: "asc" },
    });

    // Exclude events from REVERSED import batches ONLY when no other active batch contribution exists (§09)
    const rawIds = rawRows.map((r) => r.id);
    const batchIds = [
      ...new Set(rawRows.map((r) => r.importBatchId).filter((x): x is string => Boolean(x))),
    ];
    const [reversedBatches, activeContributions] = await Promise.all([
      batchIds.length > 0
        ? tx.importBatch.findMany({
            where: { id: { in: batchIds }, stage: { in: ["REVERSED", "REVERTING"] } },
            select: { id: true },
          })
        : Promise.resolve([]),
      rawIds.length > 0
        ? tx.importBatchEventContribution.findMany({
            where: { rawEventId: { in: rawIds }, isActive: true },
            select: { rawEventId: true, importBatchId: true },
          })
        : Promise.resolve([]),
    ]);
    const reversedSet = new Set(reversedBatches.map((b) => b.id));
    const activeContribEventIds = new Set<string>();
    for (const c of activeContributions) {
      if (!reversedSet.has(c.importBatchId)) {
        activeContribEventIds.add(c.rawEventId);
      }
    }

    // First determine which raw rows are individually active (not solely owned by a reverted batch)
    const individuallyActiveIds = new Set<string>();
    for (const r of rawRows) {
      if (!r.importBatchId) {
        individuallyActiveIds.add(r.id);
      } else if (!reversedSet.has(r.importBatchId) || activeContribEventIds.has(r.id)) {
        individuallyActiveIds.add(r.id);
      }
    }

    const dupLinks =
      rawRows.length > 0
        ? await tx.eventDuplicateLink.findMany({
            where: {
              OR: [
                { duplicateEventId: { in: rawIds } },
                { primaryEventId: { in: rawIds } },
              ],
              status: "CONFIRMED_DUPLICATE",
            },
            select: { primaryEventId: true, duplicateEventId: true },
          })
        : [];
    // §09 CRITICAL: Only suppress duplicateEventId when its primaryEventId is STILL active!
    // If primaryEventId came from a reverted import batch, an equivalent active event from
    // ZKBio Time or another active import batch automatically remains effective!
    const confirmedDupSet = new Set<string>();
    for (const dl of dupLinks) {
      if (individuallyActiveIds.has(dl.primaryEventId)) {
        confirmedDupSet.add(dl.duplicateEventId);
      }
    }

    // §08 Preserve cross-method provenance (e.g. both MANUAL_FILE_IMPORT & ZKBIO_TIME)
    const rawSourceById = new Map(rawRows.map((r) => [r.id, r.sourceKind]));
    const extraSourcesByPrimaryId = new Map<string, Set<typeof rawRows[number]["sourceKind"]>>();
    for (const dl of dupLinks) {
      if (
        individuallyActiveIds.has(dl.primaryEventId) &&
        individuallyActiveIds.has(dl.duplicateEventId)
      ) {
        const dupSrc = rawSourceById.get(dl.duplicateEventId);
        if (dupSrc) {
          const set = extraSourcesByPrimaryId.get(dl.primaryEventId) ?? new Set();
          set.add(dupSrc);
          extraSourcesByPrimaryId.set(dl.primaryEventId, set);
        }
      }
    }

    const activeRawRows = rawRows.filter(
      (r) => individuallyActiveIds.has(r.id) && !confirmedDupSet.has(r.id),
    );

    const previewCandidateEvents = params.preview
      ? (params.candidateRawEvents ?? [])
      : [];

    // Load devices & historical config versions
    const deviceIds = [
      ...new Set([
        ...activeRawRows.map((r) => r.deviceId).filter((x): x is string => Boolean(x)),
        ...previewCandidateEvents.map((r) => r.deviceId).filter((x): x is string => Boolean(x)),
      ]),
    ];
    const devices =
      deviceIds.length > 0
        ? await tx.device.findMany({
            where: { id: { in: deviceIds } },
            include: {
              groupMembers: true,
              configVersions: { orderBy: { version: "desc" } },
            },
          })
        : [];

    const devicesById: Record<string, ResolvedDeviceConfiguration> = {};
    for (const d of devices) {
      const ver = d.configVersions[0];
      devicesById[d.id] = {
        deviceId: d.id,
        deviceCode: d.code,
        serialNumber: d.serialNumber,
        branchId: d.branchId,
        groupIds: d.groupMembers.map((gm) => gm.groupId),
        timezone: d.timezone ?? tz,
        mode: d.mode,
        statusMapping: (d.statusMapping as Record<string, never>) ?? {},
        configVersionId: ver?.id ?? d.id,
        configVersion: ver?.version ?? d.currentConfigVersion,
        isActive: d.isActive,
        maxClockDriftSeconds: 300,
      };
    }

    // Load published roster shifts, holidays, approved leaves, coverage, locked periods, adjustments, rules
    const minDateObj = new Date(`${params.dateFrom}T00:00:00.000Z`);
    const maxDateObj = new Date(`${params.dateTo}T00:00:00.000Z`);

    const [
      rosters,
      holidays,
      leaves,
      coverageSegs,
      lockedPeriods,
      adjustments,
      ruleAssignments,
    ] = await Promise.all([
      tx.rosterAssignment.findMany({
        where: {
          organizationId: empRow.organizationId,
          employeeId: empRow.id,
          status: "PUBLISHED",
          businessDate: { gte: minDateObj, lte: maxDateObj },
        },
      }),
      tx.holiday.findMany({
        where: {
          organizationId: empRow.organizationId,
          dateFrom: { lte: maxDateObj },
          dateTo: { gte: minDateObj },
          OR: [{ branchId: null }, { branchId: empRow.branchId }],
        },
      }),
      tx.employeeLeave.findMany({
        where: {
          organizationId: empRow.organizationId,
          employeeId: empRow.id,
          status: "APPROVED",
          dateFrom: { lte: maxDateObj },
          dateTo: { gte: minDateObj },
        },
      }),
      tx.dataCoverageSegment.findMany({
        where: {
          organizationId: empRow.organizationId,
          supersededById: null,
          rangeEnd: { gt: padStartUtc },
          rangeStart: { lt: padEndUtc },
        },
      }),
      tx.attendancePeriod.findMany({
        where: {
          organizationId: empRow.organizationId,
          lockState: "LOCKED",
          dateFrom: { lte: maxDateObj },
          dateTo: { gte: minDateObj },
        },
      }),
      tx.attendanceAdjustment.findMany({
        where: {
          organizationId: empRow.organizationId,
          employeeId: empRow.id,
          status: { in: ["APPROVED", "APPLIED"] },
          revertedAt: null,
          businessDate: { gte: minDateObj, lte: maxDateObj },
        },
      }),
      tx.ruleAssignment.findMany({
        where: {
          rule: { organizationId: empRow.organizationId, enabled: true },
        },
        include: {
          rule: {
            include: {
              versions: { where: { status: "ACTIVE" }, orderBy: { version: "desc" }, take: 1 },
            },
          },
        },
      }),
    ]);

    const shiftTemplateVersionIds = [
      ...new Set(
        rosters
          .map((r) => r.shiftTemplateVersionId)
          .filter((x): x is string => Boolean(x)),
      ),
    ];
    const shiftVersions =
      shiftTemplateVersionIds.length > 0
        ? await tx.shiftTemplateVersion.findMany({
            where: { id: { in: shiftTemplateVersionIds } },
          })
        : [];
    const shiftVerMap = new Map(shiftVersions.map((sv) => [sv.id, sv]));

    const leaveTypeIds = [...new Set(leaves.map((l) => l.leaveTypeId))];
    const leaveTypes =
      leaveTypeIds.length > 0
        ? await tx.leaveType.findMany({ where: { id: { in: leaveTypeIds } } })
        : [];
    const leavePaidMap = new Map(leaveTypes.map((lt) => [lt.id, lt.isPaid]));

    const lockedDates: string[] = [];
    for (const lp of lockedPeriods) {
      for (const d of enumerateDatesInclusive(
        dateColToYmd(lp.dateFrom),
        dateColToYmd(lp.dateTo),
      )) {
        if (d >= params.dateFrom && d <= params.dateTo) lockedDates.push(d);
      }
    }

    const scopeLevel = (st: string) =>
      st === "EMPLOYEE"
        ? 2
        : st === "EMPLOYEE_GROUP" || st === "TEAM"
          ? 3
          : st === "DEPARTMENT"
            ? 4
            : st === "BRANCH"
              ? 5
              : st === "DEVICE" || st === "DEVICE_GROUP"
                ? 2
                : st === "ORGANIZATION"
                  ? 6
                  : 7;

    const applicableRules = ruleAssignments
      .filter((ra) => {
        if (ra.scopeType === "SYSTEM") return true;
        if (ra.scopeType === "ORGANIZATION") return ra.scopeId === empRow.organizationId;
        if (ra.scopeType === "BRANCH") return ra.scopeId === empRow.branchId;
        if (ra.scopeType === "DEPARTMENT") return ra.scopeId === empRow.departmentId;
        if (ra.scopeType === "EMPLOYEE") return ra.scopeId === empRow.id;
        if (ra.scopeType === "EMPLOYEE_GROUP") {
          return ra.scopeId ? activeGroupIds.includes(ra.scopeId) : false;
        }
        if (ra.scopeType === "DEVICE") {
          return ra.scopeId ? deviceIds.includes(ra.scopeId) : false;
        }
        return false;
      })
      .flatMap((ra) => {
        const ver = ra.rule.versions[0];
        if (!ver) return [];
        return [
          {
            ruleId: ra.rule.id,
            ruleCode: ra.rule.code,
            ruleVersionId: ver.id,
            stage: ra.rule.stage,
            precedenceLevel: scopeLevel(ra.scopeType),
            priority: ra.rule.priority,
            conditions: ver.conditions,
            actions: ver.actions as Array<Record<string, unknown>>,
          },
        ];
      });

    const employeeIdentity: ResolvedEmployeeIdentity = {
      employeeId: empRow.id,
      employeeCode: empRow.employeeCode,
      hospitalStaffId: empRow.hospitalStaffId,
      organizationId: empRow.organizationId,
      branchId: empRow.branchId,
      departmentId: empRow.departmentId,
      teamId: empRow.teamId,
      groupIds: activeGroupIds,
      employmentStatus: empRow.employmentStatus,
      isActive: empRow.isActive,
      hireDate: empRow.hireDate ? dateColToYmd(empRow.hireDate) : null,
      terminationDate: empRow.terminationDate
        ? dateColToYmd(empRow.terminationDate)
        : null,
      mappingVersionId: empRow.deviceMappings[0]?.id ?? null,
      resolvedVia: empRow.deviceMappings[0]
        ? "DEVICE_MAPPING"
        : "EXACT_EMPLOYEE_CODE",
    };

    const canonicalEvents: CanonicalRawEvent[] = activeRawRows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      sourceKind: r.sourceKind,
      sourceConfigVersion: r.sourceConfigVersion,
      externalEventId: r.externalEventId,
      deviceId: r.deviceId,
      deviceSerial: r.deviceSerial,
      deviceExternalId: r.deviceExternalId,
      devicePin: r.devicePin,
      originalTimestamp: r.originalTimestamp,
      occurredAtUtc: r.occurredAt.toISOString(),
      sourceTimezone: r.sourceTimezone,
      receivedAtUtc: r.receivedAt.toISOString(),
      rawStatus: r.rawStatus,
      verifyMethod: r.verifyMethod,
      workCode: r.workCode,
      fingerprint: r.fingerprint,
      importBatchId: r.importBatchId,
      isManual: r.isManual,
      adjustmentId: r.adjustmentId,
      excludedManually: r.processingStatus === "EXCLUDED",
      qualityFlags: r.qualityFlags,
    }));

    // Load active branch/org devices to detect split Entry/Exit topology (§04 & §16)
    const activeOrgDevices = await tx.device.findMany({
      where: {
        organizationId: empRow.organizationId,
        isActive: true,
        ...(empRow.branchId
          ? { OR: [{ branchId: null }, { branchId: empRow.branchId }] }
          : {}),
      },
      select: { id: true, mode: true },
    });
    const entryOnlyDeviceIds = new Set(
      activeOrgDevices
        .filter((d) => d.mode === "CHECK_IN_ONLY" || d.mode === "DEPARTMENT_ENTRY")
        .map((d) => d.id),
    );
    const exitOnlyDeviceIds = new Set(
      activeOrgDevices
        .filter((d) => d.mode === "CHECK_OUT_ONLY" || d.mode === "DEPARTMENT_EXIT")
        .map((d) => d.id),
    );
    const hasSplitEntryExitTopology =
      entryOnlyDeviceIds.size > 0 && exitOnlyDeviceIds.size > 0;

    const coverageWindows: CoverageWindow[] = coverageSegs.map((c) => {
      let effectiveCompleteness = c.completeness;
      // §05 & §16: If hospital uses separate Entry (IN-01) and Exit (OUT-01) devices,
      // a device-scoped coverage segment from only Entry (without overlapping Exit coverage)
      // or only Exit (without overlapping Entry coverage) MUST remain PARTIAL!
      if (
        hasSplitEntryExitTopology &&
        c.deviceId &&
        (entryOnlyDeviceIds.has(c.deviceId) || exitOnlyDeviceIds.has(c.deviceId)) &&
        (c.completeness === "RECEIVED" || c.completeness === "VERIFIED_COMPLETE")
      ) {
        const counterpartSet = entryOnlyDeviceIds.has(c.deviceId)
          ? exitOnlyDeviceIds
          : entryOnlyDeviceIds;
        const hasCounterpart = coverageSegs.some(
          (other) =>
            other.id !== c.id &&
            (other.completeness === "RECEIVED" ||
              other.completeness === "VERIFIED_COMPLETE") &&
            (other.deviceId === null ||
              (other.deviceId !== null && counterpartSet.has(other.deviceId))) &&
            other.rangeEnd > c.rangeStart &&
            other.rangeStart < c.rangeEnd,
        );
        if (!hasCounterpart) {
          effectiveCompleteness = "PARTIAL";
        }
      }
      return {
        segmentId: c.id,
        deviceId: c.deviceId,
        branchId: c.branchId,
        sourceKind: c.sourceKind,
        rangeStartUtc: c.rangeStart.toISOString(),
        rangeEndUtc: c.rangeEnd.toISOString(),
        completeness: effectiveCompleteness,
      };
    });

    const rosterDayOverrides: Record<string, "DAY_OFF" | "FLEXIBLE_DAY"> = {};
    const rosterFlexibleRequiredSec: Record<string, number> = {};
    for (const r of rosters) {
      const ymd = dateColToYmd(r.businessDate);
      if (r.cellType === "DAY_OFF") {
        rosterDayOverrides[ymd] = "DAY_OFF";
      } else if (r.cellType === "FLEXIBLE_DAY") {
        rosterDayOverrides[ymd] = "FLEXIBLE_DAY";
        rosterFlexibleRequiredSec[ymd] = r.requiredSeconds;
      }
    }

    const timedRosters = rosters.filter(
      (r) =>
        r.cellType === "SCHEDULED_SHIFT" &&
        r.startAt !== null &&
        r.endAt !== null,
    );

    const existingFpSet = new Set(canonicalEvents.map((e) => e.fingerprint));
    const mergedRawEvents: CanonicalRawEvent[] = [
      ...canonicalEvents,
      ...previewCandidateEvents.filter((c) => !existingFpSet.has(c.fingerprint)),
    ].sort((a, b) => a.occurredAtUtc.localeCompare(b.occurredAtUtc));

    const mergedCoverageWindows: CoverageWindow[] = [
      ...coverageWindows,
      ...(params.preview ? (params.candidateCoverageWindows ?? []) : []),
    ];

    const engineInput: CanonicalEngineInput = {
      evaluationTimeUtc: evalTime.toISOString(),
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      employee: employeeIdentity,
      rawEvents: mergedRawEvents,
      devicesById,
      policiesByDate,
      rosterDayOverrides,
      rosterFlexibleRequiredSec,
      shifts: timedRosters.map((r) => {
        const sv = r.shiftTemplateVersionId
          ? shiftVerMap.get(r.shiftTemplateVersionId)
          : undefined;
        const startLocalYmd = formatLocalDate(
          utcToLocalParts(r.startAt!, tz),
        );
        const endLocalYmd = formatLocalDate(utcToLocalParts(r.endAt!, tz));
        return {
          rosterAssignmentId: r.id,
          shiftTemplateVersionId: r.shiftTemplateVersionId,
          shiftCode: r.shiftCode ?? "SHIFT",
          businessDate: dateColToYmd(r.businessDate),
          startAtUtc: r.startAt!.toISOString(),
          endAtUtc: r.endAt!.toISOString(),
          requiredSeconds: r.requiredSeconds,
          crossesMidnight: sv?.crossesMidnight ?? startLocalYmd !== endLocalYmd,
          checkInWindowBeforeSec: sv?.checkInWindowBeforeSec ?? 7200,
          checkInWindowAfterSec: sv?.checkInWindowAfterSec ?? 14_400,
          checkOutWindowBeforeSec: sv?.checkOutWindowBeforeSec ?? 14_400,
          checkOutWindowAfterSec: sv?.checkOutWindowAfterSec ?? 14_400,
          graceInSec: sv?.graceInSec ?? 900,
          graceOutSec: sv?.graceOutSec ?? 0,
          maxDurationSec: sv?.maxDurationSec ?? 57_600,
          overlapAuthorized: r.overlapAuthorized,
          policyOverrideId: sv?.policyId ?? null,
        };
      }),
      holidays: holidays.map((h) => ({
        holidayId: h.id,
        name: h.name,
        dateFrom: dateColToYmd(h.dateFrom),
        dateTo: dateColToYmd(h.dateTo),
        isPaid: h.isPaid,
      })),
      leaves: leaves.map((l) => ({
        leaveId: l.id,
        dateFrom: dateColToYmd(l.dateFrom),
        dateTo: dateColToYmd(l.dateTo),
        isPaid: leavePaidMap.get(l.leaveTypeId) ?? true,
        partialStartLocal: l.partialStart,
        partialEndLocal: l.partialEnd,
      })),
      coverageWindows: mergedCoverageWindows,
      lockedDates,
      approvedAdjustments: [
        ...adjustments
          .filter((a) => a.kind !== "POST_LOCK_ADJUSTMENT" && a.kind !== "LEAVE_CORRECTION" && a.kind !== "MAPPING_CORRECTION")
          .map((a) => ({
            adjustmentId: a.id,
            kind: a.kind as never,
            businessDate: dateColToYmd(a.businessDate),
            value: ((a.finalValue ?? a.proposedValue) as Record<string, unknown>) ?? {},
          })),
        ...(params.preview ? (params.candidateAdjustments ?? []) : []),
      ],
      rules: applicableRules,
      calendarId: empRow.calendarId,
      calendarDayOverrides: {},
    };

    const output = evaluateAttendanceWindow(engineInput);

    // Fetch existing results for diffing & snapshot capture
    const existingRows = await tx.attendanceResult.findMany({
      where: {
        employeeId: empRow.id,
        businessDate: { gte: minDateObj, lte: maxDateObj },
      },
    });
    const existingMap = new Map(
      existingRows.map((er) => [`${dateColToYmd(er.businessDate)}:${er.resultKey}`, er]),
    );

    const diffs: EmployeeCalculationSummary["diffs"] = [];
    let changedCount = 0;

    for (const proposed of output.results) {
      const key = `${proposed.businessDate}:${proposed.resultKey}`;
      const prior = existingMap.get(key);

      // Merge cross-method acquisition provenance onto sources (§08) BEFORE diff/skip check!
      const mergedSources = new Set(proposed.sources);
      for (const prov of proposed.provenance) {
        if (prov.kind === "RAW_EVENT") {
          const extra = extraSourcesByPrimaryId.get(prov.refId);
          if (extra) {
            for (const s of extra) mergedSources.add(s);
          }
        }
      }
      const mergedSourcesArr = [...mergedSources];
      const sourcesChanged = Boolean(
        prior &&
          (prior.sources.length !== mergedSourcesArr.length ||
            mergedSourcesArr.some((s) => !prior.sources.includes(s))),
      );

      const isDifferent =
        !prior ||
        sourcesChanged ||
        prior.effectiveDailyMode !== proposed.effectiveDailyMode ||
        prior.workedSeconds !== proposed.workedSeconds ||
        prior.overtimeSeconds !== proposed.overtimeSeconds ||
        prior.lateSeconds !== proposed.lateSeconds ||
        prior.attendanceStatus !== proposed.attendanceStatus ||
        prior.calculationStatus !== proposed.calculationStatus ||
        prior.completeness !== proposed.completeness;

      if (isDifferent) {
        changedCount += 1;
        diffs.push({
          businessDate: proposed.businessDate,
          resultKey: proposed.resultKey,
          previous: prior
            ? {
                workedSeconds: prior.workedSeconds,
                overtimeSeconds: prior.overtimeSeconds,
                lateSeconds: prior.lateSeconds,
                attendanceStatus: prior.attendanceStatus,
                calculationStatus: prior.calculationStatus,
                completeness: prior.completeness,
              }
            : null,
          proposed,
        });
      }

      if (params.preview) continue;

      // Protect LOCKED results from silent modification (§21, §22)
      if (
        (prior?.lockState === "LOCKED" || lockedDates.includes(proposed.businessDate)) &&
        !params.allowLockedOverwrite
      ) {
        continue;
      }

      const businessDateObj = new Date(`${proposed.businessDate}T00:00:00.000Z`);

      if (isDifferent) {
        await tx.calculationSnapshot.create({
          data: {
            calculationRunId: params.calculationRunId,
            employeeId: empRow.id,
            businessDate: businessDateObj,
            resultKey: proposed.resultKey,
            previous: prior ? (JSON.parse(JSON.stringify(prior)) as Prisma.InputJsonValue) : undefined,
            next: JSON.parse(JSON.stringify(proposed)) as Prisma.InputJsonValue,
          },
        });
      }

      // Skip unnecessary DB write when nothing changed (§28 "No database writes for unchanged values")
      if (!isDifferent && prior && prior.inputHash === proposed.inputHash) {
        continue;
      }

      const upserted = await tx.attendanceResult.upsert({
        where: {
          employeeId_businessDate_resultKey: {
            employeeId: empRow.id,
            businessDate: businessDateObj,
            resultKey: proposed.resultKey,
          },
        },
        update: {
          rosterAssignmentId: proposed.rosterAssignmentId,
          branchId: proposed.branchId,
          departmentId: proposed.departmentId,
          shiftCode: proposed.shiftCode,
          effectiveDailyMode: proposed.effectiveDailyMode ?? "FLEXIBLE",
          scheduledStart: proposed.scheduledStartUtc
            ? new Date(proposed.scheduledStartUtc)
            : null,
          scheduledEnd: proposed.scheduledEndUtc
            ? new Date(proposed.scheduledEndUtc)
            : null,
          actualFirstIn: proposed.actualFirstInUtc
            ? new Date(proposed.actualFirstInUtc)
            : null,
          actualLastOut: proposed.actualLastOutUtc
            ? new Date(proposed.actualLastOutUtc)
            : null,
          requiredSeconds: proposed.requiredSeconds,
          workedSeconds: proposed.workedSeconds,
          paidWorkedSeconds: proposed.paidWorkedSeconds,
          breakSeconds: proposed.breakSeconds,
          unpaidBreakSeconds: proposed.unpaidBreakSeconds,
          lateSeconds: proposed.lateSeconds,
          earlyDepartureSeconds: proposed.earlyDepartureSeconds,
          overtimeSeconds: proposed.overtimeSeconds,
          approvedOvertimeSeconds: proposed.approvedOvertimeSeconds,
          missingSeconds: proposed.missingSeconds,
          attendanceStatus: proposed.attendanceStatus,
          calculationStatus: proposed.calculationStatus,
          completeness: proposed.completeness,
          approvalState:
            prior?.approvalState === "APPROVED"
              ? "APPROVED"
              : proposed.approvalState,
          presenceState: proposed.presenceState,
          isEstimated: proposed.isEstimated,
          hasManualAdjustments: proposed.hasManualAdjustments,
          exceptionCount: output.exceptions.filter(
            (e) => e.businessDate === proposed.businessDate,
          ).length,
          sources: mergedSourcesArr,
          policyVersionId:
            proposed.policyVersionId &&
            !proposed.policyVersionId.startsWith("00000000-0000")
              ? proposed.policyVersionId
              : null,
          calculationRunId: params.calculationRunId,
          engineVersion: ENGINE_VERSION,
          inputHash: proposed.inputHash,
          explanation: {
            trace: proposed.trace,
            narrative: proposed.narrative,
            postShiftSeconds: proposed.postShiftSeconds,
            effectiveDailyMode: proposed.effectiveDailyMode ?? "FLEXIBLE",
            latenessApplicable: proposed.latenessApplicable ?? false,
            earlyDepartureApplicable: proposed.earlyDepartureApplicable ?? false,
          } as Prisma.InputJsonValue,
          revision: { increment: 1 },
          computedAt: new Date(),
        },
        create: {
          organizationId: empRow.organizationId,
          employeeId: empRow.id,
          businessDate: businessDateObj,
          resultKey: proposed.resultKey,
          rosterAssignmentId: proposed.rosterAssignmentId,
          branchId: proposed.branchId,
          departmentId: proposed.departmentId,
          shiftCode: proposed.shiftCode,
          effectiveDailyMode: proposed.effectiveDailyMode ?? "FLEXIBLE",
          scheduledStart: proposed.scheduledStartUtc
            ? new Date(proposed.scheduledStartUtc)
            : null,
          scheduledEnd: proposed.scheduledEndUtc
            ? new Date(proposed.scheduledEndUtc)
            : null,
          actualFirstIn: proposed.actualFirstInUtc
            ? new Date(proposed.actualFirstInUtc)
            : null,
          actualLastOut: proposed.actualLastOutUtc
            ? new Date(proposed.actualLastOutUtc)
            : null,
          requiredSeconds: proposed.requiredSeconds,
          workedSeconds: proposed.workedSeconds,
          paidWorkedSeconds: proposed.paidWorkedSeconds,
          breakSeconds: proposed.breakSeconds,
          unpaidBreakSeconds: proposed.unpaidBreakSeconds,
          lateSeconds: proposed.lateSeconds,
          earlyDepartureSeconds: proposed.earlyDepartureSeconds,
          overtimeSeconds: proposed.overtimeSeconds,
          approvedOvertimeSeconds: proposed.approvedOvertimeSeconds,
          missingSeconds: proposed.missingSeconds,
          attendanceStatus: proposed.attendanceStatus,
          calculationStatus: proposed.calculationStatus,
          completeness: proposed.completeness,
          approvalState: proposed.approvalState,
          lockState: proposed.lockState,
          presenceState: proposed.presenceState,
          isEstimated: proposed.isEstimated,
          hasManualAdjustments: proposed.hasManualAdjustments,
          exceptionCount: output.exceptions.filter(
            (e) => e.businessDate === proposed.businessDate,
          ).length,
          sources: mergedSourcesArr,
          policyVersionId:
            proposed.policyVersionId &&
            !proposed.policyVersionId.startsWith("00000000-0000")
              ? proposed.policyVersionId
              : null,
          calculationRunId: params.calculationRunId,
          engineVersion: ENGINE_VERSION,
          inputHash: proposed.inputHash,
          explanation: {
            trace: proposed.trace,
            narrative: proposed.narrative,
            postShiftSeconds: proposed.postShiftSeconds,
          } as Prisma.InputJsonValue,
        },
      });

      // Replace sessions & multi-device provenance for this result
      await tx.workSession.deleteMany({ where: { resultId: upserted.id } });
      if (proposed.sessions.length > 0) {
        await tx.workSession.createMany({
          data: proposed.sessions.map((s) => ({
            employeeId: empRow.id,
            resultId: upserted.id,
            calculationRunId: params.calculationRunId,
            businessDate: businessDateObj,
            kind: s.kind,
            status: s.status,
            startAt: s.startAtUtc ? new Date(s.startAtUtc) : null,
            endAt: s.endAtUtc ? new Date(s.endAtUtc) : null,
            startEstimated: s.startEstimated,
            endEstimated: s.endEstimated,
            durationSeconds: s.durationSeconds,
            paid: s.paid,
            startDeviceId: s.startDeviceId,
            endDeviceId: s.endDeviceId,
          })),
        });
      }

      await tx.attendanceResultProvenance.deleteMany({
        where: { resultId: upserted.id },
      });
      if (proposed.provenance.length > 0) {
        await tx.attendanceResultProvenance.createMany({
          data: proposed.provenance.map((p) => ({
            resultId: upserted.id,
            kind: p.kind,
            refId: p.refId,
          })),
          skipDuplicates: true,
        });
      }
    }

    // Remove superseded unlocked resultKey rows on evaluated business dates (e.g. "DAY" -> "SHIFT:<id>" on Late Shift Assignment, or replaced shifts)
    const emittedKeys = new Set(
      output.results.map((r) => `${r.businessDate}:${r.resultKey}`),
    );
    const supersededRows = existingRows.filter((er) => {
      const ymd = dateColToYmd(er.businessDate);
      if (emittedKeys.has(`${ymd}:${er.resultKey}`)) return false;
      if (
        (er.lockState === "LOCKED" || lockedDates.includes(ymd)) &&
        !params.allowLockedOverwrite
      ) {
        return false;
      }
      return true;
    });
    if (supersededRows.length > 0) {
      changedCount += supersededRows.length;
      if (!params.preview) {
        const supersededIds = supersededRows.map((sr) => sr.id);
        await tx.workSession.deleteMany({
          where: { resultId: { in: supersededIds } },
        });
        await tx.attendanceResult.deleteMany({
          where: { id: { in: supersededIds } },
        });
      }
    }

    if (!params.preview) {
      // Persist interpreted punches (flip previous isCurrent -> false for history)
      const realInterp = output.interpretedPunches.filter(
        (ip) => !ip.rawEventId.startsWith("manual:"),
      );
      if (realInterp.length > 0) {
        await tx.interpretedPunch.updateMany({
          where: {
            rawEventId: { in: realInterp.map((i) => i.rawEventId) },
            isCurrent: true,
          },
          data: { isCurrent: false },
        });
        await tx.interpretedPunch.createMany({
          data: realInterp.map((ip) => ({
            rawEventId: ip.rawEventId,
            employeeId: ip.employeeId,
            calculationRunId: params.calculationRunId,
            isCurrent: true,
            occurredAt: new Date(ip.occurredAtUtc),
            businessDate: ip.businessDate
              ? new Date(`${ip.businessDate}T00:00:00.000Z`)
              : null,
            direction: ip.direction,
            status: ip.status,
            deviceConfigVersionId: ip.deviceConfigVersionId,
            mappingId: ip.mappingVersionId,
            appliedRuleVersionIds: ip.appliedRuleVersionIds,
            reason: ip.reason,
          })),
        });
      }

      // Upsert exceptions (never silently discarded!)
      for (const exc of output.exceptions) {
        await tx.attendanceException.upsert({
          where: { dedupKey: exc.dedupKey },
          update: {
            explanation: exc.explanation,
            details: exc.details as Prisma.InputJsonValue,
            detectedByRunId: params.calculationRunId,
          },
          create: {
            organizationId: empRow.organizationId,
            type: exc.type,
            severity: exc.severity,
            status: "OPEN",
            dedupKey: exc.dedupKey,
            employeeId: exc.employeeId,
            deviceId: exc.deviceId,
            sourceKind: exc.sourceKind,
            rawEventId: exc.rawEventId && !exc.rawEventId.startsWith("manual:")
              ? exc.rawEventId
              : null,
            branchId: empRow.branchId,
            departmentId: empRow.departmentId,
            businessDate: exc.businessDate
              ? new Date(`${exc.businessDate}T00:00:00.000Z`)
              : null,
            explanation: exc.explanation,
            suggestedResolution: exc.suggestedResolution,
            details: exc.details as Prisma.InputJsonValue,
            detectedByRunId: params.calculationRunId,
          },
        });
      }
    }

    return {
      output,
      summary: {
        employeeId: empRow.id,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        changedCount,
        newExceptions: output.exceptions.length,
        lockedConflicts: output.lockedPeriodConflicts.length,
        diffs,
      },
    };
  });

  telemetry.recordProcessingLatency(performance.now() - startedMs);
  return res;
}

/**
 * Processes a batch of newly ingested RawPunchEvent IDs:
 *  1. Resolves device + employee identity for each event.
 *  2. Quarantines unknown device/employee events and creates exceptions.
 *  3. Groups resolved events by employee, computes the exact affected business
 *     date window (§09), and executes `processEmployeeAttendanceWindow`.
 */
export async function processIngestedRawEvents(params: {
  organizationId: string;
  rawEventIds: string[];
}): Promise<{ processedEvents: number; quarantinedEvents: number; affectedEmployees: number }> {
  if (params.rawEventIds.length === 0) {
    return { processedEvents: 0, quarantinedEvents: 0, affectedEmployees: 0 };
  }
  const prisma = getPrisma();

  const run = await prisma.calculationRun.create({
    data: {
      organizationId: params.organizationId,
      kind: "INGEST",
      trigger: "PROC_INGEST",
      status: "RUNNING",
      engineVersion: ENGINE_VERSION,
    },
  });

  let processedEvents = 0;
  let quarantinedEvents = 0;
  const eventsByEmployee = new Map<string, Date[]>();
  const resolvedRawIdsByEmp = new Map<string, string[]>();

  try {
    for (const rawId of params.rawEventIds) {
      await prisma.$transaction(async (tx) => {
        const raw = await tx.rawPunchEvent.findUnique({ where: { id: rawId } });
        if (!raw || raw.processingStatus === "PROCESSED") return;

        const identity = await resolveRawEventIdentity(tx, rawId);
        if (!identity.employeeId) {
          quarantinedEvents += 1;
          await tx.rawPunchEvent.update({
            where: { id: rawId },
            data: {
              deviceId: identity.deviceId ?? raw.deviceId,
              processingStatus: "QUARANTINED",
              processingAttempts: { increment: 1 },
              lastProcessedAt: new Date(),
              lastError: identity.reason ?? "Unresolved identity",
            },
          });
          await tx.punchProcessingLog.create({
            data: {
              rawEventId: rawId,
              attempt: raw.processingAttempts + 1,
              outcome: "QUARANTINED",
              message: identity.reason,
            },
          });
          await tx.attendanceException.upsert({
            where: { dedupKey: `${identity.exceptionType ?? "UNKNOWN_EMPLOYEE"}:${rawId}` },
            update: {},
            create: {
              organizationId: raw.organizationId,
              type: identity.exceptionType ?? "UNKNOWN_EMPLOYEE",
              severity: "HIGH",
              status: "OPEN",
              dedupKey: `${identity.exceptionType ?? "UNKNOWN_EMPLOYEE"}:${rawId}`,
              deviceId: identity.deviceId,
              sourceKind: raw.sourceKind,
              rawEventId: rawId,
              businessDate: new Date(
                `${formatLocalDate(utcToLocalParts(raw.occurredAt, raw.sourceTimezone))}T00:00:00.000Z`,
              ),
              explanation: identity.reason ?? "Could not resolve employee identity",
              suggestedResolution:
                "Map the biometric PIN in Biometric Management -> Employee Mapping and reprocess",
              detectedByRunId: run.id,
            },
          });
          return;
        }

        await tx.rawPunchEvent.update({
          where: { id: rawId },
          data: {
            deviceId: identity.deviceId ?? raw.deviceId,
            resolvedEmployeeId: identity.employeeId,
            processingAttempts: { increment: 1 },
          },
        });

        const list = eventsByEmployee.get(identity.employeeId) ?? [];
        list.push(raw.occurredAt);
        eventsByEmployee.set(identity.employeeId, list);

        const idList = resolvedRawIdsByEmp.get(identity.employeeId) ?? [];
        idList.push(rawId);
        resolvedRawIdsByEmp.set(identity.employeeId, idList);
      });
    }

    const org = await prisma.organization.findUnique({
      where: { id: params.organizationId },
      select: { timezone: true, businessDayBoundary: true },
    });
    const tz = org?.timezone ?? "Africa/Cairo";
    const boundary = org?.businessDayBoundary ?? "00:00";

    for (const [employeeId, times] of eventsByEmployee) {
      // Find any adjacent incomplete attendance dates within ±3 days so a newly
      // arrived late punch closes an earlier open session (§09)
      const sortedTimes = [...times].sort((a, b) => a.getTime() - b.getTime());
      const minProbe = addDaysYmd(
        formatLocalDate(utcToLocalParts(sortedTimes[0]!, tz)),
        -3,
      );
      const maxProbe = addDaysYmd(
        formatLocalDate(utcToLocalParts(sortedTimes[sortedTimes.length - 1]!, tz)),
        3,
      );
      const incResults = await prisma.attendanceResult.findMany({
        where: {
          employeeId,
          attendanceStatus: "INCOMPLETE",
          businessDate: {
            gte: new Date(`${minProbe}T00:00:00.000Z`),
            lte: new Date(`${maxProbe}T00:00:00.000Z`),
          },
        },
        select: { businessDate: true },
      });

      const window = computeAffectedBusinessDateRange({
        eventTimesUtc: times,
        timezone: tz,
        businessDayBoundaryLocal: boundary,
        maxSessionSeconds: 86_400, // supports up to 24h duty shifts
        earliestCheckInBeforeSec: 7200,
        latestCheckOutAfterSec: 14_400,
        adjacentIncompleteDates: incResults.map((r) => dateColToYmd(r.businessDate)),
      });

      await processEmployeeAttendanceWindow({
        organizationId: params.organizationId,
        employeeId,
        dateFrom: window.dateFrom,
        dateTo: window.dateTo,
        calculationRunId: run.id,
      });

      const rawIds = resolvedRawIdsByEmp.get(employeeId) ?? [];
      await prisma.rawPunchEvent.updateMany({
        where: { id: { in: rawIds } },
        data: {
          processingStatus: "PROCESSED",
          lastProcessedAt: new Date(),
          lastError: null,
        },
      });
      processedEvents += rawIds.length;
    }

    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "SUCCEEDED",
        employeesTotal: eventsByEmployee.size,
        employeesDone: eventsByEmployee.size,
        completedAt: new Date(),
      },
    });
  } catch (err) {
    await prisma.calculationRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        error: err instanceof Error ? err.message : String(err),
        completedAt: new Date(),
      },
    });
    throw err;
  }

  return {
    processedEvents,
    quarantinedEvents,
    affectedEmployees: eventsByEmployee.size,
  };
}
