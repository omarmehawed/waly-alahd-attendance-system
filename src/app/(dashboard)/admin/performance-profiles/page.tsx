"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

interface ProfileRow {
  id: string;
  kind: string;
  name: string;
  isActive: boolean;
  settings: Record<string, unknown>;
}

export default function PerformanceProfilesPage() {
  const qc = useQueryClient();
  const [selectedName, setSelectedName] = useState("Balanced");
  const [reason, setReason] = useState("Operational workload adjustment");
  const [customWorkerConcurrency, setCustomWorkerConcurrency] = useState(2);
  const [customSyncInterval, setCustomSyncInterval] = useState(300);

  const { data } = useQuery({
    queryKey: ["admin-resources"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/resources");
      const json = await res.json();
      return json.data;
    },
  });

  const previewMut = useMutation({
    mutationFn: async (profileName: string) => {
      setSelectedName(profileName);
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "preview_profile",
          profileName,
          ...(profileName === "Custom"
            ? {
                customSettings: {
                  workerConcurrency: customWorkerConcurrency,
                  syncIntervalSeconds: customSyncInterval,
                },
              }
            : {}),
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Preview failed");
      return json.data;
    },
  });

  const applyMut = useMutation({
    mutationFn: async (profileName: string) => {
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply_profile",
          profileName,
          reason,
          ...(profileName === "Custom"
            ? {
                customSettings: {
                  workerConcurrency: customWorkerConcurrency,
                  syncIntervalSeconds: customSyncInterval,
                },
              }
            : {}),
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Apply failed");
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-resources"] }),
  });

  const restoreMut = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore_defaults" }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Restore failed");
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-resources"] }),
  });

  const profiles: ProfileRow[] = data?.profiles ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Performance Profiles"
        subtitle="Resource Saver (default), Balanced, High Performance, and Custom tuning — 100% identical calculation accuracy (§14)"
        actions={
          <ActionButton
            variant="secondary"
            disabled={restoreMut.isPending}
            onClick={() => restoreMut.mutate()}
          >
            Restore Safe Defaults (Resource Saver)
          </ActionButton>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {profiles.map((p) => {
          const s = p.settings ?? {};
          return (
            <DataCard
              key={p.id}
              title={p.name}
              subtitle={p.kind}
              actions={
                <StatusBadge value={p.isActive ? "ACTIVE" : "INACTIVE"} />
              }
            >
              <div className="space-y-1.5 text-xs text-slate-600 mb-4">
                <div className="flex justify-between">
                  <span>Worker Concurrency:</span>
                  <strong className="text-slate-900">
                    {String(s.workerConcurrency)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>DB Pool (Web/Worker):</span>
                  <strong className="text-slate-900">
                    {String(s.dbPoolMaxWeb)} / {String(s.dbPoolMaxWorker)}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Sync Interval:</span>
                  <strong className="text-slate-900">
                    {String(s.syncIntervalSeconds)}s
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Heartbeat Flush:</span>
                  <strong className="text-slate-900">
                    {String(s.heartbeatFlushSeconds)}s
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>SSE Live Updates:</span>
                  <strong className="text-slate-900">
                    {s.liveUpdatesEnabled ? "Enabled" : "Disabled"}
                  </strong>
                </div>
              </div>

              {p.kind === "CUSTOM" && (
                <div className="space-y-2 mb-3 pt-2 border-t border-slate-100 text-xs">
                  <label className="block">
                    Custom Worker Concurrency
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={customWorkerConcurrency}
                      onChange={(e) =>
                        setCustomWorkerConcurrency(Number(e.target.value))
                      }
                      className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded"
                    />
                  </label>
                  <label className="block">
                    Custom Sync Interval (sec)
                    <input
                      type="number"
                      min={30}
                      max={3600}
                      value={customSyncInterval}
                      onChange={(e) =>
                        setCustomSyncInterval(Number(e.target.value))
                      }
                      className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded"
                    />
                  </label>
                </div>
              )}

              <div className="flex items-center gap-2">
                <ActionButton
                  variant="secondary"
                  className="flex-1"
                  onClick={() => previewMut.mutate(p.name)}
                >
                  Preview Diff
                </ActionButton>
                <ActionButton
                  variant="primary"
                  className="flex-1"
                  disabled={applyMut.isPending}
                  onClick={() => applyMut.mutate(p.name)}
                >
                  Apply
                </ActionButton>
              </div>
            </DataCard>
          );
        })}
      </div>

      <DataCard title="Profile Change Audit Reason">
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
        />
      </DataCard>

      {previewMut.data && (
        <DataCard
          title={`Impact & Apply-Mode Preview: ${selectedName}`}
          subtitle={previewMut.data.calculationAccuracyImpact}
        >
          <div className="flex flex-wrap gap-3 text-xs mb-3">
            <span className="px-2 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              IMMEDIATE: {previewMut.data.immediateCount}
            </span>
            <span className="px-2 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200">
              RESTART_REQUIRED: {previewMut.data.restartRequiredCount}
            </span>
            <span className="px-2 py-1 rounded bg-sky-50 text-sky-800 border border-sky-200">
              INFRASTRUCTURE (ENV): {previewMut.data.infrastructureCount}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 text-start">System Setting</th>
                  <th className="py-1.5 text-start">Current</th>
                  <th className="py-1.5 text-start">Target</th>
                  <th className="py-1.5 text-start">Apply Mode</th>
                  <th className="py-1.5 text-start">Impact Explanation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewMut.data.diffs.map(
                  (d: {
                    systemSettingKey: string;
                    currentValue: unknown;
                    nextValue: unknown;
                    changed: boolean;
                    applyMode: string;
                    impactExplanation: string;
                  }) => (
                    <tr
                      key={d.systemSettingKey}
                      className={d.changed ? "bg-amber-50/30" : ""}
                    >
                      <td className="py-1.5 font-mono">{d.systemSettingKey}</td>
                      <td className="py-1.5 font-mono">
                        {JSON.stringify(d.currentValue)}
                      </td>
                      <td className="py-1.5 font-mono font-semibold">
                        {JSON.stringify(d.nextValue)}
                      </td>
                      <td className="py-1.5">
                        <StatusBadge value={d.applyMode} />
                      </td>
                      <td className="py-1.5 text-slate-600">
                        {d.impactExplanation}
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </DataCard>
      )}
    </div>
  );
}
