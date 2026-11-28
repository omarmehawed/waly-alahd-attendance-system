"use client";

import { useQuery } from "@tanstack/react-query";
import { PageHeader, DataCard, StatusBadge } from "@/components/ui/enterprise";

export default function ConfigHistoryPage() {
  const { data } = useQuery({
    queryKey: ["admin-config-history"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/operations?view=audit&limit=100");
      const json = await res.json();
      return json.data;
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Historical Configuration Changes"
        subtitle="Immutable version history across System Settings, Sources, Devices, Attendance Policies, and 10-Stage Rules (§11)"
      />

      <DataCard title="System Setting Change History">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-1.5 text-start">Timestamp</th>
                <th className="py-1.5 text-start">Setting Key</th>
                <th className="py-1.5 text-start">Old Value</th>
                <th className="py-1.5 text-start">New Value</th>
                <th className="py-1.5 text-start">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.settingChanges ?? []).map(
                (c: {
                  id: string;
                  createdAt: string;
                  key: string;
                  oldValue: unknown;
                  newValue: unknown;
                  reason: string | null;
                }) => (
                  <tr key={c.id}>
                    <td className="py-1.5 tabular-nums">
                      {new Date(c.createdAt).toLocaleString()}
                    </td>
                    <td className="py-1.5 font-mono">{c.key}</td>
                    <td className="py-1.5 font-mono text-slate-500">
                      {JSON.stringify(c.oldValue)}
                    </td>
                    <td className="py-1.5 font-mono font-semibold">
                      {JSON.stringify(c.newValue)}
                    </td>
                    <td className="py-1.5 text-slate-600">{c.reason ?? "—"}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </DataCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataCard title="Device Configuration Versions">
          <div className="space-y-1.5 text-xs">
            {(data?.deviceVersions ?? []).map(
              (v: {
                id: string;
                version: number;
                mode: string;
                validFrom: string;
                device: { code: string; name: string };
              }) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between p-2 rounded border border-slate-100"
                >
                  <div>
                    <span className="font-mono font-semibold">
                      {v.device.code}
                    </span>{" "}
                    v{v.version} — {v.mode}
                  </div>
                  <span className="text-slate-500">
                    {new Date(v.validFrom).toLocaleDateString()}
                  </span>
                </div>
              ),
            )}
          </div>
        </DataCard>

        <DataCard title="Attendance Policy & Rule Versions">
          <div className="space-y-1.5 text-xs">
            {(data?.policyVersions ?? []).map(
              (v: {
                id: string;
                version: number;
                status: string;
                effectiveFrom: string;
                policy: { code: string; name: string };
              }) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between p-2 rounded border border-slate-100"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold">
                      {v.policy.code}
                    </span>
                    <span>v{v.version}</span>
                    <StatusBadge value={v.status} />
                  </div>
                  <span className="text-slate-500">
                    From {new Date(v.effectiveFrom).toLocaleDateString()}
                  </span>
                </div>
              ),
            )}
          </div>
        </DataCard>
      </div>
    </div>
  );
}
