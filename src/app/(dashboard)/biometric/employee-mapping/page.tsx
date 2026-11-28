"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface MappingRow {
  id: string;
  scopeType: string;
  scopeKey: string;
  pin: string;
  validFrom: string;
  validTo: string | null;
  employee: { id: string; employeeCode: string; fullName: string; fullNameAr: string | null };
}

export default function EmployeeMappingPage() {
  const [orgId, setOrgId] = useState("");
  const [mappings, setMappings] = useState<MappingRow[]>([]);
  const [devices, setDevices] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [empSearch, setEmpSearch] = useState("");
  const [empOptions, setEmpOptions] = useState<Array<{ id: string; employeeCode: string; fullName: string }>>([]);
  const [form, setForm] = useState({
    employeeId: "",
    scopeType: "DEVICE" as "DEVICE" | "SOURCE_NAMESPACE",
    deviceId: "",
    namespace: "ZKBIO_TIME",
    pin: "",
  });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadMappings() {
    const [o, m, d] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/mappings").then((r) => r.json()),
      fetch("/api/v1/devices").then((r) => r.json()).catch(() => ({ ok: false })),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (m.ok) setMappings(m.data.rows);
    if (d.ok) setDevices(d.data.rows ?? []);
  }

  useEffect(() => {
    void loadMappings();
  }, []);

  // §11 Async employee search — never loads entire employee table into a dropdown!
  useEffect(() => {
    const t = setTimeout(() => {
      fetch(`/api/v1/employees?limit=20&search=${encodeURIComponent(empSearch)}`)
        .then((r) => r.json())
        .then((res) => {
          if (res.ok) setEmpOptions(res.data.rows);
        });
    }, 250);
    return () => clearTimeout(t);
  }, [empSearch]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const res = await fetch("/api/v1/mappings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId,
        employeeId: form.employeeId,
        scopeType: form.scopeType,
        deviceId: form.scopeType === "DEVICE" ? form.deviceId : null,
        namespace: form.scopeType === "SOURCE_NAMESPACE" ? form.namespace : null,
        pin: form.pin,
        recoverQuarantinedEvents: true,
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setError(res.error?.message ?? "Failed to create mapping");
      return;
    }
    setFeedback(
      `Mapping saved. Automatically recovered ${res.data.recoveredCount ?? 0} previously unmapped raw event(s).`,
    );
    setForm({ ...form, pin: "" });
    await loadMappings();
  }

  async function closeMapping(mappingId: string) {
    await fetch("/api/v1/mappings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mappingId, reason: "Closed from UI" }),
    });
    await loadMappings();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="ربط بصمات الموظفين والأرقام التعريفية / Employee Biometric PIN Mapping"
        subtitle="Versioned PIN-to-employee mappings across devices, device groups, and source namespaces with GiST non-overlap protection"
      />

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      <DataCard title="إنشاء ربط جديد (مع استعادة الحركات المعلقة تلقائياً) / Create PIN Mapping">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs">
          <div className="space-y-1">
            <input
              placeholder="Search employee..."
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              className="w-full px-2.5 py-1 border border-slate-300 rounded-md"
            />
            <select
              required
              value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
            >
              <option value="">— Select Employee —</option>
              {empOptions.map((eo) => (
                <option key={eo.id} value={eo.id}>
                  {eo.employeeCode} — {eo.fullName}
                </option>
              ))}
            </select>
          </div>

          <select
            value={form.scopeType}
            onChange={(e) =>
              setForm({
                ...form,
                scopeType: e.target.value as "DEVICE" | "SOURCE_NAMESPACE",
              })
            }
            className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white self-end"
          >
            <option value="DEVICE">Specific Device</option>
            <option value="SOURCE_NAMESPACE">Source Namespace</option>
          </select>

          {form.scopeType === "DEVICE" ? (
            <select
              required
              value={form.deviceId}
              onChange={(e) => setForm({ ...form, deviceId: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white self-end"
            >
              <option value="">— Select Device —</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {d.name}
                </option>
              ))}
            </select>
          ) : (
            <select
              value={form.namespace}
              onChange={(e) => setForm({ ...form, namespace: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white self-end"
            >
              <option value="ZKBIO_TIME">ZKBIO_TIME</option>
              <option value="ADMS_PUSH">ADMS_PUSH</option>
              <option value="MANUAL_FILE_IMPORT">MANUAL_FILE_IMPORT</option>
            </select>
          )}

          <input
            required
            placeholder="Device PIN (e.g. 1001)"
            value={form.pin}
            onChange={(e) => setForm({ ...form, pin: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md self-end"
          />

          <ActionButton type="submit" className="self-end">
            حفظ الربط / Save Mapping
          </ActionButton>
        </form>
      </DataCard>

      <DataCard title={`الروابط المسجلة / Versioned PIN Mappings (${mappings.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Employee</th>
                <th className="py-2 px-3 text-start">Scope</th>
                <th className="py-2 px-3 text-start">PIN</th>
                <th className="py-2 px-3 text-start">Valid From</th>
                <th className="py-2 px-3 text-start">State</th>
                <th className="py-2 px-3 text-start">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mappings.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 px-3">
                    <strong>{m.employee.employeeCode}</strong> — {m.employee.fullNameAr ?? m.employee.fullName}
                  </td>
                  <td className="py-2 px-3 font-mono">{m.scopeKey}</td>
                  <td className="py-2 px-3 font-mono font-bold">{m.pin}</td>
                  <td className="py-2 px-3 font-mono">{m.validFrom.slice(0, 19)}</td>
                  <td className="py-2 px-3">
                    <StatusBadge value={m.validTo ? "INACTIVE" : "ACTIVE"} />
                  </td>
                  <td className="py-2 px-3">
                    {!m.validTo && (
                      <ActionButton
                        variant="secondary"
                        onClick={() => void closeMapping(m.id)}
                      >
                        إغلاق الفترة / Close Version
                      </ActionButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DataCard>
    </div>
  );
}
