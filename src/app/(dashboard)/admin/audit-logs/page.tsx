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
  Skeleton,
} from "@/components/ui/enterprise";
import { Drawer, TechnicalDetails } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function AuditHistoryWorkspace() {
  const t = useTranslations("audit");
  const tc = useTranslations("common");
  const { formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "auditLogs";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/admin/audit-logs?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [chain, setChain] = useState<Record<string, unknown> | null>(null);
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [settingChanges, setSettingChanges] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [deviceVersions, setDeviceVersions] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [policyVersions, setPolicyVersions] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [inspected, setInspected] = useState<Record<string, unknown> | null>(
    null,
  );

  const loadAll = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/admin/operations?view=audit&limit=150").then(
        (r) => r.json(),
      );
      if (res.ok) {
        setChain(res.data.chainVerification ?? null);
        setLogs(res.data.auditLogs ?? []);
        setSettingChanges(res.data.settingChanges ?? []);
        setDeviceVersions(res.data.deviceVersions ?? []);
        setPolicyVersions(res.data.policyVersions ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function verifyChain() {
    setVerifying(true);
    try {
      const res = await fetch("/api/v1/admin/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_audit_chain", limit: 1000 }),
      }).then((r) => r.json());
      if (res.ok) {
        setChain(res.data);
        toast("success", t("chainIntact"));
      }
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Button loading={verifying} onClick={() => void verifyChain()}>
            {t("verifyChain")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "auditLogs",
            label: t("tabs.auditLogs"),
            badge: logs.length,
          },
          {
            key: "configHistory",
            label: t("tabs.configHistory"),
            badge: settingChanges.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "auditLogs" ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label={tc("status")}
              value={chain?.valid ? t("chainIntact") : t("chainBroken")}
              tone={chain?.valid ? "emerald" : "rose"}
            />
            <StatCard
              label={tc("totalRecords", {
                count: Number(chain?.verifiedCount ?? 0),
              })}
              value={Number(chain?.verifiedCount ?? 0)}
              tone="sky"
            />
            <StatCard
              label={t("hashDigest")}
              value={
                chain?.headHash
                  ? `${String(chain.headHash).slice(0, 14)}…`
                  : "GENESIS"
              }
            />
          </div>

          <DataCard title={t("tabs.auditLogs")}>
            <DataTable
              data={logs}
              rowKey={(l) => String(l.id)}
              searchFn={(l, q) =>
                String(l.action).toLowerCase().includes(q) ||
                String(l.entityType).toLowerCase().includes(q)
              }
              columns={[
                {
                  key: "time",
                  header: tc("createdAt"),
                  render: (l) => (
                    <span className="font-mono text-xs">
                      {formatDateTime(String(l.createdAt))}
                    </span>
                  ),
                },
                {
                  key: "actor",
                  header: t("actor"),
                  render: (l) => <StatusBadge value={String(l.actorType)} />,
                },
                {
                  key: "action",
                  header: t("action"),
                  render: (l) => (
                    <span className="font-mono font-semibold text-emerald-800">
                      {String(l.action)}
                    </span>
                  ),
                },
                {
                  key: "entity",
                  header: t("entity"),
                  render: (l) => String(l.entityType),
                },
                {
                  key: "hash",
                  header: t("hashDigest"),
                  render: (l) => (
                    <span className="font-mono text-xs text-slate-500">
                      {String(l.hash).slice(0, 14)}…
                    </span>
                  ),
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (l) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setInspected(l)}
                    >
                      {t("inspectEntry")}
                    </Button>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      ) : (
        <div className="space-y-6">
          <DataCard title={t("tabs.configHistory")}>
            <DataTable
              data={settingChanges}
              rowKey={(c) => String(c.id)}
              columns={[
                {
                  key: "time",
                  header: tc("createdAt"),
                  render: (c) => (
                    <span className="font-mono text-xs">
                      {formatDateTime(String(c.createdAt))}
                    </span>
                  ),
                },
                {
                  key: "key",
                  header: tc("code"),
                  render: (c) => (
                    <span className="font-mono font-semibold">
                      {String(c.key)}
                    </span>
                  ),
                },
                {
                  key: "old",
                  header: tc("previous"),
                  render: (c) => (
                    <span className="font-mono text-xs text-slate-500">
                      {String(c.oldValue ?? "—")}
                    </span>
                  ),
                },
                {
                  key: "new",
                  header: tc("next"),
                  render: (c) => (
                    <span className="font-mono text-xs font-bold">
                      {String(c.newValue ?? "—")}
                    </span>
                  ),
                },
                {
                  key: "reason",
                  header: tc("reason"),
                  render: (c) => String(c.reason ?? "—"),
                },
              ]}
            />
          </DataCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title="Devices">
              <DataTable
                data={deviceVersions}
                rowKey={(v) => String(v.id)}
                columns={[
                  {
                    key: "dev",
                    header: tc("code"),
                    render: (v) => {
                      const d = v.device as { code?: string } | undefined;
                      return (
                        <span className="font-mono font-bold">
                          {d?.code ?? "—"} v{String(v.version)}
                        </span>
                      );
                    },
                  },
                  {
                    key: "mode",
                    header: tc("status"),
                    render: (v) => <StatusBadge value={String(v.mode)} />,
                  },
                ]}
              />
            </DataCard>

            <DataCard title="Policies">
              <DataTable
                data={policyVersions}
                rowKey={(v) => String(v.id)}
                columns={[
                  {
                    key: "pol",
                    header: tc("code"),
                    render: (v) => {
                      const p = v.policy as { code?: string } | undefined;
                      return (
                        <span className="font-mono font-bold">
                          {p?.code ?? "—"} v{String(v.version)}
                        </span>
                      );
                    },
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (v) => <StatusBadge value={String(v.status)} />,
                  },
                ]}
              />
            </DataCard>
          </div>
        </div>
      )}

      {/* Audit Entry Drawer */}
      <Drawer
        open={Boolean(inspected)}
        onClose={() => setInspected(null)}
        title={t("inspectEntry")}
        subtitle={inspected ? String(inspected.action) : ""}
      >
        {inspected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-slate-500">{t("action")}</div>
                <div className="mt-1 font-mono font-bold">
                  {String(inspected.action)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("entity")}</div>
                <div className="mt-1 font-semibold">
                  {String(inspected.entityType)}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">{t("hashDigest")}</div>
                <div className="mt-1 font-mono break-all">
                  {String(inspected.hash)}
                </div>
              </div>
            </div>
            <TechnicalDetails data={inspected} />
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function AuditLogsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <AuditHistoryWorkspace />
    </Suspense>
  );
}
