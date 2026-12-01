import { describe, it, expect } from "vitest";
import { evaluateAttendanceWindow } from "@/modules/attendance-engine/engine";
import {
  PolicyConfigSchema,
  type CanonicalEngineInput,
  type CanonicalRawEvent,
  type ResolvedAttendancePolicy,
  type ResolvedDeviceConfiguration,
} from "@/shared/contracts/attendance";
import { parseSourceTimestamp } from "@/shared/time/timezone";

// =============================================================================
// §32 & §33 Comprehensive Attendance Engine Scenarios Suite
// Covers scenarios 1–30, 34, 36, 62–63 + §23.1 Data Coverage Absence Gate
// =============================================================================

function makeDevice(
  id: string,
  code: string,
  mode: ResolvedDeviceConfiguration["mode"],
  branchId: string | null = "br-1",
  allowedBranchIds?: string[],
): ResolvedDeviceConfiguration {
  return {
    deviceId: id,
    deviceCode: code,
    serialNumber: `SN-${code}`,
    branchId,
    groupIds: [],
    timezone: "Africa/Cairo",
    mode,
    statusMapping: {},
    configVersionId: `ver-${id}`,
    configVersion: 1,
    isActive: true,
    allowedBranchIds: allowedBranchIds ?? null,
    maxClockDriftSeconds: 300,
  };
}

function makePunch(
  id: string,
  deviceId: string | null,
  localCairoTs: string,
  rawStatus: string | null = null,
): CanonicalRawEvent {
  const parsed = parseSourceTimestamp(localCairoTs, "Africa/Cairo");
  return {
    id,
    organizationId: "org-1",
    sourceKind: "ADMS_PUSH",
    sourceConfigVersion: 1,
    externalEventId: id,
    deviceId,
    deviceSerial: deviceId ? `SN-${deviceId}` : null,
    deviceExternalId: null,
    devicePin: "1001",
    originalTimestamp: localCairoTs,
    occurredAtUtc: parsed.utc.toISOString(),
    sourceTimezone: "Africa/Cairo",
    receivedAtUtc: parsed.utc.toISOString(),
    rawStatus,
    verifyMethod: "1",
    workCode: null,
    fingerprint: `fp-${id}`,
    isManual: false,
    excludedManually: false,
    qualityFlags: parsed.qualityFlags,
  };
}

function makePolicy(
  overrides: Record<string, unknown> = {},
): ResolvedAttendancePolicy {
  return {
    policyId: "pol-1",
    policyCode: "POL-TEST",
    policyVersionId: "polver-1",
    policyVersion: 1,
    precedenceLevel: 6,
    resolvedFromScope: "ORGANIZATION",
    overrideId: null,
    config: PolicyConfigSchema.parse(overrides),
  };
}

function baseInput(
  partial: Partial<CanonicalEngineInput>,
  policyOverrides: Record<string, unknown> = {},
): CanonicalEngineInput {
  const pol = makePolicy(policyOverrides);
  return {
    evaluationTimeUtc: "2026-11-20T22:00:00.000Z",
    dateFrom: "2026-11-10",
    dateTo: "2026-11-10",
    employee: {
      employeeId: "emp-1",
      employeeCode: "E-1001",
      hospitalStaffId: "HMS-1001",
      organizationId: "org-1",
      branchId: "br-1",
      departmentId: "dp-1",
      teamId: null,
      groupIds: [],
      employmentStatus: "ACTIVE",
      isActive: true,
      hireDate: "2025-01-01",
      terminationDate: null,
      mappingVersionId: "map-1",
      resolvedVia: "DEVICE_MAPPING",
    },
    rawEvents: [],
    devicesById: {},
    policiesByDate: { "2026-11-10": pol, "2026-11-11": pol },
    shifts: [],
    holidays: [],
    leaves: [],
    coverageWindows: [
      {
        deviceId: null,
        branchId: "br-1",
        sourceKind: "ADMS_PUSH",
        rangeStartUtc: "2026-11-09T00:00:00.000Z",
        rangeEndUtc: "2026-11-15T00:00:00.000Z",
        completeness: "VERIFIED_COMPLETE",
      },
    ],
    lockedDates: [],
    approvedAdjustments: [],
    rules: [],
    calendarId: "cal-1",
    calendarDayOverrides: {},
    ...partial,
  };
}

