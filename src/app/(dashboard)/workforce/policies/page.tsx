"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

const CALC_METHODS = [
  "FIRST_IN_LAST_OUT",
  "ALL_PAIRED_SESSIONS",
  "SCHEDULED_SHIFT",
  "MIN_MAX_WINDOW",
  "EXPLICIT_DEVICE_STATUS",
  "CONFIRMED_STATE_MACHINE",
  "FLEXIBLE_ACCUMULATION",
  "DAILY_REQUIRED_HOURS",
  "PERIOD_REQUIRED_HOURS",
] as const;

const MISSING_HANDLING = [
  "KEEP_INCOMPLETE",
  "REQUIRE_MANUAL_REVIEW",
  "REQUEST_EMPLOYEE_CORRECTION",
  "REQUEST_MANAGER_APPROVAL",
  "ESTIMATE_FROM_SCHEDULE",
  "AUTO_CLOSE_SESSION",
] as const;

export default function AttendancePoliciesPage() {
  const [orgId, setOrgId] = useState("");
  const [policies, setPolicies] = useState<Array<Record<string, unknown>>>([]);
  const [assignments, setAssignments] = useState<Array<Record<string, unknown>>>([]);
  const [form, setForm] = useState({
    code: "",
    name: "",
    nameAr: "",
    attendanceType: "SHIFT_BASED",
    calculationMethod: "ALL_PAIRED_SESSIONS",
    scheduledStartLocal: "08:00",
    scheduledEndLocal: "16:00",
    dailyRequiredHours: 8,
    graceInMinutes: 15,
    deductGraceWhenLate: true,
    missingCheckInHandling: "KEEP_INCOMPLETE",
    missingCheckOutHandling: "KEEP_INCOMPLETE",
    duplicateIntervalSeconds: 120,
    breakMode: "AUTO_DEDUCT",
    breakMinutes: 30,
    breakPaid: true,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    minOvertimeMinutes: 15,
  });
  const [assignForm, setAssignForm] = useState({
    policyId: "",
    scopeType: "DEPARTMENT",
    scopeId: "",
  });
  const [departments, setDepartments] = useState<Array<{ id: string; code: string; nameAr: string }>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    const [o, p, d] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/policies").then((r) => r.json()),
      fetch("/api/v1/departments").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (p.ok) {
      setPolicies(p.data.policies);
      setAssignments(p.data.assignments);
    }
    if (d.ok) setDepartments(d.data.rows);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSavePolicy(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const res = await fetch("/api/v1/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SAVE_POLICY",
        data: {
          organizationId: orgId,
          code: form.code,
          name: form.name,
          nameAr: form.nameAr || null,
          config: {
            attendanceType: form.attendanceType,
            calculationMethod: form.calculationMethod,
            scheduledStartLocal: form.scheduledStartLocal || null,
            scheduledEndLocal: form.scheduledEndLocal || null,
            dailyRequiredSeconds: form.dailyRequiredHours * 3600,
            graceInSeconds: form.graceInMinutes * 60,
            deductGraceWhenLate: form.deductGraceWhenLate,
            missingCheckInHandling: form.missingCheckInHandling,
            missingCheckOutHandling: form.missingCheckOutHandling,
            duplicateIntervalSeconds: form.duplicateIntervalSeconds,
            breaks: {
              mode: form.breakMode,
              paid: form.breakPaid,
              durationSeconds: form.breakMinutes * 60,
            },
            overtime: {
              enabled: form.overtimeEnabled,
              requiresApproval: form.overtimeRequiresApproval,
              minOvertimeSeconds: form.minOvertimeMinutes * 60,
            },
          },
        },
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setErr(res.error?.message ?? "Save policy failed");
      return;
    }
    setMsg("تم حفظ وتفعيل إصدار السياسة بنجاح / Policy version saved without retroactively altering locked history");
    setForm({ ...form, code: "", name: "", nameAr: "" });
    await loadAll();
  }

  async function handleAssign(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const res = await fetch("/api/v1/policies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "ASSIGN_POLICY",
        data: {
          organizationId: orgId,
          policyId: assignForm.policyId,
          scopeType: assignForm.scopeType,
          scopeId: assignForm.scopeType === "ORGANIZATION" ? orgId : assignForm.scopeId,
        },
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setErr(res.error?.message ?? "Assignment conflict");
      return;
    }
    setMsg("تم تعيين السياسة بنجاح / Policy assigned");
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="محرك سياسات الحضور والانصراف / Attendance Policy Engine"
        subtitle="Configurable working arrangements, lateness, absence, breaks, overtime, missing punches & 7-level precedence inheritance"
      />

      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{msg}</div>}
      {err && <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700">{err}</div>}

      <DataCard title="إنشاء أو إصدار سياسة حضور شاملة / Configure Versioned Attendance Policy">
        <form onSubmit={handleSavePolicy} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input required placeholder="Policy Code (e.g. POL-ICU-12H)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="English Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input placeholder="الاسم بالعربية" value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <select value={form.attendanceType} onChange={(e) => setForm({ ...form, attendanceType: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {["FIXED", "FLEXIBLE", "OPEN", "HOURLY", "DAILY", "WEEKLY_HOURS", "MONTHLY_HOURS", "SHIFT_BASED", "ON_CALL"].map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>

          <select value={form.calculationMethod} onChange={(e) => setForm({ ...form, calculationMethod: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {CALC_METHODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <input placeholder="Start HH:mm (08:00)" value={form.scheduledStartLocal} onChange={(e) => setForm({ ...form, scheduledStartLocal: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input placeholder="End HH:mm (16:00)" value={form.scheduledEndLocal} onChange={(e) => setForm({ ...form, scheduledEndLocal: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="number" placeholder="Daily Required Hours (8)" value={form.dailyRequiredHours} onChange={(e) => setForm({ ...form, dailyRequiredHours: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />

          <input type="number" placeholder="Grace In Minutes (15)" value={form.graceInMinutes} onChange={(e) => setForm({ ...form, graceInMinutes: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <select value={form.missingCheckInHandling} onChange={(e) => setForm({ ...form, missingCheckInHandling: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {MISSING_HANDLING.map((h) => (
              <option key={h} value={h}>Missing In: {h}</option>
            ))}
          </select>
          <select value={form.missingCheckOutHandling} onChange={(e) => setForm({ ...form, missingCheckOutHandling: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {MISSING_HANDLING.map((h) => (
              <option key={h} value={h}>Missing Out: {h}</option>
            ))}
          </select>
          <input type="number" placeholder="Duplicate Punch Window Sec (120)" value={form.duplicateIntervalSeconds} onChange={(e) => setForm({ ...form, duplicateIntervalSeconds: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />

          <select value={form.breakMode} onChange={(e) => setForm({ ...form, breakMode: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            {["NONE", "AUTO_DEDUCT", "FIXED_WINDOW", "FLEXIBLE", "PUNCH_BASED"].map((b) => (
              <option key={b} value={b}>Break: {b}</option>
            ))}
          </select>
          <input type="number" placeholder="Break Minutes" value={form.breakMinutes} onChange={(e) => setForm({ ...form, breakMinutes: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="number" placeholder="Min Overtime Minutes (15)" value={form.minOvertimeMinutes} onChange={(e) => setForm({ ...form, minOvertimeMinutes: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <ActionButton type="submit">حفظ وتفعيل السياسة / Save Policy Version</ActionButton>
        </form>
      </DataCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`السياسات المسجلة / Registered Policies (${policies.length})`}>
          <div className="space-y-2 text-xs">
            {policies.map((p) => (
              <div key={String(p.id)} className="p-2.5 border border-slate-200 rounded-lg flex justify-between items-center">
                <div>
                  <div className="font-semibold">{String(p.code)} — {String(p.nameAr ?? p.name)}</div>
                  <div className="text-slate-500">Type: {String(p.attendanceType)} · Current Version: v{String(p.currentVersion)}</div>
                </div>
                <StatusBadge value={String(p.status)} />
              </div>
            ))}
          </div>
        </DataCard>

        <DataCard title="تعيين السياسات وفق سلم الأولويات السباعي / 7-Level Policy Assignment">
          <form onSubmit={handleAssign} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs mb-3">
            <select required value={assignForm.policyId} onChange={(e) => setAssignForm({ ...assignForm, policyId: e.target.value })} className="px-2 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="">— Policy —</option>
              {policies.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>{String(p.code)}</option>
              ))}
            </select>
            <select value={assignForm.scopeType} onChange={(e) => setAssignForm({ ...assignForm, scopeType: e.target.value })} className="px-2 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="DEPARTMENT">DEPARTMENT (Level 4)</option>
              <option value="ORGANIZATION">ORGANIZATION (Level 6)</option>
            </select>
            {assignForm.scopeType === "DEPARTMENT" ? (
              <select required value={assignForm.scopeId} onChange={(e) => setAssignForm({ ...assignForm, scopeId: e.target.value })} className="px-2 py-1.5 border border-slate-300 rounded-md bg-white">
                <option value="">— Department —</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} — {d.nameAr}</option>
                ))}
              </select>
            ) : (
              <div className="px-2 py-1.5 text-slate-500">Org-wide default</div>
            )}
            <div className="sm:col-span-3 flex justify-end">
              <ActionButton type="submit">تعيين / Assign Policy</ActionButton>
            </div>
          </form>

          <div className="space-y-1.5 text-xs">
            {assignments.map((a) => {
              const pol = a.policy as { code?: string; name?: string } | undefined;
              return (
                <div key={String(a.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                  <span><strong>{pol?.code}</strong> → {String(a.scopeType)}</span>
                  <span className="font-mono text-slate-500">{String(a.effectiveFrom).slice(0, 10)}</span>
                </div>
              );
            })}
          </div>
        </DataCard>
      </div>
    </div>
  );
}
