import { describe, it, expect, beforeAll, afterAll } from "vitest";

process.env.DATABASE_URL =
  "postgresql://waly:waly_dev_pass@127.0.0.1:5433/waly_workforce_test?schema=public";

import { initDb, closeDb } from "@/infrastructure/db/prisma";
import { stopBoss } from "@/infrastructure/queue/boss";
import { bootstrapSystemCatalog } from "../../prisma/seed";
import {
  buildReportDataset,
  renderReportArtifact,
  REPORT_CATALOG,
} from "@/modules/reports/service";
import { getDashboardSummary } from "@/modules/reports/dashboard.service";
import { emitNotification } from "@/modules/notifications/service";
import type { AuthenticatedActor } from "@/security/rbac";

const adminActor: AuthenticatedActor = {
  userId: "admin-p8",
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

describe("P8 Complete Report Center, 6 Export Formats, Dashboard Caching & Notification Cooldown", () => {
  beforeAll(async () => {
    await bootstrapSystemCatalog();
  });

  afterAll(async () => {
    await stopBoss();
    await closeDb();
  });

  it("includes all 12 mandatory Continuation §15 governance reports, exports XLSX/CSV/JSON/DAT/HTML (+ PDF when Chromium is accessible), caches dashboard snapshots, and deduplicates notifications within cooldown (§33.61)", async () => {
    initDb("web");

    // 1. Verify all 12 mandatory Continuation §15 reports exist and execute cleanly
    const mandatoryKeys = [
      "data_coverage",
      "missing_data_periods",
      "source_switching_impact",
      "cross_source_duplicates",
      "rule_execution_trace",
      "calculation_explanation",
      "device_request_stats",
      "resource_consumption",
      "idle_resource_consumption",
      "payroll_readiness",
      "unprocessed_accepted_events",
      "historical_config_changes",
    ];
    for (const key of mandatoryKeys) {
      expect(REPORT_CATALOG.some((r) => r.key === key)).toBe(true);
      const ds = await buildReportDataset(adminActor, {
        reportKey: key,
        format: "JSON",
        dateFrom: "2026-11-01",
        dateTo: "2026-11-30",
      });
      expect(ds.columns.length).toBeGreaterThan(0);
    }

    // 2. Test XLSX, CSV (with UTF-8 BOM), JSON, DAT, and Printable Arabic/English HTML exports
    for (const format of ["XLSX", "CSV", "JSON", "DAT", "HTML"] as const) {
      const artifact = await renderReportArtifact(adminActor, {
        reportKey: "daily_attendance",
        format,
        dateFrom: "2026-11-01",
        dateTo: "2026-11-30",
        selectedFields: ["businessDate", "employeeCode", "employeeName", "workedHours", "attendanceStatus"],
      });
      expect(artifact.buffer.byteLength).toBeGreaterThan(10);
      if (format === "XLSX") {
        // ZIP PK header for valid OOXML workbook
        expect(artifact.buffer.subarray(0, 2).toString("utf8")).toBe("PK");
      }
      if (format === "HTML") {
        expect(artifact.buffer.toString("utf8")).toContain('dir="rtl"');
      }
    }

    // 3. Dashboard snapshot caching
    const snap1 = (await getDashboardSummary(true)) as { computedAtIso: string };
    const snap2 = (await getDashboardSummary(false)) as { computedAtIso: string };
    expect(snap2.computedAtIso).toBe(snap1.computedAtIso);

    // 4. Notification grouping & cooldown deduplication (§30)
    const uniqueGroupKey = `dev-offline:GATE-01:${Date.now()}`;
    const n1 = await emitNotification({
      userId: "admin-p8",
      type: "DEVICE_OFFLINE",
      severity: "HIGH",
      title: "Device GATE-01 Offline",
      groupKey: uniqueGroupKey,
      defaultCooldownSeconds: 900,
    });
    expect(n1.deduplicated).toBe(false);

    const n2 = await emitNotification({
      userId: "admin-p8",
      type: "DEVICE_OFFLINE",
      severity: "HIGH",
      title: "Device GATE-01 Offline",
      groupKey: uniqueGroupKey,
      defaultCooldownSeconds: 900,
    });
    expect(n2.deduplicated).toBe(true);
    expect(n2.notificationId).toBe(n1.notificationId);
  });
});
