import { getPrisma } from "@/infrastructure/db/prisma";
import { getOptionalSessionActor, buildScopeFilter } from "@/security/rbac";
import { buildDepartmentTree, type DepartmentTreeNode } from "@/modules/organizations/service";
import { PageHeader, DataCard, StatusBadge } from "@/components/ui/enterprise";

function renderTree(nodes: DepartmentTreeNode[], depth = 0): React.ReactNode {
  if (nodes.length === 0) return null;
  return (
    <ul className={depth > 0 ? "ps-5 border-s border-slate-200 mt-1.5 space-y-1.5" : "space-y-2"}>
      {nodes.map((n) => (
        <li key={n.id} className="text-xs">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
            <span className="font-mono font-semibold text-emerald-800">{n.code}</span>
            <span className="font-medium text-slate-900">{n.nameAr}</span>
            <span className="text-slate-500">({n.nameEn})</span>
            <StatusBadge value={n.kind} />
            <StatusBadge value={n.status} />
          </div>
          {renderTree(n.children, depth + 1)}
        </li>
      ))}
    </ul>
  );
}

export default async function OrganizationalStructurePage() {
  const actor = (await getOptionalSessionActor())!;
  const prisma = getPrisma();
  const scope = buildScopeFilter(actor, "departments:view", {
    orgField: "organizationId",
    branchField: "branchId",
    departmentField: "id",
  });

  const [branches, departments, teams, groups] = await Promise.all([
    prisma.branch.findMany({ orderBy: { code: "asc" } }),
    prisma.department.findMany({ where: scope as never, orderBy: { code: "asc" } }),
    prisma.team.findMany({ orderBy: { code: "asc" } }),
    prisma.employeeGroup.findMany({
      include: { _count: { select: { members: true } } },
      orderBy: { code: "asc" },
    }),
  ]);

  const tree = buildDepartmentTree(departments);

  return (
    <div className="space-y-5">
      <PageHeader
        title="الهيكل التنظيمي (عرض شجري وجدولي) / Organizational Structure"
        subtitle="Unified hierarchical tree and tabular view across branches, departments, sub-departments, teams, and employee groups"
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="العرض الشجري للأقسام / Hierarchical Tree View">
          {tree.length === 0 ? (
            <p className="text-xs text-slate-500">No departments configured.</p>
          ) : (
            renderTree(tree)
          )}
        </DataCard>

        <DataCard title="العرض الجدولي الموحد / Tabular Hierarchy View">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-2.5 text-start">Level</th>
                  <th className="py-2 px-2.5 text-start">Code</th>
                  <th className="py-2 px-2.5 text-start">Name</th>
                  <th className="py-2 px-2.5 text-start">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branches.map((b) => (
                  <tr key={`br-${b.id}`}>
                    <td className="py-1.5 px-2.5 font-semibold text-emerald-800">BRANCH</td>
                    <td className="py-1.5 px-2.5 font-mono">{b.code}</td>
                    <td className="py-1.5 px-2.5">{b.nameAr} / {b.nameEn}</td>
                    <td className="py-1.5 px-2.5"><StatusBadge value={b.status} /></td>
                  </tr>
                ))}
                {departments.map((d) => (
                  <tr key={`dp-${d.id}`}>
                    <td className="py-1.5 px-2.5 text-sky-800">{d.kind}</td>
                    <td className="py-1.5 px-2.5 font-mono">{d.code}</td>
                    <td className="py-1.5 px-2.5">{d.nameAr} / {d.nameEn}</td>
                    <td className="py-1.5 px-2.5"><StatusBadge value={d.status} /></td>
                  </tr>
                ))}
                {teams.map((t) => (
                  <tr key={`tm-${t.id}`}>
                    <td className="py-1.5 px-2.5 text-slate-600">TEAM</td>
                    <td className="py-1.5 px-2.5 font-mono">{t.code}</td>
                    <td className="py-1.5 px-2.5">{t.nameAr} / {t.nameEn}</td>
                    <td className="py-1.5 px-2.5"><StatusBadge value={t.status} /></td>
                  </tr>
                ))}
                {groups.map((g) => (
                  <tr key={`gr-${g.id}`}>
                    <td className="py-1.5 px-2.5 text-purple-700">GROUP ({g._count.members})</td>
                    <td className="py-1.5 px-2.5 font-mono">{g.code}</td>
                    <td className="py-1.5 px-2.5">{g.nameAr} / {g.nameEn}</td>
                    <td className="py-1.5 px-2.5"><StatusBadge value={g.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      </div>
    </div>
  );
}
