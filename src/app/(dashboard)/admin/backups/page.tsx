"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Select,
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal, ConfirmDialog } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function BackupAndRestoreWorkspace() {
  const t = useTranslations("audit");
  const tc = useTranslations("common");
  const { formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "backups";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/admin/backups?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [backups, setBackups] = useState<Array<Record<string, unknown>>>([]);
  const [retentionPolicies, setRetentionPolicies] = useState<
    Array<Record<string, unknown>>
  >([]);

  const [backupModal, setBackupModal] = useState<{
    kind: "FULL" | "SCHEMA" | "DATA";
    encrypt: boolean;
  } | null>(null);
  const [confirmRetentionRun, setConfirmRetentionRun] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/admin/operations?view=backups").then(
        (r) => r.json(),
      );
      if (res.ok) {
        setBackups(res.data.backups ?? []);
        setRetentionPolicies(res.data.retentionPolicies ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function submitCreateBackup(e: FormEvent) {
    e.preventDefault();
    if (!backupModal) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/admin/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_backup",
          kind: backupModal.kind,
          encrypt: backupModal.encrypt,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setBackupModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("backupsTitle")}
        subtitle={t("backupsSubtitle")}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmRetentionRun(true)}
            >
              {t("runRetention")}
            </Button>
            <Button
              onClick={() => setBackupModal({ kind: "FULL", encrypt: true })}
            >
              {t("createBackup")}
            </Button>
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "backups",
            label: t("backupTabs.backups"),
            badge: backups.length,
          },
          {
            key: "retention",
            label: t("backupTabs.retention"),
            badge: retentionPolicies.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "backups" ? (
        <DataCard title={t("backupTabs.backups")}>
          <DataTable
            data={backups}
            rowKey={(b) => String(b.id)}
            columns={[
              {
                key: "started",
                header: tc("createdAt"),
                render: (b) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(b.startedAt))}
                  </span>
                ),
              },
              {
                key: "kind",
                header: tc("name"),
                render: (b) => (
                  <span className="font-mono font-bold">{String(b.kind)}</span>
                ),
              },
              {
                key: "enc",
                header: t("encryptBackup"),
                render: (b) => (b.encrypted ? "AES-256-GCM" : "SQL"),
              },
              {
                key: "checksum",
                header: t("hashDigest"),
                render: (b) => (
                  <span className="font-mono text-xs text-slate-500">
                    {b.checksum ? `${String(b.checksum).slice(0, 14)}…` : "—"}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (b) => <StatusBadge value={String(b.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (b) =>
                  b.status === "SUCCEEDED" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const res = await fetch("/api/v1/admin/operations", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "verify_or_restore_backup",
                            backupId: b.id,
                            mode: "VERIFY_ONLY",
                          }),
                        }).then((r) => r.json());
                        if (res.ok) {
                          toast("success", tc("operationSucceeded"));
                        } else {
                          toast(
                            "error",
                            res.error?.message ?? tc("operationFailed"),
                          );
                        }
                      }}
                    >
                      {t("verifyChecksum")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("backupTabs.retention")}>
          <DataTable
            data={retentionPolicies}
            rowKey={(p) => String(p.id)}
            columns={[
              {
                key: "dataset",
                header: tc("code"),
                render: (p) => (
                  <span className="font-mono font-bold">
                    {String(p.dataset)}
                  </span>
                ),
              },
              {
                key: "days",
                header: t("retainDays"),
                render: (p) => (
                  <span className="font-mono">{String(p.retainDays)}</span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (p) => (
                  <StatusBadge value={p.enabled ? "ACTIVE" : "DISABLED"} />
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (p) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await fetch("/api/v1/admin/operations", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "update_retention",
                          dataset: p.dataset,
                          retainDays: p.retainDays,
                          enabled: !p.enabled,
                        }),
                      });
                      toast("success", tc("operationSucceeded"));
                      await loadAll();
                    }}
                  >
                    {p.enabled ? tc("deactivate") : tc("activate")}
                  </Button>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Create Backup Modal */}
      <Modal
        open={Boolean(backupModal)}
        onClose={() => setBackupModal(null)}
        title={t("createBackup")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setBackupModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="backup-form" loading={submitting}>
              {tc("confirm")}
            </Button>
          </>
        }
      >
        {backupModal && (
          <form
            id="backup-form"
            onSubmit={submitCreateBackup}
            className="space-y-4"
          >
            <FormField label={tc("name")}>
              <Select
                value={backupModal.kind}
                onChange={(e) =>
                  setBackupModal({
                    ...backupModal,
                    kind: e.target.value as "FULL",
                  })
                }
              >
                <option value="FULL">FULL</option>
                <option value="SCHEMA">SCHEMA</option>
                <option value="DATA">DATA</option>
              </Select>
            </FormField>
            <Switch
              checked={backupModal.encrypt}
              onChange={(next) =>
                setBackupModal({ ...backupModal, encrypt: next })
              }
              label={t("encryptBackup")}
            />
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmRetentionRun}
        onClose={() => setConfirmRetentionRun(false)}
        title={t("runRetention")}
        description=""
        confirmLabel={tc("confirm")}
        tone="warning"
        loading={submitting}
        onConfirm={async () => {
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/admin/operations", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "run_retention" }),
            }).then((r) => r.json());
            if (res.ok) {
              toast("success", tc("operationSucceeded"));
              setConfirmRetentionRun(false);
              await loadAll();
            }
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function BackupsAndRetentionPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <BackupAndRestoreWorkspace />
    </Suspense>
  );
}
