"use client";

import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

export default function AuditLogsPage() {
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, refetch } = useQuery({
    queryKey: ["admin-audit", actionFilter, entityFilter],
    queryFn: async () => {
      const qs = new URLSearchParams({ view: "audit", limit: "150" });
      if (actionFilter) qs.set("action", actionFilter);
      if (entityFilter) qs.set("entityType", entityFilter);
      const res = await fetch(`/api/v1/admin/operations?${qs.toString()}`);
      const json = await res.json();
      return json.data;
    },
  });

  const verifyMut = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/v1/admin/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_audit_chain", limit: 1000 }),
      });
      const json = await res.json();
      return json.data;
    },
  });

  const chain = verifyMut.data ?? data?.chainVerification;
  const logs = data?.auditLogs ?? [];
  const selected = logs.find((l: { id: string }) => l.id === selectedId);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Immutable Cryptographic Audit Logs"
        subtitle="Append-only PostgreSQL trigger-protected audit trail with SHA-256 hash chain verification (§16 / §28)"
        actions={
          <ActionButton
            variant="primary"
            disabled={verifyMut.isPending}
            onClick={() => verifyMut.mutate()}
          >
            {verifyMut.isPending ? "Verifying Chain..." : "Verify SHA-256 Chain"}
          </ActionButton>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard
          label="Chain Integrity"
          value={chain?.valid ? "VERIFIED INTACT" : "CHECK REQUIRED"}
          hint={`${chain?.verifiedCount ?? 0} sequential entries verified`}
          tone={chain?.valid ? "emerald" : "rose"}
        />
        <StatCard
          label="Broken Links"
          value={chain?.brokenEntries?.length ?? 0}
          hint="Tamper-evidence detector"
          tone={(chain?.brokenEntries?.length ?? 0) === 0 ? "emerald" : "rose"}
        />
        <StatCard
          label="Head Hash Prefix"
          value={chain?.headHash ? `${chain.headHash.slice(0, 16)}…` : "GENESIS"}
          hint="Latest SHA-256 chain digest"
        />
      </div>

      <DataCard title="Filter Audit Trail">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            placeholder="Filter by action (e.g. source.switch)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg w-64"
          />
          <input
            placeholder="Entity type (e.g. AttendancePeriod)"
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg w-64"
          />
          <ActionButton variant="secondary" onClick={() => refetch()}>
            Apply Filter
          </ActionButton>
        </div>
      </DataCard>

      <DataCard title="Audit Entries">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">Timestamp</th>
                <th className="py-2 text-start">Actor</th>
                <th className="py-2 text-start">Action</th>
                <th className="py-2 text-start">Entity</th>
                <th className="py-2 text-start">SHA-256 Hash</th>
                <th className="py-2 text-end">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map(
                (l: {
                  id: string;
                  createdAt: string;
                  actorType: string;
                  actorId: string | null;
                  action: string;
                  entityType: string;
                  entityId: string | null;
                  hash: string;
                }) => (
                  <tr key={l.id}>
                    <td className="py-1.5 tabular-nums">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="py-1.5">
                      <StatusBadge value={l.actorType} />{" "}
                      <span className="font-mono text-[11px] text-slate-500">
                        {l.actorId?.slice(0, 8) ?? "system"}
                      </span>
                    </td>
                    <td className="py-1.5 font-mono font-semibold text-emerald-800">
                      {l.action}
                    </td>
                    <td className="py-1.5">
                      {l.entityType}{" "}
                      {l.entityId && (
                        <span className="font-mono text-slate-500">
                          ({l.entityId.slice(0, 8)})
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 font-mono text-[11px] text-slate-500">
                      {l.hash.slice(0, 14)}…
                    </td>
                    <td className="py-1.5 text-end">
                      <ActionButton
                        variant="secondary"
                        onClick={() =>
                          setSelectedId(selectedId === l.id ? null : l.id)
                        }
                      >
                        {selectedId === l.id ? "Close" : "Payload"}
                      </ActionButton>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>

        {selected && (
          <div className="mt-4 p-3 rounded-lg bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto">
            <pre>{JSON.stringify(selected, null, 2)}</pre>
          </div>
        )}
      </DataCard>
    </div>
  );
}
