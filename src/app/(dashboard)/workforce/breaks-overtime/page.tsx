"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton } from "@/components/ui/enterprise";

export default function BreaksAndOvertimePoliciesPage() {
  const [orgId, setOrgId] = useState("");
  const [breaks, setBreaks] = useState<Array<Record<string, unknown>>>([]);
  const [overtimes, setOvertimes] = useState<Array<Record<string, unknown>>>([]);
  const [bCode, setBCode] = useState("");
  const [bName, setBName] = useState("");
  const [bMins, setBMins] = useState(30);
  const [otCode, setOtCode] = useState("");
  const [otName, setOtName] = useState("");
  const [otMinMins, setOtMinMins] = useState(15);

  async function loadAll() {
    const [o, p] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/policies").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (p.ok) {
      setBreaks(p.data.breakPolicies);
      setOvertimes(p.data.overtimePolicies);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function saveBreak(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/v1/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SAVE_BREAK",
        organizationId: orgId,
        code: bCode,
        name: bName,
        config: { mode: "AUTO_DEDUCT", paid: false, durationSeconds: bMins * 60 },
      }),
    });
    setBCode("");
    setBName("");
    await loadAll();
  }

  async function saveOvertime(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/v1/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SAVE_OVERTIME",
        organizationId: orgId,
        code: otCode,
        name: otName,
        config: { enabled: true, requiresApproval: true, minOvertimeSeconds: otMinMins * 60 },
      }),
    });
    setOtCode("");
    setOtName("");
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="سياسات فترات الراحة والعمل الإضافي / Break & Overtime Policies"
        subtitle="Time classification rules (financial payroll calculations remain inside Hospital Management System per §13)"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`سياسات الراحة / Break Policies (${breaks.length})`}>
          <form onSubmit={saveBreak} className="grid grid-cols-3 gap-2 text-xs mb-3">
            <input required placeholder="Code" value={bCode} onChange={(e) => setBCode(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="Name" value={bName} onChange={(e) => setBName(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input type="number" value={bMins} onChange={(e) => setBMins(Number(e.target.value))} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <div className="col-span-3 flex justify-end"><ActionButton type="submit">Save Break Policy</ActionButton></div>
          </form>
          <ul className="space-y-1.5 text-xs">
            {breaks.map((b) => (
              <li key={String(b.id)} className="p-2 border border-slate-200 rounded">{String(b.code)} — {String(b.name)} (v{String(b.version)})</li>
            ))}
          </ul>
        </DataCard>

        <DataCard title={`سياسات العمل الإضافي / Overtime Policies (${overtimes.length})`}>
          <form onSubmit={saveOvertime} className="grid grid-cols-3 gap-2 text-xs mb-3">
            <input required placeholder="Code" value={otCode} onChange={(e) => setOtCode(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="Name" value={otName} onChange={(e) => setOtName(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input type="number" value={otMinMins} onChange={(e) => setOtMinMins(Number(e.target.value))} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <div className="col-span-3 flex justify-end"><ActionButton type="submit">Save Overtime Policy</ActionButton></div>
          </form>
          <ul className="space-y-1.5 text-xs">
            {overtimes.map((o) => (
              <li key={String(o.id)} className="p-2 border border-slate-200 rounded">{String(o.code)} — {String(o.name)} (v{String(o.version)})</li>
            ))}
          </ul>
        </DataCard>
      </div>
    </div>
  );
}
