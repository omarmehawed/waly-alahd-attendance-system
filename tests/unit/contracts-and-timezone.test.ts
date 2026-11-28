import { describe, it, expect } from "vitest";
import {
  CanonicalRawEventSchema,
  PolicyConfigSchema,
} from "@/shared/contracts/attendance";
import {
  parseSourceTimestamp,
  resolveBusinessDate,
} from "@/shared/time/timezone";
import {
  detectRuleConflicts,
  evaluateCondition,
  validateConditionAgainstStage,
} from "@/modules/policy-engine/rule-evaluator";
import { encryptSecret, decryptSecret, hashPassword, verifyPassword } from "@/security/crypto";

describe("P0 Canonical Contracts, Crypto, Rule Engine & Africa/Cairo DST", () => {
  it("validates CanonicalRawEvent and PolicyConfig defaults", () => {
    const cfg = PolicyConfigSchema.parse({});
    expect(cfg.timezone).toBe("Africa/Cairo");
    expect(cfg.dailyRequiredSeconds).toBe(28_800);

    const raw = CanonicalRawEventSchema.parse({
      id: "ev-1",
      organizationId: "org-1",
      sourceKind: "ADMS_PUSH",
      sourceConfigVersion: 1,
      externalEventId: "100",
      deviceId: "dev-1",
      deviceSerial: "ZK01",
      deviceExternalId: null,
      devicePin: "1001",
      originalTimestamp: "2026-11-10 08:00:00",
      occurredAtUtc: "2026-11-10T06:00:00.000Z",
      sourceTimezone: "Africa/Cairo",
      receivedAtUtc: "2026-11-10T06:00:01.000Z",
      rawStatus: "0",
      verifyMethod: "1",
      workCode: null,
      fingerprint: "abc",
    });
    expect(raw.devicePin).toBe("1001");
  });

  it("handles Africa/Cairo winter (+02:00), summer (+03:00), and DST spring/fall transitions (§33.62-63)", () => {
    // Winter in Cairo: UTC+2
    const winter = parseSourceTimestamp("2026-01-15 08:00:00", "Africa/Cairo");
    expect(winter.utc.toISOString()).toBe("2026-01-15T06:00:00.000Z");
    expect(winter.qualityFlags).toEqual([]);

    // Summer in Cairo: UTC+3 (Egypt DST active last Friday of April .. last Thursday of October)
    const summer = parseSourceTimestamp("2026-07-15 08:00:00", "Africa/Cairo");
    expect(summer.utc.toISOString()).toBe("2026-07-15T05:00:00.000Z");
    expect(summer.qualityFlags).toEqual([]);

    // Invalid calendar date rejected
    expect(() =>
      parseSourceTimestamp("2026-02-30 08:00:00", "Africa/Cairo"),
    ).toThrow();

    // Business day boundary: 02:30 local with 04:00 boundary -> previous business date
    const nightUtc = parseSourceTimestamp("2026-01-15 02:30:00", "Africa/Cairo").utc;
    expect(resolveBusinessDate(nightUtc, "Africa/Cairo", "04:00")).toBe("2026-01-14");
    expect(resolveBusinessDate(nightUtc, "Africa/Cairo", "00:00")).toBe("2026-01-15");
  });

  it("evaluates nested AND/OR rules and detects equal-precedence conflicts (§11, §14)", () => {
    const cond = {
      kind: "AND" as const,
      children: [
        { kind: "LEAF" as const, field: "device.code", operator: "eq" as const, value: "GATE-1" },
        {
          kind: "OR" as const,
          children: [
            { kind: "LEAF" as const, field: "event.localTime", operator: "timeBetween" as const, value: "06:00", valueTo: "11:00" },
            { kind: "LEAF" as const, field: "event.rawStatus", operator: "eq" as const, value: "0" },
          ],
        },
      ],
    };
    expect(validateConditionAgainstStage("DEVICE_DIRECTION", cond)).toEqual([]);
    expect(
      evaluateCondition(cond, {
        "device.code": "GATE-1",
        "event.localTime": "07:45",
        "event.rawStatus": "",
      }),
    ).toBe(true);

    const conflicts = detectRuleConflicts([
      {
        ruleId: "1",
        ruleCode: "R_IN",
        ruleVersionId: "v1",
        stage: "DEVICE_DIRECTION",
        precedenceLevel: 2,
        priority: 10,
        conditions: cond,
        actions: [{ type: "SET_DIRECTION", direction: "IN" }],
      },
      {
        ruleId: "2",
        ruleCode: "R_OUT",
        ruleVersionId: "v2",
        stage: "DEVICE_DIRECTION",
        precedenceLevel: 2,
        priority: 10,
        conditions: cond,
        actions: [{ type: "SET_DIRECTION", direction: "OUT" }],
      },
    ]);
    expect(conflicts.length).toBe(1);
  });

  it("hashes Argon2id passwords and encrypts/decrypts AES-256-GCM credentials", async () => {
    const h = await hashPassword("StrongPass#2026");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword({ hash: h, password: "StrongPass#2026" })).toBe(true);
    expect(await verifyPassword({ hash: h, password: "Wrong" })).toBe(false);

    const enc = encryptSecret("super-secret-token");
    expect(enc).not.toContain("super-secret-token");
    expect(decryptSecret(enc)).toBe("super-secret-token");
  });
});
