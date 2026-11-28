"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton } from "@/components/ui/enterprise";

export default function DeviceGroupsPage() {
  const [orgId, setOrgId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/organizations").then((r) => r.json()).then((res) => {
      if (res.ok) setOrgId(res.data.id);
    });
  }, []);

  async function saveGroup(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/devices", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, code, name }),
    }).then((r) => r.json());
    if (res.ok) {
      setCode("");
      setName("");
      setMsg("تم حفظ مجموعة الأجهزة / Device group saved");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="مجموعات الأجهزة / Biometric Device Groups" subtitle="Group entry/exit readers by gate, building, or clinical wing" />
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{msg}</div>}
      <DataCard title="إنشاء مجموعة أجهزة / Create Device Group">
        <form onSubmit={saveGroup} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <input required placeholder="Group Code (e.g. MAIN-GATES)" value={code} onChange={(e) => setCode(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="Group Name" value={name} onChange={(e) => setName(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <ActionButton type="submit">حفظ / Save</ActionButton>
        </form>
      </DataCard>
    </div>
  );
}
