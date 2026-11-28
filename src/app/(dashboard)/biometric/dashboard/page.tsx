import Link from "next/link";
import { getPrisma } from "@/infrastructure/db/prisma";
import {
  PageHeader,
  StatCard,
  DataCard,
  StatusBadge,
} from "@/components/ui/enterprise";

export default async function DeviceDashboardPage() {
  const prisma = getPrisma();
  const [devices, activeSource, recentHealth, recentCommands] = await Promise.all([
    prisma.device.findMany({
      include: { branch: { select: { code: true, nameAr: true } } },
      orderBy: { code: "asc" },
    }),
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.deviceHealthLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 15,
    }),
    prisma.deviceCommand.findMany({
      orderBy: { createdAt: "desc" },
      take: 15,
    }),
  ]);

  const activeCount = devices.filter((d) => d.isActive && d.status === "ACTIVE").length;
  const onlineCount = devices.filter((d) => d.connectionState === "ONLINE").length;
  const offlineCount = devices.filter((d) => d.connectionState === "OFFLINE").length;
  const unknownCount = devices.filter(
    (d) =>
      d.connectionState === "UNKNOWN" || d.connectionState === "NEVER_CONNECTED",
  ).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="لوحة مراقبة أجهزة البصمة / Biometric Device Dashboard"
        subtitle={`Active Source: ${activeSource?.mode ?? "DISABLED"} · Real measured device states (never simulated)`}
        actions={
          <Link
            href="/biometric/devices"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800"
          >
            إدارة جميع الأجهزة / Manage All Devices
          </Link>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Active Devices" value={activeCount} tone="emerald" />
        <StatCard label="Verified Online" value={onlineCount} tone="emerald" />
        <StatCard label="Verified Offline" value={offlineCount} tone="rose" />
        <StatCard
          label="Unknown / Never Connected"
          value={unknownCount}
          hint="No physical heartbeat received yet"
          tone="amber"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="حالة الأجهزة المسجلة / Registered Biometric Readers">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2.5 text-start">Code</th>
                <th className="py-2 px-2.5 text-start">Serial</th>
                <th className="py-2 px-2.5 text-start">Logical Mode</th>
                <th className="py-2 px-2.5 text-start">Connection</th>
                <th className="py-2 px-2.5 text-start">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {devices.map((d) => (
                <tr key={d.id}>
                  <td className="py-2 px-2.5 font-mono font-semibold">{d.code}</td>
                  <td className="py-2 px-2.5 font-mono">{d.serialNumber ?? "—"}</td>
                  <td className="py-2 px-2.5"><StatusBadge value={d.mode} /></td>
                  <td className="py-2 px-2.5"><StatusBadge value={d.connectionState} /></td>
                  <td className="py-2 px-2.5">
                    <Link href={`/biometric/devices/${d.id}`} className="text-emerald-700 font-semibold hover:underline">
                      13 Tabs →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>

        <DataCard title="أحدث أوامر وانتقالات الاتصال / Recent Commands & Health Transitions">
          <div className="space-y-2 text-xs">
            {recentCommands.length === 0 && recentHealth.length === 0 && (
              <p className="text-slate-500">No physical commands or state transitions recorded yet.</p>
            )}
            {recentCommands.map((c) => (
              <div key={c.id} className="p-2 border border-slate-200 rounded flex justify-between">
                <span className="font-mono">CMD #{c.sequence}: {c.command}</span>
                <StatusBadge value={c.status} />
              </div>
            ))}
            {recentHealth.map((h) => (
              <div key={h.id} className="p-2 border border-slate-200 rounded flex justify-between">
                <span>{h.kind}: {h.fromState ?? "—"} → {h.toState ?? "—"}</span>
                <span className="font-mono text-slate-500">{h.createdAt.toISOString().slice(0, 19)}</span>
              </div>
            ))}
          </div>
        </DataCard>
      </div>
    </div>
  );
}
