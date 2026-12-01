import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { getOptionalSessionActor, hasPermission } from "@/security/rbac";
import { SIDEBAR_NAVIGATION } from "@/components/navigation/sidebar-catalog";
import { AppShell } from "@/components/shell/app-shell";
import { getPrisma } from "@/infrastructure/db/prisma";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const actor = await getOptionalSessionActor();
  if (!actor) {
    redirect("/login");
  }

  const locale = await getLocale();
  const prisma = getPrisma();

  // Filter navigation strictly by actor's RBAC permissions
  const navGroups = SIDEBAR_NAVIGATION.map((g) => ({
    ...g,
    items: g.items.filter((item) => hasPermission(actor, item.permission)),
  })).filter((g) => g.items.length > 0);

  const [org, activeSource, activeProf, openExcCount, pendingAppCount, unreadNotif] =
    await Promise.all([
      prisma.organization.findFirst({
        include: {
          branches: {
            where: { status: "ACTIVE" },
            select: { id: true, code: true, nameEn: true, nameAr: true },
          },
        },
      }),
      prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
      prisma.performanceProfile.findFirst({ where: { isActive: true } }),
      prisma.attendanceException.count({
        where: { status: { in: ["OPEN", "ASSIGNED", "ESCALATED"] } },
      }),
      prisma.approvalRequest.count({ where: { status: "PENDING" } }),
      prisma.notification.count({
        where: { userId: actor.userId, readAt: null },
      }),
    ]);

  return (
    <AppShell
      navGroups={navGroups}
      header={{
        userName: actor.name,
        userEmail: actor.email,
        roles: actor.roles,
        locale,
        organizationName: org
          ? locale === "ar"
            ? org.nameAr
            : org.nameEn
          : locale === "ar"
            ? "مستشفى ولي العهد"
            : "Waly Al Ahd Hospital",
        branches: (org?.branches ?? []).map((b) => ({
          id: b.id,
          code: b.code,
          name: locale === "ar" ? b.nameAr : b.nameEn,
        })),
        activeSourceMode: activeSource?.autoSyncEnabled
          ? "ZKBIO_TIME"
          : "MANUAL_FILE_IMPORT",
        activeProfile: activeProf?.kind ?? "RESOURCE_SAVER",
        unresolvedExceptions: openExcCount,
        pendingApprovals: pendingAppCount,
        unreadNotifications: unreadNotif,
      }}
    >
      {children}
    </AppShell>
  );
}
