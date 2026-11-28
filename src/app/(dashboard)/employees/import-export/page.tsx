"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton } from "@/components/ui/enterprise";

export default function EmployeeImportExportPage() {
  const [orgId, setOrgId] = useState("");
  const [csvContent, setCsvContent] = useState(
    "employee_code,full_name,full_name_ar\nEMP-3001,Khaled Mansour,خالد منصور",
  );
  const [result, setResult] = useState<{
    created: number;
    updated: number;
    errors: string[];
  } | null>(null);

  useEffect(() => {
    fetch("/api/v1/organizations")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setOrgId(res.data.id);
      });
  }, []);

  async function handleImport(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/employees/import-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: orgId, csvContent }),
    }).then((r) => r.json());
    if (res.ok) setResult(res.data);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="استيراد وتصدير الموظفين / Employee Import & Export"
        subtitle="Export synchronized employee records or bulk-import standalone staff while protecting Hospital HR-owned records"
        actions={
          <a
            href="/api/v1/employees/import-export"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800"
          >
            تنزيل ملف CSV للموظفين / Export Employees CSV
          </a>
        }
      />

      <DataCard title="استيراد موظفين عبر CSV / Bulk CSV Employee Import">
        <form onSubmit={handleImport} className="space-y-3 text-xs">
          <textarea
            rows={6}
            value={csvContent}
            onChange={(e) => setCsvContent(e.target.value)}
            className="w-full p-2.5 font-mono border border-slate-300 rounded-lg"
          />
          <ActionButton type="submit">تنفيذ الاستيراد / Import CSV</ActionButton>
        </form>

        {result && (
          <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div>Created: <strong>{result.created}</strong> · Updated: <strong>{result.updated}</strong></div>
            {result.errors.map((err, idx) => (
              <div key={idx} className="text-rose-700">{err}</div>
            ))}
          </div>
        )}
      </DataCard>
    </div>
  );
}
