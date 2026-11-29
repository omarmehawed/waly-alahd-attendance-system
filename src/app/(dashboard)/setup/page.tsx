"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Skeleton,
  Tabs,
  ContextualHelpBanner,
  ProgressBar,
} from "@/components/ui/enterprise";
import { ConfirmDialog } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";
import { ArrowRight, CheckCircle2, Clock, ExternalLink, Lock } from "lucide-react";

interface SetupStepRow {
  stepNumber: number;
  key: string;
  titleEn: string;
  titleAr: string;
  href: string;
  requiredForActivation: boolean;
  done: boolean;
  autoValid: boolean;
  detail: string;
}

interface OperationalWorkflowStep {
  number: number;
  key: string;
  area: "INITIAL_SETUP_MIGRATION" | "DAILY_OPERATIONS" | "MONTHLY_PAYROLL";
  href: string;
  mandatory: boolean;
  isComplete: boolean;
  dependsOn: string[];
  missingDependencies: Array<{ key: string; titleEn: string; titleAr: string }>;
  titleEn: string;
  titleAr: string;
  moduleEn: string;
  moduleAr: string;
  whatEn: string;
  whatAr: string;
  whyEn: string;
  whyAr: string;
  dataEn: string;
  dataAr: string;
  nextEn: string;
  nextAr: string;
}

interface SetupStatusResponse {
  completed: boolean;
  completedAt: string | null;
  productionProcessingEnabled: boolean;
  activeSourceMode: string;
  readyToActivate: boolean;
  hardBlockers: string[];
  steps: SetupStepRow[];
  operationalWorkflow: OperationalWorkflowStep[];
}

