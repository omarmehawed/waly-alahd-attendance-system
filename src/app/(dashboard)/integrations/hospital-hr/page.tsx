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
  Select,
  Textarea,
  Switch,
  Skeleton,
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

interface HrOverviewData {
  connection: {
    id: string;
    apiBaseUrl: string | null;
    authHeaderName: string;
    hasApiKey: boolean;
    apiKeyFingerprint: string | null;
    hasWebhookSecret: boolean;
    webhookSecretFingerprint: string | null;
    syncBranches: boolean;
    syncDepartments: boolean;
    syncJobTitles: boolean;
    enabled: boolean;
    lastTestedAt: string | null;
    lastTestStatus: string | null;
    lastTestMessage: string | null;
    lastSyncAt: string | null;
    lastSyncSummary: Record<string, unknown> | null;
  } | null;
  stats: {
    lastSuccessfulSyncAt: string | null;
    importedEmployees: number;
    updatedEmployees: number;
    inactiveEmployees: number;
    missingEmployees: number;
    conflictingIdentities: number;
    failedRecords: number;
  };
  conflicts: Array<Record<string, unknown>>;
  reconciliationRuns: Array<Record<string, unknown>>;
}

function IntegrationsWorkspace() {
  const t = useTranslations("integrations");
  const tp = useTranslations("periods");
  const ts = useTranslations("sources");
  const tc = useTranslations("common");
  const { translateStatus, formatDateTime, formatNumber } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "hospitalHr";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/integrations/hospital-hr?${p.toString()}`, {
      scroll: false,
    });
  };

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [hrOverview, setHrOverview] = useState<HrOverviewData | null>(null);
  const [fieldMappings, setFieldMappings] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [webhooks, setWebhooks] = useState<Array<Record<string, unknown>>>([]);
  const [outbox, setOutbox] = useState<Array<Record<string, unknown>>>([]);
  const [credentials, setCredentials] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [periods, setPeriods] = useState<Array<Record<string, unknown>>>([]);
  const [payrollBatches, setPayrollBatches] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState("");

  const [connModal, setConnModal] = useState<{
    apiBaseUrl: string;
    authHeaderName: string;
    apiKey: string;
    webhookSecret: string;
    syncBranches: boolean;
    syncDepartments: boolean;
    syncJobTitles: boolean;
    enabled: boolean;
  } | null>(null);

  const [initialSyncModal, setInitialSyncModal] = useState<{
    mode: "EXTERNAL_API" | "SIGNED_EXPORT_PACKAGE";
    exportPackageJson: string;
    signatureHeader: string;
    timestampHeader: string;
  } | null>(null);

  const [credModal, setCredModal] = useState<{
    name: string;
    kind: "HOSPITAL_HR" | "PAYROLL" | "GENERIC";
  } | null>(null);
  const [createdOnce, setCreatedOnce] = useState<Record<string, unknown> | null>(
    null,
  );
  const [rotateTarget, setRotateTarget] = useState<{
    id: string;
    name: string;
    kind: string;
  } | null>(null);

  const [eventDrawer, setEventDrawer] = useState<Record<string, unknown> | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, ig, rec] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/integrations").then((r) => r.json()),
        fetch("/api/v1/recalculation").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (ig.ok) {
        setHrOverview((ig.data.hrOverview as HrOverviewData) ?? null);
        setFieldMappings(ig.data.fieldMappings ?? []);
        setWebhooks(ig.data.webhooks ?? []);
        setOutbox(ig.data.outbox ?? []);
        setCredentials(ig.data.credentials ?? []);
        setPayrollBatches(ig.data.payrollBatches ?? []);
      }
      if (rec.ok) {
        const list = rec.data.periods ?? [];
        setPeriods(list);
        if (!selectedPeriodId && list[0]) {
          setSelectedPeriodId(String(list[0].id));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [selectedPeriodId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function openConnectionConfig() {
    const c = hrOverview?.connection;
    setConnModal({
      apiBaseUrl: c?.apiBaseUrl ?? "",
      authHeaderName: c?.authHeaderName ?? "Authorization",
      apiKey: "",
      webhookSecret: "",
      syncBranches: c?.syncBranches ?? true,
      syncDepartments: c?.syncDepartments ?? true,
      syncJobTitles: c?.syncJobTitles ?? true,
      enabled: c?.enabled ?? true,
    });
  }

  async function submitSaveConnection(e: FormEvent) {
    e.preventDefault();
    if (!connModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SAVE_HR_CONNECTION",
          data: {
            organizationId: orgId,
            apiBaseUrl: connModal.apiBaseUrl.trim() || null,
            authHeaderName: connModal.authHeaderName.trim() || "Authorization",
            ...(connModal.apiKey.trim()
              ? { apiKey: connModal.apiKey.trim() }
              : {}),
            ...(connModal.webhookSecret.trim()
              ? { webhookSecret: connModal.webhookSecret.trim() }
              : {}),
            syncBranches: connModal.syncBranches,
            syncDepartments: connModal.syncDepartments,
            syncJobTitles: connModal.syncJobTitles,
            enabled: connModal.enabled,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setConnModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTestConnection() {
    if (!orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "TEST_HR_CONNECTION",
          organizationId: orgId,
        }),
      }).then((r) => r.json());
      if (!res.ok || !res.data?.ok) {
        toast(
          "error",
          res.data?.message ?? res.error?.message ?? tc("operationFailed"),
        );
      } else {
        toast("success", String(res.data.message));
      }
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReconcileOnDemand() {
    if (!orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "RECONCILE_HR",
          organizationId: orgId,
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

  async function submitInitialSync(e: FormEvent) {
    e.preventDefault();
    if (!initialSyncModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "RUN_INITIAL_HR_SYNC",
          data: {
            organizationId: orgId,
            mode: initialSyncModal.mode,
            exportPackageJson: initialSyncModal.exportPackageJson || undefined,
            signatureHeader: initialSyncModal.signatureHeader || undefined,
            timestampHeader: initialSyncModal.timestampHeader || undefined,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setInitialSyncModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePackageFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !initialSyncModal) return;
    const text = await file.text();
    setInitialSyncModal({ ...initialSyncModal, exportPackageJson: text });
  }

  async function handleRetryWebhook(inboxId: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "RETRY_FAILED_WEBHOOK",
          inboxId,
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

  async function handleResolveConflict(
    conflictId: string,
    resolution: "LINK_EXISTING" | "IGNORE",
  ) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "RESOLVE_HR_CONFLICT",
          data: { conflictId, resolution },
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

  async function submitCredential(e: FormEvent) {
    e.preventDefault();
    if (!credModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CREATE_CREDENTIAL",
          organizationId: orgId,
          name: credModal.name,
          kind: credModal.kind,
          scopes: ["integrations:webhook"],
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setCreatedOnce(res.data);
      setCredModal(null);
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  const stats = hrOverview?.stats;
  const conn = hrOverview?.connection;
  const openConflicts = (hrOverview?.conflicts ?? []).filter(
    (c) => c.status === "OPEN",
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {activeTab === "credentials" ? (
              <Button
                onClick={() =>
                  setCredModal({ name: "", kind: "HOSPITAL_HR" })
                }
              >
                {t("generateApiKey")}
              </Button>
            ) : activeTab === "logs" ? (
              <Button
                variant="secondary"
                loading={submitting}
                onClick={async () => {
                  setSubmitting(true);
                  try {
                    const res = await fetch("/api/v1/integrations", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ op: "DISPATCH_OUTBOX" }),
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
                }}
              >
                {t("dispatchOutbox")}
              </Button>
            ) : activeTab === "hospitalHr" ? (
              <>
                <Button
                  variant="outline"
                  onClick={openConnectionConfig}
                  disabled={submitting}
                >
                  {t("configureConnection")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void handleTestConnection()}
                  loading={submitting}
                >
                  {t("testConnection")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void handleReconcileOnDemand()}
                  disabled={submitting}
                >
                  {t("reconcileDirectory")}
                </Button>
                <Button
                  onClick={() =>
                    setInitialSyncModal({
                      mode: conn?.apiBaseUrl
                        ? "EXTERNAL_API"
                        : "SIGNED_EXPORT_PACKAGE",
                      exportPackageJson: "",
                      signatureHeader: "",
                      timestampHeader: "",
                    })
                  }
                >
                  {t("initialFullSync")}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "hospitalHr",
            label: t("tabs.hospitalHr"),
            badge: openConflicts.length > 0 ? openConflicts.length : undefined,
          },
          {
            key: "hospitalPayroll",
            label: t("tabs.hospitalPayroll"),
            badge: payrollBatches.length,
          },
          {
            key: "credentials",
            label: t("tabs.credentials"),
            badge: credentials.length,
          },
          {
            key: "logs",
            label: t("tabs.logs"),
            badge: webhooks.length + outbox.length,
          },
        ]}
      />

      {createdOnce && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs space-y-1.5">
          <div className="font-semibold text-amber-950">
            {ts("oneTimeCredentialsWarning")}
          </div>
          <div className="font-mono break-all">
            API_KEY={String(createdOnce.apiKeyOnce)}
          </div>
          <div className="font-mono break-all">
            SIGNING_SECRET={String(createdOnce.signingSecretOnce)}
          </div>
        </div>
      )}

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "hospitalHr" ? (
        <div className="space-y-6">
          {/* Synchronization KPI Summary (§02) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={t("importedEmployees")}
              value={formatNumber(stats?.importedEmployees ?? 0)}
              subValue={`${t("updatedEmployees")}: ${formatNumber(stats?.updatedEmployees ?? 0)}`}
              tone="emerald"
            />
            <StatCard
              label={t("inactiveEmployees")}
              value={formatNumber(stats?.inactiveEmployees ?? 0)}
              subValue={`${t("missingEmployees")}: ${formatNumber(stats?.missingEmployees ?? 0)}`}
              tone="slate"
            />
            <StatCard
              label={t("conflictingIdentities")}
              value={formatNumber(stats?.conflictingIdentities ?? 0)}
              subValue={`${t("failedRecords")}: ${formatNumber(stats?.failedRecords ?? 0)}`}
              tone={
                (stats?.conflictingIdentities ?? 0) > 0 ||
                (stats?.failedRecords ?? 0) > 0
                  ? "rose"
                  : "emerald"
              }
            />
            <StatCard
              label={t("lastSuccessfulSync")}
              value={
                stats?.lastSuccessfulSyncAt
                  ? formatDateTime(stats.lastSuccessfulSyncAt)
                  : tc("never")
              }
              subValue={
                conn?.apiBaseUrl
                  ? conn.apiBaseUrl
                  : t("packageOrWebhookMode")
              }
              tone="sky"
            />
          </div>

          {/* Connection Status Banner */}
          <DataCard
            title={t("connectionStatusTitle")}
            actions={
              conn?.lastTestStatus ? (
                <StatusBadge value={conn.lastTestStatus} />
              ) : (
                <StatusBadge value={conn?.apiBaseUrl ? "CONFIGURED" : "STANDBY"} />
              )
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">{t("externalApiUrl")}</div>
                <div className="font-mono font-medium text-slate-900 mt-0.5 break-all">
                  {conn?.apiBaseUrl ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">
                  {t("serverCredentials")}
                </div>
                <div className="text-xs text-slate-800 mt-0.5 space-y-0.5">
                  <div>
                    API Key:{" "}
                    <span className="font-mono">
                      {conn?.apiKeyFingerprint ?? tc("none")}
                    </span>
                  </div>
                  <div>
                    HMAC:{" "}
                    <span className="font-mono">
                      {conn?.webhookSecretFingerprint ?? "ENV Default"}
                    </span>
                  </div>
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{t("webhookEndpoint")}</div>
                <div className="font-mono text-xs text-emerald-800 mt-0.5">
                  POST /api/v1/webhooks/hospital-hr
                </div>
                {conn?.lastTestMessage && (
                  <div className="text-xs text-slate-600 mt-1">
                    {conn.lastTestMessage}
                  </div>
                )}
              </div>
            </div>
          </DataCard>

          {/* Identity Conflicts Resolution Queue */}
          {(hrOverview?.conflicts?.length ?? 0) > 0 && (
            <DataCard title={t("identityConflictsTitle")}>
              <DataTable
                data={hrOverview?.conflicts ?? []}
                rowKey={(c) => String(c.id)}
                columns={[
                  {
                    key: "hmsId",
                    header: "HMS ID",
                    render: (c) => (
                      <span className="font-mono font-semibold">
                        {String(c.hospitalStaffId)}
                      </span>
                    ),
                  },
                  {
                    key: "code",
                    header: tc("code"),
                    render: (c) => (
                      <span className="font-mono">{String(c.employeeCode)}</span>
                    ),
                  },
                  {
                    key: "kind",
                    header: tc("type"),
                    render: (c) => <StatusBadge value={String(c.conflictKind)} />,
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (c) => <StatusBadge value={String(c.status)} />,
                  },
                  {
                    key: "actions",
                    header: tc("actions"),
                    align: "end",
                    render: (c) =>
                      c.status === "OPEN" ? (
                        <div className="inline-flex items-center gap-2">
                          <Button
                            size="sm"
                            onClick={() =>
                              void handleResolveConflict(
                                String(c.id),
                                "LINK_EXISTING",
                              )
                            }
                          >
                            {t("linkExistingEmployee")}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void handleResolveConflict(String(c.id), "IGNORE")
                            }
                          >
                            {tc("ignore")}
                          </Button>
                        </div>
                      ) : null,
                  },
                ]}
              />
            </DataCard>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title={t("webhookInbox")}>
              <DataTable
                data={webhooks}
                rowKey={(w) => String(w.id)}
                columns={[
                  {
                    key: "type",
                    header: tc("name"),
                    render: (w) => (
                      <span className="font-semibold">
                        {String(w.eventType)}
                      </span>
                    ),
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (w) => <StatusBadge value={String(w.status)} />,
                  },
                  {
                    key: "actions",
                    header: tc("actions"),
                    align: "end",
                    render: (w) => (
                      <div className="inline-flex items-center gap-1.5">
                        {(w.status === "FAILED" || w.status === "RECEIVED") && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleRetryWebhook(String(w.id))}
                          >
                            {tc("retry")}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEventDrawer(w)}
                        >
                          {tc("viewDetails")}
                        </Button>
                      </div>
                    ),
                  },
                ]}
              />
            </DataCard>

            <DataCard title={t("syncHistoryTitle")}>
              <DataTable
                data={hrOverview?.reconciliationRuns ?? []}
                rowKey={(r) => String(r.id)}
                columns={[
                  {
                    key: "time",
                    header: tc("createdAt"),
                    render: (r) => (
                      <span className="font-mono text-xs">
                        {formatDateTime(String(r.startedAt))}
                      </span>
                    ),
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (r) => <StatusBadge value={String(r.status)} />,
                  },
                  {
                    key: "details",
                    header: tc("actions"),
                    align: "end",
                    render: (r) => (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEventDrawer(r)}
                      >
                        {tc("viewDetails")}
                      </Button>
                    ),
                  },
                ]}
              />
            </DataCard>
          </div>

          <DataCard title={t("explicitFieldMappings")}>
            <DataTable
              data={fieldMappings}
              rowKey={(m) => String(m.id)}
              columns={[
                {
                  key: "ext",
                  header: "HMS",
                  render: (m) => (
                    <span className="font-mono text-xs font-semibold">
                      {String(m.externalField)}
                    </span>
                  ),
                },
                {
                  key: "int",
                  header: tc("code"),
                  render: (m) => (
                    <span className="font-mono text-xs">
                      {String(m.internalField)}
                    </span>
                  ),
                },
                {
                  key: "req",
                  header: tc("required"),
                  render: (m) => (m.required ? tc("yes") : tc("no")),
                },
              ]}
            />
          </DataCard>
        </div>
      ) : activeTab === "hospitalPayroll" ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <Select
              value={selectedPeriodId}
              onChange={(e) => setSelectedPeriodId(e.target.value)}
              className="w-64"
            >
              {periods.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.code)} ({translateStatus(String(p.status))})
                </option>
              ))}
            </Select>
            <Button
              loading={submitting}
              disabled={!selectedPeriodId}
              onClick={async () => {
                setSubmitting(true);
                try {
                  const res = await fetch("/api/v1/integrations", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      op: "EXPORT_PAYROLL_PERIOD",
                      periodId: selectedPeriodId,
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
              }}
            >
              {tp("exportPayrollBatch")}
            </Button>
          </div>

          <DataCard title={t("tabs.hospitalPayroll")}>
            <DataTable
              data={payrollBatches}
              rowKey={(b) => String(b.id)}
              columns={[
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
                  key: "key",
                  header: tc("code"),
                  render: (b) => (
                    <span className="font-mono text-xs">
                      {String(b.idempotencyKey)}
                    </span>
                  ),
                },
                {
                  key: "count",
                  header: tc("name"),
                  align: "end",
                  render: (b) => (
                    <span className="font-mono font-semibold">
                      {String(b.itemCount)}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (b) => <StatusBadge value={String(b.status)} />,
                },
              ]}
            />
          </DataCard>
        </div>
      ) : activeTab === "credentials" ? (
        <DataCard title={t("tabs.credentials")}>
          <DataTable
            data={credentials}
            rowKey={(c) => String(c.id)}
            columns={[
              {
                key: "name",
                header: tc("name"),
                render: (c) => (
                  <span className="font-semibold text-slate-900">
                    {String(c.name)}
                  </span>
                ),
              },
              {
                key: "prefix",
                header: tc("code"),
                render: (c) => (
                  <span className="font-mono text-xs">
                    {String(c.keyPrefix)}
                  </span>
                ),
              },
              {
                key: "kind",
                header: tc("type"),
                render: (c) => <StatusBadge value={String(c.kind)} />,
              },
              {
                key: "status",
                header: tc("status"),
                render: (c) => <StatusBadge value={String(c.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (c) =>
                  c.status === "ACTIVE" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setRotateTarget({
                          id: String(c.id),
                          name: String(c.name),
                          kind: String(c.kind),
                        })
                      }
                    >
                      {t("rotateKey")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("outboxMessages")}>
          <DataTable
            data={outbox}
            rowKey={(m) => String(m.id)}
            columns={[
              {
                key: "topic",
                header: tc("name"),
                render: (m) => (
                  <span className="font-semibold">{String(m.topic)}</span>
                ),
              },
              {
                key: "key",
                header: tc("code"),
                render: (m) => (
                  <span className="font-mono text-xs">
                    {String(m.idempotencyKey)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (m) => <StatusBadge value={String(m.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (m) => (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEventDrawer(m)}
                  >
                    {tc("viewDetails")}
                  </Button>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Configure External HMS Connection Modal */}
      <Modal
        open={Boolean(connModal)}
        onClose={() => setConnModal(null)}
        title={t("configureConnection")}
        size="lg"
        loading={submitting}
        onSubmit={submitSaveConnection}
      >
        {connModal && (
          <div className="space-y-4">
            <FormField
              label={t("externalApiUrl")}
              hint="https://hms.walyalahd.org"
            >
              <Input
                type="url"
                value={connModal.apiBaseUrl}
                onChange={(e) =>
                  setConnModal({ ...connModal, apiBaseUrl: e.target.value })
                }
                placeholder="https://hms.hospital.local"
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("authHeaderName")}>
                <Input
                  value={connModal.authHeaderName}
                  onChange={(e) =>
                    setConnModal({
                      ...connModal,
                      authHeaderName: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={t("apiKeySecret")}>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={connModal.apiKey}
                  onChange={(e) =>
                    setConnModal({ ...connModal, apiKey: e.target.value })
                  }
                  placeholder={conn?.apiKeyFingerprint ?? "••••••••••••"}
                />
              </FormField>
            </div>
            <FormField label={t("webhookSigningSecret")}>
              <Input
                type="password"
                autoComplete="new-password"
                value={connModal.webhookSecret}
                onChange={(e) =>
                  setConnModal({ ...connModal, webhookSecret: e.target.value })
                }
                placeholder={
                  conn?.webhookSecretFingerprint ?? "Min 16 characters"
                }
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <Switch
                checked={connModal.syncBranches}
                onChange={(v) =>
                  setConnModal({ ...connModal, syncBranches: v })
                }
                label={t("syncBranches")}
              />
              <Switch
                checked={connModal.syncDepartments}
                onChange={(v) =>
                  setConnModal({ ...connModal, syncDepartments: v })
                }
                label={t("syncDepartments")}
              />
              <Switch
                checked={connModal.syncJobTitles}
                onChange={(v) =>
                  setConnModal({ ...connModal, syncJobTitles: v })
                }
                label={t("syncJobTitles")}
              />
              <Switch
                checked={connModal.enabled}
                onChange={(v) => setConnModal({ ...connModal, enabled: v })}
                label={tc("enabled")}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Initial Full Synchronization Modal (External API or Signed Export Package) */}
      <Modal
        open={Boolean(initialSyncModal)}
        onClose={() => setInitialSyncModal(null)}
        title={t("initialFullSync")}
        size="lg"
        loading={submitting}
        onSubmit={submitInitialSync}
        submitLabel={t("startSynchronization")}
      >
        {initialSyncModal && (
          <div className="space-y-4">
            <FormField label={t("syncTransferMethod")}>
              <Select
                value={initialSyncModal.mode}
                onChange={(e) =>
                  setInitialSyncModal({
                    ...initialSyncModal,
                    mode: e.target.value as
                      | "EXTERNAL_API"
                      | "SIGNED_EXPORT_PACKAGE",
                  })
                }
              >
                <option value="EXTERNAL_API">
                  {t("syncViaExternalApi")}
                </option>
                <option value="SIGNED_EXPORT_PACKAGE">
                  {t("syncViaSignedPackage")}
                </option>
              </Select>
            </FormField>

            {initialSyncModal.mode === "SIGNED_EXPORT_PACKAGE" ? (
              <>
                <FormField label={t("uploadExportPackage")}>
                  <Input
                    type="file"
                    accept=".json,application/json"
                    onChange={handlePackageFilePicked}
                  />
                </FormField>
                <FormField label={t("exportPackageContent")} required>
                  <Textarea
                    required
                    rows={5}
                    value={initialSyncModal.exportPackageJson}
                    onChange={(e) =>
                      setInitialSyncModal({
                        ...initialSyncModal,
                        exportPackageJson: e.target.value,
                      })
                    }
                  />
                </FormField>
              </>
            ) : (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950">
                {t("externalApiSyncHint")}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Generate API Credential Modal */}
      <Modal
        open={Boolean(credModal)}
        onClose={() => setCredModal(null)}
        title={t("generateApiKey")}
        loading={submitting}
        onSubmit={submitCredential}
      >
        {credModal && (
          <div className="space-y-4">
            <FormField label={tc("name")} required>
              <Input
                required
                value={credModal.name}
                onChange={(e) =>
                  setCredModal({ ...credModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("type")}>
              <Select
                value={credModal.kind}
                onChange={(e) =>
                  setCredModal({
                    ...credModal,
                    kind: e.target.value as
                      | "HOSPITAL_HR"
                      | "PAYROLL"
                      | "GENERIC",
                  })
                }
              >
                <option value="HOSPITAL_HR">HOSPITAL_HR</option>
                <option value="PAYROLL">PAYROLL</option>
                <option value="GENERIC">GENERIC</option>
              </Select>
            </FormField>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        title={t("rotateKey")}
        description={rotateTarget?.name ?? ""}
        tone="warning"
        loading={submitting}
        onConfirm={async () => {
          if (!rotateTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/integrations", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "CREATE_CREDENTIAL",
                organizationId: orgId,
                name: `${rotateTarget.name} (Rotated)`,
                kind: rotateTarget.kind,
                rotateCredentialId: rotateTarget.id,
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            setCreatedOnce(res.data);
            setRotateTarget(null);
            toast("success", tc("operationSucceeded"));
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />

      <Drawer
        open={Boolean(eventDrawer)}
        onClose={() => setEventDrawer(null)}
        title={tc("viewDetails")}
      >
        {eventDrawer && (
          <div className="space-y-4 text-sm">
            {Boolean(eventDrawer.error) && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                {String(eventDrawer.error)}
              </div>
            )}
            <TechnicalDetails data={eventDrawer} />
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function IntegrationsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <IntegrationsWorkspace />
    </Suspense>
  );
}
