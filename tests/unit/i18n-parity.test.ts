import { describe, expect, it } from "vitest";
import en from "../../src/i18n/messages/en.json";
import ar from "../../src/i18n/messages/ar.json";
import {
  AttendanceStatusSchema,
  ApprovalStateSchema,
  CalculationStatusSchema,
  CoverageCompletenessSchema,
  DeviceModeSchema,
  LockStateSchema,
  PresenceStateSchema,
  PunchDirectionSchema,
  RuleStageSchema,
  SourceKindSchema,
  SourceModeSchema,
} from "../../src/shared/contracts/attendance";

function collectLeafKeys(
  obj: Record<string, unknown>,
  prefix = "",
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const [subK, subV] of collectLeafKeys(
        v as Record<string, unknown>,
        path,
      )) {
        out.set(subK, subV);
      }
    } else {
      out.set(path, String(v));
    }
  }
  return out;
}

describe("§11 Complete Localization Key Parity & Enum Coverage", () => {
  it("has 100% identical translation key trees between en.json and ar.json with zero empty values", () => {
    const enLeaves = collectLeafKeys(en);
    const arLeaves = collectLeafKeys(ar);

    const missingInAr = [...enLeaves.keys()].filter((k) => !arLeaves.has(k));
    const missingInEn = [...arLeaves.keys()].filter((k) => !enLeaves.has(k));

    expect(missingInAr).toEqual([]);
    expect(missingInEn).toEqual([]);
    expect(enLeaves.size).toBeGreaterThan(350);

    for (const [key, val] of enLeaves) {
      expect(val.trim().length, `Empty EN value at ${key}`).toBeGreaterThan(0);
    }
    for (const [key, val] of arLeaves) {
      expect(val.trim().length, `Empty AR value at ${key}`).toBeGreaterThan(0);
    }
  });

  it("covers every canonical Attendance, Source, DeviceMode, Coverage, Approval, Lock, and RuleStage enum in both languages", () => {
    const statusEnums = [
      ...SourceModeSchema.options,
      ...SourceKindSchema.options,
      ...CoverageCompletenessSchema.options,
      ...PresenceStateSchema.options,
      ...AttendanceStatusSchema.options,
      ...CalculationStatusSchema.options,
      ...ApprovalStateSchema.options,
      ...LockStateSchema.options,
      ...PunchDirectionSchema.options,
      ...RuleStageSchema.options,
    ];

    for (const code of statusEnums) {
      expect(
        (en.statuses as Record<string, string>)[code],
        `Missing EN status translation for ${code}`,
      ).toBeTruthy();
      expect(
        (ar.statuses as Record<string, string>)[code],
        `Missing AR status translation for ${code}`,
      ).toBeTruthy();
    }

    for (const mode of DeviceModeSchema.options) {
      expect(
        (en.deviceModes as Record<string, string>)[mode],
        `Missing EN deviceMode translation for ${mode}`,
      ).toBeTruthy();
      expect(
        (ar.deviceModes as Record<string, string>)[mode],
        `Missing AR deviceMode translation for ${mode}`,
      ).toBeTruthy();
    }
  });
});
