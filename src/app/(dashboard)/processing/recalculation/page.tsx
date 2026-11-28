"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function RecalculationCenterPage() {
  const [orgId, setOrgId] = useState("");
  const [dateFrom, setDateFrom] = useState("2026-11-01");
  const [dateTo, setDateTo] = useState("2026-11-30");
  const [departmentId, setDepartmentId] = useState("");
  const [departments, setDepartments] = useState<Array<{ id: string; code: string; nameAr: string }>>([]);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);
  const [previewData, setPreviewData] = useState<Record<string, unknown> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const [o, d, r] = await Promise.all([
      fetch("/api/v1/organizations").then((x) => x.json()),
      fetch("/api/v1/departments").then((x) => x.json()),
      fetch("/api/v1/recalculation").then((x) => x.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (d.ok) setDepartments(d.data.rows);
    if (r.ok) setRuns(r.data.runs);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function runPreview() {
    const res = await fetch("/api/v1/recalculation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "PREVIEW",
        scope: {
          organizationId: orgId,
          dateFrom,
          dateTo,
          ...(departmentId ? { departmentId } : {}),
        },
      }),
    }).then((r) => r.json());
    if (res.ok) setPreviewData(res.data);
  }

  async function runExecute() {
    const res = await fetch("/api/v1/recalculation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "EXECUTE",
        scope: {
          organizationId: orgId,
          dateFrom,
          dateTo,
          ...(departmentId ? { departmentId } : {}),
        },
        runInBackground: false,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setMsg(`Executed calculation run ${res.data.calculationRunId}`);
      setPreviewData(null);
      await loadAll();
    }
  }

  async function rollbackRun(calculationRunId: string) {
    const res = await fetch("/api/v1/recalculation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "ROLLBACK", calculationRunId }),
    }).then((r) => r.json());
    if (res.ok) {
      setMsg(`Rolled back ${res.data.restored} derived attendance result(s).`);
      await loadAll();
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مركز إعادة الاحتساب والمعاينة والتراجع / Attendance Recalculation Center"
        subtitle="Scoped recalculation with Preview Before Execution, Locked-Period protection & Snapshot Rollback (§21)"
      />

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      <DataCard title="تحديد نطاق إعادة الاحتساب / Scope & Preview">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">All Departments (Organization Scope)</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.code} — {d.nameAr}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <ActionButton variant="secondary" onClick={() => void runPreview()}>
              معاينة التغييرات / Preview
            </ActionButton>
            <ActionButton onClick={() => void runExecute()}>
              تنفيذ الاحتساب / Execute
            </ActionButton>
          </div>
        </div>
      </DataCard>

      {previewData && (
        <DataCard title="نتائج المعاينة قبل التنفيذ / Preview Diff Summary">
          <pre className="p-3 bg-slate-900 text-emerald-300 rounded-lg text-xs overflow-x-auto">
            {JSON.stringify(previewData, null, 2)}
          </pre>
        </DataCard>
      )}

      <DataCard title={`سجل عمليات الاحتساب والتراجع / Calculation Runs (${runs.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Started</th>
              <th className="py-2 px-3 text-start">Kind</th>
              <th className="py-2 px-3 text-start">Employees</th>
              <th className="py-2 px-3 text-start">Changed</th>
              <th className="py-2 px-3 text-start">Status</th>
              <th className="py-2 px-3 text-start">Rollback</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {runs.map((r) => (
              <tr key={String(r.id)}>
                <td className="py-2 px-3 font-mono">{String(r.startedAt).slice(0, 19)}</td>
                <td className="py-2 px-3 font-semibold">{String(r.kind)}</td>
                <td className="py-2 px-3 font-mono">{String(r.employeesDone)}/{String(r.employeesTotal)}</td>
                <td className="py-2 px-3 font-mono">{String(r.resultsChanged)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(r.status)} /></td>
                <td className="py-2 px-3">
                  {r.kind === "RECALCULATION" && r.status === "SUCCEEDED" && !r.isPreview && (
                    <ActionButton variant="danger" onClick={() => void rollbackRun(String(r.id))}>
                      Roll Back Run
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
