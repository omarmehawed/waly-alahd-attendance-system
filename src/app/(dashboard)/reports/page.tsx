"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface ReportDef {
  key: string;
  family: string;
  titleEn: string;
  titleAr: string;
}

const EXPORT_FORMATS = ["PDF", "XLSX", "CSV", "JSON", "DAT", "HTML"] as const;

export default function ReportCenterPage() {
  const [catalog, setCatalog] = useState<ReportDef[]>([]);
  const [fieldCatalog, setFieldCatalog] = useState<string[]>([]);
  const [executions, setExecutions] = useState<Array<Record<string, unknown>>>([]);
  const [selectedReport, setSelectedReport] = useState("daily_attendance");
  const [dateFrom, setDateFrom] = useState("2026-11-01");
  const [dateTo, setDateTo] = useState("2026-11-30");
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [preview, setPreview] = useState<{
    titleAr: string;
    titleEn: string;
    dataState: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadMeta() {
    const res = await fetch("/api/v1/reports").then((r) => r.json());
    if (res.ok) {
      setCatalog(res.data.catalog);
      setFieldCatalog(res.data.fieldCatalog);
      setExecutions(res.data.executions);
    }
  }

  useEffect(() => {
    void loadMeta();
  }, []);

  async function runPreview() {
    setError(null);
    const res = await fetch("/api/v1/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "PREVIEW_DATA",
        params: {
          reportKey: selectedReport,
          format: "JSON",
          dateFrom,
          dateTo,
          ...(selectedFields.length > 0 ? { selectedFields } : {}),
        },
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setError(res.error?.message ?? "Report preview failed");
      return;
    }
    setPreview(res.data);
  }

  async function downloadFormat(format: (typeof EXPORT_FORMATS)[number]) {
    setError(null);
    const res = await fetch("/api/v1/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "EXPORT",
        params: {
          reportKey: selectedReport,
          format,
          dateFrom,
          dateTo,
          ...(selectedFields.length > 0 ? { selectedFields } : {}),
        },
      }),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      setError(errJson?.error?.message ?? `Export ${format} failed`);
      return;
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedReport}-${dateFrom}.${format.toLowerCase()}`;
    a.click();
    URL.revokeObjectURL(url);
    await loadMeta();
  }

  function toggleField(f: string) {
    setSelectedFields((prev) =>
      prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f],
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مركز التقارير والتحليلات الشامل / Complete Enterprise Report Center"
        subtitle="All §26 Report Families + All 12 Mandatory Governance & Resource Reports (§15) · Exports: PDF (On-Demand Chromium), XLSX, CSV, JSON, DAT, Printable HTML"
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      <DataCard title="اختيار التقرير والنطاق الزمني والتصدير / Select Report, Parameters & Export Format">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs mb-3">
          <select
            value={selectedReport}
            onChange={(e) => setSelectedReport(e.target.value)}
            className="sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
          >
            {catalog.map((r) => (
              <option key={r.key} value={r.key}>
                [{r.family}] {r.titleAr} / {r.titleEn}
              </option>
            ))}
          </select>
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
        </div>

        <div className="mb-3">
          <div className="text-xs font-medium text-slate-700 mb-1.5">
            كتالوج الأعمدة المصرح بها (بدون SQL عشوائي) / Authorized Field Catalog (Optional Custom Columns):
          </div>
          <div className="flex flex-wrap gap-1.5">
            {fieldCatalog.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => toggleField(f)}
                className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
                  selectedFields.includes(f)
                    ? "bg-emerald-700 text-white border-emerald-700"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <ActionButton onClick={() => void runPreview()}>
            معاينة التقرير / Preview Report
          </ActionButton>
          {EXPORT_FORMATS.map((fmt) => (
            <ActionButton
              key={fmt}
              variant="secondary"
              onClick={() => void downloadFormat(fmt)}
            >
              Export {fmt}
            </ActionButton>
          ))}
        </div>
      </DataCard>

      {preview && (
        <DataCard
          title={`${preview.titleAr} — ${preview.titleEn} (${preview.rows.length} rows)`}
          actions={<StatusBadge value={preview.dataState} prefix="Data State" />}
        >
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                <tr>
                  {preview.columns.map((c) => (
                    <th key={c} className="py-2 px-2.5 text-start font-mono">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.slice(0, 150).map((row, i) => (
                  <tr key={i}>
                    {preview.columns.map((c) => (
                      <td key={c} className="py-1.5 px-2.5">
                        {String(row[c] ?? "")}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      )}

      <DataCard title={`سجل تنفيذ وتصدير التقارير / Report Execution History (${executions.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Time</th>
              <th className="py-2 px-3 text-start">Report Key</th>
              <th className="py-2 px-3 text-start">Format</th>
              <th className="py-2 px-3 text-start">Rows</th>
              <th className="py-2 px-3 text-start">Data Classification</th>
              <th className="py-2 px-3 text-start">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {executions.map((ex) => (
              <tr key={String(ex.id)}>
                <td className="py-2 px-3 font-mono">{String(ex.createdAt).slice(0, 19)}</td>
                <td className="py-2 px-3 font-mono font-semibold">{String(ex.reportKey)}</td>
                <td className="py-2 px-3">{String(ex.format)}</td>
                <td className="py-2 px-3 font-mono">{String(ex.rowCount ?? 0)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(ex.dataState ?? "COMPLETE")} /></td>
                <td className="py-2 px-3 font-mono">{String(ex.durationMs ?? 0)}ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
