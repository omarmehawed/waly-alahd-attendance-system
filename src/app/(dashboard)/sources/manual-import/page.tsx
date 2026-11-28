"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function ManualFileImportWizardPage() {
  const [orgId, setOrgId] = useState("");
  const [devices, setDevices] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; format: string }>>([]);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);

  const [fileName, setFileName] = useState("attlog-sample.dat");
  const [rawText, setRawText] = useState(
    "1001\t2026-11-16 08:02:00\t0\t1\n1001\t2026-11-16 16:04:00\t1\t1",
  );
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [timezone, setTimezone] = useState("Africa/Cairo");
  const [defaultDeviceId, setDefaultDeviceId] = useState("");
  const [coverageFrom, setCoverageFrom] = useState("2026-11-16");
  const [coverageTo, setCoverageTo] = useState("2026-11-16");

  const [previewOut, setPreviewOut] = useState<Record<string, unknown> | null>(null);
  const [commitMsg, setCommitMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    const [o, d, im] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/devices").then((r) => r.json()),
      fetch("/api/v1/imports").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (d.ok) {
      setDevices(d.data.rows ?? []);
      if (!defaultDeviceId && d.data.rows?.[0]) {
        setDefaultDeviceId(d.data.rows[0].id);
      }
    }
    if (im.ok) {
      setTemplates(im.data.templates ?? []);
      setBatches(im.data.batches ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const b64 = result.includes(",") ? result.split(",")[1]! : result;
      setFileBase64(b64);
    };
    reader.readAsDataURL(file);
  }

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setCommitMsg(null);
    const b64 = fileBase64 ?? btoa(unescape(encodeURIComponent(rawText)));

    const res = await fetch("/api/v1/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "PREVIEW",
        data: {
          organizationId: orgId,
          fileName,
          contentBase64: b64,
          templateId: templateId || null,
          timezone,
          defaultDeviceId: defaultDeviceId || null,
          coverageFromIso: `${coverageFrom}T00:00:00.000Z`,
          coverageToIso: `${coverageTo}T23:59:59.000Z`,
          coverageDeviceIds: defaultDeviceId ? [defaultDeviceId] : [],
        },
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setErr(res.error?.message ?? "Preview failed");
      return;
    }
    setPreviewOut(res.data);
    await loadAll();
  }

  async function confirmImport(batchId: string) {
    setErr(null);
    const res = await fetch("/api/v1/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "CONFIRM", batchId }),
    }).then((r) => r.json());
    if (!res.ok) {
      setErr(res.error?.message ?? "Commit rejected (verify MANUAL_FILE_IMPORT is active)");
      return;
    }
    setCommitMsg(
      `Import batch committed: ${res.data.insertedEvents} new raw biometric event(s) persisted and processed.`,
    );
    setPreviewOut(null);
    await loadAll();
  }

  async function reverseBatch(batchId: string) {
    await fetch("/api/v1/imports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "REVERSE",
        batchId,
        reason: "Administrator reversed import batch effects from UI",
      }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="معالج الاستيراد اليدوي للملفات (14 خطوة) / 14-Step Manual File Import Wizard"
        subtitle="Supports DAT, LOG, TXT, CSV, XLSX & ZKBio exports with SHA-256 deduplication, explicit device choice, declared coverage & batch reversal"
      />

      {commitMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {commitMsg}
        </div>
      )}
      {err && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {err}
        </div>
      )}

      <DataCard title="1–9. رفع الملف، اختيار القالب، الجهاز الافتراضي، ونطاق التغطية المعلن / Upload, Map & Preview">
        <form onSubmit={runPreview} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Upload File (.dat, .log, .txt, .csv, .xlsx)</span>
              <input type="file" onChange={onFilePicked} className="w-full text-xs" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Import Template</span>
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
                <option value="">Auto-detect columns</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.format})</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Explicit Default Device (never inferred silently)</span>
              <select value={defaultDeviceId} onChange={(e) => setDefaultDeviceId(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
                <option value="">— Require device serial column —</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} — {d.name}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">File Name</span>
              <input value={fileName} onChange={(e) => setFileName(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Source Timezone</span>
              <input value={timezone} onChange={(e) => setTimezone(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Declared Coverage From (§08)</span>
              <input type="date" value={coverageFrom} onChange={(e) => setCoverageFrom(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Declared Coverage To (§08)</span>
              <input type="date" value={coverageTo} onChange={(e) => setCoverageTo(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md" />
            </label>
          </div>

          {!fileBase64 && (
            <div>
              <span className="font-medium text-slate-700 block mb-1">Or Paste Raw DAT/CSV Content</span>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="w-full p-2 font-mono border border-slate-300 rounded-md"
              />
            </div>
          )}

          <ActionButton type="submit">
            معاينة وفحص التكرارات / Validate & Preview Import
          </ActionButton>
        </form>
      </DataCard>

      {previewOut && (
        <DataCard
          title={`10–11. نتائج المعاينة قبل الاعتماد / Preview Report (Batch ${String(previewOut.batchId).slice(0, 8)}…)`}
          actions={
            <ActionButton
              onClick={() => void confirmImport(String(previewOut.batchId))}
            >
              تأكيد وتنفيذ الاستيراد / Confirm & Commit Import
            </ActionButton>
          }
        >
          <pre className="p-3 bg-slate-900 text-emerald-300 rounded-lg text-xs overflow-x-auto">
            {JSON.stringify(previewOut.stats, null, 2)}
          </pre>
        </DataCard>
      )}

      <DataCard title={`12–14. سجل دفعات الاستيراد وعكس المعالجة / Import Batches & Reversal (${batches.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">File</th>
              <th className="py-2 px-3 text-start">SHA-256</th>
              <th className="py-2 px-3 text-start">Rows (Valid/Dup/Invalid)</th>
              <th className="py-2 px-3 text-start">Inserted</th>
              <th className="py-2 px-3 text-start">Stage</th>
              <th className="py-2 px-3 text-start">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {batches.map((b) => (
              <tr key={String(b.id)}>
                <td className="py-2 px-3 font-medium">{String(b.fileName)}</td>
                <td className="py-2 px-3 font-mono">{String(b.fileHash).slice(0, 12)}…</td>
                <td className="py-2 px-3 font-mono">
                  {String(b.totalRows)} ({String(b.validRows)}/{String(b.duplicateRows)}/{String(b.invalidRows)})
                </td>
                <td className="py-2 px-3 font-mono">{String(b.insertedEvents)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(b.stage)} /></td>
                <td className="py-2 px-3">
                  {b.stage === "COMPLETED" && (
                    <ActionButton
                      variant="danger"
                      onClick={() => void reverseBatch(String(b.id))}
                    >
                      Reverse Effects
                    </ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
