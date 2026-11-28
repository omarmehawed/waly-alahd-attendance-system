"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function ShiftTemplatesPage() {
  const [orgId, setOrgId] = useState("");
  const [templates, setTemplates] = useState<Array<Record<string, unknown>>>([]);
  const [form, setForm] = useState({
    code: "",
    name: "",
    nameAr: "",
    color: "#059669",
    startTime: "08:00",
    endTime: "16:00",
    hours: 8,
    crossesMidnight: false,
    graceMinutes: 15,
  });
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const [o, s] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/shifts").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (s.ok) setTemplates(s.data.templates);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SAVE_TEMPLATE",
        data: {
          organizationId: orgId,
          code: form.code,
          name: form.name,
          nameAr: form.nameAr || null,
          color: form.color,
          startTime: form.startTime,
          endTime: form.endTime,
          durationSeconds: form.hours * 3600,
          crossesMidnight: form.crossesMidnight,
          graceInSec: form.graceMinutes * 60,
          maxDurationSec: Math.max(57_600, (form.hours + 4) * 3600),
        },
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setMsg("تم حفظ قالب الوردية / Shift template saved");
      setForm({ ...form, code: "", name: "", nameAr: "" });
      await loadAll();
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="قوالب الورديات (صباحي، مسائي، ليلي، 12 و24 ساعة) / Shift Templates"
        subtitle="Versioned clinical & administrative shift definitions with check-in/out windows, grace periods, and cross-midnight rules"
      />
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">{msg}</div>}

      <DataCard title="إنشاء قالب وردية / Create Shift Template">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input required placeholder="Code (e.g. ICU-24H)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="English Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input placeholder="الاسم بالعربية" value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className="h-9 w-full border border-slate-300 rounded-md" />
          <input required placeholder="Start HH:mm" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="End HH:mm" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="number" placeholder="Duration Hours" value={form.hours} onChange={(e) => setForm({ ...form, hours: Number(e.target.value) })} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={form.crossesMidnight} onChange={(e) => setForm({ ...form, crossesMidnight: e.target.checked })} />
            <span>عابرة لمنتصف الليل / Crosses Midnight</span>
          </label>
          <div className="sm:col-span-4 flex justify-end">
            <ActionButton type="submit">حفظ القالب / Save Shift Template</ActionButton>
          </div>
        </form>
      </DataCard>

      <DataCard title={`القوالب المسجلة / Shift Templates (${templates.length})`}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {templates.map((t) => {
            const ver = ((t.versions as Array<Record<string, unknown>>) ?? [])[0];
            return (
              <div key={String(t.id)} className="p-3 border border-slate-200 rounded-lg space-y-1">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 font-bold">
                    <span className="w-3 h-3 rounded-full inline-block" style={{ backgroundColor: String(t.color) }} />
                    {String(t.code)} — {String(t.nameAr ?? t.name)}
                  </span>
                  <StatusBadge value={String(t.status)} />
                </div>
                {ver && (
                  <div className="text-slate-600 font-mono">
                    {String(ver.startTime)} → {String(ver.endTime)} ({Math.round(Number(ver.durationSeconds) / 3600)}h)
                    {ver.crossesMidnight ? " · Cross-Midnight" : ""}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </DataCard>
    </div>
  );
}
