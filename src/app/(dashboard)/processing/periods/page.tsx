"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function PeriodsAndPayrollReadinessPage() {
  const [orgId, setOrgId] = useState("");
  const [periods, setPeriods] = useState<Array<Record<string, unknown>>>([]);
  const [readiness, setReadiness] = useState<Record<string, unknown> | null>(null);
  const [code, setCode] = useState("2026-11");
  const [name, setName] = useState("November 2026 Attendance Period");
  const [dateFrom, setDateFrom] = useState("2026-11-01");
  const [dateTo, setDateTo] = useState("2026-11-30");
  const [reason, setReason] = useState("Monthly HR review & lock");
  const [err, setErr] = useState<string | null>(null);

  async function loadAll(periodId?: string) {
    const qs = periodId ? `?periodId=${periodId}` : "";
    const [o, r] = await Promise.all([
      fetch("/api/v1/organizations").then((x) => x.json()),
      fetch(`/api/v1/recalculation${qs}`).then((x) => x.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (r.ok) {
      setPeriods(r.data.periods ?? []);
      setReadiness(r.data.readiness);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function createPeriod(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const res = await fetch("/api/v1/recalculation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CREATE_PERIOD",
        organizationId: orgId,
        code,
        name,
        dateFrom,
        dateTo,
      }),
    }).then((r) => r.json());
    if (!res.ok) setErr(res.error?.message ?? "Failed to create period");
    else await loadAll(res.data.id);
  }

  async function transition(
    periodId: string,
    action: "START_REVIEW" | "APPROVE" | "LOCK" | "REOPEN",
  ) {
    setErr(null);
    const res = await fetch("/api/v1/recalculation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "PERIOD_TRANSITION",
        periodId,
        action,
        reason,
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setErr(res.error?.message ?? "Transition blocked by validation");
      if (res.error?.details?.readiness) {
        setReadiness(res.error.details.readiness);
      }
      return;
    }
    await loadAll(periodId);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إدارة وإقفال فترات الحضور وجاهزية الرواتب / Attendance Periods & Payroll Readiness"
        subtitle="Blocks period approval/locking until data coverage is VERIFIED_COMPLETE and exceptions, incomplete punches & pending approvals are resolved (§08, §22)"
      />

      {err && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {err}
        </div>
      )}

      <DataCard title="إنشاء فترة حضور جديدة / Create Attendance Period">
        <form onSubmit={createPeriod} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <input required placeholder="Code (2026-11)" value={code} onChange={(e) => setCode(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="Period Name" value={name} onChange={(e) => setName(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <ActionButton type="submit">+ Create Period</ActionButton>
        </form>
      </DataCard>

      {readiness && (
        <DataCard
          title={`فحص جاهزية الرواتب والإقفال / Payroll Readiness Checklist (${String(readiness.code)})`}
          actions={<StatusBadge value={readiness.ready ? "APPROVED" : "REVIEW_REQUIRED"} prefix={readiness.ready ? "READY" : "BLOCKED"} />}
        >
          <pre className="p-3 bg-slate-900 text-emerald-300 rounded-lg text-xs overflow-x-auto">
            {JSON.stringify(readiness, null, 2)}
          </pre>
        </DataCard>
      )}

      <DataCard title={`الفترات المسجلة / Attendance Periods (${periods.length})`}>
        <div className="mb-2">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Mandatory audit reason for period lock/reopen..."
            className="w-full max-w-md px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </div>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Code & Name</th>
              <th className="py-2 px-3 text-start">Range</th>
              <th className="py-2 px-3 text-start">Status / Lock</th>
              <th className="py-2 px-3 text-start">Version</th>
              <th className="py-2 px-3 text-start">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {periods.map((p) => (
              <tr key={String(p.id)}>
                <td className="py-2 px-3 font-semibold">{String(p.code)} — {String(p.name)}</td>
                <td className="py-2 px-3 font-mono">{String(p.dateFrom).slice(0, 10)} → {String(p.dateTo).slice(0, 10)}</td>
                <td className="py-2 px-3 space-x-1">
                  <StatusBadge value={String(p.status)} />
                  <StatusBadge value={String(p.lockState)} />
                </td>
                <td className="py-2 px-3 font-mono">v{String(p.version)}</td>
                <td className="py-2 px-3 space-x-1">
                  <ActionButton variant="secondary" onClick={() => void loadAll(String(p.id))}>
                    Check Readiness
                  </ActionButton>
                  <ActionButton variant="secondary" onClick={() => void transition(String(p.id), "APPROVE")}>
                    Approve
                  </ActionButton>
                  {p.lockState !== "LOCKED" ? (
                    <ActionButton onClick={() => void transition(String(p.id), "LOCK")}>
                      Lock Period
                    </ActionButton>
                  ) : (
                    <ActionButton variant="danger" onClick={() => void transition(String(p.id), "REOPEN")}>
                      Reopen Period
                    </ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
