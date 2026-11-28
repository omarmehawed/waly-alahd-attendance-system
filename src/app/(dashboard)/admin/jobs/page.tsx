"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

export default function BackgroundJobsPage() {
  const qc = useQueryClient();

  const { data, refetch } = useQuery({
    queryKey: ["admin-jobs"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/operations?view=jobs");
      const json = await res.json();
      return json.data;
    },
  });

  const mut = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/v1/admin/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Job update failed");
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-jobs"] }),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Background Jobs, Queues & Dead-Letter Control"
        subtitle="PostgreSQL durable queues (pg-boss LISTEN/NOTIFY), justified scheduled jobs, and DLQ redrive (§07 / §12)"
        actions={
          <ActionButton variant="secondary" onClick={() => refetch()}>
            Refresh Queues
          </ActionButton>
        }
      />

      <DataCard
        title="Justified Recurring Scheduled Jobs"
        subtitle="Every scheduled job carries a documented operational justification and source-mode guard"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">Job Name</th>
                <th className="py-2 text-start">Queue</th>
                <th className="py-2 text-start">Cron</th>
                <th className="py-2 text-start">Requires Source</th>
                <th className="py-2 text-start">Justification</th>
                <th className="py-2 text-start">Status</th>
                <th className="py-2 text-end">Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.scheduledJobs ?? []).map(
                (j: {
                  id: string;
                  name: string;
                  queue: string;
                  cron: string;
                  requiresSource: string | null;
                  justification: string;
                  enabled: boolean;
                }) => (
                  <tr key={j.id}>
                    <td className="py-2 font-semibold">{j.name}</td>
                    <td className="py-2 font-mono">{j.queue}</td>
                    <td className="py-2 font-mono">{j.cron}</td>
                    <td className="py-2">{j.requiresSource ?? "ANY"}</td>
                    <td className="py-2 text-slate-600 max-w-md">
                      {j.justification}
                    </td>
                    <td className="py-2">
                      <StatusBadge value={j.enabled ? "ACTIVE" : "DISABLED"} />
                    </td>
                    <td className="py-2 text-end">
                      <ActionButton
                        variant="secondary"
                        onClick={() =>
                          mut.mutate({
                            action: "update_scheduled_job",
                            id: j.id,
                            enabled: !j.enabled,
                          })
                        }
                      >
                        {j.enabled ? "Pause" : "Enable"}
                      </ActionButton>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </DataCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataCard title="pg-boss Queue States">
          <div className="space-y-1.5 text-xs">
            {(data?.queueCounts ?? []).length === 0 ? (
              <div className="text-slate-500 py-3">
                All queues are clean (0 queued/failed rows).
              </div>
            ) : (
              data.queueCounts.map(
                (q: { name: string; state: string; count: number }, i: number) => (
                  <div
                    key={i}
                    className="flex items-center justify-between p-2 rounded border border-slate-100"
                  >
                    <span className="font-mono">{q.name}</span>
                    <div className="flex items-center gap-2">
                      <StatusBadge value={q.state.toUpperCase()} />
                      <strong className="tabular-nums">{q.count}</strong>
                    </div>
                  </div>
                ),
              )
            )}
          </div>
        </DataCard>

        <DataCard title="Dead-Letter & Failed Jobs (Redrive)">
          <div className="space-y-2 text-xs">
            {(data?.dlqJobs ?? []).length === 0 ? (
              <div className="text-slate-500 py-3">
                0 dead-letter or failed jobs.
              </div>
            ) : (
              data.dlqJobs.map(
                (d: {
                  id: string;
                  name: string;
                  state: string;
                  created_on: string;
                }) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between p-2 rounded border border-rose-200 bg-rose-50/40"
                  >
                    <div>
                      <div className="font-mono font-semibold">{d.name}</div>
                      <div className="text-slate-500">
                        {new Date(d.created_on).toLocaleString()}
                      </div>
                    </div>
                    <ActionButton
                      variant="secondary"
                      onClick={() =>
                        mut.mutate({
                          action: "redrive_dlq",
                          jobId: d.id,
                          targetQueue: "proc.ingest",
                        })
                      }
                    >
                      Redrive
                    </ActionButton>
                  </div>
                ),
              )
            )}
          </div>
        </DataCard>
      </div>
    </div>
  );
}
