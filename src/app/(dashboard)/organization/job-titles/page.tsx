"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton } from "@/components/ui/enterprise";

export default function JobTitlesPage() {
  const [orgId, setOrgId] = useState("");
  const [code, setCode] = useState("");
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/organizations")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setOrgId(res.data.id);
      });
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/departments", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "JOB_TITLE",
        organizationId: orgId,
        code,
        nameAr,
        nameEn,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setCode("");
      setNameAr("");
      setNameEn("");
      setMsg("تم حفظ المسمى الوظيفي / Job title saved");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="المسميات الوظيفية / Job Titles"
        subtitle="Manage hospital clinical, nursing, technical, and administrative job titles"
      />
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}
      <DataCard title="إضافة مسمى وظيفي / Add Job Title">
        <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input required placeholder="Code (e.g. CONSULTANT)" value={code} onChange={(e) => setCode(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="الاسم بالعربية" value={nameAr} onChange={(e) => setNameAr(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input required placeholder="English Name" value={nameEn} onChange={(e) => setNameEn(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <ActionButton type="submit">إضافة / Add</ActionButton>
        </form>
      </DataCard>
    </div>
  );
}
