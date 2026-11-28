"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function HospitalPayrollIntegrationPage() {
  const [periods, setPeriods] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    const [r, ig] = await Promise.all([
      fetch("/api/v1/recalculation").then((x) => x.json()),
      fetch("/api/v1/integrations").then((x) => x.json()),
    ]);
    if (r.ok) {
      setPeriods(r.data.periods ?? []);
      if (!selectedPeriodId && r.data.periods?.[0]) {
        setSelectedPeriodId(String(r.data.periods[0].id));
      }
    }
    if (ig.ok) setBatches(ig.data.payrollBatches ?? []);
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function exportPeriod() {
    setErr(null);
    setMsg(null);
    const res = await fetch("/api/v1/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "EXPORT_PAYROLL_PERIOD",
        periodId: selectedPeriodId,
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setErr(res.error?.message ?? "Payroll export blocked");
      return;
    }
    setMsg(
      res.data.duplicatePrevented
        ? `Idempotent export already exists (${res.data.itemCount} employee summaries) — duplicate prevented!`
        : `Prepared payroll batch (${res.data.itemCount} employee summaries) and queued to Outbox.`,
    );
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="تصدير ملخصات الحضور المعتمدة لرواتب المستشفى / Hospital Payroll Summary Export"
        subtitle="Batched aggregated time classifications per approved/locked period — financial calculations remain in HMS (§25)"
      />

      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{msg}</div>}
      {err && <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">{err}</div>}

      <DataCard title="تجهيز وإرسال دفعة ملخص الرواتب / Prepare & Queue Approved Payroll Batch">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <select
            value={selectedPeriodId}
            onChange={(e) => setSelectedPeriodId(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            <option value="">— Select Approved/Locked Period —</option>
            {periods.map((p) => (
              <option key={String(p.id)} value={String(p.id)}>
                {String(p.code)} ({String(p.status)} / v{String(p.version)})
              </option>
            ))}
          </select>
          <ActionButton disabled={!selectedPeriodId} onClick={() => void exportPeriod()}>
            تصدير ملخص الفترة المعتمد / Export Approved Period Summary
          </ActionButton>
        </div>
      </DataCard>

      <DataCard title={`سجل دفعات تصدير الرواتب / Versioned Payroll Export Batches (${batches.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Created</th>
              <th className="py-2 px-3 text-start">Idempotency Key</th>
              <th className="py-2 px-3 text-start">Summaries</th>
              <th className="py-2 px-3 text-start">Checksum</th>
              <th className="py-2 px-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {batches.map((b) => (
              <tr key={String(b.id)}>
                <td className="py-2 px-3 font-mono">{String(b.createdAt).slice(0, 19)}</td>
                <td className="py-2 px-3 font-mono">{String(b.idempotencyKey)}</td>
                <td className="py-2 px-3 font-mono">{String(b.itemCount)}</td>
                <td className="py-2 px-3 font-mono">{String(b.checksum ?? "").slice(0, 12)}…</td>
                <td className="py-2 px-3"><StatusBadge value={String(b.status)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
