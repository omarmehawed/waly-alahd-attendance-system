"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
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
  Skeleton,
} from "@/components/ui/enterprise";
import { ConfirmDialog, TechnicalDetails } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { ManualImportWizard } from "@/components/domain/manual-import-wizard";
import { DataCoveragePanel } from "@/components/domain/data-coverage-panel";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface SourceCardItem {
  id: string;
  kind: "ZKBIO_TIME" | "ADMS_PUSH" | "MANUAL_FILE_IMPORT";
  name: string;
  description: string | null;
  configured: boolean;
  runtimeState: string;
  lastSuccessAt: string | null;
  receivedCount: string;
  errorCount: string;
  healthStatus: string;
}

function DataSourcesWorkspace() {
  const t = useTranslations("sources");
  const tc = useTranslations("common");
  const { translateStatus, formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "activeSource";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/sources?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [orgId, setOrgId] = useState("");
  const [activeMode, setActiveMode] = useState("DISABLED");
  const [configVersion, setConfigVersion] = useState(1);
  const [sources, setSources] = useState<SourceCardItem[]>([]);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [agents, setAgents] = useState<Array<Record<string, unknown>>>([]);
  const [admsDiag, setAdmsDiag] = useState<Record<string, unknown>>({});

  // ZKBio config form (starts clean — zero prefilled dev strings!)
  const [baseUrl, setBaseUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [agentName, setAgentName] = useState("");
  const [probeResult, setProbeResult] = useState<Record<string, unknown> | null>(
    null,
  );
  const [agentCreds, setAgentCreds] = useState<Record<string, unknown> | null>(
    null,
  );

  // Switch confirmation
  const [switchTarget, setSwitchTarget] = useState<
    "DISABLED" | "ZKBIO_TIME" | "ADMS_PUSH" | "MANUAL_FILE_IMPORT" | null
  >(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, s] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/sources").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (s.ok) {
        setActiveMode(s.data.active.mode);
        setConfigVersion(s.data.active.configVersion);
        setSources(s.data.sources ?? []);
        setHistory(s.data.history ?? []);
        setAgents(s.data.agents ?? []);
        setAdmsDiag(s.data.admsDiagnostics ?? {});
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function testZkbioConnection() {
    if (!baseUrl.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "TEST_ZKBIO",
          baseUrl,
          apiToken: apiToken || undefined,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setProbeResult(res.data);
      toast("success", tc("operationSucceeded"));
    } finally {
      setSubmitting(false);
    }
  }

  async function saveZkbioConfig(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CONFIGURE",
          data: {
            kind: "ZKBIO_TIME",
            config: { baseUrl },
            secretToken: apiToken || undefined,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setApiToken("");
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function registerAgent(e: FormEvent) {
    e.preventDefault();
    if (!agentName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "REGISTER_AGENT",
          organizationId: orgId || undefined,
          name: agentName.trim(),
          syncIntervalSeconds: 300,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setAgentCreds(res.data);
      setAgentName("");
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  const tabForKind: Record<string, string> = {
    ZKBIO_TIME: "zkbioTime",
    ADMS_PUSH: "adms",
    MANUAL_FILE_IMPORT: "manualImport",
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            <StatusBadge value={activeMode} />
            <span className="font-mono text-xs text-slate-500">
              v{configVersion}
            </span>
            {activeMode !== "DISABLED" && (
              <Button
                variant="danger"
                onClick={() => setSwitchTarget("DISABLED")}
              >
                {t("disableAcquisition")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "activeSource", label: t("tabs.activeSource") },
          { key: "zkbioTime", label: t("tabs.zkbioTime") },
          { key: "adms", label: t("tabs.adms") },
          { key: "manualImport", label: t("tabs.manualImport") },
          {
            key: "syncHistory",
            label: t("tabs.syncHistory"),
            badge: history.length,
          },
          { key: "dataCoverage", label: t("tabs.dataCoverage") },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "activeSource" ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950">
            {t("exclusiveBanner")}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {sources.map((src) => {
              const isActive = activeMode === src.kind;
              return (
                <div
                  key={src.id}
                  className={`rounded-xl border-2 bg-white p-5 shadow-2xs flex flex-col justify-between gap-4 transition-all ${
                    isActive
                      ? "border-emerald-600 ring-2 ring-emerald-100"
                      : "border-slate-200"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <StatusBadge value={src.kind} />
                      <StatusBadge value={isActive ? "ACTIVE" : "INACTIVE"} />
                    </div>
                    <h2 className="text-base font-bold text-slate-900">
                      {translateStatus(src.kind)}
                    </h2>

                    <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-3 text-xs">
                      <div>
                        <span className="text-slate-500">
                          {t("configured")}:
                        </span>{" "}
                        <strong>
                          {src.configured ? tc("yes") : tc("no")}
                        </strong>
                      </div>
                      <div>
                        <StatusBadge value={src.healthStatus} />
                      </div>
                      <div>
                        <span className="text-slate-500">
                          {t("receivedEvents")}:
                        </span>{" "}
                        <strong className="font-mono">{src.receivedCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-500">
                          {t("syncErrors")}:
                        </span>{" "}
                        <strong className="font-mono">{src.errorCount}</strong>
                      </div>
                      <div className="col-span-2">
                        <span className="text-slate-500">
                          {t("lastSuccess")}:
                        </span>{" "}
                        <span className="font-mono text-[11px]">
                          {formatDateTime(src.lastSuccessAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setTab(tabForKind[src.kind] ?? "activeSource")}
                    >
                      {tc("edit")}
                    </Button>
                    {!isActive && (
                      <Button
                        size="sm"
                        onClick={() => setSwitchTarget(src.kind)}
                      >
                        {t("activateExclusively")}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : activeTab === "zkbioTime" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <DataCard title={t("tabs.zkbioTime")}>
            <form onSubmit={saveZkbioConfig} className="space-y-4">
              <FormField label={t("zkbioServerUrl")} required>
                <Input
                  required
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://192.168.1.50:8090"
                />
              </FormField>
              <FormField label={t("zkbioApiToken")}>
                <Input
                  type="password"
                  value={apiToken}
                  onChange={(e) => setApiToken(e.target.value)}
                />
              </FormField>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  loading={submitting}
                  onClick={() => void testZkbioConnection()}
                >
                  {t("testCompatibility")}
                </Button>
                <Button type="submit" loading={submitting}>
                  {tc("save")}
                </Button>
              </div>
            </form>

            {probeResult && (
              <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    {t("testCompatibility")}
                  </span>
                  <StatusBadge
                    value={probeResult.reachable ? "ONLINE" : "OFFLINE"}
                  />
                </div>
                <TechnicalDetails data={probeResult} />
              </div>
            )}
          </DataCard>

          <DataCard title={t("registerLocalAgent")}>
            <form onSubmit={registerAgent} className="flex gap-2 mb-4">
              <Input
                required
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder={t("agentName")}
              />
              <Button type="submit" loading={submitting}>
                {tc("add")}
              </Button>
            </form>

            {agentCreds && (
              <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs space-y-1.5">
                <div className="font-semibold text-amber-950">
                  {t("oneTimeCredentialsWarning")}
                </div>
                <div className="font-mono break-all">
                  AGENT_API_KEY={String(agentCreds.agentApiKeyOnce)}
                </div>
                <div className="font-mono break-all">
                  AGENT_HMAC_SECRET={String(agentCreds.agentHmacSecretOnce)}
                </div>
              </div>
            )}

            <DataTable
              data={agents}
              rowKey={(ag) => String(ag.id)}
              columns={[
                {
                  key: "name",
                  header: tc("name"),
                  render: (ag) => (
                    <span className="font-medium text-slate-900">
                      {String(ag.name)}
                    </span>
                  ),
                },
                {
                  key: "prefix",
                  header: tc("code"),
                  render: (ag) => (
                    <span className="font-mono text-xs">
                      {String(ag.agentKeyPrefix)}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (ag) => <StatusBadge value={String(ag.status)} />,
                },
              ]}
            />
          </DataCard>
        </div>
      ) : activeTab === "adms" ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            {t("admsSafetyNote")}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            {[
              "/iclock/cdata",
              "/iclock/getrequest",
              "/iclock/devicecmd",
              "/iclock/ping",
            ].map((ep) => (
              <StatCard
                key={ep}
                label={t("admsEndpointsTitle")}
                value={ep}
                tone="sky"
              />
            ))}
          </div>

          <DataCard title={t("admsEndpointsTitle")}>
            <TechnicalDetails data={admsDiag} />
          </DataCard>
        </div>
      ) : activeTab === "manualImport" ? (
        <ManualImportWizard />
      ) : activeTab === "syncHistory" ? (
        <DataCard title={t("cutoverHistory")}>
          <DataTable
            data={history}
            rowKey={(h) => String(h.id)}
            columns={[
              {
                key: "time",
                header: tc("createdAt"),
                render: (h) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(h.cutoverAt ?? h.startedAt))}
                  </span>
                ),
              },
              {
                key: "transition",
                header: tc("status"),
                render: (h) => (
                  <div className="flex items-center gap-2">
                    <StatusBadge value={String(h.fromMode)} />
                    <span>→</span>
                    <StatusBadge value={String(h.toMode)} />
                  </div>
                ),
              },
              {
                key: "ver",
                header: tc("version"),
                render: (h) => (
                  <span className="font-mono text-xs">
                    v{String(h.fromConfigVersion)} → v
                    {String(h.toConfigVersion)}
                  </span>
                ),
              },
              {
                key: "reason",
                header: tc("reason"),
                render: (h) => String(h.reason ?? "—"),
              },
              {
                key: "status",
                header: tc("status"),
                render: (h) => <StatusBadge value={String(h.status)} />,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCoveragePanel />
      )}

      {/* Atomic Source Switch ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(switchTarget)}
        onClose={() => setSwitchTarget(null)}
        title={t("confirmSwitchTitle")}
        description={
          switchTarget
            ? t("confirmSwitchDesc", {
                target: translateStatus(switchTarget),
              })
            : ""
        }
        confirmLabel={tc("confirm")}
        tone={switchTarget === "DISABLED" ? "danger" : "warning"}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!switchTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/sources", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "SWITCH_MODE",
                targetMode: switchTarget,
                reason: reason || "Operational cutover",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setSwitchTarget(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function SourceManagerPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <DataSourcesWorkspace />
    </Suspense>
  );
}
