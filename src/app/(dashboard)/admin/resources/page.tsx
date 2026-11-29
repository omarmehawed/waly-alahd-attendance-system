"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal, ConfirmDialog } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

function SystemResourcesWorkspace() {
  const t = useTranslations("resources");
  const ts = useTranslations("settings");
  const tc = useTranslations("common");
  const { translateStatus } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "overview";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/admin/resources?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [jobsData, setJobsData] = useState<Record<string, unknown> | null>(
    null,
  );
  const [customWorkerConcurrency, setCustomWorkerConcurrency] = useState(2);
  const [customSyncInterval, setCustomSyncInterval] = useState(300);

  const [previewDiffModal, setPreviewDiffModal] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "MAINTENANCE" | "RESTORE_DEFAULTS" | "APPLY_PROFILE" | "REDRIVE";
    profileName?: string;
    jobId?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [resJson, jobJson] = await Promise.all([
        fetch("/api/v1/admin/resources?hours=24").then((r) => r.json()),
        fetch("/api/v1/admin/operations?view=jobs").then((r) => r.json()),
      ]);
      if (resJson.ok) setData(resJson.data);
      if (jobJson.ok) setJobsData(jobJson.data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function postResourceAction(payload: Record<string, unknown>) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return null;
      }
      await loadAll();
      return res.data;
    } finally {
      setSubmitting(false);
    }
  }

  const appMeasured = (data?.applicationMeasured ?? {}) as Record<
    string,
    unknown
  >;
  const live = (appMeasured.liveWindow ?? {}) as Record<string, unknown>;
  const dbMeasured = (data?.databaseMeasured ?? {}) as Record<string, unknown>;
  const queueMeasured = (data?.queueMeasured ?? {}) as Record<string, unknown>;
  const cost = (data?.costControlIndicator ?? {}) as Record<string, unknown>;
  const profiles =
    (data?.profiles as Array<{
      id: string;
      kind: string;
      name: string;
      isActive: boolean;
      settings: Record<string, unknown>;
    }>) ?? [];
  const topConsumers = (data?.topConsumers ?? {}) as Record<
    string,
    Array<{ key: string; count: number }>
  >;
  const scheduledJobs =
    (jobsData?.scheduledJobs as Array<Record<string, unknown>>) ?? [];
  const dlqJobs = (jobsData?.dlqJobs as Array<Record<string, unknown>>) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Button variant="secondary" onClick={() => void loadAll()}>
            {tc("refresh")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "overview", label: t("tabs.overview") },
          {
            key: "profiles",
            label: t("tabs.profiles"),
            badge: profiles.length,
          },
          {
            key: "jobs",
            label: t("tabs.jobs"),
            badge: scheduledJobs.length,
          },
          { key: "requests", label: t("tabs.requests") },
          { key: "database", label: t("tabs.database") },
          { key: "integrationTraffic", label: t("tabs.integrationTraffic") },
          { key: "health", label: t("tabs.health") },
        ]}
      />

      {loading || !data ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "overview" || activeTab === "health" ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <StatCard
              label={t("cpuAndHeap")}
              value={`${Number(live.cpuPct ?? 0)}% / ${Number(live.heapUsedMb ?? 0)} MB`}
              hint={translateStatus("APPLICATION_MEASURED")}
              tone="emerald"
            />
            <StatCard
              label={t("eventLoopLag")}
              value={`${Number(live.eventLoopLagP95Ms ?? 0)} ms`}
              hint={translateStatus("APPLICATION_MEASURED")}
            />
            <StatCard
              label={t("dbActivity")}
              value={`${Number(live.dbQueries ?? 0)} / ${Number(live.dbWrites ?? 0)}`}
              hint={translateStatus("DATABASE_MEASURED")}
              tone="sky"
            />
            <StatCard
              label={t("queueDepth")}
              value={`${Number(queueMeasured.pendingJobs ?? 0)} / ${Number(queueMeasured.failedJobs ?? 0)}`}
              hint={translateStatus("DATABASE_MEASURED")}
              tone={Number(queueMeasured.failedJobs ?? 0) > 0 ? "amber" : "emerald"}
            />
            <StatCard
              label={t("relativePressure")}
              value={`${Number(cost.relativePressureIndex ?? 0)} / 100`}
              hint={translateStatus(String(cost.band ?? "LOW"))}
              tone={cost.band === "HIGH" ? "rose" : "emerald"}
            />
          </div>

          <DataCard title={t("tabs.overview")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4">
                <span className="text-xs font-semibold text-slate-900">
                  {t("maintenanceMode")}
                </span>
                <Button
                  size="sm"
                  variant={data.maintenanceMode ? "primary" : "danger"}
                  onClick={() => setConfirmAction({ kind: "MAINTENANCE" })}
                >
                  {data.maintenanceMode ? tc("deactivate") : tc("activate")}
                </Button>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-slate-200 p-4">
                <Switch
                  checked={Boolean(data.liveUpdatesEnabled)}
                  onChange={async (next) => {
                    await postResourceAction({
                      action: "update_setting",
                      key: "realtime.liveUpdatesEnabled",
                      value: next,
                      reason: "SSE toggle",
                    });
                    toast("success", tc("operationSucceeded"));
                  }}
                  label={t("liveSseUpdates")}
                />
              </div>
            </div>
          </DataCard>
        </div>
      ) : activeTab === "profiles" ? (
        <div className="space-y-6">
          <div className="flex justify-end">
            <Button
              variant="secondary"
              onClick={() => setConfirmAction({ kind: "RESTORE_DEFAULTS" })}
            >
              {t("restoreDefaults")}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {profiles.map((p) => (
              <DataCard
                key={p.id}
                title={translateStatus(p.kind)}
                actions={
                  <StatusBadge value={p.isActive ? "ACTIVE" : "INACTIVE"} />
                }
              >
                <div className="space-y-2 text-xs text-slate-600 mb-4">
                  <div className="flex justify-between">
                    <span>Workers:</span>
                    <strong className="font-mono text-slate-900">
                      {String(p.settings.workerConcurrency)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Sync (s):</span>
                    <strong className="font-mono text-slate-900">
                      {String(p.settings.syncIntervalSeconds)}
                    </strong>
                  </div>
                </div>

                {p.kind === "CUSTOM" && (
                  <div className="space-y-2 mb-3 border-t border-slate-100 pt-2">
                    <FormField label="Workers">
                      <Input
                        type="number"
                        min={1}
                        max={32}
                        value={customWorkerConcurrency}
                        onChange={(e) =>
                          setCustomWorkerConcurrency(Number(e.target.value))
                        }
                      />
                    </FormField>
                    <FormField label="Sync (s)">
                      <Input
                        type="number"
                        min={30}
                        value={customSyncInterval}
                        onChange={(e) =>
                          setCustomSyncInterval(Number(e.target.value))
                        }
                      />
                    </FormField>
                  </div>
                )}

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    onClick={async () => {
                      const diff = await postResourceAction({
                        action: "preview_profile",
                        profileName: p.name,
                        ...(p.kind === "CUSTOM"
                          ? {
                              customSettings: {
                                workerConcurrency: customWorkerConcurrency,
                                syncIntervalSeconds: customSyncInterval,
                              },
                            }
                          : {}),
                      });
                      if (diff) setPreviewDiffModal(diff as Record<string, unknown>);
                    }}
                  >
                    {t("previewProfile")}
                  </Button>
                  <Button
                    size="sm"
                    className="flex-1"
                    onClick={() =>
                      setConfirmAction({
                        kind: "APPLY_PROFILE",
                        profileName: p.name,
                      })
                    }
                  >
                    {t("applyProfile")}
                  </Button>
                </div>
              </DataCard>
            ))}
          </div>
        </div>
      ) : activeTab === "jobs" ? (
        <div className="space-y-6">
          <DataCard title={t("tabs.jobs")}>
            <DataTable
              data={scheduledJobs}
              rowKey={(j) => String(j.id)}
              columns={[
                {
                  key: "name",
                  header: tc("name"),
                  render: (j) => (
                    <span className="font-semibold text-slate-900">
                      {String(j.name)}
                    </span>
                  ),
                },
                {
                  key: "queue",
                  header: tc("code"),
                  render: (j) => (
                    <span className="font-mono text-xs">{String(j.queue)}</span>
                  ),
                },
                {
                  key: "cron",
                  header: tc("time"),
                  render: (j) => (
                    <span className="font-mono text-xs">{String(j.cron)}</span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (j) => (
                    <StatusBadge value={j.enabled ? "ACTIVE" : "DISABLED"} />
                  ),
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (j) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await fetch("/api/v1/admin/operations", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "update_scheduled_job",
                            id: j.id,
                            enabled: !j.enabled,
                          }),
                        });
                        toast("success", tc("operationSucceeded"));
                        await loadAll();
                      }}
                    >
                      {j.enabled ? tc("deactivate") : tc("activate")}
                    </Button>
                  ),
                },
              ]}
            />
          </DataCard>

          <DataCard title={t("redriveJob")}>
            <DataTable
              data={dlqJobs}
              rowKey={(d) => String(d.id)}
              columns={[
                {
                  key: "name",
                  header: tc("name"),
                  render: (d) => (
                    <span className="font-mono font-semibold">
                      {String(d.name)}
                    </span>
                  ),
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (d) => (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setConfirmAction({
                          kind: "REDRIVE",
                          jobId: String(d.id),
                        })
                      }
                    >
                      {t("redriveJob")}
                    </Button>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      ) : activeTab === "database" ? (
        <DataCard
          title={`${t("tabs.database")} (${formatBytes(Number(dbMeasured.databaseSizeBytes ?? 0))})`}
        >
          <DataTable
            data={
              (dbMeasured.topTables as Array<{ table: string; bytes: number }>) ??
              []
            }
            rowKey={(tb) => tb.table}
            columns={[
              {
                key: "table",
                header: tc("name"),
                render: (tb) => (
                  <span className="font-mono font-semibold">{tb.table}</span>
                ),
              },
              {
                key: "size",
                header: tc("status"),
                align: "end",
                render: (tb) => (
                  <span className="font-mono">{formatBytes(tb.bytes)}</span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "integrationTraffic" ? (
        <DataCard title={t("tabs.integrationTraffic")}>
          <DataTable
            data={[
              ...(topConsumers.sources ?? []),
              ...(topConsumers.devices ?? []),
            ]}
            rowKey={(e, i) => `${e.key}-${i}`}
            columns={[
              {
                key: "key",
                header: tc("code"),
                render: (e) => <span className="font-mono">{e.key}</span>,
              },
              {
                key: "count",
                header: tc("status"),
                align: "end",
                render: (e) => (
                  <span className="font-mono font-bold">{e.count}</span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("tabs.requests")}>
          <DataTable
            data={topConsumers.endpoints ?? []}
            rowKey={(e) => e.key}
            columns={[
              {
                key: "endpoint",
                header: tc("code"),
                render: (e) => <span className="font-mono">{e.key}</span>,
              },
              {
                key: "count",
                header: tc("status"),
                align: "end",
                render: (e) => (
                  <span className="font-mono font-bold">{e.count}</span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Profile Impact Preview Modal */}
      <Modal
        open={Boolean(previewDiffModal)}
        onClose={() => setPreviewDiffModal(null)}
        title={t("previewProfile")}
        size="xl"
        footer={
          <Button
            variant="secondary"
            onClick={() => setPreviewDiffModal(null)}
          >
            {tc("close")}
          </Button>
        }
      >
        {previewDiffModal && (
          <DataTable
            data={
              (previewDiffModal.diffs as Array<{
                systemSettingKey: string;
                currentValue: unknown;
                nextValue: unknown;
                applyMode: string;
              }>) ?? []
            }
            rowKey={(d) => d.systemSettingKey}
            columns={[
              {
                key: "key",
                header: tc("code"),
                render: (d) => (
                  <span className="font-mono text-xs">
                    {d.systemSettingKey}
                  </span>
                ),
              },
              {
                key: "cur",
                header: tc("previous"),
                render: (d) => (
                  <span className="font-mono text-xs">
                    {String(d.currentValue)}
                  </span>
                ),
              },
              {
                key: "next",
                header: tc("next"),
                render: (d) => (
                  <span className="font-mono text-xs font-bold">
                    {String(d.nextValue)}
                  </span>
                ),
              },
              {
                key: "mode",
                header: ts("applyMode"),
                render: (d) => <StatusBadge value={d.applyMode} />,
              },
            ]}
          />
        )}
      </Modal>

      {/* Resource Control ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(confirmAction)}
        onClose={() => setConfirmAction(null)}
        title={
          confirmAction?.kind === "MAINTENANCE"
            ? t("maintenanceMode")
            : confirmAction?.kind === "RESTORE_DEFAULTS"
              ? t("restoreDefaults")
              : confirmAction?.kind === "REDRIVE"
                ? t("redriveJob")
                : t("applyProfile")
        }
        description={confirmAction?.profileName ?? ""}
        confirmLabel={tc("confirm")}
        tone={confirmAction?.kind === "MAINTENANCE" ? "danger" : "warning"}
        loading={submitting}
        onConfirm={async () => {
          if (!confirmAction) return;
          if (confirmAction.kind === "MAINTENANCE") {
            await postResourceAction({
              action: "update_setting",
              key: "system.maintenanceMode",
              value: !data?.maintenanceMode,
              reason: "Toggled Maintenance Mode",
            });
          } else if (confirmAction.kind === "RESTORE_DEFAULTS") {
            await postResourceAction({ action: "restore_defaults" });
          } else if (confirmAction.kind === "APPLY_PROFILE") {
            await postResourceAction({
              action: "apply_profile",
              profileName: confirmAction.profileName,
              reason: "Applied performance profile",
              ...(confirmAction.profileName === "Custom"
                ? {
                    customSettings: {
                      workerConcurrency: customWorkerConcurrency,
                      syncIntervalSeconds: customSyncInterval,
                    },
                  }
                : {}),
            });
          } else if (confirmAction.kind === "REDRIVE") {
            await fetch("/api/v1/admin/operations", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "redrive_dlq",
                jobId: confirmAction.jobId,
                targetQueue: "proc.ingest",
              }),
            });
            await loadAll();
          }
          toast("success", tc("operationSucceeded"));
          setConfirmAction(null);
        }}
      />
    </div>
  );
}

export default function SystemResourcesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <SystemResourcesWorkspace />
    </Suspense>
  );
}