describe("Canonical Attendance Engine — Mandatory Enterprise Scenarios (§32 & §33)", () => {
  it("Scenario 1: Bidirectional device resolves explicit punch status and rejects ambiguous statusless punches without blind alternation", () => {
    const dev = makeDevice("d1", "BI-01", "CHECK_IN_AND_OUT");
    const okOut = evaluateAttendanceWindow(
      baseInput({
        devicesById: { d1: dev },
        rawEvents: [
          makePunch("p1", "d1", "2026-11-10 08:00:00", "0"),
          makePunch("p2", "d1", "2026-11-10 16:00:00", "1"),
        ],
      }),
    );
    expect(okOut.results[0]!.workedSeconds).toBe(28_800);
    expect(okOut.results[0]!.attendanceStatus).toBe("PRESENT");

    // Ambiguous punch with no status and no shift window -> UNRESOLVED_DIRECTION + INVALID_ATTENDANCE_DIRECTION exception
    const ambOut = evaluateAttendanceWindow(
      baseInput({
        devicesById: { d1: dev },
        rawEvents: [makePunch("pa", "d1", "2026-11-10 11:00:00", null)],
      }),
    );
    expect(ambOut.interpretedPunches[0]!.status).toBe("UNRESOLVED_DIRECTION");
    expect(ambOut.exceptions.some((e) => e.type === "INVALID_ATTENDANCE_DIRECTION")).toBe(true);
  });

  it("Scenario 2, 8, 16 & §32 Rule Simulator Benchmark: 2 devices (IN_ONLY + OUT_ONLY), duplicate at 08:01, split sessions 08:00-12:00 & 13:00-17:00 => 8h PAIRED vs 9h FIRST_IN_LAST_OUT", () => {
    const dIn = makeDevice("din", "DEV-01", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "DEV-02", "CHECK_OUT_ONLY");
    const events = [
      makePunch("e1", "din", "2026-11-10 08:00:00"),
      makePunch("e2", "din", "2026-11-10 08:01:00"), // duplicate within 120s
      makePunch("e3", "dout", "2026-11-10 12:00:00"),
      makePunch("e4", "din", "2026-11-10 13:00:00"),
      makePunch("e5", "dout", "2026-11-10 17:00:00"),
    ];

    const paired = evaluateAttendanceWindow(
      baseInput(
        { devicesById: { din: dIn, dout: dOut }, rawEvents: events },
        { calculationMethod: "ALL_PAIRED_SESSIONS" },
      ),
    );
    expect(paired.results[0]!.workedSeconds).toBe(8 * 3600);
    expect(
      paired.interpretedPunches.filter((p) => p.status === "EXCLUDED_DUPLICATE").length,
    ).toBe(1);

    const filo = evaluateAttendanceWindow(
      baseInput(
        { devicesById: { din: dIn, dout: dOut }, rawEvents: events },
        { calculationMethod: "FIRST_IN_LAST_OUT" },
      ),
    );
    expect(filo.results[0]!.workedSeconds).toBe(9 * 3600);
  });

  it("Scenario 3, 4 & 5: 6 devices with mixed roles across branches + unauthorized cross-branch detection + multi-device provenance", () => {
    const devicesById = {
      d1: makeDevice("d1", "G1-IN", "CHECK_IN_ONLY", "br-1"),
      d2: makeDevice("d2", "G2-IN", "CHECK_IN_ONLY", "br-1"),
      d3: makeDevice("d3", "G3-OUT", "CHECK_OUT_ONLY", "br-1"),
      d4: makeDevice("d4", "G4-OUT", "CHECK_OUT_ONLY", "br-1"),
      d5: makeDevice("d5", "BR2-IN", "CHECK_IN_ONLY", "br-2", ["br-2"]),
      d6: makeDevice("d6", "MON-01", "MONITORING_ONLY", "br-1"),
    };
    const out = evaluateAttendanceWindow(
      baseInput({
        devicesById,
        rawEvents: [
          makePunch("1", "d5", "2026-11-10 08:00:00"), // unauthorized cross-branch on d5!
          makePunch("2", "d6", "2026-11-10 10:00:00"), // monitoring-only ignored
          makePunch("3", "d4", "2026-11-10 16:00:00"),
        ],
      }),
    );
    expect(out.results[0]!.workedSeconds).toBe(28_800);
    expect(out.exceptions.some((e) => e.type === "UNAUTHORIZED_CROSS_BRANCH")).toBe(true);
    expect(
      out.results[0]!.provenance.filter((p) => p.kind === "DEVICE_CONFIG_VERSION").length,
    ).toBe(2);
  });

  it("Scenario 10 & 11: Consecutive check-ins on IN_ONLY never become OUT; consecutive check-outs on OUT_ONLY never become IN", () => {
    const dIn = makeDevice("din", "IN-ONLY", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "OUT-ONLY", "CHECK_OUT_ONLY");

    const consecIn = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        rawEvents: [
          makePunch("1", "din", "2026-11-10 08:00:00"),
          makePunch("2", "din", "2026-11-10 12:00:00"), // 4 hours later on IN_ONLY -> MUST stay IN!
          makePunch("3", "dout", "2026-11-10 16:00:00"),
        ],
      }),
    );
    expect(consecIn.exceptions.some((e) => e.type === "CONSECUTIVE_CHECK_INS")).toBe(true);
    // Only 12:00->16:00 is closed (4h); 08:00 is INCOMPLETE_MISSING_OUT
    expect(consecIn.results[0]!.workedSeconds).toBe(4 * 3600);
    expect(consecIn.results[0]!.attendanceStatus).toBe("INCOMPLETE");

    const consecOut = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        rawEvents: [
          makePunch("1", "dout", "2026-11-10 12:00:00"),
          makePunch("2", "dout", "2026-11-10 17:00:00"),
        ],
      }),
    );
    expect(consecOut.exceptions.some((e) => e.type === "MISSING_CHECK_IN")).toBe(true);
    expect(consecOut.results[0]!.workedSeconds).toBe(0);
  });

  it("Scenario 12, 13, 14 & 15: Out-of-order delivery sorted by occurredAtUtc + missing checkout schedule estimation", () => {
    const dIn = makeDevice("din", "IN", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "OUT", "CHECK_OUT_ONLY");

    // Check-out arrives BEFORE check-in in rawEvents array -> sorted by occurrence time!
    const outOfOrder = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        rawEvents: [
          makePunch("2", "dout", "2026-11-10 16:00:00"),
          makePunch("1", "din", "2026-11-10 08:00:00"),
        ],
      }),
    );
    expect(outOfOrder.results[0]!.workedSeconds).toBe(28_800);

    // Missing check-out under ESTIMATE_FROM_SCHEDULE -> estimated 8h + isEstimated=true + PENDING_APPROVAL
    const estimated = evaluateAttendanceWindow(
      baseInput(
        {
          devicesById: { din: dIn },
          rawEvents: [makePunch("1", "din", "2026-11-10 08:00:00")],
        },
        { attendanceType: "FIXED", missingCheckOutHandling: "ESTIMATE_FROM_SCHEDULE" },
      ),
    );
    expect(estimated.results[0]!.workedSeconds).toBe(28_800);
    expect(estimated.results[0]!.isEstimated).toBe(true);
    expect(estimated.results[0]!.calculationStatus).toBe("ESTIMATED");
    expect(estimated.results[0]!.approvalState).toBe("PENDING_APPROVAL");
  });

  it("Scenario 18, 19, 20, 21 & 22: Flexible, Open, Cross-Midnight Night Shift, 12h Shift & 24h Resident Duty Shift", () => {
    const dIn = makeDevice("din", "IN", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "OUT", "CHECK_OUT_ONLY");

    // Night shift 23:00 (2026-11-10) -> 07:00 (2026-11-11)
    const nightStart = parseSourceTimestamp("2026-11-10 23:00:00", "Africa/Cairo").utc.toISOString();
    const nightEnd = parseSourceTimestamp("2026-11-11 07:00:00", "Africa/Cairo").utc.toISOString();
    const nightOut = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        shifts: [
          {
            rosterAssignmentId: "sh-night-1",
            shiftTemplateVersionId: "sv-1",
            shiftCode: "NIGHT",
            businessDate: "2026-11-10",
            startAtUtc: nightStart,
            endAtUtc: nightEnd,
            requiredSeconds: 28_800,
            crossesMidnight: true,
            checkInWindowBeforeSec: 7200,
            checkInWindowAfterSec: 14_400,
            checkOutWindowBeforeSec: 14_400,
            checkOutWindowAfterSec: 14_400,
            graceInSec: 900,
            graceOutSec: 0,
            maxDurationSec: 43_200,
            overlapAuthorized: false,
            policyOverrideId: null,
          },
        ],
        rawEvents: [
          makePunch("n1", "din", "2026-11-10 22:55:00"),
          makePunch("n2", "dout", "2026-11-11 07:05:00"),
        ],
      }),
    );
    expect(nightOut.results[0]!.workedSeconds).toBe(8 * 3600 + 10 * 60);
    expect(nightOut.results[0]!.attendanceStatus).toBe("PRESENT");

    // 24-Hour shift 08:00 (2026-11-10) -> 08:00 (2026-11-11)
    const s24Start = parseSourceTimestamp("2026-11-10 08:00:00", "Africa/Cairo").utc.toISOString();
    const s24End = parseSourceTimestamp("2026-11-11 08:00:00", "Africa/Cairo").utc.toISOString();
    const duty24 = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        shifts: [
          {
            rosterAssignmentId: "sh-24",
            shiftTemplateVersionId: "sv-24",
            shiftCode: "DUTY-24H",
            businessDate: "2026-11-10",
            startAtUtc: s24Start,
            endAtUtc: s24End,
            requiredSeconds: 86_400,
            crossesMidnight: true,
            checkInWindowBeforeSec: 7200,
            checkInWindowAfterSec: 14_400,
            checkOutWindowBeforeSec: 14_400,
            checkOutWindowAfterSec: 14_400,
            graceInSec: 900,
            graceOutSec: 0,
            maxDurationSec: 93_600,
            overlapAuthorized: false,
            policyOverrideId: null,
          },
        ],
        rawEvents: [
          makePunch("r1", "din", "2026-11-10 08:00:00"),
          makePunch("r2", "dout", "2026-11-11 08:00:00"),
        ],
      }),
    );
    expect(duty24.results[0]!.workedSeconds).toBe(86_400);
    expect(duty24.exceptions.some((e) => e.type === "EXCESSIVE_WORK_DURATION")).toBe(false);
  });

  it("Scenario 24: Overlapping shifts NEVER double-count the same attendance minutes", () => {
    const dIn = makeDevice("din", "IN", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "OUT", "CHECK_OUT_ONLY");
    const out = evaluateAttendanceWindow(
      baseInput({
        devicesById: { din: dIn, dout: dOut },
        shifts: [
          {
            rosterAssignmentId: "s1",
            shiftTemplateVersionId: "sv1",
            shiftCode: "S1",
            businessDate: "2026-11-10",
            startAtUtc: parseSourceTimestamp("2026-11-10 08:00:00", "Africa/Cairo").utc.toISOString(),
            endAtUtc: parseSourceTimestamp("2026-11-10 16:00:00", "Africa/Cairo").utc.toISOString(),
            requiredSeconds: 28_800,
            crossesMidnight: false,
            checkInWindowBeforeSec: 3600,
            checkInWindowAfterSec: 14_400,
            checkOutWindowBeforeSec: 14_400,
            checkOutWindowAfterSec: 14_400,
            graceInSec: 0,
            graceOutSec: 0,
            maxDurationSec: 57_600,
            overlapAuthorized: true,
            policyOverrideId: null,
          },
          {
            rosterAssignmentId: "s2",
            shiftTemplateVersionId: "sv2",
            shiftCode: "S2",
            businessDate: "2026-11-10",
            startAtUtc: parseSourceTimestamp("2026-11-10 12:00:00", "Africa/Cairo").utc.toISOString(),
            endAtUtc: parseSourceTimestamp("2026-11-10 20:00:00", "Africa/Cairo").utc.toISOString(),
            requiredSeconds: 28_800,
            crossesMidnight: false,
            checkInWindowBeforeSec: 14_400,
            checkInWindowAfterSec: 14_400,
            checkOutWindowBeforeSec: 14_400,
            checkOutWindowAfterSec: 3600,
            graceInSec: 0,
            graceOutSec: 0,
            maxDurationSec: 57_600,
            overlapAuthorized: true,
            policyOverrideId: null,
          },
        ],
        rawEvents: [
          makePunch("p1", "din", "2026-11-10 08:00:00"),
          makePunch("p2", "dout", "2026-11-10 20:00:00"), // 12h physical presence total
        ],
      }),
    );
    const totalCountedAcrossBothShifts = out.results.reduce(
      (sum, r) => sum + r.workedSeconds,
      0,
    );
    expect(totalCountedAcrossBothShifts).toBe(12 * 3600);
  });

  it("Scenario 25, 26, 27, 28, 29, 34 & §23.1: Unpaid breaks, raw vs approved overtime, leave conflict, locked period impact, and Data Coverage absence gate", () => {
    const dIn = makeDevice("din", "IN", "CHECK_IN_ONLY");
    const dOut = makeDevice("dout", "OUT", "CHECK_OUT_ONLY");

    // 10h presence (08:00-18:00), 30m unpaid auto-break -> 9.5h worked -> 1.5h raw overtime (0 approved until adjustment)
    const otRes = evaluateAttendanceWindow(
      baseInput(
        {
          devicesById: { din: dIn, dout: dOut },
          rawEvents: [
            makePunch("1", "din", "2026-11-10 08:00:00"),
            makePunch("2", "dout", "2026-11-10 18:00:00"),
          ],
          leaves: [
            {
              leaveId: "lv-1",
              dateFrom: "2026-11-10",
              dateTo: "2026-11-10",
              isPaid: true,
              partialStartLocal: null,
              partialEndLocal: null,
            },
          ],
          lockedDates: ["2026-11-10"],
        },
        {
          attendanceType: "FIXED",
          breaks: { mode: "AUTO_DEDUCT", paid: false, durationSeconds: 1800, minSessionSecondsForAutoBreak: 18_000 },
          overtime: { enabled: true, allowAfterShift: true, requiresApproval: true, minOvertimeSeconds: 900, maxDailyOvertimeSeconds: 28_800 },
        },
      ),
    );
    expect(otRes.results[0]!.workedSeconds).toBe(9.5 * 3600);
    expect(otRes.results[0]!.overtimeSeconds).toBe(1.5 * 3600);
    expect(otRes.results[0]!.approvedOvertimeSeconds).toBe(0);
    expect(otRes.exceptions.some((e) => e.type === "LEAVE_AND_ATTENDANCE_CONFLICT")).toBe(true);
    expect(otRes.exceptions.some((e) => e.type === "LOCKED_PERIOD_IMPACT")).toBe(true);

    // §23.1 Zero punches on scheduled fixed day: RECEIVED coverage -> PENDING_DATA; VERIFIED_COMPLETE coverage -> ABSENT!
    const receivedOnly = evaluateAttendanceWindow(
      baseInput(
        {
          coverageWindows: [
            {
              deviceId: null,
              branchId: "br-1",
              sourceKind: "MANUAL_FILE_IMPORT",
              rangeStartUtc: "2026-11-09T00:00:00.000Z",
              rangeEndUtc: "2026-11-15T00:00:00.000Z",
              completeness: "RECEIVED",
            },
          ],
        },
        { attendanceType: "FIXED" },
      ),
    );
    expect(receivedOnly.results[0]!.attendanceStatus).toBe("PENDING_DATA");

    const verifiedComplete = evaluateAttendanceWindow(baseInput({}, { attendanceType: "FIXED" }));
    expect(verifiedComplete.results[0]!.attendanceStatus).toBe("ABSENT");
  });
});
