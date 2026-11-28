"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface RawRow {
  id: string;
  sourceKind: string;
  devicePin: string;
  originalTimestamp: string;
  occurredAt: string;
  sourceTimezone: string;
  rawStatus: string | null;
  processingStatus: string;
  fingerprint: string;
  payload: Record<string, unknown>;
  currentInterpretation?: {
    direction: string;
    status: string;
    reason: string | null;
  } | null;
}

export default function RawTransactionsExplorerPage() {
  const [pinFilter, setPinFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [rows, setRows] = useState<RawRow[]>([]);
  const [inspected, setInspected] = useState<RawRow | null>(null);

  async function loadEvents() {
    const qs = new URLSearchParams({
      ...(pinFilter ? { devicePin: pinFilter } : {}),
      ...(statusFilter ? { processingStatus: statusFilter } : {}),
    });
    const res = await fetch(`/api/v1/raw-events?${qs.toString()}`).then((r) =>
      r.json(),
    );
    if (res.ok) setRows(res.data.rows);
  }

  useEffect(() => {
    void loadEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  async function actOnEvent(rawEventId: string, action: "REPROCESS" | "EXCLUDE" | "INCLUDE") {
    await fetch("/api/v1/raw-events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawEventId,
        action,
        reason: `Administrator triggered ${action} from Raw Transaction Explorer`,
      }),
    });
    await loadEvents();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مستكشف الحركات البيومترية الخام (غير قابلة للتعديل) / Immutable Raw Biometric Transactions"
        subtitle="Original payloads are protected by PostgreSQL immutability triggers (§17). Derived interpretations remain auditable."
      />

      <DataCard title="البحث والتصفية / Search & Filter">
        <div className="flex flex-wrap gap-3 text-xs">
          <input
            placeholder="Filter by Device PIN..."
            value={pinFilter}
            onChange={(e) => setPinFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            <option value="">ALL PROCESSING STATES</option>
            {["PENDING", "PROCESSED", "QUARANTINED", "FAILED", "EXCLUDED"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <ActionButton onClick={() => void loadEvents()}>Search</ActionButton>
        </div>
      </DataCard>

      <DataCard title={`الحركات الخام (${rows.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2.5 text-start">Occurred UTC</th>
                <th className="py-2 px-2.5 text-start">Original Timestamp</th>
                <th className="py-2 px-2.5 text-start">PIN</th>
                <th className="py-2 px-2.5 text-start">Source</th>
                <th className="py-2 px-2.5 text-start">Processing</th>
                <th className="py-2 px-2.5 text-start">Interpreted Direction</th>
                <th className="py-2 px-2.5 text-start">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-2.5 font-mono">{r.occurredAt.slice(0, 19)}</td>
                  <td className="py-2 px-2.5 font-mono">{r.originalTimestamp} ({r.sourceTimezone})</td>
                  <td className="py-2 px-2.5 font-mono font-bold">{r.devicePin}</td>
                  <td className="py-2 px-2.5"><StatusBadge value={r.sourceKind} /></td>
                  <td className="py-2 px-2.5"><StatusBadge value={r.processingStatus} /></td>
                  <td className="py-2 px-2.5">
                    {r.currentInterpretation ? (
                      <span>
                        <strong>{r.currentInterpretation.direction}</strong> ({r.currentInterpretation.status})
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-2 px-2.5">
                    <div className="flex gap-1">
                      <ActionButton variant="secondary" onClick={() => setInspected(r)}>
                        Payload
                      </ActionButton>
                      <ActionButton variant="secondary" onClick={() => void actOnEvent(r.id, "REPROCESS")}>
                        Reprocess
                      </ActionButton>
                      {r.processingStatus !== "EXCLUDED" ? (
                        <ActionButton variant="ghost" onClick={() => void actOnEvent(r.id, "EXCLUDE")}>
                          Exclude
                        </ActionButton>
                      ) : (
                        <ActionButton variant="secondary" onClick={() => void actOnEvent(r.id, "INCLUDE")}>
                          Include
                        </ActionButton>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataCard>

      {inspected && (
        <DataCard
          title={`Original Immutable Payload & Interpretation (${inspected.id})`}
          actions={<ActionButton variant="secondary" onClick={() => setInspected(null)}>Close</ActionButton>}
        >
          <pre className="p-3 bg-slate-900 text-emerald-300 rounded-lg text-xs overflow-x-auto">
            {JSON.stringify(inspected, null, 2)}
          </pre>
        </DataCard>
      )}
    </div>
  );
}
