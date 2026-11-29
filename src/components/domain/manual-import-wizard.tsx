"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Stepper,
  FormField,
  Input,
  Select,
  Textarea,
  Skeleton,
} from "@/components/ui/enterprise";
import { ConfirmDialog } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";

interface BatchRowItem {
  id: string;
  rowNumber: number;
  rawPin: string | null;
  rawTimestamp: string | null;
  validationState: string;
  errorMessage: string | null;
}

export function ManualImportWizard() {
  const t = useTranslations("imports");
  const tc = useTranslations("common");
  const { toast } = useToast();

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<
    Array<{ id: string; code: string; name: string }>
  >([]);
  const [templates, setTemplates] = useState<
    Array<{ id: string; name: string; format: string }>
  >([]);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);

  // §16 CRITICAL: Start with a completely EMPTY form — zero sample data or historical dates!
  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState("");
  const [detectedFormat, setDetectedFormat] = useState("");
  const [rawText, setRawText] = useState("");
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [timezone, setTimezone] = useState("Africa/Cairo");
  const [defaultDeviceId, setDefaultDeviceId] = useState("");
  const [coverageFrom, setCoverageFrom] = useState("");
  const [coverageTo, setCoverageTo] = useState("");

  const [previewBatchId, setPreviewBatchId] = useState<string | null>(null);
  const [previewStats, setPreviewStats] = useState<{
    totalRows: number;
    validRows: number;
    duplicateRows: number;
    invalidRows: number;
  } | null>(null);
  const [previewRows, setPreviewRows] = useState<BatchRowItem[]>([]);
  const [committedCount, setCommittedCount] = useState<number | null>(null);

  const [reverseTargetId, setReverseTargetId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, d, im] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/devices").then((r) => r.json()),
        fetch("/api/v1/imports").then((r) => r.json()),
      ]);
      if (o.ok) {
        setOrgId(o.data.id);
        if (o.data.timezone) setTimezone(o.data.timezone);
      }
      if (d.ok) setDevices(d.data.rows ?? []);
      if (im.ok) {
        setTemplates(im.data.templates ?? []);
        setBatches(im.data.batches ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function onFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) {
      toast("error", tc("operationFailed"));
      return;
    }
    setFileName(file.name);
    const ext = file.name.split(".").pop()?.toUpperCase() ?? "DAT";
    setDetectedFormat(ext);
    // Memory-efficient chunked ArrayBuffer -> Base64 encoding (§20)
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
    }
    setFileBase64(btoa(chunks.join("")));
  }

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    if (!orgId || (!fileBase64 && !rawText.trim()) || !coverageFrom || !coverageTo) {
      toast("error", tc("operationFailed"));
      return;
    }
    setSubmitting(true);
    try {
      const b64 =
        fileBase64 ?? btoa(unescape(encodeURIComponent(rawText.trim())));
      const effectiveName = fileName.trim() || "manual-import.dat";
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PREVIEW",
          data: {
            organizationId: orgId,
            fileName: effectiveName,
            contentBase64: b64,
            templateId: templateId || null,
            timezone,
            defaultDeviceId: defaultDeviceId || null,
            coverageFromDate: coverageFrom,
            coverageToDate: coverageTo,
            coverageDeviceIds: defaultDeviceId ? [defaultDeviceId] : [],
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }

      const bId = String(res.data.batchId);
      setPreviewBatchId(bId);
      const st = (res.data.stats ?? {}) as Record<string, unknown>;
      setPreviewStats({
        totalRows: Number(st.totalRows ?? 0),
        validRows: Number(st.validRows ?? 0),
        duplicateRows: Number(st.duplicateRows ?? 0),
        invalidRows: Number(st.invalidRows ?? 0),
      });

      const rowsRes = await fetch(`/api/v1/imports?batchId=${bId}`).then((r) =>
        r.json(),
      );
      if (rowsRes.ok) setPreviewRows(rowsRes.data.batchRows ?? []);
      setStep(3);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function commitBatch() {
    if (!previewBatchId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "CONFIRM", batchId: previewBatchId }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setCommittedCount(Number(res.data.insertedEvents ?? 0));
      setStep(4);
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <Skeleton className="h-72 w-full" />;

  return (
    <div className="space-y-6">
      <DataCard title={t("wizardTitle")}>
        <div className="space-y-6">
          <Stepper
            currentIndex={step}
            steps={[
              t("steps.upload"),
              t("steps.mapping"),
              t("steps.coverage"),
              t("steps.preview"),
              t("steps.result"),
            ]}
          />

          {step < 3 ? (
            <form onSubmit={runPreview} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <FormField label={t("selectFile")}>
                  <input
                    type="file"
                    accept=".dat,.log,.txt,.csv,.xlsx"
                    onChange={(e) => {
                      onFilePicked(e);
                      if (step === 0) setStep(1);
                    }}
                    className="block w-full text-xs text-slate-700 file:me-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-slate-200"
                  />
                </FormField>

                <FormField label={t("importTemplate")}>
                  <Select
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                  >
                    <option value="">{t("autoDetectColumns")}</option>
                    {templates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.format})
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField label={t("explicitDevice")}>
                  <Select
                    value={defaultDeviceId}
                    onChange={(e) => {
                      setDefaultDeviceId(e.target.value);
                      if (step < 2) setStep(2);
                    }}
                  >
                    <option value="">{t("requireDeviceColumn")}</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField label={t("declaredCoverageFrom")} required>
                  <Input
                    type="date"
                    required
                    value={coverageFrom}
                    onChange={(e) => {
                      setCoverageFrom(e.target.value);
                      if (!coverageTo) setCoverageTo(e.target.value);
                      if (step < 2) setStep(2);
                    }}
                    className="font-mono"
                  />
                </FormField>

                <FormField label={t("declaredCoverageTo")} required>
                  <Input
                    type="date"
                    required
                    value={coverageTo}
                    onChange={(e) => setCoverageTo(e.target.value)}
                    className="font-mono"
                  />
                </FormField>

                <FormField label={tc("timezone")}>
                  <Input
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                  />
                </FormField>
              </div>

              {detectedFormat && (
                <div className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-1.5 text-xs">
                  <span className="text-slate-600">{t("detectedFormat")}:</span>
                  <span className="font-mono font-bold text-slate-900">
                    {detectedFormat} ({fileName})
                  </span>
                </div>
              )}

              {!fileBase64 && (
                <FormField label={t("orPasteContent")}>
                  <Textarea
                    rows={5}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    className="font-mono"
                  />
                </FormField>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="submit"
                  loading={submitting}
                  disabled={
                    (!fileBase64 && !rawText.trim()) ||
                    !coverageFrom ||
                    !coverageTo
                  }
                >
                  {t("validateAndPreview")}
                </Button>
              </div>
            </form>
          ) : step === 3 && previewStats ? (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <StatCard label={t("totalRows")} value={previewStats.totalRows} />
                <StatCard
                  label={t("validRows")}
                  value={previewStats.validRows}
                  tone="emerald"
                />
                <StatCard
                  label={t("duplicateRows")}
                  value={previewStats.duplicateRows}
                  tone="amber"
                />
                <StatCard
                  label={t("invalidRows")}
                  value={previewStats.invalidRows}
                  tone={previewStats.invalidRows > 0 ? "rose" : "slate"}
                />
              </div>

              <DataTable
                data={previewRows}
                rowKey={(r) => r.id}
                columns={[
                  {
                    key: "row",
                    header: "#",
                    render: (r) => (
                      <span className="font-mono">#{r.rowNumber}</span>
                    ),
                  },
                  {
                    key: "pin",
                    header: "PIN",
                    render: (r) => (
                      <span className="font-mono font-bold">
                        {r.rawPin ?? "—"}
                      </span>
                    ),
                  },
                  {
                    key: "ts",
                    header: tc("time"),
                    render: (r) => (
                      <span className="font-mono text-xs">
                        {r.rawTimestamp ?? "—"}
                      </span>
                    ),
                  },
                  {
                    key: "state",
                    header: tc("status"),
                    render: (r) => <StatusBadge value={r.validationState} />,
                  },
                  {
                    key: "err",
                    header: tc("notes"),
                    render: (r) => (
                      <span className="text-rose-700">
                        {r.errorMessage ?? "—"}
                      </span>
                    ),
                  },
                ]}
              />

              <div className="flex justify-between">
                <Button variant="secondary" onClick={() => setStep(0)}>
                  {tc("back")}
                </Button>
                <Button
                  loading={submitting}
                  disabled={previewStats.validRows === 0}
                  onClick={() => void commitBatch()}
                >
                  {t("confirmAndCommit")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5 text-center space-y-3">
              <div className="text-sm font-bold text-emerald-950">
                {tc("operationSucceeded")}
              </div>
              <div className="text-xs text-emerald-800">
                {t("insertedEvents")}:{" "}
                <strong className="font-mono">{committedCount ?? 0}</strong>
              </div>
              <Button
                variant="secondary"
                onClick={() => {
                  setStep(0);
                  setFileName("");
                  setFileBase64(null);
                  setRawText("");
                  setPreviewBatchId(null);
                  setPreviewStats(null);
                  setCommittedCount(null);
                }}
              >
                {tc("reset")}
              </Button>
            </div>
          )}
        </div>
      </DataCard>

      {/* Historical Import Batches & Safe Reversal */}
      <DataCard title={t("reverseBatch")}>
        <DataTable
          data={batches}
          rowKey={(b) => String(b.id)}
          columns={[
            {
              key: "file",
              header: tc("name"),
              render: (b) => (
                <span className="font-medium text-slate-900">
                  {String(b.fileName)}
                </span>
              ),
            },
            {
              key: "hash",
              header: t("fileChecksum"),
              render: (b) => (
                <span className="font-mono text-xs text-slate-500">
                  {String(b.fileHash).slice(0, 14)}…
                </span>
              ),
            },
            {
              key: "stats",
              header: `${t("validRows")} / ${t("duplicateRows")} / ${t("invalidRows")}`,
              render: (b) => (
                <span className="font-mono text-xs">
                  {String(b.validRows)} / {String(b.duplicateRows)} /{" "}
                  {String(b.invalidRows)}
                </span>
              ),
            },
            {
              key: "inserted",
              header: t("insertedEvents"),
              align: "end",
              render: (b) => (
                <span className="font-mono font-semibold">
                  {String(b.insertedEvents)}
                </span>
              ),
            },
            {
              key: "stage",
              header: tc("status"),
              render: (b) => <StatusBadge value={String(b.stage)} />,
            },
            {
              key: "actions",
              header: tc("actions"),
              align: "end",
              render: (b) =>
                b.stage === "COMPLETED" ? (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setReverseTargetId(String(b.id))}
                  >
                    {t("reverseBatch")}
                  </Button>
                ) : null,
            },
          ]}
        />
      </DataCard>

      <ConfirmDialog
        open={Boolean(reverseTargetId)}
        onClose={() => setReverseTargetId(null)}
        title={t("confirmReverseTitle")}
        description={t("confirmReverseDesc")}
        confirmLabel={t("reverseBatch")}
        tone="danger"
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!reverseTargetId) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/imports", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "REVERSE",
                batchId: reverseTargetId,
                reason: reason || "Reversed from Import Wizard",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setReverseTargetId(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}
