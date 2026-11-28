"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

const DEVICE_MODES = [
  "CHECK_IN_ONLY",
  "CHECK_OUT_ONLY",
  "CHECK_IN_AND_OUT",
  "AUTO_DIRECTION",
  "RESPECT_DEVICE_STATUS",
  "FIRST_IN_LAST_OUT",
  "BREAK_START_ONLY",
  "BREAK_END_ONLY",
  "TEMPORARY_EXIT",
  "TEMPORARY_RETURN",
  "DEPARTMENT_ENTRY",
  "DEPARTMENT_EXIT",
  "INTERNAL_MOVEMENT",
  "MONITORING_ONLY",
  "IGNORE_FOR_ATTENDANCE",
  "CUSTOM_MAPPING",
] as const;

interface DevRow {
  id: string;
  code: string;
  name: string;
  serialNumber: string | null;
  mode: string;
  connectionState: string;
  isActive: boolean;
  acquisitionPaused: boolean;
  status: string;
  currentConfigVersion: number;
  branch?: { id: string; code: string; nameAr: string } | null;
}

export default function AllDevicesPage() {
  const [orgId, setOrgId] = useState("");
  const [sourceMode, setSourceMode] = useState("DISABLED");
  const [devices, setDevices] = useState<DevRow[]>([]);
  const [branches, setBranches] = useState<Array<{ id: string; code: string; nameAr: string }>>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    id: "",
    code: "",
    name: "",
    serialNumber: "",
    branchId: "",
    mode: "CHECK_IN_AND_OUT",
    ipAddress: "",
    port: "4370",
  });
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    const [o, b, d] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/branches").then((r) => r.json()),
      fetch("/api/v1/devices").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (b.ok) setBranches(b.data);
    if (d.ok) {
      setDevices(d.data.rows);
      setSourceMode(d.data.activeSourceMode);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(form.id ? { id: form.id } : {}),
        organizationId: orgId,
        branchId: form.branchId || null,
        code: form.code,
        name: form.name,
        serialNumber: form.serialNumber || null,
        mode: form.mode,
        ipAddress: form.ipAddress || null,
        port: form.port ? Number(form.port) : null,
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setError(res.error?.message ?? "Save failed");
      return;
    }
    setShowForm(false);
    setForm({ id: "", code: "", name: "", serialNumber: "", branchId: "", mode: "CHECK_IN_AND_OUT", ipAddress: "", port: "4370" });
    await loadAll();
  }

  async function duplicateDevice(dev: DevRow) {
    const nextCode = `${dev.code}-COPY`;
    await fetch("/api/v1/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        duplicateFromId: dev.id,
        code: nextCode,
        name: `${dev.name} (Copy)`,
      }),
    });
    await loadAll();
  }

  async function deviceLifecycle(
    id: string,
    action: "ACTIVATE" | "DEACTIVATE" | "PAUSE_ACQUISITION" | "RESUME_ACQUISITION" | "ARCHIVE",
  ) {
    await fetch(`/api/v1/devices/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إدارة أجهزة البصمة / All Biometric Devices"
        subtitle={`Unlimited configurable devices across branches · Active Source Mode: ${sourceMode}`}
        actions={
          <ActionButton onClick={() => setShowForm((v) => !v)}>
            + إضافة جهاز بصمة / Add Device
          </ActionButton>
        }
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {showForm && (
        <DataCard title={form.id ? "تعديل الجهاز / Edit Device" : "تسجيل جهاز بصمة جديد / Register Device"}>
          <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input required placeholder="Code (e.g. GATE-01)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="Device Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input placeholder="Serial Number (for ADMS/ZKBio)" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <select value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="">— Branch —</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.code} — {b.nameAr}</option>
              ))}
            </select>
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              {DEVICE_MODES.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <input placeholder="IP Address (optional)" value={form.ipAddress} onChange={(e) => setForm({ ...form, ipAddress: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input placeholder="Port (4370)" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <div className="flex justify-end gap-2">
              <ActionButton variant="secondary" onClick={() => setShowForm(false)}>Cancel</ActionButton>
              <ActionButton type="submit">Save Device</ActionButton>
            </div>
          </form>
        </DataCard>
      )}

      <DataCard title={`الأجهزة (${devices.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 text-start">Code & Name</th>
                <th className="py-2.5 px-3 text-start">Serial</th>
                <th className="py-2.5 px-3 text-start">Branch</th>
                <th className="py-2.5 px-3 text-start">Operation Mode</th>
                <th className="py-2.5 px-3 text-start">Connection</th>
                <th className="py-2.5 px-3 text-start">Config Ver</th>
                <th className="py-2.5 px-3 text-start">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {devices.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3">
                    <div className="font-mono font-bold">{d.code}</div>
                    <div className="text-slate-600">{d.name}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono">{d.serialNumber ?? "Logical Only"}</td>
                  <td className="py-2.5 px-3">{d.branch ? d.branch.code : "—"}</td>
                  <td className="py-2.5 px-3"><StatusBadge value={d.mode} /></td>
                  <td className="py-2.5 px-3 space-x-1">
                    <StatusBadge value={d.connectionState} />
                    {d.acquisitionPaused && <StatusBadge value="PAUSED" />}
                  </td>
                  <td className="py-2.5 px-3 font-mono">v{d.currentConfigVersion}</td>
                  <td className="py-2.5 px-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Link
                        href={`/biometric/devices/${d.id}`}
                        className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold"
                      >
                        13 Tabs →
                      </Link>
                      <ActionButton
                        variant="secondary"
                        onClick={() => {
                          setForm({
                            id: d.id,
                            code: d.code,
                            name: d.name,
                            serialNumber: d.serialNumber ?? "",
                            branchId: d.branch?.id ?? "",
                            mode: d.mode,
                            ipAddress: "",
                            port: "4370",
                          });
                          setShowForm(true);
                        }}
                      >
                        Edit
                      </ActionButton>
                      <ActionButton variant="secondary" onClick={() => void duplicateDevice(d)}>
                        Duplicate
                      </ActionButton>
                      {d.acquisitionPaused ? (
                        <ActionButton variant="secondary" onClick={() => void deviceLifecycle(d.id, "RESUME_ACQUISITION")}>
                          Resume Acq
                        </ActionButton>
                      ) : (
                        <ActionButton variant="secondary" onClick={() => void deviceLifecycle(d.id, "PAUSE_ACQUISITION")}>
                          Pause Acq
                        </ActionButton>
                      )}
                      {d.isActive ? (
                        <ActionButton variant="secondary" onClick={() => void deviceLifecycle(d.id, "DEACTIVATE")}>
                          Deactivate
                        </ActionButton>
                      ) : (
                        <ActionButton variant="secondary" onClick={() => void deviceLifecycle(d.id, "ACTIVATE")}>
                          Activate
                        </ActionButton>
                      )}
                      {d.status !== "ARCHIVED" && (
                        <ActionButton variant="ghost" onClick={() => void deviceLifecycle(d.id, "ARCHIVE")}>
                          Archive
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
    </div>
  );
}
