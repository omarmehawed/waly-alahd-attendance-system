"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  Button,
  StatusBadge,
  Tabs,
  Select,
  Skeleton,
} from "@/components/ui/enterprise";
import {
  ConfirmDialog,
  Drawer,
  RowActionsMenu,
  TechnicalDetails,
} from "@/components/ui/overlays";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface RawEventRow {
  id: string;
  sourceKind: string;
  devicePin: string;
  originalTimestamp: string;
  occurredAt: string;
  sourceTimezone: string;
  rawStatus: string | null;
  processingStatus: string;
  fingerprint: string;
  payload: Record<string, unknown>;
  employee?: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  } | null;
  device?: {
    id: string;
    code: string;
    name: string;
  } | null;
  currentInterpretation?: {
    direction: string;
    status: string;
    reason: string | null;
  } | null;
}

function BiometricTransactionsWorkspace() {
  const t = useTranslations("sources");
  const te = useTranslations("employees");
  const td = useTranslations("devices");
  const tc = useTranslations("common");
  const { localizedName, formatDateTime, translateStatus } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "all";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/biometric/raw-transactions?${p.toString()}`, {
      scroll: false,
    });
  };

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<RawEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [inspected, setInspected] = useState<RawEventRow | null>(null);
  const [confirmExclude, setConfirmExclude] = useState<{
    row: RawEventRow;
    action: "EXCLUDE" | "INCLUDE";
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const tabToApiFilter: Record<string, string> = {
    all: "all",
    live: "live",
    duplicates: "duplicates",
    failed: "failed",
    unmapped: "unmapped",
    unknownDevices: "unknown_devices",
  };

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(pageSize),
        tabFilter: tabToApiFilter[activeTab] ?? "all",
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(statusFilter ? { processingStatus: statusFilter } : {}),
      });
      const res = await fetch(`/api/v1/raw-events?${qs.toString()}`).then((r) =>
        r.json(),
      );
      if (res.ok) {
        setRows(res.data.rows ?? []);
        setTotal(res.data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, page, pageSize, debouncedSearch, statusFilter]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  async function actOnEvent(
    rawEventId: string,
    action: "REPROCESS" | "EXCLUDE" | "INCLUDE",
    reason?: string,
  ) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/raw-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawEventId,
          action,
          reason: reason || `Admin triggered ${action}`,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setConfirmExclude(null);
      await loadEvents();
    } finally {
      setSubmitting(false);
    }
  }

  const columns: DataColumn<RawEventRow>[] = [
    {
      key: "occurredAt",
      header: t("occurredUtc"),
      render: (r) => (
        <div>
          <div className="font-mono text-xs font-medium text-slate-900">
            {formatDateTime(r.occurredAt)}
          </div>
          <div className="font-mono text-[11px] text-slate-500">
            {r.originalTimestamp}
          </div>
        </div>
      ),
    },
    {
      key: "pinEmployee",
      header: `${te("devicePin")} / ${tc("name")}`,
      render: (r) => (
        <div>
          <div className="font-mono font-bold text-slate-900">
            PIN {r.devicePin}
          </div>
          {r.employee ? (
            <Link
              href={`/employees/${r.employee.id}`}
              className="text-[11px] font-medium text-emerald-700 hover:underline"
            >
              {r.employee.employeeCode} —{" "}
              {localizedName(r.employee.fullNameAr, r.employee.fullName)}
            </Link>
          ) : (
            <span className="text-[11px] text-amber-700">{te("unmapped")}</span>
          )}
        </div>
      ),
    },
    {
      key: "device",
      header: td("title"),
      render: (r) =>
        r.device ? (
          <Link
            href={`/biometric/devices/${r.device.id}`}
            className="font-mono text-xs font-semibold text-slate-800 hover:underline"
          >
            {r.device.code} — {r.device.name}
          </Link>
        ) : (
          <span className="text-slate-400">—</span>
        ),
    },
    {
      key: "source",
      header: te("origin"),
      render: (r) => <StatusBadge value={r.sourceKind} />,
    },
    {
      key: "status",
      header: tc("status"),
      render: (r) => <StatusBadge value={r.processingStatus} />,
    },
    {
      key: "direction",
      header: t("interpretedDirection"),
      render: (r) =>
        r.currentInterpretation ? (
          <StatusBadge value={r.currentInterpretation.direction} />
        ) : (
          "—"
        ),
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (r) => (
        <RowActionsMenu
          items={[
            {
              key: "view",
              label: tc("viewDetails"),
              onClick: () => setInspected(r),
            },
            {
              key: "reprocess",
              label: t("reprocess"),
              onClick: () => void actOnEvent(r.id, "REPROCESS"),
            },
            r.processingStatus !== "EXCLUDED"
              ? {
                  key: "exclude",
                  label: t("excludeEvent"),
                  danger: true,
                  onClick: () =>
                    setConfirmExclude({ row: r, action: "EXCLUDE" }),
                }
              : {
                  key: "include",
                  label: t("includeEvent"),
                  onClick: () =>
                    setConfirmExclude({ row: r, action: "INCLUDE" }),
                },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("transactionsTitle")}
        subtitle={t("transactionsSubtitle")}
        actions={
          <Button variant="secondary" onClick={() => void loadEvents()}>
            {tc("refresh")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={(next) => {
          setPage(1);
          setTab(next);
        }}
        items={[
          { key: "all", label: t("txTabs.all"), badge: total },
          { key: "live", label: t("txTabs.live") },
          { key: "duplicates", label: t("txTabs.duplicates") },
          { key: "failed", label: t("txTabs.failed") },
          { key: "unmapped", label: t("txTabs.unmapped") },
          { key: "unknownDevices", label: t("txTabs.unknownDevices") },
        ]}
      />

      <DataCard title={t(`txTabs.${activeTab as "all"}`)}>
        <DataTable
          data={rows}
          columns={columns}
          rowKey={(r) => r.id}
          loading={loading}
          searchValue={search}
          onSearchChange={setSearch}
          totalCount={total}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          filters={
            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-44"
            >
              <option value="">{tc("all")}</option>
              {[
                "PENDING",
                "PROCESSED",
                "QUARANTINED",
                "FAILED",
                "EXCLUDED",
              ].map((s) => (
                <option key={s} value={s}>
                  {translateStatus(s)}
                </option>
              ))}
            </Select>
          }
        />
      </DataCard>

      {/* Immutable Transaction Details Drawer */}
      <Drawer
        open={Boolean(inspected)}
        onClose={() => setInspected(null)}
        title={t("txDetailsTitle")}
        subtitle={inspected ? `PIN ${inspected.devicePin}` : ""}
      >
        {inspected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-slate-500">{te("devicePin")}</div>
                <div className="mt-1 font-mono font-bold">
                  {inspected.devicePin}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("status")}</div>
                <div className="mt-1">
                  <StatusBadge value={inspected.processingStatus} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("originalTimestamp")}</div>
                <div className="mt-1 font-mono">
                  {inspected.originalTimestamp} ({inspected.sourceTimezone})
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("occurredUtc")}</div>
                <div className="mt-1 font-mono">
                  {formatDateTime(inspected.occurredAt)}
                </div>
              </div>
              {inspected.currentInterpretation && (
                <div className="col-span-2 border-t border-slate-200 pt-2">
                  <div className="text-slate-500">
                    {t("interpretedDirection")}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <StatusBadge
                      value={inspected.currentInterpretation.direction}
                    />
                    <span className="text-slate-600">
                      {inspected.currentInterpretation.reason ?? ""}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <TechnicalDetails data={inspected.payload} />
          </div>
        )}
      </Drawer>

      {/* Exclude / Include Raw Event ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(confirmExclude)}
        onClose={() => setConfirmExclude(null)}
        title={
          confirmExclude?.action === "EXCLUDE"
            ? t("excludeEvent")
            : t("includeEvent")
        }
        description={
          confirmExclude
            ? `PIN ${confirmExclude.row.devicePin} · ${confirmExclude.row.originalTimestamp}`
            : ""
        }
        confirmLabel={tc("confirm")}
        tone={confirmExclude?.action === "EXCLUDE" ? "danger" : "primary"}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (confirmExclude) {
            await actOnEvent(
              confirmExclude.row.id,
              confirmExclude.action,
              reason,
            );
          }
        }}
      />
    </div>
  );
}

export default function RawTransactionsExplorerPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <BiometricTransactionsWorkspace />
    </Suspense>
  );
}