export default function SetupWizardPage() {
  const t = useTranslations("setup");
  const ta = useTranslations("app");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SetupStatusResponse | null>(null);
  const [activeTab, setActiveTab] = useState<string>("guidedWorkflow");
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadSetup = useCallback(async () => {
    try {
      const httpRes = await fetch("/api/v1/setup");
      const res = await httpRes.json();
      if (httpRes.ok && res.ok) {
        setData(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  if (loading || !data) {
    return <Skeleton className="h-80 w-full" />;
  }

  const wf = data.operationalWorkflow ?? [];
  const wfDoneCount = wf.filter((w) => w.isComplete).length;
  const areas: Array<{
    id: OperationalWorkflowStep["area"];
    titleKey: string;
    subtitleKey: string;
  }> = [
    {
      id: "INITIAL_SETUP_MIGRATION",
      titleKey: "areaInitialSetup",
      subtitleKey: "areaInitialSetupDesc",
    },
    {
      id: "DAILY_OPERATIONS",
      titleKey: "areaDailyOps",
      subtitleKey: "areaDailyOpsDesc",
    },
    {
      id: "MONTHLY_PAYROLL",
      titleKey: "areaMonthlyPayroll",
      subtitleKey: "areaMonthlyPayrollDesc",
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            <Link
              href="/getting-started"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <span>{t("viewGettingStarted")}</span>
            </Link>
            <Button
              disabledReason={
                !data.readyToActivate
                  ? data.hardBlockers[0] ?? translateStatus("BLOCKED")
                  : null
              }
              onClick={() => setConfirmActivate(true)}
            >
              {t("activateProduction")}
            </Button>
          </>
        }
      />

      <ContextualHelpBanner
        title={t("helpBannerTitle")}
        description={t("helpBannerDesc")}
        tone={data.productionProcessingEnabled ? "emerald" : "sky"}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={t("guidedWorkflowProgress")}
          value={`${wfDoneCount} / ${wf.length || 16}`}
          tone={wfDoneCount >= 12 ? "emerald" : "amber"}
        />
        <StatCard
          label={ta("sourceMode")}
          value={translateStatus(data.activeSourceMode)}
          tone={data.activeSourceMode === "DISABLED" ? "amber" : "emerald"}
        />
        <StatCard
          label={t("preflightBlockers")}
          value={data.hardBlockers.length}
          tone={data.hardBlockers.length === 0 ? "emerald" : "rose"}
        />
        <StatCard
          label={t("productionState")}
          value={translateStatus(
            data.productionProcessingEnabled ? "ENABLED" : "STANDBY",
          )}
          hint={data.completedAt ? formatDateTime(data.completedAt) : undefined}
          tone={data.productionProcessingEnabled ? "emerald" : "sky"}
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
          <span>{t("overallReadiness")}</span>
          <span>
            {Math.round((wfDoneCount / Math.max(1, wf.length)) * 100)}%
          </span>
        </div>
        <ProgressBar value={wfDoneCount} max={Math.max(1, wf.length)} />
      </div>

      {data.hardBlockers.length > 0 && (
        <DataCard title={t("preflightBlockers")}>
          <ul className="list-disc ps-5 space-y-1.5 text-xs text-rose-800">
            {data.hardBlockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </DataCard>
      )}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: "guidedWorkflow",
            label: t("tabGuidedWorkflow"),
            count: wf.length,
          },
          {
            key: "preflightChecklist",
            label: t("tabPreflightChecklist"),
            count: data.steps.length,
          },
        ]}
      />

      {activeTab === "guidedWorkflow" && (
        <div className="space-y-6">
          {areas.map((area) => {
            const areaSteps = wf.filter((w) => w.area === area.id);
            const areaDone = areaSteps.filter((w) => w.isComplete).length;
            return (
              <DataCard
                key={area.id}
                title={t(area.titleKey as never)}
                subtitle={t(area.subtitleKey as never)}
                actions={
                  <StatusBadge
                    value={
                      areaDone === areaSteps.length ? "COMPLETE" : "PENDING"
                    }
                    prefix={`${areaDone}/${areaSteps.length}`}
                  />
                }
              >
                <div className="divide-y divide-slate-200">
                  {areaSteps.map((step) => (
                    <div
                      key={step.key}
                      className="py-4 first:pt-0 last:pb-0 space-y-3"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                                step.isComplete
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-100 text-slate-800"
                              }`}
                            >
                              {step.number}
                            </span>
                            <span className="text-sm sm:text-base font-bold text-slate-900">
                              {localizedName(step.titleAr, step.titleEn)}
                            </span>
                            <StatusBadge
                              value={step.isComplete ? "COMPLETE" : "PENDING"}
                            />
                            {step.mandatory && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                <Lock className="w-3 h-3" />
                                {t("dbVerifiedRequired")}
                              </span>
                            )}
                          </div>

                          <div className="ps-8 grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-1">
                              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                                {t("whatToDo")}
                              </div>
                              <p className="text-xs text-slate-800 leading-relaxed">
                                {localizedName(step.whatAr, step.whatEn)}
                              </p>
                            </div>

                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-1">
                              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                                {t("whyRequired")}
                              </div>
                              <p className="text-xs text-slate-800 leading-relaxed">
                                {localizedName(step.whyAr, step.whyEn)}
                              </p>
                            </div>
                          </div>

                          <div className="ps-8 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 pt-1">
                            <span>
                              <strong className="text-slate-800">
                                {t("moduleInvolved")}:
                              </strong>{" "}
                              {localizedName(step.moduleAr, step.moduleEn)}
                            </span>
                            <span>
                              <strong className="text-slate-800">
                                {t("liveDataState")}:
                              </strong>{" "}
                              {localizedName(step.dataAr, step.dataEn)}
                            </span>
                          </div>

                          {step.missingDependencies.length > 0 && (
                            <div className="ps-8 text-xs text-amber-800 font-medium flex flex-wrap items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>{t("missingDependencies")}:</span>
                              {step.missingDependencies.map((dep) => (
                                <span
                                  key={dep.key}
                                  className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200"
                                >
                                  {localizedName(dep.titleAr, dep.titleEn)}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="ps-8 text-xs text-emerald-800 font-medium flex items-center gap-1.5">
                            <ArrowRight className="w-3.5 h-3.5 rtl:rotate-180 shrink-0" />
                            <span>
                              {t("howToProceed")}:{" "}
                              {localizedName(step.nextAr, step.nextEn)}
                            </span>
                          </div>
                        </div>

                        <div className="ps-8 lg:ps-0 flex items-center gap-2 shrink-0">
                          {step.href !== "/setup" ? (
                            <Link
                              href={step.href}
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-3.5 text-xs font-semibold text-white shadow-2xs"
                            >
                              <span>{t("openModule")}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                          ) : (
                            <Button
                              size="sm"
                              disabledReason={
                                !data.readyToActivate
                                  ? data.hardBlockers[0] ??
                                    translateStatus("BLOCKED")
                                  : data.productionProcessingEnabled
                                    ? t("alreadyActive")
                                    : null
                              }
                              onClick={() => setConfirmActivate(true)}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{t("activateProduction")}</span>
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </DataCard>
            );
          })}
        </div>
      )}

      {activeTab === "preflightChecklist" && (
        <DataCard
          title={t("tabPreflightChecklist")}
          subtitle={t("preflightSubtitle")}
        >
          <div className="divide-y divide-slate-100">
            {data.steps.map((step) => (
              <div
                key={step.key}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-800">
                      {step.stepNumber}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {localizedName(step.titleAr, step.titleEn)}
                    </span>
                    <StatusBadge value={step.done ? "COMPLETE" : "PENDING"} />
                    {step.requiredForActivation && (
                      <span className="text-[11px] font-semibold text-slate-500">
                        ({t("dbVerifiedRequired")})
                      </span>
                    )}
                  </div>
                  <div className="ps-8 text-xs text-slate-600">{step.detail}</div>
                </div>

                <div className="flex items-center gap-2 ps-8 sm:ps-0">
                  {step.href !== "/setup" && (
                    <Link
                      href={step.href}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      {t("openModule")}
                    </Link>
                  )}
                  {!step.requiredForActivation && step.stepNumber <= 15 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const httpRes = await fetch("/api/v1/setup", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            action: "mark_step",
                            stepKey: step.key,
                            done: !step.done,
                          }),
                        });
                        const res = await httpRes.json();
                        if (!httpRes.ok || !res.ok) {
                          toast(
                            "error",
                            res.error?.message ?? tc("operationFailed"),
                          );
                          return;
                        }
                        toast("success", tc("operationSucceeded"));
                        await loadSetup();
                      }}
                    >
                      {step.done ? t("markPending") : t("markVerified")}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </DataCard>
      )}

      <ConfirmDialog
        open={confirmActivate}
        onClose={() => setConfirmActivate(false)}
        title={t("activateProduction")}
        description={t("activateProductionConfirmDesc")}
        confirmLabel={t("activateProduction")}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          setSubmitting(true);
          try {
            const httpRes = await fetch("/api/v1/setup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "activate_production",
                reason: reason || "Production Go-Live",
              }),
            });
            const res = await httpRes.json();
            if (!httpRes.ok || !res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setConfirmActivate(false);
            await loadSetup();
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}
