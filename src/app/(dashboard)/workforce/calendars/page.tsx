"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function WorkingCalendarsPage() {
  const [orgId, setOrgId] = useState("");
  const [calendars, setCalendars] = useState<Array<Record<string, unknown>>>([]);
  const [holidays, setHolidays] = useState<Array<Record<string, unknown>>>([]);
  const [hName, setHName] = useState("");
  const [hNameAr, setHNameAr] = useState("");
  const [hFrom, setHFrom] = useState("2026-12-01");
  const [hTo, setHTo] = useState("2026-12-01");

  async function loadAll() {
    const [o, c] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/calendars").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (c.ok) {
      setCalendars(c.data.calendars);
      setHolidays(c.data.holidays);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function addHoliday(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/v1/calendars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CREATE_HOLIDAY",
        data: {
          organizationId: orgId,
          name: hName,
          nameAr: hNameAr || null,
          dateFrom: hFrom,
          dateTo: hTo,
          isPaid: true,
        },
      }),
    });
    setHName("");
    setHNameAr("");
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="التقاويم الرسمية والعطلات / Working Calendars & Official Holidays"
        subtitle="Authoritative hospital working calendars and paid/unpaid official holidays"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`التقاويم / Working Calendars (${calendars.length})`}>
          <ul className="space-y-2 text-xs">
            {calendars.map((c) => (
              <li key={String(c.id)} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                <span><strong>{String(c.code)}</strong> — {String(c.name)}</span>
                <StatusBadge value={String(c.status)} />
              </li>
            ))}
          </ul>
        </DataCard>

        <DataCard title={`العطلات الرسمية / Holidays (${holidays.length})`}>
          <form onSubmit={addHoliday} className="grid grid-cols-2 gap-2 text-xs mb-3">
            <input required placeholder="English Name" value={hName} onChange={(e) => setHName(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input placeholder="الاسم بالعربية" value={hNameAr} onChange={(e) => setHNameAr(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input type="date" value={hFrom} onChange={(e) => setHFrom(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <input type="date" value={hTo} onChange={(e) => setHTo(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-md" />
            <div className="col-span-2 flex justify-end"><ActionButton type="submit">+ Add Holiday</ActionButton></div>
          </form>
          <ul className="space-y-1.5 text-xs">
            {holidays.map((h) => (
              <li key={String(h.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                <span>{String(h.nameAr ?? h.name)}</span>
                <span className="font-mono">{String(h.dateFrom).slice(0, 10)} → {String(h.dateTo).slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </DataCard>
      </div>
    </div>
  );
}
