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
  Select,
  Skeleton,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  RowActionsMenu,
  TechnicalDetails,
} from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { DataCoveragePanel } from "@/components/domain/data-coverage-panel";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function PeriodsAndPayrollWorkspace() {
  const t = useTranslations("periods");
  const tc = useTranslations("common");
  const { translateStatus, formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "periods";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/processing/periods?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const ym = today.slice(0, 7);

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [periods, setPeriods] = useState<Array<Record<string, unknown>>>([]);
  const [readiness, setReadiness] = useState<Record<string, unknown> | null>(
    null,
  );
  const [payrollBatches, setPayrollBatches] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState("");

  const [createModal, setCreateModal] = useState<{
    code: string;
    name: string;
    dateFrom: string;
    dateTo: string;
  } | null>(null);

  const [transitionTarget, setTransitionTarget] = useState<{
    periodId: string;
    action: "APPROVE" | "LOCK" | "REOPEN";
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async (periodId?: string) => {
    try {
      const qs = periodId ? `?periodId=${periodId}` : "";
      const [o, r, ig] = await Promise.all([
        fetch("/api/v1/organizations").then((x) => x.json()),
        fetch(`/api/v1/recalculation${qs}`).then((x) => x.json()),
        fetch("/api/v1/integrations").then((x) => x.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (r.ok) {
        const list: Array<Record<string, unknown>> = r.data.periods ?? [];
        setPeriods(list);
        if (r.data.readiness) setReadiness(r.data.readiness);
        if (!periodId && list[0]) setSelectedPeriodId(String(list[0].id));
      }
      if (ig.ok) setPayrollBatches(ig.data.payrollBatches ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function submitCreatePeriod(e: FormEvent) {
    e.preventDefault();
    if (!createModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/recalculation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CREATE_PERIOD",
          organizationId: orgId,
          ...createModal,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setCreateModal(null);
      await loadAll(String(res.data.id));
    } finally {
      setSubmitting(false);
    }
  }

  async function exportPayroll() {
    if (!selectedPeriodId) return;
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
      await loadAll(selectedPeriodId);
    } finally {
      setSubmitting(false);
    }
  }

  const lockedPeriods = periods.filter((p) => p.lockState === "LOCKED");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Button
            onClick={() =>
              setCreateModal({
                code: ym,
                name: ym,
                dateFrom: `${ym}-01`,
                dateTo: today,
              })
            }
          >
            {t("createPeriod")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "periods", label: t("tabs.periods"), badge: periods.length },
          {
            key: "lockedPeriods",
            label: t("tabs.lockedPeriods"),
            badge: lockedPeriods.length,
          },
          { key: "coverage", label: t("tabs.coverage") },
          { key: "payrollReadiness", label: t("tabs.payrollReadiness") },
          {
            key: "payrollExports",
            label: t("tabs.payrollExports"),
            badge: payrollBatches.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "coverage" ? (
        <DataCoveragePanel />
      ) : activeTab === "payrollReadiness" ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <Select
              value={selectedPeriodId}
              onChange={(e) => {
                setSelectedPeriodId(e.target.value);
                void loadAll(e.target.value);
              }}
              className="w-64"
            >
              {periods.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.code)} — {String(p.name)}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadAll(selectedPeriodId)}
            >
              {t("checkReadiness")}
            </Button>
          </div>

          {readiness && (
            <DataCard
              title={`${t("tabs.payrollReadiness")} — ${String(readiness.code ?? "")}`}
              actions={
                <StatusBadge
                  value={readiness.ready ? "READY" : "BLOCKED"}
                />
              }
            >
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <StatCard
                    label={tc("status")}
                    value={translateStatus(
                      readiness.ready ? "READY" : "BLOCKED",
                    )}
                    tone={readiness.ready ? "emerald" : "rose"}
                  />
                  <StatCard
                    label={translateStatus("OPEN")}
                    value={Number(readiness.openExceptions ?? 0)}
                    tone={
                      Number(readiness.openExceptions ?? 0) > 0
                        ? "rose"
                        : "emerald"
                    }
                  />
                  <StatCard
                    label={translateStatus("INCOMPLETE")}
                    value={Number(readiness.incompleteResults ?? 0)}
                    tone={
                      Number(readiness.incompleteResults ?? 0) > 0
                        ? "amber"
                        : "emerald"
                    }
                  />
                  <StatCard
                    label={translateStatus("PENDING_APPROVAL")}
                    value={Number(readiness.pendingApprovals ?? 0)}
                    tone={
                      Number(readiness.pendingApprovals ?? 0) > 0
                        ? "amber"
                        : "emerald"
                    }
                  />
                </div>
                <TechnicalDetails data={readiness} />
              </div>
            </DataCard>
          )}
        </div>
      ) : activeTab === "payrollExports" ? (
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
              onClick={() => void exportPayroll()}
            >
              {t("exportPayrollBatch")}
            </Button>
          </div>

          <DataCard title={t("tabs.payrollExports")}>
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
                  key: "items",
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
      ) : (
        <DataCard
          title={
            activeTab === "lockedPeriods"
              ? t("tabs.lockedPeriods")
              : t("tabs.periods")
          }
        >
          <DataTable
            data={activeTab === "lockedPeriods" ? lockedPeriods : periods}
            rowKey={(p) => String(p.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (p) => (
                  <span className="font-mono font-bold">{String(p.code)}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (p) => String(p.name),
              },
              {
                key: "range",
                header: `${tc("dateFrom")} → ${tc("dateTo")}`,
                render: (p) => (
                  <span className="font-mono text-xs">
                    {String(p.dateFrom).slice(0, 10)} →{" "}
                    {String(p.dateTo).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (p) => (
                  <div className="flex gap-1.5">
                    <StatusBadge value={String(p.status)} />
                    <StatusBadge value={String(p.lockState)} />
                  </div>
                ),
              },
              {
                key: "ver",
                header: tc("version"),
                align: "end",
                render: (p) => (
                  <span className="font-mono text-xs">
                    v{String(p.version)}
                  </span>
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (p) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "readiness",
                        label: t("checkReadiness"),
                        onClick: () => {
                          setSelectedPeriodId(String(p.id));
                          void loadAll(String(p.id));
                          setTab("payrollReadiness");
                        },
                      },
                      {
                        key: "approve",
                        label: t("approvePeriod"),
                        onClick: () =>
                          setTransitionTarget({
                            periodId: String(p.id),
                            action: "APPROVE",
                          }),
                      },
                      p.lockState !== "LOCKED"
                        ? {
                            key: "lock",
                            label: t("lockPeriod"),
                            onClick: () =>
                              setTransitionTarget({
                                periodId: String(p.id),
                                action: "LOCK",
                              }),
                          }
                        : {
                            key: "reopen",
                            label: t("reopenPeriod"),
                            danger: true,
                            onClick: () =>
                              setTransitionTarget({
                                periodId: String(p.id),
                                action: "REOPEN",
                              }),
                          },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Create Attendance Period Modal */}
      <Modal
        open={Boolean(createModal)}
        onClose={() => setCreateModal(null)}
        title={t("createPeriod")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setCreateModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="period-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {createModal && (
          <form
            id="period-form"
            onSubmit={submitCreatePeriod}
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={createModal.code}
                onChange={(e) =>
                  setCreateModal({ ...createModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("name")} required>
              <Input
                required
                value={createModal.name}
                onChange={(e) =>
                  setCreateModal({ ...createModal, name: e.target.value })
                }
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={tc("dateFrom")} required>
                <Input
                  type="date"
                  required
                  value={createModal.dateFrom}
                  onChange={(e) =>
                    setCreateModal({ ...createModal, dateFrom: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <Input
                  type="date"
                  required
                  value={createModal.dateTo}
                  onChange={(e) =>
                    setCreateModal({ ...createModal, dateTo: e.target.value })
                  }
                />
              </FormField>
            </div>
          </form>
        )}
      </Modal>

      {/* Period Lock / Reopen / Approve ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(transitionTarget)}
        onClose={() => setTransitionTarget(null)}
        title={
          transitionTarget?.action === "LOCK"
            ? t("confirmLockTitle")
            : transitionTarget?.action === "REOPEN"
              ? t("confirmReopenTitle")
              : t("approvePeriod")
        }
        description={
          transitionTarget?.action === "LOCK"
            ? t("confirmLockDesc")
            : transitionTarget?.action === "REOPEN"
              ? t("confirmReopenDesc")
              : ""
        }
        confirmLabel={tc("confirm")}
        tone={transitionTarget?.action === "REOPEN" ? "danger" : "warning"}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!transitionTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/recalculation", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "PERIOD_TRANSITION",
                periodId: transitionTarget.periodId,
                action: transitionTarget.action,
                reason: reason || transitionTarget.action,
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              if (res.error?.details?.readiness) {
                setReadiness(res.error.details.readiness);
                setTab("payrollReadiness");
              }
              return;
            }
            toast("success", tc("operationSucceeded"));
            setTransitionTarget(null);
            await loadAll(transitionTarget.periodId);
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function PeriodsAndPayrollReadinessPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <PeriodsAndPayrollWorkspace />
    </Suspense>
  );
}
