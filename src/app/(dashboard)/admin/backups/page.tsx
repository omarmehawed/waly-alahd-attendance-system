"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

export default function BackupsAndRetentionPage() {
  const qc = useQueryClient();
  const [backupKind, setBackupKind] = useState<"FULL" | "SCHEMA" | "DATA">("FULL");
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["admin-backups"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/operations?view=backups");
      const json = await res.json();
      return json.data;
    },
  });

  const mut = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      setStatusMessage(null);
      const res = await fetch("/api/v1/admin/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Operation failed");
      return json.data;
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["admin-backups"] });
      setStatusMessage(JSON.stringify(res));
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Database Backups, Verification & Data Retention"
        subtitle="PostgreSQL pg_dump backups with SHA-256 checksum & AES-256-GCM encryption, plus authorized retention purges (§16 / §33.67)"
        actions={
          <ActionButton
            variant="secondary"
            disabled={mut.isPending}
            onClick={() => mut.mutate({ action: "run_retention" })}
          >
            Execute Enabled Retention Policies
          </ActionButton>
        }
      />

      {statusMessage && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-mono text-emerald-900 break-all">
          {statusMessage}
        </div>
      )}

      <DataCard title="Create PostgreSQL Backup (pg_dump)">
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label>
            Backup Scope
            <select
              value={backupKind}
              onChange={(e) =>
                setBackupKind(e.target.value as "FULL" | "SCHEMA" | "DATA")
              }
              className="block mt-1 px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
            >
              <option value="FULL">FULL (Schema + Data)</option>
              <option value="SCHEMA">SCHEMA Only</option>
              <option value="DATA">DATA Only</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-2">
            <input
              type="checkbox"
              checked={encryptBackup}
              onChange={(e) => setEncryptBackup(e.target.checked)}
            />
            Encrypt at rest (AES-256-GCM)
          </label>
          <ActionButton
            variant="primary"
            disabled={mut.isPending}
            onClick={() =>
              mut.mutate({
                action: "create_backup",
                kind: backupKind,
                encrypt: encryptBackup,
              })
            }
          >
            {mut.isPending ? "Running pg_dump..." : "Create Backup Now"}
          </ActionButton>
        </div>
      </DataCard>

      <DataCard title="Backup History & SHA-256 Integrity Verification">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">Started</th>
                <th className="py-2 text-start">Kind</th>
                <th className="py-2 text-start">Status</th>
                <th className="py-2 text-start">Size</th>
                <th className="py-2 text-start">Encrypted</th>
                <th className="py-2 text-start">SHA-256 Checksum</th>
                <th className="py-2 text-end">Verify</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.backups ?? []).map(
                (b: {
                  id: string;
                  startedAt: string;
                  kind: string;
                  status: string;
                  fileSize: string | null;
                  encrypted: boolean;
                  checksum: string | null;
                }) => (
                  <tr key={b.id}>
                    <td className="py-1.5 tabular-nums">
                      {new Date(b.startedAt).toLocaleString()}
                    </td>
                    <td className="py-1.5 font-semibold">{b.kind}</td>
                    <td className="py-1.5">
                      <StatusBadge value={b.status} />
                    </td>
                    <td className="py-1.5 tabular-nums">
                      {b.fileSize ? `${(Number(b.fileSize) / 1024).toFixed(1)} KB` : "—"}
                    </td>
                    <td className="py-1.5">{b.encrypted ? "AES-256-GCM" : "Plain SQL"}</td>
                    <td className="py-1.5 font-mono text-[11px] text-slate-500">
                      {b.checksum ? `${b.checksum.slice(0, 16)}…` : "—"}
                    </td>
                    <td className="py-1.5 text-end">
                      <ActionButton
                        variant="secondary"
                        disabled={b.status !== "SUCCEEDED"}
                        onClick={() =>
                          mut.mutate({
                            action: "verify_or_restore_backup",
                            backupId: b.id,
                            mode: "VERIFY_ONLY",
                          })
                        }
                      >
                        Verify Checksum & Header
                      </ActionButton>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </DataCard>

      <DataCard
        title="Data Retention Policies"
        subtitle="Trigger-protected datasets (RAW_EVENTS, AUDIT_LOGS) remain immutable unless explicitly enabled here"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">Dataset</th>
                <th className="py-2 text-start">Retain Days</th>
                <th className="py-2 text-start">Enabled</th>
                <th className="py-2 text-start">Last Run</th>
                <th className="py-2 text-start">Last Purged</th>
                <th className="py-2 text-end">Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.retentionPolicies ?? []).map(
                (p: {
                  id: string;
                  dataset: string;
                  retainDays: number;
                  enabled: boolean;
                  lastRunAt: string | null;
                  lastPurged: number | null;
                }) => (
                  <tr key={p.id}>
                    <td className="py-2 font-mono font-semibold">{p.dataset}</td>
                    <td className="py-2 tabular-nums">{p.retainDays} days</td>
                    <td className="py-2">
                      <StatusBadge value={p.enabled ? "ACTIVE" : "DISABLED"} />
                    </td>
                    <td className="py-2">
                      {p.lastRunAt
                        ? new Date(p.lastRunAt).toLocaleString()
                        : "Never"}
                    </td>
                    <td className="py-2 tabular-nums">{p.lastPurged ?? 0}</td>
                    <td className="py-2 text-end">
                      <ActionButton
                        variant="secondary"
                        onClick={() =>
                          mut.mutate({
                            action: "update_retention",
                            dataset: p.dataset,
                            retainDays: p.retainDays,
                            enabled: !p.enabled,
                          })
                        }
                      >
                        {p.enabled ? "Disable" : "Enable"}
                      </ActionButton>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </DataCard>
    </div>
  );
}
