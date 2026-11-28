"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

const ADJUSTMENT_KINDS = [
  "MANUAL_CHECK_IN",
  "MANUAL_CHECK_OUT",
  "MANUAL_SESSION",
  "APPROVED_OVERTIME",
  "APPROVED_LATE",
  "APPROVED_EARLY_DEPARTURE",
  "ABSENCE_ADJUSTMENT",
] as const;

export default function CorrectionsAndApprovalsPage() {
  const [orgId, setOrgId] = useState("");
  const [employees, setEmployees] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [approvals, setApprovals] = useState<Array<Record<string, unknown>>>([]);
  const [adjustments, setAdjustments] = useState<Array<Record<string, unknown>>>([]);

  const [form, setForm] = useState({
    employeeId: "",
    kind: "MANUAL_CHECK_IN",
    businessDate: "2026-11-24",
    localTime: "08:00",
    overtimeMinutes: 60,
    reason: "Forgot card at gate; verified by supervisor log",
  });
  const [decisionNote, setDecisionNote] = useState("Approved after supervisor verification");
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const [o, e, ex] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/employees?limit=30&statusFilter=active").then((r) => r.json()),
      fetch("/api/v1/exceptions").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (e.ok) setEmployees(e.data.rows);
    if (ex.ok) {
      setApprovals(ex.data.approvals ?? []);
      setAdjustments(ex.data.adjustments ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function submitAdjustment(e: FormEvent) {
    e.preventDefault();
    const proposedValue =
      form.kind === "APPROVED_OVERTIME"
        ? { seconds: form.overtimeMinutes * 60 }
        : form.kind === "MANUAL_CHECK_IN" || form.kind === "MANUAL_CHECK_OUT"
          ? { occurredAtUtc: new Date(`${form.businessDate}T${form.localTime}:00+02:00`).toISOString() }
          : form.kind === "MANUAL_SESSION"
            ? {
                startAtUtc: new Date(`${form.businessDate}T08:00:00+02:00`).toISOString(),
                endAtUtc: new Date(`${form.businessDate}T16:00:00+02:00`).toISOString(),
              }
            : { status: "PRESENT" };

    const res = await fetch("/api/v1/exceptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SUBMIT_ADJUSTMENT",
        data: {
          organizationId: orgId,
          employeeId: form.employeeId,
          kind: form.kind,
          businessDate: form.businessDate,
          proposedValue,
          reason: form.reason,
        },
      }),
    }).then((r) => r.json());

    if (res.ok) {
      setMsg("تم إرسال طلب التسوية لدورة الاعتماد / Adjustment submitted to approval workflow");
      await loadAll();
    }
  }

  async function decide(requestId: string, decision: "APPROVED" | "REJECTED") {
    await fetch("/api/v1/exceptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "DECIDE_APPROVAL",
        data: { requestId, decision, comment: decisionNote },
      }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="التسويات اليدوية وسير عمل الاعتمادات / Manual Corrections & Multi-Level Approvals"
        subtitle="Audited adjustments with previous/proposed/final values — raw biometric punches are never overwritten (§17, §20)"
      />

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      <DataCard title="تقديم طلب بصمة يدوية أو تسوية حضور / Submit Manual Correction Request">
        <form onSubmit={submitAdjustment} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <select required value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">— Employee —</option>
            {employees.map((em) => (
              <option key={em.id} value={em.id}>{em.employeeCode} — {em.fullName}</option>
            ))}
          </select>
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {ADJUSTMENT_KINDS.map((k) => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
          <input type="date" value={form.businessDate} onChange={(e) => setForm({ ...form, businessDate: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          {form.kind === "APPROVED_OVERTIME" ? (
            <input type="number" placeholder="Overtime Mins" value={form.overtimeMinutes} onChange={(e) => setForm({ ...form, overtimeMinutes: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          ) : (
            <input placeholder="HH:mm (Cairo)" value={form.localTime} onChange={(e) => setForm({ ...form, localTime: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          )}
          <ActionButton type="submit">إرسال للاعتماد / Submit</ActionButton>
          <input
            required
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
            placeholder="Mandatory justification..."
            className="sm:col-span-5 px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
        </form>
      </DataCard>

      <DataCard title={`طلبات الاعتماد المعلقة والسابقة / Approval Requests (${approvals.length})`}>
        <div className="mb-2">
          <input
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            placeholder="Approver comment / rejection reason..."
            className="w-full max-w-md px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
          />
        </div>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Summary</th>
              <th className="py-2 px-3 text-start">Level</th>
              <th className="py-2 px-3 text-start">Status</th>
              <th className="py-2 px-3 text-start">Decision</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {approvals.map((ap) => (
              <tr key={String(ap.id)}>
                <td className="py-2 px-3">{String(ap.summary ?? ap.subjectType)}</td>
                <td className="py-2 px-3 font-mono">L{String(ap.currentLevel)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(ap.status)} /></td>
                <td className="py-2 px-3 space-x-1">
                  {ap.status === "PENDING" && (
                    <>
                      <ActionButton onClick={() => void decide(String(ap.id), "APPROVED")}>
                        Approve
                      </ActionButton>
                      <ActionButton variant="danger" onClick={() => void decide(String(ap.id), "REJECTED")}>
                        Reject
                      </ActionButton>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>

      <DataCard title={`سجل التسويات التدقيقي (${adjustments.length})`}>
        <ul className="space-y-1.5 text-xs">
          {adjustments.map((ad) => (
            <li key={String(ad.id)} className="p-2 border border-slate-200 rounded flex justify-between">
              <span><strong>{String(ad.kind)}</strong> on {String(ad.businessDate).slice(0, 10)} — {String(ad.reason)}</span>
              <StatusBadge value={String(ad.status)} />
            </li>
          ))}
        </ul>
      </DataCard>
    </div>
  );
}
