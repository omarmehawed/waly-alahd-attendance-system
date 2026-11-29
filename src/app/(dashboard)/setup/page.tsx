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
} from "@/components/ui/enterprise";
import { ConfirmDialog } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface SetupStepRow {
  stepNumber: number;
  key: string;
  titleEn: string;
  titleAr: string;
  href: string;
  requiredForActivation: boolean;
  done: boolean;
  detail: string;
}

interface SetupStatusResponse {
  completed: boolean;
  completedAt: string | null;
  productionProcessingEnabled: boolean;
  activeSourceMode: string;
  readyToActivate: boolean;
  hardBlockers: string[];
  steps: SetupStepRow[];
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
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadSetup = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/setup").then((r) => r.json());
      if (res.ok) setData(res.data);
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

  const doneCount = data.steps.filter((s) => s.done).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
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
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={t("completedSteps")}
          value={`${doneCount} / 17`}
          tone={doneCount >= 16 ? "emerald" : "amber"}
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

      {data.hardBlockers.length > 0 && (
        <DataCard title={t("preflightBlockers")}>
          <ul className="list-disc ps-5 space-y-1.5 text-xs text-rose-800">
            {data.hardBlockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </DataCard>
      )}

      <DataCard title={t("title")}>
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
                {step.stepNumber <= 15 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const res = await fetch("/api/v1/setup", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "mark_step",
                          stepKey: step.key,
                          done: !step.done,
                        }),
                      }).then((r) => r.json());
                      if (res.ok) {
                        toast("success", tc("operationSucceeded"));
                        await loadSetup();
                      }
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

      <ConfirmDialog
        open={confirmActivate}
        onClose={() => setConfirmActivate(false)}
        title={t("activateProduction")}
        description=""
        confirmLabel={t("activateProduction")}
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/setup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "activate_production",
                reason: reason || "Production Go-Live",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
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
