"use client";

import { useEffect, useState } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function ReconciliationAndDuplicatesPage() {
  const [candidates, setCandidates] = useState<Array<Record<string, unknown>>>([]);

  async function loadAll() {
    const res = await fetch("/api/v1/coverage").then((r) => r.json());
    if (res.ok) setCandidates(res.data.duplicateCandidates ?? []);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function decide(linkId: string, status: "CONFIRMED_DUPLICATE" | "CONFIRMED_DISTINCT") {
    await fetch("/api/v1/coverage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "DECIDE_DUPLICATE", linkId, status }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مطابقة البيانات ومراجعة التكرارات عبر المصادر / Data Reconciliation & Cross-Source Duplicate Review"
        subtitle="Ambiguous cross-source or identical-timestamp events are never silently merged (§06, §08)"
      />
      <DataCard title={`Duplicate Candidates (${candidates.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Kind</th>
              <th className="py-2 px-3 text-start">Primary Event</th>
              <th className="py-2 px-3 text-start">Candidate Event</th>
              <th className="py-2 px-3 text-start">Status</th>
              <th className="py-2 px-3 text-start">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {candidates.map((c) => (
              <tr key={String(c.id)}>
                <td className="py-2 px-3 font-semibold">{String(c.kind)}</td>
                <td className="py-2 px-3 font-mono">{String(c.primaryEventId).slice(0, 12)}…</td>
                <td className="py-2 px-3 font-mono">{String(c.duplicateEventId).slice(0, 12)}…</td>
                <td className="py-2 px-3"><StatusBadge value={String(c.status)} /></td>
                <td className="py-2 px-3 space-x-1">
                  <ActionButton variant="secondary" onClick={() => void decide(String(c.id), "CONFIRMED_DUPLICATE")}>
                    Exclude Duplicate
                  </ActionButton>
                  <ActionButton variant="secondary" onClick={() => void decide(String(c.id), "CONFIRMED_DISTINCT")}>
                    Keep Both
                  </ActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
