"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  FormField,
  Select,
  Textarea,
  Switch,
  DateRangePicker,
  Skeleton,
  EmptyState,
} from "@/components/ui/enterprise";
import { Modal } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface DailyCovItem {
  date: string;
  completeness: string;
}

export function DataCoveragePanel() {
  const t = useTranslations("coverage");
  const tc = useTranslations("common");
  const te = useTranslations("employees");
  const td = useTranslations("devices");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [orgId, setOrgId] = useState("");
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(today);
  const [branchId, setBranchId] = useState("");
  const [loading, setLoading] = useState(true);

  const [dailyCoverage, setDailyCoverage] = useState<DailyCovItem[]>([]);
  const [missingPeriods, setMissingPeriods] = useState<DailyCovItem[]>([]);
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [devices, setDevices] = useState<Array<Record<string, unknown>>>([]);
  const [duplicates, setDuplicates] = useState<Array<Record<string, unknown>>>(
    [],
  );

  const [confirmModal, setConfirmModal] = useState<{
    dateFrom: string;
    dateTo: string;
    branchId: string;
    deviceId: string;
    reason: string;
    recalculatePendingEmployees: boolean;
  } | null>(null);

  const [overrideModal, setOverrideModal] = useState<{
    dateFrom: string;
    dateTo: string;
    reason: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadCoverage = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        dateFrom,
        dateTo,
        ...(branchId ? { branchId } : {}),
      });
      const [orgRes, covRes] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch(`/api/v1/coverage?${qs.toString()}`).then((r) => r.json()),
      ]);
      if (orgRes.ok) setOrgId(orgRes.data.id);
      if (covRes.ok) {
        setDailyCoverage(covRes.data.dailyCoverage ?? []);
        setMissingPeriods(covRes.data.missingPeriods ?? []);
        setBranches(covRes.data.branches ?? []);
        setDevices(covRes.data.devices ?? []);
        setDuplicates(covRes.data.duplicateCandidates ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, branchId]);

  useEffect(() => {
    void loadCoverage();
  }, [loadCoverage]);

  async function submitConfirm(e: FormEvent) {
    e.preventDefault();
    if (!confirmModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/coverage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CONFIRM",
          data: {
            organizationId: orgId,
            branchId: confirmModal.branchId || null,
            deviceId: confirmModal.deviceId || null,
            dateFrom: confirmModal.dateFrom,
            dateTo: confirmModal.dateTo,
            reason: confirmModal.reason,
            recalculatePendingEmployees:
              confirmModal.recalculatePendingEmployees,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setConfirmModal(null);
      await loadCoverage();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitOverride(e: FormEvent) {
    e.preventDefault();
    if (!overrideModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/coverage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "OVERRIDE",
          organizationId: orgId,
          dateFrom: overrideModal.dateFrom,
          dateTo: overrideModal.dateTo,
          reason: overrideModal.reason,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setOverrideModal(null);
      await loadCoverage();
    } finally {
      setSubmitting(false);
    }
  }

  async function decideDuplicate(
    linkId: string,
    status: "CONFIRMED_DUPLICATE" | "CONFIRMED_DISTINCT",
  ) {
    const res = await fetch("/api/v1/coverage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "DECIDE_DUPLICATE", linkId, status }),
    }).then((r) => r.json());
    if (res.ok) {
      toast("success", tc("operationSucceeded"));
      await loadCoverage();
    }
  }

  const verifiedCount = dailyCoverage.filter(
    (d) => d.completeness === "VERIFIED_COMPLETE",
  ).length;
  const partialCount = dailyCoverage.filter(
    (d) => d.completeness === "PARTIAL",
  ).length;
  const unverifiedCount = dailyCoverage.filter(
    (d) =>
      d.completeness === "MISSING" || d.completeness === "UNVERIFIED",
  ).length;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
        <span>{t("warningBanner")}</span>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setOverrideModal({ dateFrom, dateTo, reason: "" })
            }
          >
            {t("exceptionalOverride")}
          </Button>
          <Button
            size="sm"
            onClick={() =>
              setConfirmModal({
                dateFrom,
                dateTo,
                branchId,
                deviceId: "",
                reason: "",
                recalculatePendingEmployees: true,
              })
            }
          >
            {t("confirmCompleteness")}
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker
            dateFrom={dateFrom}
            dateTo={dateTo}
            onChangeFrom={setDateFrom}
            onChangeTo={setDateTo}
          />
          <Select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="w-48"
          >
            <option value="">
              {tc("all")} — {te("branch")}
            </option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {localizedName(b.nameAr, b.nameEn)}
              </option>
            ))}
          </Select>
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void loadCoverage()}
        >
          {tc("refresh")}
        </Button>
      </div>

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label={translateStatus("VERIFIED_COMPLETE")}
              value={verifiedCount}
              tone="emerald"
            />
            <StatCard
              label={translateStatus("PARTIAL")}
              value={partialCount}
              tone="amber"
            />
            <StatCard
              label={translateStatus("UNVERIFIED")}
              value={unverifiedCount}
              tone={unverifiedCount > 0 ? "rose" : "slate"}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title={t("calendarTitle")}>
              {dailyCoverage.length === 0 ? (
                <EmptyState title={tc("noResultsTitle")} />
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {dailyCoverage.map((d) => {
                    const isVerified = d.completeness === "VERIFIED_COMPLETE";
                    const isPartial = d.completeness === "PARTIAL";
                    return (
                      <div
                        key={d.date}
                        className={`rounded-lg border p-2.5 text-center text-xs ${
                          isVerified
                            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                            : isPartial
                              ? "border-amber-200 bg-amber-50 text-amber-900"
                              : "border-rose-200 bg-rose-50/70 text-rose-900"
                        }`}
                      >
                        <div className="font-mono font-bold">{d.date}</div>
                        <div className="mt-1 text-[10px] font-semibold">
                          {translateStatus(d.completeness)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </DataCard>

            <DataCard title={t("missingRangesTitle")}>
              {missingPeriods.length === 0 ? (
                <EmptyState title={translateStatus("VERIFIED_COMPLETE")} />
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-1.5">
                  {missingPeriods.map((mp) => (
                    <div
                      key={mp.date}
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    >
                      <span className="font-mono font-semibold text-slate-900">
                        {mp.date}
                      </span>
                      <div className="flex items-center gap-2">
                        <StatusBadge value={mp.completeness} />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setConfirmModal({
                              dateFrom: mp.date,
                              dateTo: mp.date,
                              branchId,
                              deviceId: "",
                              reason: "",
                              recalculatePendingEmployees: true,
                            })
                          }
                        >
                          {tc("confirm")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </DataCard>
          </div>

          <DataCard title={t("deviceCoverageTitle")}>
            <DataTable
              data={devices}
              rowKey={(d) => String(d.id)}
              columns={[
                {
                  key: "code",
                  header: tc("code"),
                  render: (d) => (
                    <span className="font-mono font-bold">{String(d.code)}</span>
                  ),
                },
                {
                  key: "name",
                  header: tc("name"),
                  render: (d) => String(d.name),
                },
                {
                  key: "health",
                  header: td("connectionHealth"),
                  render: (d) => (
                    <StatusBadge value={String(d.connectionState)} />
                  ),
                },
                {
                  key: "lastSync",
                  header: td("lastTransaction"),
                  render: (d) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(d.lastTransactionAt as string | null)}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>

          <DataCard title={t("reconciliationTitle")}>
            <DataTable
              data={duplicates}
              rowKey={(c) => String(c.id)}
              columns={[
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
                  render: (c) => (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void decideDuplicate(
                            String(c.id),
                            "CONFIRMED_DUPLICATE",
                          )
                        }
                      >
                        {translateStatus("CONFIRMED_DUPLICATE")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void decideDuplicate(
                            String(c.id),
                            "CONFIRMED_DISTINCT",
                          )
                        }
                      >
                        {translateStatus("CONFIRMED_DISTINCT")}
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </DataCard>
        </>
      )}

      {/* Confirm Verified Completeness Modal */}
      <Modal
        open={Boolean(confirmModal)}
        onClose={() => setConfirmModal(null)}
        title={t("confirmModalTitle")}
        subtitle={t("confirmModalDesc")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setConfirmModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="cov-confirm-form" loading={submitting}>
              {tc("confirm")}
            </Button>
          </>
        }
      >
        {confirmModal && (
          <form
            id="cov-confirm-form"
            onSubmit={submitConfirm}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={tc("dateFrom")} required>
                <input
                  type="date"
                  required
                  value={confirmModal.dateFrom}
                  onChange={(e) =>
                    setConfirmModal({
                      ...confirmModal,
                      dateFrom: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <input
                  type="date"
                  required
                  value={confirmModal.dateTo}
                  onChange={(e) =>
                    setConfirmModal({ ...confirmModal, dateTo: e.target.value })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </FormField>
            </div>
            <FormField label={te("branch")}>
              <Select
                value={confirmModal.branchId}
                onChange={(e) =>
                  setConfirmModal({ ...confirmModal, branchId: e.target.value })
                }
              >
                <option value="">{tc("all")}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} — {localizedName(b.nameAr, b.nameEn)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={tc("reason")} required>
              <Textarea
                rows={2}
                required
                minLength={3}
                value={confirmModal.reason}
                onChange={(e) =>
                  setConfirmModal({ ...confirmModal, reason: e.target.value })
                }
                placeholder={tc("reasonPlaceholder")}
              />
            </FormField>
            <Switch
              checked={confirmModal.recalculatePendingEmployees}
              onChange={(next) =>
                setConfirmModal({
                  ...confirmModal,
                  recalculatePendingEmployees: next,
                })
              }
              label={t("recalculatePending")}
            />
          </form>
        )}
      </Modal>

      {/* Exceptional Override Modal */}
      <Modal
        open={Boolean(overrideModal)}
        onClose={() => setOverrideModal(null)}
        title={t("exceptionalOverride")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setOverrideModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="cov-override-form" loading={submitting}>
              {tc("confirm")}
            </Button>
          </>
        }
      >
        {overrideModal && (
          <form
            id="cov-override-form"
            onSubmit={submitOverride}
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-3">
              <FormField label={tc("dateFrom")} required>
                <input
                  type="date"
                  required
                  value={overrideModal.dateFrom}
                  onChange={(e) =>
                    setOverrideModal({
                      ...overrideModal,
                      dateFrom: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <input
                  type="date"
                  required
                  value={overrideModal.dateTo}
                  onChange={(e) =>
                    setOverrideModal({
                      ...overrideModal,
                      dateTo: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </FormField>
            </div>
            <FormField label={tc("reason")} required>
              <Textarea
                rows={3}
                required
                minLength={5}
                value={overrideModal.reason}
                onChange={(e) =>
                  setOverrideModal({ ...overrideModal, reason: e.target.value })
                }
                placeholder={tc("reasonPlaceholder")}
              />
            </FormField>
          </form>
        )}
      </Modal>
    </div>
  );
}
