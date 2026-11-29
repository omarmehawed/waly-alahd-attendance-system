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
  Select,
  Switch,
  DateRangePicker,
  Skeleton,
  formatSecondsHm,
} from "@/components/ui/enterprise";
import { ConfirmDialog, TechnicalDetails } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface SimPreset {
  id: string;
  nameEn: string;
  nameAr: string;
  payload: Record<string, unknown>;
}

interface PunchRow {
  deviceId: string;
  localDate: string;
  localTime: string;
  rawStatus: string;
}

function ProcessingCenterWorkspace() {
  const t = useTranslations("processing");
  const ta = useTranslations("attendance");
  const tp = useTranslations("policies");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "recalculation";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/processing/recalculation?${p.toString()}`, {
      scroll: false,
    });
  };

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState(monthStart);
  const [dateTo, setDateTo] = useState(today);
  const [departmentId, setDepartmentId] = useState("");
  const [departments, setDepartments] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [runs, setRuns] = useState<Array<Record<string, unknown>>>([]);
  const [previewData, setPreviewData] = useState<Record<string, unknown> | null>(
    null,
  );
  const [explanations, setExplanations] = useState<
    Array<Record<string, unknown>>
  >([]);

  const [confirmExecute, setConfirmExecute] = useState(false);
  const [rollbackRunId, setRollbackRunId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Rule Simulator State
  const [presets, setPresets] = useState<SimPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState(
    "MASTER_PROMPT_BENCHMARK_S32",
  );
  const [simDate, setSimDate] = useState(today);
  const [simCompleteness, setSimCompleteness] = useState("VERIFIED_COMPLETE");
  const [shiftStart, setShiftStart] = useState("08:00");
  const [shiftEnd, setShiftEnd] = useState("16:00");
  const [graceA, setGraceA] = useState(900);
  const [compareB, setCompareB] = useState(true);
  const [graceB, setGraceB] = useState(0);
  const [punches, setPunches] = useState<PunchRow[]>([
    {
      deviceId: "dev-gate-1",
      localDate: today,
      localTime: "08:11:00",
      rawStatus: "IN",
    },
    {
      deviceId: "dev-gate-2",
      localDate: today,
      localTime: "16:45:00",
      rawStatus: "OUT",
    },
  ]);
  const [simResult, setSimResult] = useState<Record<string, unknown> | null>(
    null,
  );

  const loadAll = useCallback(async () => {
    try {
      const [o, d, r, sim, att] = await Promise.all([
        fetch("/api/v1/organizations").then((x) => x.json()),
        fetch("/api/v1/departments").then((x) => x.json()),
        fetch("/api/v1/recalculation").then((x) => x.json()),
        fetch("/api/v1/simulator").then((x) => x.json()),
        fetch(
          `/api/v1/attendance?mode=daily&dateFrom=${dateFrom}&dateTo=${dateTo}`,
        ).then((x) => x.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (d.ok) setDepartments(d.data.rows ?? []);
      if (r.ok) setRuns(r.data.runs ?? []);
      if (sim.ok) setPresets(sim.data.presets ?? []);
      if (att.ok) setExplanations(att.data.rows ?? []);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runPreview() {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/recalculation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PREVIEW",
          scope: {
            organizationId: orgId,
            dateFrom,
            dateTo,
            ...(departmentId ? { departmentId } : {}),
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setPreviewData(res.data);
    } finally {
      setSubmitting(false);
    }
  }

  async function runSimulation() {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/simulator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timezone: "Africa/Cairo",
          dateFrom: simDate,
          dateTo: simDate,
          completeness: simCompleteness,
          shifts: [
            {
              businessDate: simDate,
              shiftCode: "SIM",
              startLocal: shiftStart,
              endLocal: shiftEnd,
              crossesMidnight: false,
              graceInSec: graceA,
              graceOutSec: 0,
            },
          ],
          punches,
          policyA: {
            label: "A",
            config: {
              attendanceType: "SHIFT_BASED",
              calculationMethod: "SCHEDULED_SHIFT",
              graceInSeconds: graceA,
              duplicateIntervalSeconds: 120,
              breaks: { mode: "PUNCH_BASED", paid: true, durationSeconds: 1800 },
              overtime: {
                enabled: true,
                allowAfterShift: true,
                minOvertimeSeconds: 900,
                requiresApproval: true,
              },
            },
          },
          ...(compareB
            ? {
                policyB: {
                  label: "B",
                  config: {
                    attendanceType: "SHIFT_BASED",
                    calculationMethod: "SCHEDULED_SHIFT",
                    graceInSeconds: graceB,
                    duplicateIntervalSeconds: 120,
                    breaks: {
                      mode: "PUNCH_BASED",
                      paid: false,
                      durationSeconds: 1800,
                    },
                    overtime: {
                      enabled: false,
                      allowAfterShift: false,
                      minOvertimeSeconds: 900,
                      requiresApproval: true,
                    },
                  },
                },
              }
            : {}),
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setSimResult(res.data);
    } finally {
      setSubmitting(false);
    }
  }

  const simResA = (
    ((simResult?.policyA as Record<string, unknown>)?.output as Record<
      string,
      unknown
    >)?.results as Array<Record<string, unknown>>
  )?.[0];

  return (
    <div className="space-y-6">
      <PageHeader title={t("title")} subtitle={t("subtitle")} />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "recalculation", label: t("tabs.recalculation") },
          { key: "simulator", label: t("tabs.simulator") },
          {
            key: "explanations",
            label: t("tabs.explanations"),
            badge: explanations.length,
          },
          {
            key: "history",
            label: t("tabs.history"),
            badge: runs.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "recalculation" ? (
        <div className="space-y-6">
          <DataCard title={t("tabs.recalculation")}>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <DateRangePicker
                  dateFrom={dateFrom}
                  dateTo={dateTo}
                  onChangeFrom={setDateFrom}
                  onChangeTo={setDateTo}
                />
                <Select
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="w-56"
                >
                  <option value="">{tc("all")}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {localizedName(d.nameAr, d.nameEn)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  loading={submitting}
                  onClick={() => void runPreview()}
                >
                  {t("previewRecalculation")}
                </Button>
                <Button
                  loading={submitting}
                  onClick={() => setConfirmExecute(true)}
                >
                  {t("executeRecalculation")}
                </Button>
              </div>
            </div>
          </DataCard>

          {previewData && (
            <DataCard title={t("previewRecalculation")}>
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <StatCard
                    label={tc("totalRecords", {
                      count: Number(previewData.employeesTotal ?? 0),
                    })}
                    value={Number(previewData.employeesTotal ?? 0)}
                    tone="sky"
                  />
                  <StatCard
                    label={tc("update")}
                    value={Number(previewData.resultsChanged ?? 0)}
                    tone="amber"
                  />
                  <StatCard
                    label={translateStatus("LOCKED")}
                    value={Number(previewData.lockedSkipped ?? 0)}
                  />
                </div>
                <TechnicalDetails data={previewData} />
              </div>
            </DataCard>
          )}
        </div>
      ) : activeTab === "simulator" ? (
        <div className="space-y-6">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-950 flex items-center justify-between">
            <span>{t("zeroWriteBadge")}</span>
            <Button
              size="sm"
              loading={submitting}
              onClick={() => void runSimulation()}
            >
              {t("runSimulation")}
            </Button>
          </div>

          <DataCard title={t("tabs.simulator")}>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <FormField label={tc("name")}>
                <Select
                  value={selectedPresetId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setSelectedPresetId(pid);
                    const p = presets.find((x) => x.id === pid);
                    if (p) {
                      const pl = p.payload as {
                        dateFrom?: string;
                        completeness?: string;
                        punches?: PunchRow[];
                      };
                      if (pl.dateFrom) setSimDate(pl.dateFrom);
                      if (pl.completeness) setSimCompleteness(pl.completeness);
                      if (pl.punches) setPunches(pl.punches);
                    }
                  }}
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {localizedName(p.nameAr, p.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={tc("date")}>
                <Input
                  type="date"
                  value={simDate}
                  onChange={(e) => setSimDate(e.target.value)}
                />
              </FormField>
              <FormField label={ta("completeness")}>
                <Select
                  value={simCompleteness}
                  onChange={(e) => setSimCompleteness(e.target.value)}
                >
                  {[
                    "VERIFIED_COMPLETE",
                    "RECEIVED",
                    "PARTIAL",
                    "NOT_RECEIVED",
                  ].map((c) => (
                    <option key={c} value={c}>
                      {translateStatus(c)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={tp("graceInMinutes")}>
                <Input
                  type="number"
                  value={Math.round(graceA / 60)}
                  onChange={(e) => setGraceA(Number(e.target.value) * 60)}
                />
              </FormField>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-4">
              <Switch
                checked={compareB}
                onChange={setCompareB}
                label={t("comparePolicyB")}
              />
              {compareB && (
                <div className="w-48">
                  <Input
                    type="number"
                    value={Math.round(graceB / 60)}
                    onChange={(e) => setGraceB(Number(e.target.value) * 60)}
                  />
                </div>
              )}
            </div>
          </DataCard>

          {simResA && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <StatCard
                  label={tc("status")}
                  value={translateStatus(String(simResA.attendanceStatus))}
                  tone="emerald"
                />
                <StatCard
                  label={ta("workedHours")}
                  value={formatSecondsHm(Number(simResA.paidWorkedSeconds ?? 0))}
                />
                <StatCard
                  label={ta("lateness")}
                  value={formatSecondsHm(Number(simResA.lateSeconds ?? 0))}
                  tone="amber"
                />
                <StatCard
                  label={ta("overtime")}
                  value={formatSecondsHm(Number(simResA.overtimeSeconds ?? 0))}
                  tone="sky"
                />
              </div>

              <DataCard title={ta("narrativeTitle")}>
                <ul className="list-disc ps-5 space-y-1.5 text-xs text-slate-700">
                  {((simResA.narrative as string[]) ?? []).map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </DataCard>
            </div>
          )}
        </div>
      ) : activeTab === "explanations" ? (
        <DataCard title={t("tabs.explanations")}>
          <DataTable
            data={explanations}
            rowKey={(r) => String(r.id)}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (r) => (
                  <span className="font-mono text-xs">
                    {String(r.businessDateYmd)}
                  </span>
                ),
              },
              {
                key: "emp",
                header: tc("name"),
                render: (r) => {
                  const emp = r.employee as
                    | {
                        employeeCode: string;
                        fullName: string;
                        fullNameAr?: string | null;
                      }
                    | undefined;
                  return emp
                    ? `${emp.employeeCode} — ${localizedName(emp.fullNameAr, emp.fullName)}`
                    : "—";
                },
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => (
                  <StatusBadge value={String(r.attendanceStatus)} />
                ),
              },
              {
                key: "narrative",
                header: ta("narrativeTitle"),
                render: (r) => {
                  const exp = r.explanation as { narrative?: string[] } | undefined;
                  return (
                    <span className="text-xs text-slate-600">
                      {(exp?.narrative ?? []).join(" · ") || "—"}
                    </span>
                  );
                },
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("tabs.history")}>
          <DataTable
            data={runs}
            rowKey={(r) => String(r.id)}
            columns={[
              {
                key: "started",
                header: tc("createdAt"),
                render: (r) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(r.startedAt))}
                  </span>
                ),
              },
              {
                key: "kind",
                header: tc("name"),
                render: (r) => <StatusBadge value={String(r.kind)} />,
              },
              {
                key: "changed",
                header: tc("update"),
                align: "end",
                render: (r) => (
                  <span className="font-mono">{String(r.resultsChanged)}</span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => <StatusBadge value={String(r.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (r) =>
                  r.kind === "RECALCULATION" &&
                  r.status === "SUCCEEDED" &&
                  !r.isPreview ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => setRollbackRunId(String(r.id))}
                    >
                      {t("rollbackRun")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        </DataCard>
      )}

      {/* Confirm Execute Recalculation */}
      <ConfirmDialog
        open={confirmExecute}
        onClose={() => setConfirmExecute(false)}
        title={t("confirmRecalcTitle")}
        description={t("confirmRecalcDesc")}
        confirmLabel={t("executeRecalculation")}
        tone="warning"
        loading={submitting}
        onConfirm={async () => {
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/recalculation", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "EXECUTE",
                scope: {
                  organizationId: orgId,
                  dateFrom,
                  dateTo,
                  ...(departmentId ? { departmentId } : {}),
                },
                runInBackground: false,
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setConfirmExecute(false);
            setPreviewData(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Confirm Rollback Run */}
      <ConfirmDialog
        open={Boolean(rollbackRunId)}
        onClose={() => setRollbackRunId(null)}
        title={t("confirmRollbackTitle")}
        description={t("confirmRollbackDesc")}
        confirmLabel={t("rollbackRun")}
        tone="danger"
        loading={submitting}
        onConfirm={async () => {
          if (!rollbackRunId) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/recalculation", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                op: "ROLLBACK",
                calculationRunId: rollbackRunId,
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setRollbackRunId(null);
            await loadAll();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function RecalculationCenterPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <ProcessingCenterWorkspace />
    </Suspense>
  );
}
