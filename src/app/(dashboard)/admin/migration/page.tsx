"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Textarea,
  Switch,
  Skeleton,
  EmptyState,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  Drawer,
  TechnicalDetails,
} from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface MigrationStageDef {
  stage: number;
  key: string;
  titleEn: string;
  titleAr: string;
}

function LegacyMigrationWorkspace() {
  const t = useTranslations("migration");
  const tc = useTranslations("common");
  const ta = useTranslations("attendance");
  const locale = useLocale();
  const { formatDateTime, formatNumber } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "wizard";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/admin/migration?${p.toString()}`, { scroll: false });
  };

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [stages, setStages] = useState<MigrationStageDef[]>([]);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);
  const [snapshots, setSnapshots] = useState<Array<Record<string, unknown>>>([]);
  const [conflicts, setConflicts] = useState<Array<Record<string, unknown>>>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");

  // Upload & Preview Form (Completely Empty Initial State!)
  const [packageName, setPackageName] = useState("");
  const [packageJson, setPackageJson] = useState("");
  const [isCompleteHistory, setIsCompleteHistory] = useState(true);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Side-by-Side Historical Comparison Drawer (§15)
  const [comparisonDrawer, setComparisonDrawer] = useState<{
    snapshot: Record<string, unknown>;
    diff: Record<string, unknown> | null;
  } | null>(null);
  const [approveSnapshotTarget, setApproveSnapshotTarget] = useState<
    string | null
  >(null);
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [o, m] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/migration").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (m.ok) {
        setStages(m.data.stages ?? []);
        const bList = m.data.batches ?? [];
        setBatches(bList);
        if (!selectedBatchId && bList[0]) {
          setSelectedBatchId(String(bList[0].id));
        }
        setSnapshots(m.data.snapshots ?? []);
        setConflicts(m.data.conflicts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedBatchId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeBatch =
    batches.find((b) => String(b.id) === selectedBatchId) ?? batches[0] ?? null;
  const activeReport = (activeBatch?.report ?? null) as Record<
    string,
    unknown
  > | null;

  async function onPackageFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPackageName(file.name);
    const text = await file.text();
    setPackageJson(text);
  }

  async function handleCreatePreview(e: FormEvent) {
    e.preventDefault();
    if (!orgId || !packageJson.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CREATE_PREVIEW",
          data: {
            organizationId: orgId,
            packageName: packageName.trim() || "hms-legacy-export.json",
            packageJson,
            isCompleteHistory,
            dateFrom: !isCompleteHistory && dateFrom ? dateFrom : null,
            dateTo: !isCompleteHistory && dateTo ? dateTo : null,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setSelectedBatchId(String(res.data.batch.id));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExecuteMigration(batchId: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "EXECUTE_BATCH",
          batchId,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApproveMigration(batchId: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "APPROVE_BATCH",
          batchId,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePreviewSnapshotRecalc(snap: Record<string, unknown>) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PREVIEW_SNAPSHOT_RECALC",
          snapshotId: String(snap.id),
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setComparisonDrawer({ snapshot: snap, diff: res.data });
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExportReport(
    batchId: string,
    format: "PDF" | "XLSX" | "CSV",
  ) {
    const resp = await fetch("/api/v1/migration", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "EXPORT_REPORT",
        batchId,
        format,
      }),
    });
    if (!resp.ok) {
      toast("error", tc("operationFailed"));
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `migration-report-${batchId.slice(0, 8)}.${format.toLowerCase()}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleResolveConflict(
    conflictId: string,
    status: "ACCEPTED_AS_IS" | "EXCLUDED",
  ) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "RESOLVE_CONFLICT",
          conflictId,
          status,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />

      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1">
        <div className="font-bold">{t("separationNoticeTitle")}</div>
        <div>{t("separationNoticeBody")}</div>
      </div>

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "wizard", label: t("tabs.wizard") },
          {
            key: "batches",
            label: t("tabs.batches"),
            badge: batches.length,
          },
          {
            key: "archive",
            label: t("tabs.archive"),
            badge: snapshots.length,
          },
          {
            key: "conflicts",
            label: t("tabs.conflicts"),
            badge: conflicts.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-80 w-full" />
      ) : activeTab === "wizard" ? (
        <div className="space-y-6">
          {/* 17-Stage Visual Progress Pipeline (§16) */}
          <DataCard title={t("pipelineTitle")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
              {stages.map((st) => {
                const curStage = Number(activeBatch?.currentStage ?? 0);
                const done = curStage >= st.stage;
                return (
                  <div
                    key={st.stage}
                    className={`rounded-lg border px-3 py-2 flex items-center justify-between ${
                      done
                        ? "border-emerald-300 bg-emerald-50 text-emerald-950 font-semibold"
                        : "border-slate-200 bg-slate-50/70 text-slate-600"
                    }`}
                  >
                    <span className="truncate">
                      {locale === "ar" ? st.titleAr : st.titleEn}
                    </span>
                    {done && <span className="text-emerald-700 font-bold">✓</span>}
                  </div>
                );
              })}
            </div>
          </DataCard>

          {/* Upload & Preview Form */}
          <DataCard title={t("uploadPackageTitle")}>
            <form onSubmit={handleCreatePreview} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={t("selectPackageFile")}>
                  <Input
                    type="file"
                    accept=".json,application/json"
                    onChange={onPackageFilePicked}
                  />
                </FormField>
                <FormField label={t("packageLabel")}>
                  <Input
                    value={packageName}
                    onChange={(e) => setPackageName(e.target.value)}
                    placeholder="hms-legacy-export.json"
                  />
                </FormField>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <Switch
                  checked={isCompleteHistory}
                  onChange={setIsCompleteHistory}
                  label={t("importCompleteHistory")}
                />
                {!isCompleteHistory && (
                  <>
                    <Input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-40"
                    />
                    <Input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-40"
                    />
                  </>
                )}
              </div>

              <FormField label={t("packageJsonContent")} required>
                <Textarea
                  rows={5}
                  required
                  value={packageJson}
                  onChange={(e) => setPackageJson(e.target.value)}
                />
              </FormField>

              <div className="flex justify-end">
                <Button type="submit" loading={submitting}>
                  {t("validateAndPreviewBtn")}
                </Button>
              </div>
            </form>
          </DataCard>

          {/* Active Batch Preview, Execution, Report & Approval */}
          {activeBatch && (
            <DataCard
              title={`${String(activeBatch.packageName)} — Stage ${String(activeBatch.currentStage)}/17`}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={String(activeBatch.stageStatus)} />
                  {activeBatch.stageStatus !== "APPROVED" &&
                    activeBatch.stageStatus !== "ROLLED_BACK" && (
                      <Button
                        size="sm"
                        loading={submitting}
                        onClick={() =>
                          void handleExecuteMigration(String(activeBatch.id))
                        }
                      >
                        {Number(activeBatch.currentStage) >= 5 &&
                        Number(activeBatch.currentStage) < 16
                          ? t("resumeMigrationBtn")
                          : t("executeMigrationBtn")}
                      </Button>
                    )}
                  {activeReport && activeBatch.stageStatus !== "APPROVED" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={submitting}
                      onClick={() =>
                        void handleApproveMigration(String(activeBatch.id))
                      }
                    >
                      {t("approveMigrationBtn")}
                    </Button>
                  )}
                  {activeReport && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void handleExportReport(
                            String(activeBatch.id),
                            "XLSX",
                          )
                        }
                      >
                        XLSX
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void handleExportReport(String(activeBatch.id), "CSV")
                        }
                      >
                        CSV
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void handleExportReport(String(activeBatch.id), "PDF")
                        }
                      >
                        PDF
                      </Button>
                    </>
                  )}
                  {activeBatch.stageStatus !== "ROLLED_BACK" && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() =>
                        setRollbackTargetId(String(activeBatch.id))
                      }
                    >
                      {t("rollbackBtn")}
                    </Button>
                  )}
                </div>
              }
            >
              {activeReport ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <StatCard
                      label={t("reconciliationStatus")}
                      value={
                        activeReport.reconciled ? tc("verified") : tc("partial")
                      }
                      tone={activeReport.reconciled ? "emerald" : "amber"}
                    />
                    <StatCard
                      label={t("layerARawPunches")}
                      value={formatNumber(
                        Number(
                          (activeReport.counts as Record<string, number>)
                            ?.rawPunchesInserted ?? 0,
                        ),
                      )}
                      tone="sky"
                    />
                    <StatCard
                      label={t("layerBSnapshots")}
                      value={formatNumber(
                        Number(
                          (activeReport.counts as Record<string, number>)
                            ?.historicalSnapshotsInserted ?? 0,
                        ),
                      )}
                      tone="emerald"
                    />
                    <StatCard
                      label={t("manualCorrectionsPreserved")}
                      value={formatNumber(
                        Number(
                          (activeReport.counts as Record<string, number>)
                            ?.manualCorrectionsPreserved ?? 0,
                        ),
                      )}
                      tone="slate"
                    />
                  </div>
                  <TechnicalDetails data={activeReport} />
                </div>
              ) : (
                <TechnicalDetails data={activeBatch.previewSummary} />
              )}
            </DataCard>
          )}
        </div>
      ) : activeTab === "batches" ? (
        <DataCard title={t("tabs.batches")}>
          <DataTable
            data={batches}
            rowKey={(b) => String(b.id)}
            columns={[
              {
                key: "pkg",
                header: t("packageLabel"),
                render: (b) => (
                  <span className="font-semibold text-slate-900">
                    {String(b.packageName)}
                  </span>
                ),
              },
              {
                key: "stage",
                header: tc("status"),
                render: (b) => (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs">
                      {String(b.currentStage)}/17
                    </span>
                    <StatusBadge value={String(b.stageStatus)} />
                  </div>
                ),
              },
              {
                key: "created",
                header: tc("createdAt"),
                render: (b) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(b.createdAt))}
                  </span>
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (b) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSelectedBatchId(String(b.id));
                      setTab("wizard");
                    }}
                  >
                    {tc("open")}
                  </Button>
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "archive" ? (
        <DataCard title={t("tabs.archive")}>
          <DataTable
            data={snapshots}
            rowKey={(s) => String(s.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (s) => (
                  <span className="font-mono font-semibold">
                    {String(s.businessDate).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "emp",
                header: tc("code"),
                render: (s) => (
                  <span className="font-mono">
                    {String(s.legacyEmployeeCode ?? s.legacyEmployeeId)}
                  </span>
                ),
              },
              {
                key: "src",
                header: tc("type"),
                render: (s) => (
                  <span className="font-mono text-xs">
                    {String(s.legacySourceTable)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (s) => (
                  <StatusBadge
                    value={String(s.mappedStatus ?? s.originalStatus)}
                  />
                ),
              },
              {
                key: "worked",
                header: ta("workedHours"),
                render: (s) => (
                  <span className="font-mono font-semibold">
                    {formatSecondsHm(Number(s.originalWorkedSeconds ?? 0))}
                  </span>
                ),
              },
              {
                key: "prot",
                header: tc("approval"),
                render: (s) => (
                  <StatusBadge value={String(s.approvalProtectionState)} />
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (s) => (
                  <div className="inline-flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setComparisonDrawer({
                          snapshot: s,
                          diff:
                            (s.latestPreviewDiff as Record<string, unknown>) ??
                            null,
                        })
                      }
                    >
                      {tc("viewDetails")}
                    </Button>
                    {Boolean(s.employeeId) && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handlePreviewSnapshotRecalc(s)}
                      >
                        {t("previewRecalcBtn")}
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("tabs.conflicts")}>
          {conflicts.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <DataTable
              data={conflicts}
              rowKey={(c) => String(c.id)}
              columns={[
                {
                  key: "type",
                  header: tc("type"),
                  render: (c) => <StatusBadge value={String(c.conflictType)} />,
                },
                {
                  key: "table",
                  header: "Table",
                  render: (c) => (
                    <span className="font-mono text-xs">
                      {String(c.legacyTable)} #{String(c.legacyRowId ?? "—")}
                    </span>
                  ),
                },
                {
                  key: "sev",
                  header: tc("severity"),
                  render: (c) => <StatusBadge value={String(c.severity)} />,
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (c) => (
                    <div className="inline-flex gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void handleResolveConflict(
                            String(c.id),
                            "ACCEPTED_AS_IS",
                          )
                        }
                      >
                        {tc("confirm")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void handleResolveConflict(String(c.id), "EXCLUDED")
                        }
                      >
                        {tc("ignore")}
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </DataCard>
      )}

      {/* Side-by-Side Historical Snapshot vs Canonical Engine Recalculation Drawer (§15) */}
      <Drawer
        open={Boolean(comparisonDrawer)}
        onClose={() => setComparisonDrawer(null)}
        title={t("sideBySideComparisonTitle")}
      >
        {comparisonDrawer && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="font-bold text-slate-900">
                {t("originalLegacySnapshot")} (
                {String(comparisonDrawer.snapshot.businessDate).slice(0, 10)})
              </div>
              <div>
                {tc("status")}:{" "}
                <strong>
                  {String(comparisonDrawer.snapshot.originalStatus)}
                </strong>
              </div>
              <div>
                {ta("workedHours")}:{" "}
                <strong className="font-mono">
                  {formatSecondsHm(
                    Number(
                      comparisonDrawer.snapshot.originalWorkedSeconds ?? 0,
                    ),
                  )}
                </strong>
              </div>
              <div>
                {ta("overtime")}:{" "}
                <strong className="font-mono">
                  {formatSecondsHm(
                    Number(
                      comparisonDrawer.snapshot.originalOvertimeSeconds ?? 0,
                    ),
                  )}
                </strong>
              </div>
              <div>
                {ta("lateness")}:{" "}
                <strong className="font-mono">
                  {formatSecondsHm(
                    Number(comparisonDrawer.snapshot.originalLateSeconds ?? 0),
                  )}
                </strong>
              </div>
            </div>

            {comparisonDrawer.diff?.recalculated ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 space-y-1.5">
                <div className="font-bold text-emerald-950">
                  {t("recalculatedPreviewTitle")}
                </div>
                <div>
                  {tc("status")}:{" "}
                  <strong>
                    {String(
                      (
                        comparisonDrawer.diff.recalculated as Record<
                          string,
                          unknown
                        >
                      ).status,
                    )}
                  </strong>
                </div>
                <div>
                  {ta("workedHours")}:{" "}
                  <strong className="font-mono">
                    {formatSecondsHm(
                      Number(
                        (
                          comparisonDrawer.diff.recalculated as Record<
                            string,
                            unknown
                          >
                        ).workedSeconds ?? 0,
                      ),
                    )}
                  </strong>
                </div>
                <div>
                  {ta("overtime")}:{" "}
                  <strong className="font-mono">
                    {formatSecondsHm(
                      Number(
                        (
                          comparisonDrawer.diff.recalculated as Record<
                            string,
                            unknown
                          >
                        ).overtimeSeconds ?? 0,
                      ),
                    )}
                  </strong>
                </div>
                {comparisonDrawer.snapshot.approvalProtectionState !==
                  "VERIFIED_LOCKED" && (
                  <div className="pt-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        setApproveSnapshotTarget(
                          String(comparisonDrawer.snapshot.id),
                        )
                      }
                    >
                      {t("approveRecalculatedBtn")}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              Boolean(comparisonDrawer.snapshot.employeeId) && (
                <Button
                  size="sm"
                  variant="secondary"
                  loading={submitting}
                  onClick={() =>
                    void handlePreviewSnapshotRecalc(comparisonDrawer.snapshot)
                  }
                >
                  {t("previewRecalcBtn")}
                </Button>
              )
            )}

            <TechnicalDetails data={comparisonDrawer.snapshot} />
          </div>
        )}
      </Drawer>

      {/* Explicit Approval of Recalculated Historical Result */}
      <ConfirmDialog
        open={Boolean(approveSnapshotTarget)}
        onClose={() => setApproveSnapshotTarget(null)}
        title={t("approveRecalculatedBtn")}
        description={t("approveRecalculatedHint")}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!approveSnapshotTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/migration", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "APPROVE_SNAPSHOT_RECALC",
                snapshotId: approveSnapshotTarget,
                reason: reason || "Approved historical recalculation",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setApproveSnapshotTarget(null);
            setComparisonDrawer(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Safe Scoped Migration Rollback Confirmation */}
      <ConfirmDialog
        open={Boolean(rollbackTargetId)}
        onClose={() => setRollbackTargetId(null)}
        title={t("rollbackBtn")}
        description={t("rollbackSafeHint")}
        tone="danger"
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!rollbackTargetId) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/migration", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "ROLLBACK_BATCH",
                batchId: rollbackTargetId,
                reason: reason || "Administrator requested safe rollback",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setRollbackTargetId(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function LegacyMigrationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <LegacyMigrationWorkspace />
    </Suspense>
  );
}
