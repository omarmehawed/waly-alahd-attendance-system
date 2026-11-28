"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function LeavesAndOverridesPage() {
  const [orgId, setOrgId] = useState("");
  const [leaveTypes, setLeaveTypes] = useState<Array<{ id: string; code: string; nameAr: string }>>([]);
  const [leaves, setLeaves] = useState<Array<Record<string, unknown>>>([]);
  const [employees, setEmployees] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [form, setForm] = useState({
    employeeId: "",
    leaveTypeId: "",
    dateFrom: "2026-11-29",
    dateTo: "2026-11-30",
    reason: "",
  });

  async function loadAll() {
    const [o, c, e] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/calendars").then((r) => r.json()),
      fetch("/api/v1/employees?limit=30&statusFilter=active").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (c.ok) {
      setLeaveTypes(c.data.leaveTypes);
      setLeaves(c.data.leaves);
    }
    if (e.ok) setEmployees(e.data.rows);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreateLeave(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/v1/calendars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CREATE_LEAVE",
        data: {
          organizationId: orgId,
          employeeId: form.employeeId,
          leaveTypeId: form.leaveTypeId,
          dateFrom: form.dateFrom,
          dateTo: form.dateTo,
          reason: form.reason || null,
          approveImmediately: true,
        },
      }),
    });
    setForm({ ...form, reason: "" });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إجازات الموظفين والاستثناءات المؤقتة / Employee Leaves & Temporary Overrides"
        subtitle="Attendance-authoritative leaves (prevents duplicate leave authority with Hospital HR per §02 Q5)"
      />

      <DataCard title="تسجيل واعتماد إجازة موظف / Record Employee Leave">
        <form onSubmit={handleCreateLeave} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <select required value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">— Employee —</option>
            {employees.map((em) => (
              <option key={em.id} value={em.id}>{em.employeeCode} — {em.fullName}</option>
            ))}
          </select>
          <select required value={form.leaveTypeId} onChange={(e) => setForm({ ...form, leaveTypeId: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">— Leave Type —</option>
            {leaveTypes.map((lt) => (
              <option key={lt.id} value={lt.id}>{lt.code} — {lt.nameAr}</option>
            ))}
          </select>
          <input type="date" value={form.dateFrom} onChange={(e) => setForm({ ...form, dateFrom: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="date" value={form.dateTo} onChange={(e) => setForm({ ...form, dateTo: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <ActionButton type="submit">حفظ الإجازة / Save Leave</ActionButton>
        </form>
      </DataCard>

      <DataCard title={`سجل الإجازات / Recorded Leaves (${leaves.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Employee ID</th>
              <th className="py-2 px-3 text-start">From</th>
              <th className="py-2 px-3 text-start">To</th>
              <th className="py-2 px-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {leaves.map((l) => (
              <tr key={String(l.id)}>
                <td className="py-2 px-3 font-mono">{String(l.employeeId).slice(0, 8)}…</td>
                <td className="py-2 px-3 font-mono">{String(l.dateFrom).slice(0, 10)}</td>
                <td className="py-2 px-3 font-mono">{String(l.dateTo).slice(0, 10)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(l.status)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
