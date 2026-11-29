"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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
  Textarea,
  Skeleton,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  Drawer,
  RowActionsMenu,
} from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

const ADJUSTMENT_KINDS = [
  "MANUAL_CHECK_IN",
  "MANUAL_CHECK_OUT",
  "MANUAL_SESSION",
  "APPROVED_OVERTIME",
  "APPROVED_LATE",
  "APPROVED_EARLY_DEPARTURE",
  "ABSENCE_ADJUSTMENT",
] as const;

function ExceptionsAndCorrectionsWorkspace() {
  const t = useTranslations("exceptions");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "openExceptions";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/processing/exceptions?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [exceptions, setExceptions] = useState<Array<Record<string, unknown>>>(
    [],
  );
  const [approvals, setApprovals] = useState<Array<Record<string, unknown>>>([]);
  const [adjustments, setAdjustments] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [employees, setEmployees] = useState<
    Array<{
      id: string;
      employeeCode: string;
      fullName: string;
      fullNameAr: string | null;
    }>
  >([]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectEx, setInspectEx] = useState<Record<string, unknown> | null>(
    null,
  );
  const [bulkConfirm, setBulkConfirm] = useState<{
    ids: string[];
    action: "RESOLVE" | "ESCALATE" | "IGNORE_WITH_REASON";
  } | null>(null);

  const [corrModal, setCorrModal] = useState<{
    employeeId: string;
    kind: string;
    businessDate: string;
    localTime: string;
    overtimeMinutes: number;
    reason: string;
  } | null>(
    searchParams.get("employeeId")
      ? {
          employeeId: searchParams.get("employeeId") ?? "",
          kind: "MANUAL_CHECK_IN",
          businessDate: searchParams.get("date") ?? today,
          localTime: "08:00",
          overtimeMinutes: 60,
          reason: "",
        }
      : null,
  );

  const [decisionTarget, setDecisionTarget] = useState<{
    requestId: string;
    decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, e, ex] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/employees?limit=50&statusFilter=active").then((r) =>
          r.json(),
        ),
        fetch("/api/v1/exceptions").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (e.ok) setEmployees(e.data.rows ?? []);
      if (ex.ok) {
        setExceptions(ex.data.exceptions ?? []);
        setApprovals(ex.data.approvals ?? []);
        setAdjustments(ex.data.adjustments ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openExceptions = useMemo(
    () =>
      exceptions.filter((ex) =>
        ["OPEN", "ASSIGNED", "ESCALATED"].includes(String(ex.status)),
      ),
    [exceptions],
  );

  const missingPunches = useMemo(
    () =>
      exceptions.filter((ex) =>
        String(ex.type).toUpperCase().includes("MISSING"),
      ),
    [exceptions],
  );

  const resolvedCases = useMemo(
    () =>
      exceptions.filter((ex) =>
        ["RESOLVED", "IGNORED", "AUTO_RESOLVED"].includes(String(ex.status)),
      ),
    [exceptions],
  );

  async function submitAdjustment(e: FormEvent) {
    e.preventDefault();
    if (!corrModal || !orgId) return;
    setSubmitting(true);
    try {
      const proposedValue =
        corrModal.kind === "APPROVED_OVERTIME"
          ? { seconds: corrModal.overtimeMinutes * 60 }
          : corrModal.kind === "MANUAL_CHECK_IN" ||
              corrModal.kind === "MANUAL_CHECK_OUT"
            ? {
                occurredAtUtc: new Date(
                  `${corrModal.businessDate}T${corrModal.localTime}:00+02:00`,
                ).toISOString(),
              }
            : corrModal.kind === "MANUAL_SESSION"
              ? {
                  startAtUtc: new Date(
                    `${corrModal.businessDate}T08:00:00+02:00`,
                  ).toISOString(),
                  endAtUtc: new Date(
                    `${corrModal.businessDate}T16:00:00+02:00`,
                  ).toISOString(),
                }
              : { status: "PRESENT" };

      const res = await fetch("/api/v1/exceptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SUBMIT_ADJUSTMENT",
          data: {
            organizationId: orgId,
            employeeId: corrModal.employeeId,
            kind: corrModal.kind,
            businessDate: corrModal.businessDate,
            proposedValue,
            reason: corrModal.reason,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setCorrModal(null);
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
          <Button
            onClick={() =>
              setCorrModal({
                employeeId: employees[0]?.id ?? "",
                kind: "MANUAL_CHECK_IN",
                businessDate: today,
                localTime: "08:00",
                overtimeMinutes: 60,
                reason: "",
              })
            }
          >
            {t("submitCorrection")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={(next) => {
          setSelectedIds([]);
          setTab(next);
        }}
        items={[
          {
            key: "openExceptions",
            label: t("tabs.openExceptions"),
            badge: openExceptions.length,
          },
          {
            key: "missingPunches",
            label: t("tabs.missingPunches"),
            badge: missingPunches.length,
          },
          {
            key: "manualCorrections",
            label: t("tabs.manualCorrections"),
            badge: adjustments.length,
          },
          {
            key: "pendingApprovals",
            label: t("tabs.pendingApprovals"),
            badge: approvals.filter((a) => a.status === "PENDING").length,
          },
          {
            key: "resolvedCases",
            label: t("tabs.resolvedCases"),
            badge: resolvedCases.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "manualCorrections" ? (
        <DataCard title={t("tabs.manualCorrections")}>
          <DataTable
            data={adjustments}
            rowKey={(ad) => String(ad.id)}
            columns={[
              {
                key: "kind",
                header: t("adjustmentKind"),
                render: (ad) => <StatusBadge value={String(ad.kind)} />,
              },
              {
                key: "date",
                header: tc("date"),
                render: (ad) => (
                  <span className="font-mono text-xs">
                    {String(ad.businessDate).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "reason",
                header: tc("reason"),
                render: (ad) => String(ad.reason ?? "—"),
              },
              {
                key: "status",
                header: tc("status"),
                render: (ad) => <StatusBadge value={String(ad.status)} />,
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "pendingApprovals" ? (
        <DataCard title={t("tabs.pendingApprovals")}>
          <DataTable
            data={approvals}
            rowKey={(ap) => String(ap.id)}
            columns={[
              {
                key: "summary",
                header: tc("description"),
                render: (ap) => String(ap.summary ?? ap.subjectType),
              },
              {
                key: "level",
                header: t("approvalLevel"),
                render: (ap) => (
                  <span className="font-mono font-semibold">
                    L{String(ap.currentLevel)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (ap) => <StatusBadge value={String(ap.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (ap) =>
                  ap.status === "PENDING" ? (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          setDecisionTarget({
                            requestId: String(ap.id),
                            decision: "APPROVED",
                          })
                        }
                      >
                        {t("approve")}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setDecisionTarget({
                            requestId: String(ap.id),
                            decision: "REJECTED",
                          })
                        }
                      >
                        {t("reject")}
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard
          title={t(
            `tabs.${activeTab as "openExceptions" | "missingPunches" | "resolvedCases"}`,
          )}
        >
          <DataTable
            data={
              activeTab === "missingPunches"
                ? missingPunches
                : activeTab === "resolvedCases"
                  ? resolvedCases
                  : openExceptions
            }
            rowKey={(ex) => String(ex.id)}
            selectable={activeTab !== "resolvedCases"}
            selectedKeys={selectedIds}
            onSelectedKeysChange={setSelectedIds}
            bulkActions={
              <>
                <Button
                  size="sm"
                  onClick={() =>
                    setBulkConfirm({ ids: selectedIds, action: "RESOLVE" })
                  }
                >
                  {t("resolveSelected")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setBulkConfirm({ ids: selectedIds, action: "ESCALATE" })
                  }
                >
                  {t("escalateSelected")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setBulkConfirm({
                      ids: selectedIds,
                      action: "IGNORE_WITH_REASON",
                    })
                  }
                >
                  {t("ignoreWithReason")}
                </Button>
              </>
            }
            columns={[
              {
                key: "type",
                header: tc("name"),
                render: (ex) => (
                  <div>
                    <StatusBadge value={String(ex.type)} />
                    <div className="mt-1 font-mono text-[11px] text-slate-500">
                      {ex.businessDate
                        ? String(ex.businessDate).slice(0, 10)
                        : "—"}
                    </div>
                  </div>
                ),
              },
              {
                key: "severity",
                header: tc("status"),
                render: (ex) => <StatusBadge value={String(ex.severity)} />,
              },
              {
                key: "explanation",
                header: tc("description"),
                render: (ex) => (
                  <div className="max-w-lg">
                    <div className="text-slate-900">
                      {String(ex.explanation)}
                    </div>
                    {Boolean(ex.suggestedResolution) && (
                      <div className="text-[11px] text-slate-500">
                        {t("suggestedResolution")}:{" "}
                        {String(ex.suggestedResolution)}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (ex) => <StatusBadge value={String(ex.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (ex) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "view",
                        label: tc("viewDetails"),
                        onClick: () => setInspectEx(ex),
                      },
                      ...(ex.status !== "RESOLVED"
                        ? [
                            {
                              key: "resolve",
                              label: t("resolveSelected"),
                              onClick: () =>
                                setBulkConfirm({
                                  ids: [String(ex.id)],
                                  action: "RESOLVE",
                                }),
                            },
                          ]
                        : []),
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Submit Manual Correction Modal */}
      <Modal
        open={Boolean(corrModal)}
        onClose={() => setCorrModal(null)}
        title={t("submitCorrection")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setCorrModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="corr-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {corrModal && (
          <form
            id="corr-form"
            onSubmit={submitAdjustment}
            className="space-y-4"
          >
            <FormField label={tc("name")} required>
              <Select
                required
                value={corrModal.employeeId}
                onChange={(e) =>
                  setCorrModal({ ...corrModal, employeeId: e.target.value })
                }
              >
                <option value="">{tc("none")}</option>
                {employees.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.employeeCode} — {localizedName(em.fullNameAr, em.fullName)}
                  </option>
                ))}
              </Select>
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("adjustmentKind")} required>
                <Select
                  value={corrModal.kind}
                  onChange={(e) =>
                    setCorrModal({ ...corrModal, kind: e.target.value })
                  }
                >
                  {ADJUSTMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {translateStatus(k)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={tc("date")} required>
                <Input
                  type="date"
                  required
                  value={corrModal.businessDate}
                  onChange={(e) =>
                    setCorrModal({
                      ...corrModal,
                      businessDate: e.target.value,
                    })
                  }
                />
              </FormField>
            </div>

            {corrModal.kind === "APPROVED_OVERTIME" ? (
              <FormField label={t("overtimeMinutes")} required>
                <Input
                  type="number"
                  min={1}
                  required
                  value={corrModal.overtimeMinutes}
                  onChange={(e) =>
                    setCorrModal({
                      ...corrModal,
                      overtimeMinutes: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            ) : (
              <FormField label={t("proposedTime")} required>
                <Input
                  type="time"
                  required
                  value={corrModal.localTime}
                  onChange={(e) =>
                    setCorrModal({ ...corrModal, localTime: e.target.value })
                  }
                />
              </FormField>
            )}

            <FormField label={tc("reason")} required>
              <Textarea
                rows={2}
                required
                minLength={3}
                value={corrModal.reason}
                onChange={(e) =>
                  setCorrModal({ ...corrModal, reason: e.target.value })
                }
                placeholder={tc("reasonPlaceholder")}
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Exception Details Drawer */}
      <Drawer
        open={Boolean(inspectEx)}
        onClose={() => setInspectEx(null)}
        title={tc("viewDetails")}
      >
        {inspectEx && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2">
              <StatusBadge value={String(inspectEx.type)} />
              <StatusBadge value={String(inspectEx.severity)} />
              <StatusBadge value={String(inspectEx.status)} />
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="font-semibold text-slate-900">
                {String(inspectEx.explanation)}
              </div>
              {Boolean(inspectEx.suggestedResolution) && (
                <div className="text-slate-600">
                  {t("suggestedResolution")}:{" "}
                  {String(inspectEx.suggestedResolution)}
                </div>
              )}
              <div className="font-mono text-[11px] text-slate-500">
                {formatDateTime(inspectEx.createdAt as string | null)}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* Exception Action ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(bulkConfirm)}
        onClose={() => setBulkConfirm(null)}
        title={t("resolveSelected")}
        description={`${bulkConfirm?.ids.length ?? 0}`}
        confirmLabel={tc("confirm")}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!bulkConfirm) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/exceptions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "ACT_EXCEPTION",
                data: {
                  exceptionIds: bulkConfirm.ids,
                  action: bulkConfirm.action,
                  note: reason || "Resolved",
                },
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setSelectedIds([]);
            setBulkConfirm(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Approval Decision ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={
          decisionTarget?.decision === "APPROVED" ? t("approve") : t("reject")
        }
        description=""
        confirmLabel={
          decisionTarget?.decision === "APPROVED" ? t("approve") : t("reject")
        }
        tone={decisionTarget?.decision === "REJECTED" ? "danger" : "primary"}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!decisionTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/exceptions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "DECIDE_APPROVAL",
                data: {
                  requestId: decisionTarget.requestId,
                  decision: decisionTarget.decision,
                  comment: reason || decisionTarget.decision,
                },
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setDecisionTarget(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function ExceptionsCenterPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <ExceptionsAndCorrectionsWorkspace />
    </Suspense>
  );
}
