import { describe, it, expect } from "vitest";
import {
  allocateSessionsByCalendarDay,
  evaluateAttendanceWindow,
} from "@/modules/attendance-engine/engine";
import {
  PolicyConfigSchema,
  type CanonicalEngineInput,
  type CanonicalRawEvent,
  type ResolvedAttendancePolicy,
  type ResolvedDeviceConfiguration,
} from "@/shared/contracts/attendance";
import { parseSourceTimestamp } from "@/shared/time/timezone";

// =============================================================================
// §§09–12 Mandatory Cross-Midnight (TEST A–H), Calendar Allocation & Late Shift
// =============================================================================

const dIn: ResolvedDeviceConfiguration = {
  deviceId: "dev-in",
  deviceCode: "IN-01",
  serialNumber: "SN-IN-01",
  branchId: "br-1",
  groupIds: [],
  timezone: "Africa/Cairo",
  mode: "CHECK_IN_ONLY",
  statusMapping: {},
  configVersionId: "v-in",
  configVersion: 1,
  isActive: true,
  maxClockDriftSeconds: 300,
};

const dOut: ResolvedDeviceConfiguration = {
  deviceId: "dev-out",
  deviceCode: "OUT-01",
  serialNumber: "SN-OUT-01",
  branchId: "br-1",
  groupIds: [],
  timezone: "Africa/Cairo",
  mode: "CHECK_OUT_ONLY",
  statusMapping: {},
  configVersionId: "v-out",
  configVersion: 1,
  isActive: true,
  maxClockDriftSeconds: 300,
};

function punch(id: string, dir: "IN" | "OUT", localCairo: string): CanonicalRawEvent {
  const parsed = parseSourceTimestamp(localCairo, "Africa/Cairo");
  const dev = dir === "IN" ? dIn : dOut;
  return {
    id,
    organizationId: "org-1",
    sourceKind: "MANUAL_FILE_IMPORT",
    sourceConfigVersion: 1,
    externalEventId: id,
    deviceId: dev.deviceId,
    deviceSerial: dev.serialNumber,
    deviceExternalId: null,
    devicePin: "1001",
    originalTimestamp: localCairo,
    occurredAtUtc: parsed.utc.toISOString(),
    sourceTimezone: "Africa/Cairo",
    receivedAtUtc: parsed.utc.toISOString(),
    rawStatus: dir === "IN" ? "0" : "1",
    verifyMethod: "1",
    workCode: null,
    fingerprint: `fp-${id}`,
    isManual: false,
    excludedManually: false,
    qualityFlags: parsed.qualityFlags,
  };
}

function makePolicies(
  dates: string[],
  overrides: Record<string, unknown> = {},
): Record<string, ResolvedAttendancePolicy> {
  const pol: ResolvedAttendancePolicy = {
    policyId: "pol-1",
    policyCode: "POL-STD",
    policyVersionId: "pv-1",
    policyVersion: 1,
    precedenceLevel: 6,
    resolvedFromScope: "ORGANIZATION",
    overrideId: null,
    config: PolicyConfigSchema.parse({
      workingDays: [0, 1, 2, 3, 4, 5, 6],
      graceInSeconds: 0,
      graceOutSeconds: 0,
      ...overrides,
    }),
  };
  return Object.fromEntries(dates.map((d) => [d, pol]));
}

