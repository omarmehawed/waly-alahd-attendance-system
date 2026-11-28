import type { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/infrastructure/db/prisma";

// =============================================================================
// §11, §27 & §28 Cached Real-Metrics Dashboard Aggregation Service
// -----------------------------------------------------------------------------
//  - Computes ALL 20 real operational metrics from §27 (zero fabricated numbers!).
//  - Caches snapshot in `dashboard_snapshots` according to active performance
//    profile TTL so multiple users opening the dashboard do not trigger
//    redundant heavy aggregations!
// =============================================================================

export async function getDashboardSummary(forceRefresh = false) {
  const prisma = getPrisma();
  const org = await prisma.organization.findFirst();
  const cacheKey = `org:${org?.id ?? "default"}:dashboard`;
  const now = new Date();

  if (!forceRefresh) {
    const cached = await prisma.dashboardSnapshot.findUnique({
      where: { key: cacheKey },
    });
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const todayYmd = now.toISOString().slice(0, 10);
  const todayDateObj = new Date(`${todayYmd}T00:00:00.000Z`);
  const startOfUtcDay = new Date(`${todayYmd}T00:00:00.000Z`);

  const [
    activeProfile,
    activeSource,
    totalEmployees,
    activeEmployees,
    scheduledToday,
    todayResults,
    onLeaveToday,
    devices,
    txReceivedToday,
    pendingEvents,
    pendingApprovals,
    unresolvedExceptions,
    latestSync,
    approvedOvertimeAgg,
    exceptionBySeverity,
  ] = await Promise.all([
    prisma.performanceProfile.findFirst({ where: { isActive: true } }),
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.employee.count(),
    prisma.employee.count({ where: { isActive: true } }),
    prisma.rosterAssignment.count({
      where: { businessDate: todayDateObj, status: "PUBLISHED" },
    }),
    prisma.attendanceResult.findMany({
      where: { businessDate: todayDateObj },
      select: {
        attendanceStatus: true,
        presenceState: true,
        lateSeconds: true,
      },
    }),
    prisma.employeeLeave.count({
      where: {
        status: "APPROVED",
        dateFrom: { lte: todayDateObj },
        dateTo: { gte: todayDateObj },
      },
    }),
    prisma.device.findMany({
      select: { isActive: true, status: true, connectionState: true },
    }),
    prisma.rawPunchEvent.count({
      where: { receivedAt: { gte: startOfUtcDay } },
    }),
    prisma.rawPunchEvent.count({
      where: { processingStatus: { in: ["PENDING", "FAILED"] } },
    }),
    prisma.approvalRequest.count({ where: { status: "PENDING" } }),
    prisma.attendanceException.count({
      where: { status: { in: ["OPEN", "ASSIGNED", "ESCALATED"] } },
    }),
    prisma.syncRun.findFirst({
      where: { status: "SUCCEEDED" },
      orderBy: { completedAt: "desc" },
      select: { completedAt: true, sourceKind: true },
    }),
    prisma.attendanceResult.aggregate({
      _sum: { approvedOvertimeSeconds: true },
    }),
    prisma.attendanceException.groupBy({
      by: ["severity"],
      where: { status: { in: ["OPEN", "ASSIGNED", "ESCALATED"] } },
      _count: { _all: true },
    }),
  ]);

  const presentToday = todayResults.filter(
    (r) =>
      r.attendanceStatus === "PRESENT" ||
      r.attendanceStatus === "LATE" ||
      r.attendanceStatus === "EARLY_DEPARTURE" ||
      r.attendanceStatus === "LATE_AND_EARLY",
  ).length;
  const absentToday = todayResults.filter((r) => r.attendanceStatus === "ABSENT").length;
  const lateToday = todayResults.filter((r) => r.lateSeconds > 0).length;
  const incompleteToday = todayResults.filter(
    (r) => r.attendanceStatus === "INCOMPLETE",
  ).length;
  const inferredInside = todayResults.filter((r) => r.presenceState === "IN").length;
  const inferredOutside = todayResults.filter((r) => r.presenceState === "OUT").length;

  const activeDevices = devices.filter((d) => d.isActive && d.status === "ACTIVE").length;
  const offlineDevices = devices.filter((d) => d.connectionState === "OFFLINE").length;
  const unknownHealthDevices = devices.filter(
    (d) =>
      d.connectionState === "UNKNOWN" || d.connectionState === "NEVER_CONNECTED",
  ).length;

  const ttlSeconds = Number(
    ((activeProfile?.settings ?? {}) as Record<string, unknown>)
      .dashboardCacheTtlSeconds ?? 60,
  );

  const payload = {
    computedAtIso: now.toISOString(),
    todayYmd,
    metrics: {
      totalEmployees,
      activeEmployees,
      scheduledToday,
      presentToday,
      absentToday,
      lateToday,
      inferredInside,
      inferredOutside,
      onLeaveToday,
      incompleteToday,
      activeDevices,
      offlineDevices,
      unknownHealthDevices,
      activeDataSource: activeSource?.mode ?? "DISABLED",
      transactionsReceivedToday: txReceivedToday,
      pendingEvents,
      pendingApprovals,
      unresolvedExceptions,
      latestSyncAt: latestSync?.completedAt?.toISOString() ?? null,
      totalApprovedOvertimeSeconds:
        approvedOvertimeAgg._sum.approvedOvertimeSeconds ?? 0,
    },
    exceptionSeverity: exceptionBySeverity.map((g) => ({
      severity: g.severity,
      count: g._count._all,
    })),
  };

  await prisma.dashboardSnapshot.upsert({
    where: { key: cacheKey },
    update: {
      data: payload as unknown as Prisma.InputJsonValue,
      computedAt: now,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    },
    create: {
      key: cacheKey,
      data: payload as unknown as Prisma.InputJsonValue,
      computedAt: now,
      expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
    },
  });

  return payload;
}
