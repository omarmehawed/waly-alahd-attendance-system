"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface DeptRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  branchId: string | null;
  parentId: string | null;
  hrOwned: boolean;
  status: string;
}

export default function DepartmentsPage() {
  const [orgId, setOrgId] = useState("");
  const [branches, setBranches] = useState<Array<{ id: string; code: string; nameAr: string }>>([]);
  const [depts, setDepts] = useState<DeptRow[]>([]);
  const [form, setForm] = useState({
    code: "",
    nameAr: "",
    nameEn: "",
    kind: "DEPARTMENT",
    branchId: "",
    parentId: "",
  });
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    const [o, b, d] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/branches").then((r) => r.json()),
      fetch("/api/v1/departments").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (b.ok) setBranches(b.data);
    if (d.ok) setDepts(d.data.rows);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/departments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId,
        code: form.code,
        nameAr: form.nameAr,
        nameEn: form.nameEn,
        kind: form.kind,
        branchId: form.branchId || null,
        parentId: form.parentId || null,
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setError(res.error?.message ?? "Failed to create department");
      return;
    }
    setForm({ code: "", nameAr: "", nameEn: "", kind: "DEPARTMENT", branchId: "", parentId: "" });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="الأقسام والوحدات الفرعية / Departments & Sub-Departments"
        subtitle="Manage hospital clinical and administrative departments with hierarchical parent links"
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      <DataCard title="إضافة قسم أو وحدة فرعية / Add Department or Sub-Department">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs">
          <input
            required
            placeholder="Code (e.g. ICU)"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
          <input
            required
            placeholder="الاسم بالعربية"
            value={form.nameAr}
            onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
          <input
            required
            placeholder="English Name"
            value={form.nameEn}
            onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
          <select
            value={form.kind}
            onChange={(e) => setForm({ ...form, kind: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            <option value="DEPARTMENT">DEPARTMENT</option>
            <option value="SUB_DEPARTMENT">SUB_DEPARTMENT</option>
            <option value="UNIT">UNIT</option>
          </select>
          <select
            value={form.branchId}
            onChange={(e) => setForm({ ...form, branchId: e.target.value })}
            className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            <option value="">— الفرع / Branch —</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.nameAr}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select
              value={form.parentId}
              onChange={(e) => setForm({ ...form, parentId: e.target.value })}
              className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
            >
              <option value="">— القسم الأب / Parent —</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code}
                </option>
              ))}
            </select>
            <ActionButton type="submit">إضافة</ActionButton>
          </div>
        </form>
      </DataCard>

      <DataCard title={`الأقسام (${depts.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Code</th>
                <th className="py-2 px-3 text-start">الاسم / Name</th>
                <th className="py-2 px-3 text-start">Kind</th>
                <th className="py-2 px-3 text-start">Authority</th>
                <th className="py-2 px-3 text-start">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {depts.map((d) => (
                <tr key={d.id}>
                  <td className="py-2 px-3 font-mono font-semibold">{d.code}</td>
                  <td className="py-2 px-3">
                    <span className="font-medium">{d.nameAr}</span> · {d.nameEn}
                  </td>
                  <td className="py-2 px-3">{d.kind}</td>
                  <td className="py-2 px-3">
                    <StatusBadge value={d.hrOwned ? "HOSPITAL_HR" : "LOCAL"} />
                  </td>
                  <td className="py-2 px-3">
                    <StatusBadge value={d.status} />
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
