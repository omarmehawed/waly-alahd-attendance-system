"use client";

import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

export default function SystemResourcesPage() {
  const qc = useQueryClient();

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["admin-resources"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/resources?hours=24");
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Failed to load telemetry");
      return json.data;
    },
  });

  const actionMut = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Update failed");
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-resources"] }),
  });

  const live = data?.applicationMeasured?.liveWindow;
  const infra = data?.infrastructureMeasured;
  const db = data?.databaseMeasured;
  const q = data?.queueMeasured;
  const cost = data?.costControlIndicator;

  return (
    <div className="space-y-5">
      <PageHeader
        title="System Resources & Cost Control Center"
        subtitle="Real-time application, PostgreSQL, queue, device, and OS telemetry with administrative resource controls (§13)"
        actions={
          <>
            <Link
              href="/admin/performance-profiles"
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Manage Profiles ({data?.activeProfile?.name ?? "Resource Saver"})
            </Link>
            <ActionButton variant="secondary" onClick={() => refetch()}>
              Refresh Snapshot
            </ActionButton>
          </>
        }
      />

      {data?.resourceAlerts?.length > 0 && (
        <DataCard title="Active Resource Alerts">
          <div className="space-y-1.5">
            {data.resourceAlerts.map(
              (a: { code: string; severity: string; message: string }, i: number) => (
                <div
                  key={i}
                  className="flex items-center gap-2 text-xs p-2 rounded bg-amber-50 border border-amber-200 text-amber-900"
                >
                  <StatusBadge value={a.severity} />
                  <span className="font-mono font-semibold">{a.code}</span>
                  <span>{a.message}</span>
                </div>
              ),
            )}
          </div>
        </DataCard>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard
          label="Process CPU & Heap"
          value={
            isLoading
              ? "..."
              : `${live?.cpuPct ?? 0}% / ${live?.heapUsedMb ?? 0} MB`
          }
          hint={`APPLICATION_MEASURED • Peak RSS ${data?.applicationMeasured?.peaks?.peakRssMb ?? 0} MB`}
          tone="emerald"
        />
        <StatCard
          label="Event Loop p95 Lag"
          value={`${live?.eventLoopLagP95Ms ?? 0} ms`}
          hint={`APPLICATION_MEASURED • Max ${live?.eventLoopLagMaxMs ?? 0} ms`}
        />
        <StatCard
          label="PostgreSQL Activity"
          value={`${live?.dbQueries ?? 0} q / ${live?.dbWrites ?? 0} w`}
          hint={`DATABASE_MEASURED • ${db?.connectionsTotal ?? 0} total conns`}
          tone="sky"
        />
        <StatCard
          label="Queue Depth & DLQ"
          value={`${q?.pendingJobs ?? 0} pending / ${q?.failedJobs ?? 0} failed`}
          hint={`DATABASE_MEASURED • ${q?.activeJobs ?? 0} active`}
          tone={(q?.failedJobs ?? 0) > 0 ? "amber" : "emerald"}
        />
        <StatCard
          label="Relative Resource Pressure"
          value={`${cost?.relativePressureIndex ?? 0} / 100 (${cost?.band ?? "LOW"})`}
          hint="ESTIMATED_RELATIVE_INDICATOR (Non-fabricated)"
          tone={cost?.band === "HIGH" ? "rose" : "emerald"}
        />
      </div>

      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
        <strong>Measurement Transparency (§13.1):</strong>{" "}
        {cost?.disclaimer ??
          "Application, database, and infrastructure metrics are reported separately. Cloud hosting dollar bills are never fabricated."}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataCard
          title="Administrative Cost & Acquisition Controls"
          subtitle="Pause non-essential traffic, toggle SSE live streams, or enter maintenance mode"
        >
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <div>
                <div className="font-semibold text-slate-900">
                  Maintenance Mode
                </div>
                <div className="text-slate-500">
                  Pauses non-admin mutations and background source acquisition
                </div>
              </div>
              <ActionButton
                variant={data?.maintenanceMode ? "primary" : "danger"}
                onClick={() =>
                  actionMut.mutate({
                    action: "update_setting",
                    key: "system.maintenanceMode",
                    value: !data?.maintenanceMode,
                    reason: "Toggled from Cost Control Center",
                  })
                }
              >
                {data?.maintenanceMode ? "Exit Maintenance" : "Enable Maintenance"}
              </ActionButton>
            </div>

            <div className="flex items-center justify-between py-2 border-b border-slate-100">
              <div>
                <div className="font-semibold text-slate-900">
                  Optional SSE Live Updates ({live?.sseActiveConnections ?? 0} active)
                </div>
                <div className="text-slate-500">
                  Disabled by default in Resource Saver to eliminate idle stream overhead
                </div>
              </div>
              <ActionButton
                variant="secondary"
                onClick={() =>
                  actionMut.mutate({
                    action: "update_setting",
                    key: "realtime.liveUpdatesEnabled",
                    value: !data?.liveUpdatesEnabled,
                    reason: "Toggled SSE from Cost Control Center",
                  })
                }
              >
                {data?.liveUpdatesEnabled ? "Disable SSE" : "Enable SSE"}
              </ActionButton>
            </div>

            <div className="pt-1">
              <div className="font-semibold text-slate-900 mb-2">
                Per-Device Acquisition Pause / Resume
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(data?.devices ?? []).map(
                  (d: {
                    id: string;
                    code: string;
                    name: string;
                    connectionState: string;
                    acquisitionPaused: boolean;
                  }) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between p-2 rounded border border-slate-200"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold">{d.code}</span>
                        <span>{d.name}</span>
                        <StatusBadge value={d.connectionState} />
                        {d.acquisitionPaused && <StatusBadge value="PAUSED" />}
                      </div>
                      <ActionButton
                        variant="secondary"
                        onClick={() =>
                          actionMut.mutate({
                            action: "toggle_device_pause",
                            deviceId: d.id,
                            paused: !d.acquisitionPaused,
                            reason: "Operator cost-control toggle",
                          })
                        }
                      >
                        {d.acquisitionPaused ? "Resume" : "Pause"}
                      </ActionButton>
                    </div>
                  ),
                )}
              </div>
            </div>
          </div>
        </DataCard>

        <DataCard
          title="Infrastructure & PostgreSQL Storage Consumption"
          subtitle="INFRASTRUCTURE_MEASURED & DATABASE_MEASURED"
        >
          <div className="grid grid-cols-2 gap-3 text-xs mb-4">
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Host OS Load & RAM</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {infra?.cpuCores ?? 0} cores • Load {infra?.loadAvg1m5m15m?.join(" / ")}
              </div>
              <div className="text-slate-600">
                Free RAM: {infra?.osFreeMemoryMb ?? 0} / {infra?.osTotalMemoryMb ?? 0} MB
              </div>
            </div>
            <div className="p-2.5 rounded bg-slate-50 border border-slate-200">
              <div className="text-slate-500">PostgreSQL & File Storage</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                DB Size: {formatBytes(db?.databaseSizeBytes ?? 0)}
              </div>
              <div className="text-slate-600">
                Reports: {formatBytes(infra?.storageBytes?.reports ?? 0)} • Backups:{" "}
                {formatBytes(infra?.storageBytes?.backups ?? 0)}
              </div>
            </div>
          </div>

          <div className="text-xs font-semibold text-slate-800 mb-1.5">
            Top PostgreSQL Relations by Total Disk Footprint
          </div>
          <div className="overflow-x-auto max-h-48">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1 text-start">Table</th>
                  <th className="py-1 text-end">Total Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(db?.topTables ?? []).map(
                  (t: { table: string; bytes: number }) => (
                    <tr key={t.table}>
                      <td className="py-1 font-mono">{t.table}</td>
                      <td className="py-1 text-end tabular-nums">
                        {formatBytes(t.bytes)}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </DataCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataCard
          title="Top API Endpoint & Source Traffic Consumers"
          subtitle="Bounded in-memory + rollup counters (zero per-request DB writes)"
        >
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div>
              <div className="font-semibold text-slate-700 mb-1">By Endpoint</div>
              {(data?.topConsumers?.endpoints ?? []).map(
                (e: { key: string; count: number }) => (
                  <div
                    key={e.key}
                    className="flex justify-between py-1 border-b border-slate-100"
                  >
                    <span className="font-mono truncate">{e.key}</span>
                    <span className="font-semibold tabular-nums">{e.count}</span>
                  </div>
                ),
              )}
            </div>
            <div>
              <div className="font-semibold text-slate-700 mb-1">
                By Device / Source
              </div>
              {[
                ...(data?.topConsumers?.sources ?? []),
                ...(data?.topConsumers?.devices ?? []),
              ]
                .slice(0, 10)
                .map((e: { key: string; count: number }, idx: number) => (
                  <div
                    key={`${e.key}-${idx}`}
                    className="flex justify-between py-1 border-b border-slate-100"
                  >
                    <span className="font-mono truncate">{e.key}</span>
                    <span className="font-semibold tabular-nums">{e.count}</span>
                  </div>
                ))}
            </div>
          </div>
        </DataCard>

        <DataCard
          title="Idle Baseline Windows"
          subtitle="Recorded telemetry windows where 0 HTTP requests, 0 jobs, and 0 SSE streams were active"
        >
          {(data?.applicationMeasured?.idleBaselineHistory ?? []).length === 0 ? (
            <div className="text-xs text-slate-500 py-4">
              No idle rollup windows persisted in the selected timeframe yet (run{" "}
              <code>npm run perf:idle</code> or wait for worker telemetry rollup).
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1 text-start">Process</th>
                  <th className="py-1 text-start">Window</th>
                  <th className="py-1 text-end">CPU %</th>
                  <th className="py-1 text-end">RSS MB</th>
                  <th className="py-1 text-end">DB Queries</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {data.applicationMeasured.idleBaselineHistory.map(
                  (
                    w: {
                      process: string;
                      windowStart: string;
                      cpuPct: number;
                      rssMb: number;
                      dbQueries: number;
                    },
                    i: number,
                  ) => (
                    <tr key={i}>
                      <td className="py-1 font-mono">{w.process}</td>
                      <td className="py-1">
                        {new Date(w.windowStart).toLocaleTimeString()}
                      </td>
                      <td className="py-1 text-end">{w.cpuPct}%</td>
                      <td className="py-1 text-end">{w.rssMb}</td>
                      <td className="py-1 text-end">{w.dbQueries}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          )}
        </DataCard>
      </div>
    </div>
  );
}
