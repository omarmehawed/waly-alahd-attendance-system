"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton } from "@/components/ui/enterprise";

export default function TeamsAndGroupsPage() {
  const [orgId, setOrgId] = useState("");
  const [teamCode, setTeamCode] = useState("");
  const [teamAr, setTeamAr] = useState("");
  const [teamEn, setTeamEn] = useState("");
  const [grpCode, setGrpCode] = useState("");
  const [grpAr, setGrpAr] = useState("");
  const [grpEn, setGrpEn] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/organizations")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setOrgId(res.data.id);
      });
  }, []);

  async function createTeam(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/departments", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "TEAM",
        organizationId: orgId,
        code: teamCode,
        nameAr: teamAr,
        nameEn: teamEn,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setTeamCode("");
      setTeamAr("");
      setTeamEn("");
      setMsg("تم إنشاء الفريق بنجاح / Team saved");
    }
  }

  async function createGroup(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/departments", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "EMPLOYEE_GROUP",
        organizationId: orgId,
        code: grpCode,
        nameAr: grpAr,
        nameEn: grpEn,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setGrpCode("");
      setGrpAr("");
      setGrpEn("");
      setMsg("تم إنشاء مجموعة الموظفين بنجاح / Employee group saved");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="الفرق ومجموعات الموظفين / Teams & Employee Groups"
        subtitle="Group clinical teams and cross-departmental staff cohorts for policy and device rule scoping"
      />
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="إضافة فريق عمل / Create Team">
          <form onSubmit={createTeam} className="space-y-3 text-xs">
            <input required placeholder="Code (e.g. ICU-TEAM-A)" value={teamCode} onChange={(e) => setTeamCode(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="الاسم بالعربية" value={teamAr} onChange={(e) => setTeamAr(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="English Name" value={teamEn} onChange={(e) => setTeamEn(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <ActionButton type="submit">حفظ الفريق / Save Team</ActionButton>
          </form>
        </DataCard>
        <DataCard title="إضافة مجموعة موظفين / Create Employee Group">
          <form onSubmit={createGroup} className="space-y-3 text-xs">
            <input required placeholder="Code (e.g. RESIDENT-DOCS)" value={grpCode} onChange={(e) => setGrpCode(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="الاسم بالعربية" value={grpAr} onChange={(e) => setGrpAr(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="English Name" value={grpEn} onChange={(e) => setGrpEn(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <ActionButton type="submit">حفظ المجموعة / Save Group</ActionButton>
          </form>
        </DataCard>
      </div>
    </div>
  );
}
