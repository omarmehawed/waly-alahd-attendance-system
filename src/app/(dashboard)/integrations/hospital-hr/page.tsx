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
  Input,
  Select,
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

function IntegrationsWorkspace() {
  const t = useTranslations("integrations");
  const tp = useTranslations("periods");
  const ts = useTranslations("sources");
  const tc = useTranslations("common");
  const { translateStatus, formatDateTime } = useEnumTranslator();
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

  // Structured HR Sync Modal (Clean Empty Form — Zero Prefilled Sample Employee!)
  const [syncModal, setSyncModal] = useState<{
    hospitalStaffId: string;
    employeeCode: string;
    fullNameAr: string;
    fullName: string;
    staffType: string;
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

  async function submitHrSync(e: FormEvent) {
    e.preventDefault();
    if (!syncModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/integrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "BULK_SYNC_FIXTURE",
          organizationId: orgId,
          employees: [
            {
              hospital_staff_id: syncModal.hospitalStaffId,
              employee_code: syncModal.employeeCode,
              full_name: syncModal.fullName,
              full_name_ar: syncModal.fullNameAr,
              staff_type: syncModal.staffType,
              status: "active",
              updated_at: new Date().toISOString(),
              event_version: 1,
            },
          ],
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setSyncModal(null);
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
                onClick={async () => {
                  await fetch("/api/v1/integrations", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ op: "DISPATCH_OUTBOX" }),
                  });
                  toast("success", tc("operationSucceeded"));
                  await loadAll();
                }}
              >
                {t("dispatchOutbox")}
              </Button>
            ) : (
              <Button
                onClick={() =>
                  setSyncModal({
                    hospitalStaffId: "",
                    employeeCode: "",
                    fullNameAr: "",
                    fullName: "",
                    staffType: "MEDICAL",
                  })
                }
              >
                {t("runBulkSync")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "hospitalHr", label: t("tabs.hospitalHr") },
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEventDrawer(w)}
                    >
                      {tc("viewDetails")}
                    </Button>
                  ),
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
                header: tc("status"),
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <DataCard title={t("transactionalOutbox")}>
            <DataTable
              data={outbox}
              rowKey={(o) => String(o.id)}
              columns={[
                {
                  key: "topic",
                  header: tc("name"),
                  render: (o) => (
                    <span className="font-mono font-semibold">
                      {String(o.topic)}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (o) => <StatusBadge value={String(o.status)} />,
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (o) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEventDrawer(o)}
                    >
                      {tc("viewDetails")}
                    </Button>
                  ),
                },
              ]}
            />
          </DataCard>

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
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEventDrawer(w)}
                    >
                      {tc("viewDetails")}
                    </Button>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {/* Structured HR Sync Modal */}
      <Modal
        open={Boolean(syncModal)}
        onClose={() => setSyncModal(null)}
        title={t("runBulkSync")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setSyncModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="hr-sync-form" loading={submitting}>
              {tc("confirm")}
            </Button>
          </>
        }
      >
        {syncModal && (
          <form
            id="hr-sync-form"
            onSubmit={submitHrSync}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <FormField label="HMS ID" required>
              <Input
                required
                value={syncModal.hospitalStaffId}
                onChange={(e) =>
                  setSyncModal({
                    ...syncModal,
                    hospitalStaffId: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tc("code")} required>
              <Input
                required
                value={syncModal.employeeCode}
                onChange={(e) =>
                  setSyncModal({ ...syncModal, employeeCode: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={syncModal.fullNameAr}
                onChange={(e) =>
                  setSyncModal({ ...syncModal, fullNameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={syncModal.fullName}
                onChange={(e) =>
                  setSyncModal({ ...syncModal, fullName: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Create API Credential Modal */}
      <Modal
        open={Boolean(credModal)}
        onClose={() => setCredModal(null)}
        title={t("generateApiKey")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setCredModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="cred-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {credModal && (
          <form
            id="cred-form"
            onSubmit={submitCredential}
            className="space-y-4"
          >
            <FormField label={tc("name")} required>
              <Input
                required
                value={credModal.name}
                onChange={(e) =>
                  setCredModal({ ...credModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("status")} required>
              <Select
                value={credModal.kind}
                onChange={(e) =>
                  setCredModal({
                    ...credModal,
                    kind: e.target.value as "HOSPITAL_HR",
                  })
                }
              >
                <option value="HOSPITAL_HR">
                  {translateStatus("HOSPITAL_HR")}
                </option>
                <option value="PAYROLL">PAYROLL</option>
                <option value="GENERIC">GENERIC</option>
              </Select>
            </FormField>
          </form>
        )}
      </Modal>

      {/* Rotate Key ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(rotateTarget)}
        onClose={() => setRotateTarget(null)}
        title={t("rotateKey")}
        description={rotateTarget?.name ?? ""}
        confirmLabel={t("rotateKey")}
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
                name: `${rotateTarget.name}-rotated`,
                kind: rotateTarget.kind,
                rotateCredentialId: rotateTarget.id,
              }),
            }).then((r) => r.json());
            if (res.ok) {
              setCreatedOnce(res.data);
              toast("success", tc("operationSucceeded"));
              setRotateTarget(null);
              await loadAll();
            }
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Integration Event Drawer */}
      <Drawer
        open={Boolean(eventDrawer)}
        onClose={() => setEventDrawer(null)}
        title={tc("viewDetails")}
      >
        {eventDrawer && <TechnicalDetails data={eventDrawer} />}
      </Drawer>
    </div>
  );
}

export default function HospitalHrIntegrationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <IntegrationsWorkspace />
    </Suspense>
  );
}