function makeBase(
  partial: Partial<CanonicalEngineInput>,
  dates: string[],
  policyOverrides: Record<string, unknown> = {},
): CanonicalEngineInput {
  return {
    evaluationTimeUtc: "2026-12-05T12:00:00.000Z",
    dateFrom: dates[0]!,
    dateTo: dates[dates.length - 1]!,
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
    devicesById: { [dIn.deviceId]: dIn, [dOut.deviceId]: dOut },
    policiesByDate: makePolicies(dates, policyOverrides),
    shifts: [],
    holidays: [],
    leaves: [],
    coverageWindows: [
      {
        deviceId: null,
        branchId: "br-1",
        sourceKind: "MANUAL_FILE_IMPORT",
        rangeStartUtc: "2026-11-25T00:00:00.000Z",
        rangeEndUtc: "2027-01-05T00:00:00.000Z",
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

describe("§§09–12 Mandatory Cross-Midnight (TEST A–H), Calendar Allocation & Late Shift Assignment", () => {
  it("TEST A — OPEN ATTENDANCE: Nov 28 14:00 -> Nov 29 02:00 => 1 session, 12h on Nov 28, zero orphan/duplicate on Nov 29 + §11 Calendar Allocation (10h + 2h)", () => {
    const out = evaluateAttendanceWindow(
      makeBase(
        {
          rawEvents: [
            punch("a1", "IN", "2026-11-28 14:00:00"),
            punch("a2", "OUT", "2026-11-29 02:00:00"),
          ],
        },
        ["2026-11-28", "2026-11-29"],
        {
          attendanceType: "OPEN",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
        },
      ),
    );

    const nov28 = out.results.find((r) => r.businessDate === "2026-11-28")!;
    const nov29 = out.results.find((r) => r.businessDate === "2026-11-29")!;

    expect(nov28.sessions).toHaveLength(1);
    expect(nov28.workedSeconds).toBe(12 * 3600);
    expect(nov28.attendanceStatus).toBe("PRESENT");
    expect(nov29.workedSeconds).toBe(0);
    expect(out.exceptions).toHaveLength(0);

    // Also verify single-day evaluation on Nov 29 with prior-day warmup anchor produces zero orphan checkout!
    const singleDayNov29 = evaluateAttendanceWindow(
      makeBase(
        {
          dateFrom: "2026-11-29",
          dateTo: "2026-11-29",
          rawEvents: [
            punch("a1", "IN", "2026-11-28 14:00:00"),
            punch("a2", "OUT", "2026-11-29 02:00:00"),
          ],
        },
        ["2026-11-28", "2026-11-29"],
        {
          attendanceType: "OPEN",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
        },
      ),
    );
    expect(singleDayNov29.results).toHaveLength(1);
    expect(singleDayNov29.results[0]!.workedSeconds).toBe(0);
    expect(singleDayNov29.exceptions).toHaveLength(0);

    // §11 Calendar-day allocation: 10h on Nov 28 + 2h on Nov 29 = 12h
    const calAlloc = allocateSessionsByCalendarDay(nov28.sessions, "Africa/Cairo");
    expect(calAlloc).toEqual([
      expect.objectContaining({ calendarDate: "2026-11-28", allocatedSeconds: 10 * 3600 }),
      expect.objectContaining({ calendarDate: "2026-11-29", allocatedSeconds: 2 * 3600 }),
    ]);
  });

  it("TEST B — SCHEDULED NIGHT SHIFT: Nov 28 20:00 -> Nov 29 08:00 => 12h, zero lateness, zero early departure", () => {
    const out = evaluateAttendanceWindow(
      makeBase(
        {
          shifts: [
            {
              rosterAssignmentId: "sh-b",
              shiftTemplateVersionId: "sv-b",
              shiftCode: "NIGHT-12",
              businessDate: "2026-11-28",
              startAtUtc: parseSourceTimestamp("2026-11-28 20:00:00", "Africa/Cairo").utc.toISOString(),
              endAtUtc: parseSourceTimestamp("2026-11-29 08:00:00", "Africa/Cairo").utc.toISOString(),
              requiredSeconds: 12 * 3600,
              crossesMidnight: true,
              checkInWindowBeforeSec: 7200,
              checkInWindowAfterSec: 14_400,
              checkOutWindowBeforeSec: 14_400,
              checkOutWindowAfterSec: 14_400,
              graceInSec: 0,
              graceOutSec: 0,
              maxDurationSec: 57_600,
              overlapAuthorized: false,
              policyOverrideId: null,
            },
          ],
          rawEvents: [
            punch("b1", "IN", "2026-11-28 20:00:00"),
            punch("b2", "OUT", "2026-11-29 08:00:00"),
          ],
        },
        ["2026-11-28", "2026-11-29"],
      ),
    );
    const nov28 = out.results.find((r) => r.businessDate === "2026-11-28")!;
    expect(nov28.workedSeconds).toBe(12 * 3600);
    expect(nov28.lateSeconds).toBe(0);
    expect(nov28.earlyDepartureSeconds).toBe(0);
    expect(nov28.attendanceStatus).toBe("PRESENT");
  });

  it("TEST C & TEST D — 24-HOUR SHIFT & EXTENDED 24h30m CHECKOUT: preserves full 24h and 24h30m without truncation", () => {
    // TEST C: Exact 24h shift Dec 1 08:00 -> Dec 2 08:00
    const shift24 = {
      rosterAssignmentId: "sh-c",
      shiftTemplateVersionId: "sv-c",
      shiftCode: "DUTY-24",
      businessDate: "2026-12-01",
      startAtUtc: parseSourceTimestamp("2026-12-01 08:00:00", "Africa/Cairo").utc.toISOString(),
      endAtUtc: parseSourceTimestamp("2026-12-02 08:00:00", "Africa/Cairo").utc.toISOString(),
      requiredSeconds: 24 * 3600,
      crossesMidnight: true,
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 14_400,
      checkOutWindowBeforeSec: 14_400,
      checkOutWindowAfterSec: 14_400,
      graceInSec: 0,
      graceOutSec: 0,
      maxDurationSec: 26 * 3600,
      overlapAuthorized: false,
      policyOverrideId: null,
    };

    const outC = evaluateAttendanceWindow(
      makeBase(
        {
          shifts: [shift24],
          rawEvents: [
            punch("c1", "IN", "2026-12-01 08:00:00"),
            punch("c2", "OUT", "2026-12-02 08:00:00"),
          ],
        },
        ["2026-12-01", "2026-12-02"],
      ),
    );
    const dec1C = outC.results.find((r) => r.businessDate === "2026-12-01")!;
    expect(dec1C.workedSeconds).toBe(24 * 3600);
    expect(dec1C.sessions).toHaveLength(1);

    // TEST D: Extended checkout Dec 1 08:00 -> Dec 2 08:30 (24h 30m = 88,200s)
    const outD = evaluateAttendanceWindow(
      makeBase(
        {
          shifts: [{ ...shift24, maxDurationSec: 24 * 3600 }],
          rawEvents: [
            punch("d1", "IN", "2026-12-01 08:00:00"),
            punch("d2", "OUT", "2026-12-02 08:30:00"),
          ],
        },
        ["2026-12-01", "2026-12-02"],
        {
          overtime: {
            enabled: true,
            allowAfterShift: true,
            minOvertimeSeconds: 900,
            maxDailyOvertimeSeconds: 28_800,
            requiresApproval: true,
          },
        },
      ),
    );
    const dec1D = outD.results.find((r) => r.businessDate === "2026-12-01")!;
    expect(dec1D.workedSeconds).toBe(24 * 3600 + 30 * 60); // Never truncated!
    expect(dec1D.overtimeSeconds).toBe(30 * 60);
    expect(outD.exceptions.some((e) => e.type === "EXCESSIVE_WORK_DURATION")).toBe(true);
  });

  it("TEST E & TEST F — MULTIPLE SESSIONS ACROSS MIDNIGHT (4h + 6h = 10h) & MONTH/YEAR BOUNDARY (Nov 30 -> Dec 1 = 12h)", () => {
    // TEST E: Nov 28 14:00->18:00 (4h) + 2h gap + Nov 28 20:00->Nov 29 02:00 (6h) = 10h
    const outE = evaluateAttendanceWindow(
      makeBase(
        {
          rawEvents: [
            punch("e1", "IN", "2026-11-28 14:00:00"),
            punch("e2", "OUT", "2026-11-28 18:00:00"),
            punch("e3", "IN", "2026-11-28 20:00:00"),
            punch("e4", "OUT", "2026-11-29 02:00:00"),
          ],
        },
        ["2026-11-28", "2026-11-29"],
        {
          attendanceType: "OPEN",
          calculationMethod: "ALL_PAIRED_SESSIONS",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
        },
      ),
    );
    const nov28E = outE.results.find((r) => r.businessDate === "2026-11-28")!;
    const nov29E = outE.results.find((r) => r.businessDate === "2026-11-29")!;
    expect(nov28E.sessions).toHaveLength(2);
    expect(nov28E.sessions[0]!.durationSeconds).toBe(4 * 3600);
    expect(nov28E.sessions[1]!.durationSeconds).toBe(6 * 3600);
    expect(nov28E.workedSeconds).toBe(10 * 3600);
    expect(nov29E.workedSeconds).toBe(0);

    // TEST F: Month boundary Nov 30 20:00 -> Dec 1 08:00 (12h on Nov 30, 0h on Dec 1)
    const outF = evaluateAttendanceWindow(
      makeBase(
        {
          rawEvents: [
            punch("f1", "IN", "2026-11-30 20:00:00"),
            punch("f2", "OUT", "2026-12-01 08:00:00"),
          ],
        },
        ["2026-11-30", "2026-12-01"],
        {
          attendanceType: "OPEN",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
        },
      ),
    );
    expect(outF.results.find((r) => r.businessDate === "2026-11-30")!.workedSeconds).toBe(12 * 3600);
    expect(outF.results.find((r) => r.businessDate === "2026-12-01")!.workedSeconds).toBe(0);
  });

  it("TEST G & TEST H — MISSING CHECKOUT (stays OPEN across midnight while valid; no fabricated checkout) & CONSECUTIVE DISTINCT WORKDAYS", () => {
    // TEST G1: Evaluated at Nov 29 01:00 (11h after Nov 28 14:00 IN, within 16h maxSessionSec) -> stays OPEN across midnight!
    const evalDuringShift = parseSourceTimestamp("2026-11-29 01:00:00", "Africa/Cairo").utc.toISOString();
    const outGOpen = evaluateAttendanceWindow(
      makeBase(
        {
          evaluationTimeUtc: evalDuringShift,
          rawEvents: [punch("g1", "IN", "2026-11-28 14:00:00")],
        },
        ["2026-11-28", "2026-11-29"],
        {
          attendanceType: "OPEN",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
          maxSessionSeconds: 16 * 3600,
        },
      ),
    );
    const nov28Open = outGOpen.results.find((r) => r.businessDate === "2026-11-28")!;
    expect(nov28Open.sessions[0]!.status).toBe("OPEN");
    expect(nov28Open.sessions[0]!.endAtUtc).toBeNull();
    expect(nov28Open.workedSeconds).toBe(0);
    expect(outGOpen.exceptions.some((e) => e.type === "MISSING_CHECK_OUT")).toBe(false);

    // TEST G2: Evaluated at Nov 30 12:00 (after window closed + VERIFIED_COMPLETE) -> MISSING_CHECK_OUT, no fabricated checkout!
    const outGClosed = evaluateAttendanceWindow(
      makeBase(
        {
          evaluationTimeUtc: "2026-11-30T10:00:00.000Z",
          rawEvents: [punch("g1", "IN", "2026-11-28 14:00:00")],
        },
        ["2026-11-28"],
        {
          attendanceType: "OPEN",
          scheduledStartLocal: null,
          scheduledEndLocal: null,
          dailyRequiredSeconds: 0,
        },
      ),
    );
    expect(outGClosed.results[0]!.sessions[0]!.endAtUtc).toBeNull();
    expect(outGClosed.results[0]!.workedSeconds).toBe(0);
    expect(outGClosed.exceptions.some((e) => e.type === "MISSING_CHECK_OUT")).toBe(true);

    // TEST H: Consecutive distinct scheduled shifts within 24h (Nov 28 20:00->08:00, then Nov 29 10:00->18:00)
    const outH = evaluateAttendanceWindow(
      makeBase(
        {
          shifts: [
            {
              rosterAssignmentId: "sh-h1",
              shiftTemplateVersionId: "sv-h1",
              shiftCode: "NIGHT",
              businessDate: "2026-11-28",
              startAtUtc: parseSourceTimestamp("2026-11-28 20:00:00", "Africa/Cairo").utc.toISOString(),
              endAtUtc: parseSourceTimestamp("2026-11-29 08:00:00", "Africa/Cairo").utc.toISOString(),
              requiredSeconds: 12 * 3600,
              crossesMidnight: true,
              checkInWindowBeforeSec: 3600,
              checkInWindowAfterSec: 7200,
              checkOutWindowBeforeSec: 7200,
              checkOutWindowAfterSec: 3600,
              graceInSec: 0,
              graceOutSec: 0,
              maxDurationSec: 57_600,
              overlapAuthorized: false,
              policyOverrideId: null,
            },
            {
              rosterAssignmentId: "sh-h2",
              shiftTemplateVersionId: "sv-h2",
              shiftCode: "DAY",
              businessDate: "2026-11-29",
              startAtUtc: parseSourceTimestamp("2026-11-29 10:00:00", "Africa/Cairo").utc.toISOString(),
              endAtUtc: parseSourceTimestamp("2026-11-29 18:00:00", "Africa/Cairo").utc.toISOString(),
              requiredSeconds: 8 * 3600,
              crossesMidnight: false,
              checkInWindowBeforeSec: 3600,
              checkInWindowAfterSec: 7200,
              checkOutWindowBeforeSec: 7200,
              checkOutWindowAfterSec: 3600,
              graceInSec: 0,
              graceOutSec: 0,
              maxDurationSec: 57_600,
              overlapAuthorized: false,
              policyOverrideId: null,
            },
          ],
          rawEvents: [
            punch("h1", "IN", "2026-11-28 20:00:00"),
            punch("h2", "OUT", "2026-11-29 08:00:00"),
            punch("h3", "IN", "2026-11-29 10:00:00"),
            punch("h4", "OUT", "2026-11-29 18:00:00"),
          ],
        },
        ["2026-11-28", "2026-11-29"],
      ),
    );
    expect(outH.results.find((r) => r.businessDate === "2026-11-28")!.workedSeconds).toBe(12 * 3600);
    expect(outH.results.find((r) => r.businessDate === "2026-11-29")!.workedSeconds).toBe(8 * 3600);
  });

  it("§12 LATE SHIFT ASSIGNMENT: AWAITING_SHIFT (12h, 0 fake lateness) -> Retroactive 13:00–01:00 shift => 12h worked, 60m lateness, 60m post-shift work", () => {
    const events = [
      punch("ls1", "IN", "2026-11-28 14:00:00"),
      punch("ls2", "OUT", "2026-11-29 02:00:00"),
    ];

    // Before schedule is entered:
    const beforeShift = evaluateAttendanceWindow(
      makeBase(
        {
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
            workMode: "SCHEDULED_ROSTER",
            hireDate: "2025-01-01",
            terminationDate: null,
            mappingVersionId: "map-1",
            resolvedVia: "DEVICE_MAPPING",
          },
          rawEvents: events,
        },
        ["2026-11-28", "2026-11-29"],
        { requireExplicitShiftForRoster: true },
      ),
    );
    const nov28Before = beforeShift.results.find((r) => r.businessDate === "2026-11-28")!;
    expect(nov28Before.workedSeconds).toBe(12 * 3600);
    expect(nov28Before.lateSeconds).toBe(0); // Never invent 08:00 start or fake lateness!
    expect(nov28Before.attendanceStatus).toBe("AWAITING_SHIFT");
    expect(nov28Before.calculationStatus).toBe("PROVISIONAL");

    // Retroactive shift assigned for Nov 28: 13:00 -> Nov 29 01:00
    const afterShift = evaluateAttendanceWindow(
      makeBase(
        {
          shifts: [
            {
              rosterAssignmentId: "sh-retro",
              shiftTemplateVersionId: "sv-retro",
              shiftCode: "CLIN-12",
              businessDate: "2026-11-28",
              startAtUtc: parseSourceTimestamp("2026-11-28 13:00:00", "Africa/Cairo").utc.toISOString(),
              endAtUtc: parseSourceTimestamp("2026-11-29 01:00:00", "Africa/Cairo").utc.toISOString(),
              requiredSeconds: 12 * 3600,
              crossesMidnight: true,
              checkInWindowBeforeSec: 7200,
              checkInWindowAfterSec: 14_400,
              checkOutWindowBeforeSec: 14_400,
              checkOutWindowAfterSec: 14_400,
              graceInSec: 0,
              graceOutSec: 0,
              maxDurationSec: 57_600,
              overlapAuthorized: false,
              policyOverrideId: null,
            },
          ],
          rawEvents: events,
        },
        ["2026-11-28", "2026-11-29"],
        { requireExplicitShiftForRoster: true },
      ),
    );
    const nov28After = afterShift.results.find((r) => r.businessDate === "2026-11-28")!;
    expect(nov28After.workedSeconds).toBe(12 * 3600);
    expect(nov28After.lateSeconds).toBe(60 * 60); // 60 minutes
    expect(nov28After.postShiftSeconds).toBe(60 * 60); // 60 minutes post-shift work
    expect(nov28After.attendanceStatus).toBe("LATE");
  });
});
