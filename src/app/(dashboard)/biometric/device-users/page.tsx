import { getPrisma } from "@/infrastructure/db/prisma";
import { PageHeader, DataCard, StatusBadge } from "@/components/ui/enterprise";

export default async function DeviceUsersAndCommandsPage() {
  const prisma = getPrisma();
  const [users, commands] = await Promise.all([
    prisma.deviceUser.findMany({ orderBy: { lastSeenAt: "desc" }, take: 100 }),
    prisma.deviceCommand.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="مستخدمو الأجهزة وسجل الأوامر / Device Users & Command Queue"
        subtitle="Biometric templates/images are strictly excluded per security policy (§10)"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`مستخدمو الأجهزة / Device Users (${users.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">PIN</th>
                <th className="py-2 px-3 text-start">Name</th>
                <th className="py-2 px-3 text-start">Source</th>
                <th className="py-2 px-3 text-start">Enabled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-2 px-3 font-mono font-bold">{u.pin}</td>
                  <td className="py-2 px-3">{u.name ?? "—"}</td>
                  <td className="py-2 px-3">{u.source}</td>
                  <td className="py-2 px-3"><StatusBadge value={u.enabled ? "ACTIVE" : "INACTIVE"} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>

        <DataCard title={`طابور وسجل أوامر الأجهزة / Device Commands (${commands.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Seq</th>
                <th className="py-2 px-3 text-start">Command</th>
                <th className="py-2 px-3 text-start">Status</th>
                <th className="py-2 px-3 text-start">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {commands.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 px-3 font-mono">#{c.sequence}</td>
                  <td className="py-2 px-3 font-semibold">{c.command}</td>
                  <td className="py-2 px-3"><StatusBadge value={c.status} /></td>
                  <td className="py-2 px-3 font-mono">{c.createdAt.toISOString().slice(0, 19)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      </div>
    </div>
  );
}
