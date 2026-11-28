"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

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
  completedAt: string | null;
}

interface SetupStatusResponse {
  completed: boolean;
  completedAt: string | null;
  productionProcessingEnabled: boolean;
  activeSourceMode: string;
  readyToActivate: boolean;
  hardBlockers: string[];
  blockers: Array<{ stepKey: string; titleEn: string; reason: string }>;
  steps: SetupStepRow[];
}

export default function SetupWizardPage() {
  const qc = useQueryClient();
  const [reason, setReason] = useState("Initial hospital production go-live");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data, isLoading } = useQuery<SetupStatusResponse>({
    queryKey: ["setup-wizard"],
    queryFn: async () => {
      const res = await fetch("/api/v1/setup");
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Failed to load setup");
      return json.data;
    },
  });

  const markStepMut = useMutation({
    mutationFn: async (payload: { stepKey: string; done: boolean }) => {
      setErrorMsg(null);
      const res = await fetch("/api/v1/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_step", ...payload }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Step update failed");
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setup-wizard"] }),
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const activateMut = useMutation({
    mutationFn: async () => {
      setErrorMsg(null);
      const res = await fetch("/api/v1/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "activate_production", reason }),
      });
      const json = await res.json();
      if (!json.ok) {
        throw new Error(json.error?.message ?? "Activation validation failed");
      }
      return json.data;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setup-wizard"] }),
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const doneCount = data?.steps.filter((s) => s.done).length ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="17-Step Initial Setup Wizard"
        subtitle="Guided readiness checklist, pre-flight validation, and controlled production activation (§31)"
        actions={
          <StatusBadge
            prefix="Production"
            value={data?.productionProcessingEnabled ? "ACTIVE" : "INACTIVE"}
          />
        }
      />

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Completed Steps"
          value={isLoading ? "..." : `${doneCount} / 17`}
          hint="Live database & step verification"
          tone={doneCount >= 16 ? "emerald" : "amber"}
        />
        <StatCard
          label="Active Source Mode"
          value={data?.activeSourceMode ?? "DISABLED"}
          hint="Exclusive acquisition mode"
          tone={data?.activeSourceMode === "DISABLED" ? "amber" : "emerald"}
        />
        <StatCard
          label="Pre-Flight Blockers"
          value={data?.hardBlockers.length ?? 0}
          hint="Must be 0 to activate production"
          tone={(data?.hardBlockers.length ?? 0) === 0 ? "emerald" : "rose"}
        />
        <StatCard
          label="Production Processing"
          value={data?.productionProcessingEnabled ? "ENABLED" : "STANDBY"}
          hint={
            data?.completedAt
              ? `Activated ${new Date(data.completedAt).toLocaleString()}`
              : "Safe standby mode"
          }
          tone={data?.productionProcessingEnabled ? "emerald" : "sky"}
        />
      </div>

      {data && data.hardBlockers.length > 0 && (
        <DataCard
          title="Mandatory Pre-Flight Blockers"
          subtitle="Production attendance processing cannot be activated until these items are resolved"
        >
          <ul className="list-disc ps-5 space-y-1 text-xs text-rose-800">
            {data.hardBlockers.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </DataCard>
      )}

      <DataCard
        title="17-Step Enterprise Onboarding Checklist"
        subtitle="Each step verifies actual database state and links directly to its configuration module"
      >
        <div className="divide-y divide-slate-100">
          {(data?.steps ?? []).map((step) => (
            <div
              key={step.key}
              className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold bg-slate-100 text-slate-800">
                    {step.stepNumber}
                  </span>
                  <span className="text-sm font-semibold text-slate-900">
                    {step.titleEn}
                  </span>
                  <span className="text-xs text-slate-500">({step.titleAr})</span>
                  <StatusBadge value={step.done ? "COMPLETE" : "PENDING"} />
                  {step.requiredForActivation && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      Required
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-600 ps-8">{step.detail}</div>
              </div>
              <div className="flex items-center gap-2 ps-8 sm:ps-0">
                {step.href !== "/setup" && (
                  <Link
                    href={step.href}
                    className="px-2.5 py-1 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Open Module
                  </Link>
                )}
                {step.stepNumber <= 15 && (
                  <ActionButton
                    variant="secondary"
                    disabled={markStepMut.isPending}
                    onClick={() =>
                      markStepMut.mutate({
                        stepKey: step.key,
                        done: !step.done,
                      })
                    }
                  >
                    {step.done ? "Mark Pending" : "Verify Step"}
                  </ActionButton>
                )}
              </div>
            </div>
          ))}
        </div>
      </DataCard>

      <DataCard
        title="Step 17 — Activate Production Attendance Processing"
        subtitle="Enables live production processing once all mandatory configuration invariants pass"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Activation Audit Reason
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <ActionButton
            variant="primary"
            disabled={activateMut.isPending}
            disabledReason={
              !data?.readyToActivate
                ? `Blocked: ${data?.hardBlockers[0] ?? "Resolve pre-flight blockers first"}`
                : null
            }
            onClick={() => activateMut.mutate()}
          >
            {data?.productionProcessingEnabled
              ? "Re-Verify & Keep Production Active"
              : "Activate Production Processing"}
          </ActionButton>
        </div>
      </DataCard>
    </div>
  );
}
