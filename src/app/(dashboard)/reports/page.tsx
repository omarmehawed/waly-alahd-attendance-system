"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { DataCoveragePanel } from "@/components/domain/data-coverage-panel";
import {
  PageHeader,
  DataCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Select,
  DateRangePicker,
  Skeleton,
  EmptyState,
} from "@/components/ui/enterprise";
import { Modal } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface ReportDef {
  key: string;
  family: string;
  titleEn: string;
  titleAr: string;
}

interface SavedReportTpl {
  id: string;
  name: string;
  reportKey: string;
  selectedFields: string[];
}

const EXPORT_FORMATS = ["PDF", "XLSX", "CSV", "JSON", "DAT", "HTML"] as const;
const SAVED_REPORTS_STORAGE = "waly.savedReports.v1";

function ReportsWorkspace() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const t = useTranslations("reports");
  const tc = useTranslations("common");
  const { localizedName, formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "catalog";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/reports?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<ReportDef[]>([]);
  const [fieldCatalog, setFieldCatalog] = useState<string[]>([]);
  const [executions, setExecutions] = useState<Array<Record<string, unknown>>>(
    [],
  );
  const [savedTemplates, setSavedTemplates] = useState<SavedReportTpl[]>([]);

  const [selectedReport, setSelectedReport] = useState("daily_attendance");
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(today);
  const [selectedFields, setSelectedFields] = useState<string[]>([]);
  const [preview, setPreview] = useState<{
    titleAr: string;
    titleEn: string;
    dataState: string;
    columns: string[];
    rows: Array<Record<string, unknown>>;
  } | null>(null);

  const [saveModalName, setSaveModalName] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [orgRes, res] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/reports").then((r) => r.json()),
      ]);
      if (orgRes.ok && orgRes.data?.id) setOrgId(orgRes.data.id);
      if (res.ok) {
        setCatalog(res.data.catalog ?? []);
        setFieldCatalog(res.data.fieldCatalog ?? []);
        setExecutions(res.data.executions ?? []);
      }
      if (typeof window !== "undefined") {
        const raw = window.localStorage.getItem(SAVED_REPORTS_STORAGE);
        if (raw) setSavedTemplates(JSON.parse(raw) as SavedReportTpl[]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  async function runPreview() {
    setRunning(true);
    try {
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
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setPreview(res.data);
    } finally {
      setRunning(false);
    }
  }

  async function downloadFormat(format: (typeof EXPORT_FORMATS)[number]) {
    setRunning(true);
    try {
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
        toast("error", errJson?.error?.message ?? tc("operationFailed"));
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${selectedReport}-${dateFrom}.${format.toLowerCase()}`;
      a.click();
      URL.revokeObjectURL(url);
      toast("success", tc("operationSucceeded"));
      await loadMeta();
    } finally {
      setRunning(false);
    }
  }

  function handleSaveTemplate(e: FormEvent) {
    e.preventDefault();
    if (!saveModalName?.trim()) return;
    const next: SavedReportTpl[] = [
      ...savedTemplates,
      {
        id: `${Date.now()}`,
        name: saveModalName.trim(),
        reportKey: selectedReport,
        selectedFields,
      },
    ];
    setSavedTemplates(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SAVED_REPORTS_STORAGE, JSON.stringify(next));
    }
    setSaveModalName(null);
    toast("success", tc("operationSucceeded"));
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/processing/periods"
              className="inline-flex h-9 items-center rounded-lg bg-emerald-700 px-3.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {isAr
                ? "اعتماد وإقفال الفترة الشهرية للرواتب"
                : "Monthly Period Approval & Payroll Lock"}
            </Link>
            <Button
              variant="secondary"
              onClick={() => setSaveModalName("")}
            >
              {t("saveTemplate")}
            </Button>
          </div>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "catalog",
            label: t("tabs.catalog"),
            badge: catalog.length,
          },
          {
            key: "coverage",
            label: isAr
              ? "التحقق من تغطية البيانات"
              : "Data Coverage Verification",
          },
          { key: "builder", label: t("tabs.builder") },
          {
            key: "saved",
            label: t("tabs.saved"),
            badge: savedTemplates.length,
          },
          {
            key: "history",
            label: t("tabs.history"),
            badge: executions.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "coverage" ? (
        <DataCoveragePanel />
      ) : activeTab === "saved" ? (
        <DataCard title={t("tabs.saved")}>
          {savedTemplates.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <DataTable
              data={savedTemplates}
              rowKey={(tpl) => tpl.id}
              columns={[
                {
                  key: "name",
                  header: t("templateName"),
                  render: (tpl) => (
                    <span className="font-semibold text-slate-900">
                      {tpl.name}
                    </span>
                  ),
                },
                {
                  key: "report",
                  header: t("selectReport"),
                  render: (tpl) => (
                    <span className="font-mono text-xs">{tpl.reportKey}</span>
                  ),
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (tpl) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSelectedReport(tpl.reportKey);
                        setSelectedFields(tpl.selectedFields);
                        setTab("catalog");
                      }}
                    >
                      {t("previewReport")}
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </DataCard>
      ) : activeTab === "history" ? (
        <DataCard title={t("tabs.history")}>
          <DataTable
            data={executions}
            rowKey={(ex) => String(ex.id)}
            columns={[
              {
                key: "time",
                header: tc("createdAt"),
                render: (ex) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(ex.createdAt))}
                  </span>
                ),
              },
              {
                key: "report",
                header: t("selectReport"),
                render: (ex) => (
                  <span className="font-mono font-semibold">
                    {String(ex.reportKey)}
                  </span>
                ),
              },
              {
                key: "format",
                header: tc("export"),
                render: (ex) => (
                  <span className="font-mono font-bold">
                    {String(ex.format)}
                  </span>
                ),
              },
              {
                key: "rows",
                header: t("rowCount"),
                align: "end",
                render: (ex) => (
                  <span className="font-mono">{String(ex.rowCount ?? 0)}</span>
                ),
              },
              {
                key: "state",
                header: t("dataClassification"),
                render: (ex) => (
                  <StatusBadge value={String(ex.dataState ?? "COMPLETE")} />
                ),
              },
              {
                key: "dur",
                header: t("duration"),
                align: "end",
                render: (ex) => (
                  <span className="font-mono text-xs">
                    {String(ex.durationMs ?? 0)} ms
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : (
        <div className="space-y-6">
          <DataCard title={t("selectReport")}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <Select
                  value={selectedReport}
                  onChange={(e) => setSelectedReport(e.target.value)}
                  className="w-80"
                >
                  {catalog.map((r) => (
                    <option key={r.key} value={r.key}>
                      [{r.family}] {localizedName(r.titleAr, r.titleEn)}
                    </option>
                  ))}
                </Select>
                <DateRangePicker
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  onChangeFrom={setDateFrom}
                  onChangeTo={setDateTo}
                />
              </div>

              {activeTab === "builder" && (
                <div className="space-y-2 border-t border-slate-100 pt-4">
                  <div className="text-xs font-semibold text-slate-700">
                    {t("authorizedFields")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {fieldCatalog.map((f) => {
                      const active = selectedFields.includes(f);
                      return (
                        <button
                          key={f}
                          type="button"
                          onClick={() =>
                            setSelectedFields((prev) =>
                              prev.includes(f)
                                ? prev.filter((x) => x !== f)
                                : [...prev, f],
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono cursor-pointer transition-colors ${
                            active
                              ? "bg-emerald-700 text-white border-emerald-700"
                              : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          {f}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-1">
                <Button loading={running} onClick={() => void runPreview()}>
                  {t("previewReport")}
                </Button>
                {EXPORT_FORMATS.map((fmt) => (
                  <Button
                    key={fmt}
                    variant="secondary"
                    disabled={running}
                    onClick={() => void downloadFormat(fmt)}
                  >
                    {tc("export")} {fmt}
                  </Button>
                ))}
              </div>
            </div>
          </DataCard>

          {preview && (
            <DataCard
              title={localizedName(preview.titleAr, preview.titleEn)}
              actions={<StatusBadge value={preview.dataState} />}
            >
              <DataTable<Record<string, unknown>>
                data={preview.rows}
                rowKey={(_, i) => `row-${i}`}
                columns={preview.columns.map((col) => ({
                  key: col,
                  header: col,
                  render: (row) => String(row[col] ?? ""),
                }))}
              />
            </DataCard>
          )}
        </div>
      )}

      {/* Save Custom Report Template Modal */}
      <Modal
        open={saveModalName !== null}
        onClose={() => setSaveModalName(null)}
        title={t("saveTemplate")}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSaveModalName(null)}>
              {tc("cancel")}
            </Button>
            <Button type="submit" form="save-rpt-form">
              {tc("save")}
            </Button>
          </>
        }
      >
        <form
          id="save-rpt-form"
          onSubmit={handleSaveTemplate}
          className="space-y-4"
        >
          <FormField label={t("templateName")} required>
            <Input
              required
              value={saveModalName ?? ""}
              onChange={(e) => setSaveModalName(e.target.value)}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
}

export default function ReportCenterPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <ReportsWorkspace />
    </Suspense>
  );
}
