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
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal, TechnicalDetails } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

const POLICY_SECTION_KEYS = [
  "general",
  "workingHours",
  "checkIn",
  "checkOut",
  "lateArrivals",
  "earlyDepartures",
  "absence",
  "breaks",
  "overtime",
  "missingPunches",
  "calculationMethod",
  "advanced",
] as const;

const CALC_METHODS = [
  "FIRST_IN_LAST_OUT",
  "ALL_PAIRED_SESSIONS",
  "SCHEDULED_SHIFT",
  "MIN_MAX_WINDOW",
  "EXPLICIT_DEVICE_STATUS",
  "CONFIRMED_STATE_MACHINE",
  "FLEXIBLE_ACCUMULATION",
  "DAILY_REQUIRED_HOURS",
  "PERIOD_REQUIRED_HOURS",
] as const;

const MISSING_HANDLING = [
  "KEEP_INCOMPLETE",
  "REQUIRE_MANUAL_REVIEW",
  "REQUEST_EMPLOYEE_CORRECTION",
  "REQUEST_MANAGER_APPROVAL",
  "ESTIMATE_FROM_SCHEDULE",
  "AUTO_CLOSE_SESSION",
] as const;

const RULE_STAGES = [
  "EVENT_VALIDATION",
  "IDENTITY_RESOLUTION",
  "DEVICE_DIRECTION",
  "DUPLICATE_HANDLING",
  "SHIFT_RESOLUTION",
  "SESSION_CREATION",
  "BREAK_PROCESSING",
  "ATTENDANCE_CLASSIFICATION",
  "OVERTIME_CALCULATION",
  "APPROVAL_REQUIREMENTS",
] as const;

interface RuleConditionRow {
  field: string;
  operator: string;
  value: string;
}

function PoliciesAndRulesWorkspace() {
  const t = useTranslations("policies");
  const tr = useTranslations("rules");
  const tc = useTranslations("common");
  const { translateStatus, localizedName, formatDateTime } =
    useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "attendancePolicies";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/workforce/policies?${p.toString()}`, { scroll: false });
  };

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [policies, setPolicies] = useState<Array<Record<string, unknown>>>([]);
  const [assignments, setAssignments] = useState<Array<Record<string, unknown>>>([]);
  const [breakPolicies, setBreakPolicies] = useState<Array<Record<string, unknown>>>([]);
  const [overtimePolicies, setOvertimePolicies] = useState<Array<Record<string, unknown>>>([]);
  const [rules, setRules] = useState<Array<Record<string, unknown>>>([]);
  const [ruleTemplates, setRuleTemplates] = useState<Array<Record<string, unknown>>>([]);
  const [fieldCatalog, setFieldCatalog] = useState<
    Record<string, Record<string, string>>
  >({});
  const [departments, setDepartments] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);

  // 12-Section Policy Editor Modal (§17)
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const [activePolicySection, setActivePolicySection] =
    useState<(typeof POLICY_SECTION_KEYS)[number]>("general");
  const [polForm, setPolForm] = useState({
    code: "",
    name: "",
    nameAr: "",
    attendanceType: "SHIFT_BASED",
    calculationMethod: "ALL_PAIRED_SESSIONS",
    scheduledStartLocal: "08:00",
    scheduledEndLocal: "16:00",
    dailyRequiredHours: 8,
    earlyInLimitMinutes: 90,
    lateOutLimitMinutes: 120,
    graceInMinutes: 15,
    graceOutMinutes: 10,
    deductGraceWhenLate: true,
    requireVerifiedCoverageForAbsence: true,
    missingCheckInHandling: "KEEP_INCOMPLETE",
    missingCheckOutHandling: "KEEP_INCOMPLETE",
    duplicateIntervalSeconds: 120,
    breakMode: "AUTO_DEDUCT",
    breakMinutes: 30,
    breakPaid: true,
    overtimeEnabled: true,
    overtimeRequiresApproval: true,
    minOvertimeMinutes: 15,
  });

  // Assign Policy Modal
  const [assignModal, setAssignModal] = useState<{
    policyId: string;
    scopeType: "ORGANIZATION" | "BRANCH" | "DEPARTMENT";
    scopeId: string;
  } | null>(null);

  // Break / Overtime Policy Modals
  const [breakModal, setBreakModal] = useState<{
    code: string;
    name: string;
    minutes: number;
    paid: boolean;
  } | null>(null);
  const [otModal, setOtModal] = useState<{
    code: string;
    name: string;
    minMinutes: number;
    requiresApproval: boolean;
  } | null>(null);

  // Visual 10-Stage Rule Builder (§17 — Zero Raw JSON Required!)
  const [ruleStage, setRuleStage] = useState<string>("DEVICE_DIRECTION");
  const [ruleCode, setRuleCode] = useState("");
  const [ruleName, setRuleName] = useState("");
  const [rulePriority, setRulePriority] = useState(100);
  const [combinator, setCombinator] = useState<"AND" | "OR">("AND");
  const [conditions, setConditions] = useState<RuleConditionRow[]>([
    { field: "device.code", operator: "eq", value: "" },
  ]);
  const [actionType, setActionType] = useState("SET_DIRECTION");
  const [actionValue, setActionValue] = useState("IN");

  // Form-based Rule Tester (Zero Raw JSON Editing!)
  const [testFacts, setTestFacts] = useState<Array<{ key: string; value: string }>>([
    { key: "device.code", value: "" },
  ]);
  const [testOutput, setTestOutput] = useState<Record<string, unknown> | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, p, r, d, b] = await Promise.all([
        fetch("/api/v1/organizations").then((x) => x.json()),
        fetch("/api/v1/policies").then((x) => x.json()),
        fetch("/api/v1/rules").then((x) => x.json()),
        fetch("/api/v1/departments").then((x) => x.json()),
        fetch("/api/v1/branches").then((x) => x.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (p.ok) {
        setPolicies(p.data.policies ?? []);
        setAssignments(p.data.assignments ?? []);
        setBreakPolicies(p.data.breakPolicies ?? []);
        setOvertimePolicies(p.data.overtimePolicies ?? []);
      }
      if (r.ok) {
        setRules(r.data.rules ?? []);
        setRuleTemplates(r.data.templates ?? []);
        setFieldCatalog(r.data.fieldCatalog ?? {});
      }
      if (d.ok) setDepartments(d.data.rows ?? []);
      if (b.ok) setBranches(b.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const stageFields = Object.keys(fieldCatalog[ruleStage] ?? { "device.code": "string" });

  function buildRuleAst() {
    const condAst = {
      kind: combinator,
      children: conditions.map((c) => ({
        kind: "LEAF",
        field: c.field,
        operator: c.operator,
        value:
          c.operator === "gt" ||
          c.operator === "gte" ||
          c.operator === "lt" ||
          c.operator === "lte"
            ? Number(c.value)
            : c.value,
      })),
    };
    const actionsAst =
      actionType === "SET_DIRECTION"
        ? [{ type: "SET_DIRECTION", direction: actionValue || "IN" }]
        : actionType === "EXCLUDE_AS_DUPLICATE"
          ? [
              {
                type: "EXCLUDE_AS_DUPLICATE",
                reason: actionValue || "Rule duplicate",
              },
            ]
          : actionType === "QUARANTINE_EVENT"
            ? [
                {
                  type: "QUARANTINE_EVENT",
                  reason: actionValue || "Quarantined",
                },
              ]
            : [
                {
                  type: "REQUIRE_APPROVAL",
                  reason: actionValue || "Approval required",
                },
              ];
    return { condAst, actionsAst };
  }

  async function submitPolicy(e: FormEvent) {
    e.preventDefault();
    if (!orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SAVE_POLICY",
          data: {
            organizationId: orgId,
            code: polForm.code,
            name: polForm.name,
            nameAr: polForm.nameAr || null,
            config: {
              attendanceType: polForm.attendanceType,
              calculationMethod: polForm.calculationMethod,
              scheduledStartLocal: polForm.scheduledStartLocal || null,
              scheduledEndLocal: polForm.scheduledEndLocal || null,
              dailyRequiredSeconds: polForm.dailyRequiredHours * 3600,
              graceInSeconds: polForm.graceInMinutes * 60,
              graceOutSeconds: polForm.graceOutMinutes * 60,
              deductGraceWhenLate: polForm.deductGraceWhenLate,
              missingCheckInHandling: polForm.missingCheckInHandling,
              missingCheckOutHandling: polForm.missingCheckOutHandling,
              duplicateIntervalSeconds: polForm.duplicateIntervalSeconds,
              breaks: {
                mode: polForm.breakMode,
                paid: polForm.breakPaid,
                durationSeconds: polForm.breakMinutes * 60,
              },
              overtime: {
                enabled: polForm.overtimeEnabled,
                requiresApproval: polForm.overtimeRequiresApproval,
                minOvertimeSeconds: polForm.minOvertimeMinutes * 60,
              },
            },
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setPolicyModalOpen(false);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitRule(e: FormEvent) {
    e.preventDefault();
    if (!orgId) return;
    setSubmitting(true);
    try {
      const { condAst, actionsAst } = buildRuleAst();
      const res = await fetch("/api/v1/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SAVE",
          rule: {
            organizationId: orgId,
            code: ruleCode,
            name: ruleName,
            stage: ruleStage,
            priority: rulePriority,
            conditions: condAst,
            actions: actionsAst,
            activateImmediately: true,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setRuleCode("");
      setRuleName("");
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function runRuleTest() {
    setSubmitting(true);
    try {
      const { condAst, actionsAst } = buildRuleAst();
      const factsObj: Record<string, unknown> = {};
      for (const row of testFacts) {
        if (row.key.trim()) {
          const num = Number(row.value);
          factsObj[row.key.trim()] =
            row.value !== "" && !Number.isNaN(num) ? num : row.value;
        }
      }
      const res = await fetch("/api/v1/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "TEST",
          stage: ruleStage,
          conditions: condAst,
          actions: actionsAst,
          facts: factsObj,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setTestOutput(res.data);
    } finally {
      setSubmitting(false);
    }
  }

  const deviceStageRules = rules.filter((r) => r.stage === "DEVICE_DIRECTION");

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                setAssignModal({
                  policyId: String(policies[0]?.id ?? ""),
                  scopeType: "DEPARTMENT",
                  scopeId: departments[0]?.id ?? "",
                })
              }
            >
              {t("assignPolicy")}
            </Button>
            {activeTab === "breakPolicies" ? (
              <Button
                onClick={() =>
                  setBreakModal({
                    code: "",
                    name: "",
                    minutes: 30,
                    paid: true,
                  })
                }
              >
                {t("addBreakPolicy")}
              </Button>
            ) : activeTab === "overtimePolicies" ? (
              <Button
                onClick={() =>
                  setOtModal({
                    code: "",
                    name: "",
                    minMinutes: 15,
                    requiresApproval: true,
                  })
                }
              >
                {t("addOvertimePolicy")}
              </Button>
            ) : activeTab === "ruleBuilder" || activeTab === "deviceRules" ? (
              <Button onClick={() => setTab("ruleBuilder")}>
                {tr("createRule")}
              </Button>
            ) : (
              <Button
                onClick={() => {
                  setActivePolicySection("general");
                  setPolicyModalOpen(true);
                }}
              >
                {t("addPolicy")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "attendancePolicies",
            label: t("tabs.attendancePolicies"),
            badge: policies.length,
          },
          {
            key: "deviceRules",
            label: t("tabs.deviceRules"),
            badge: deviceStageRules.length,
          },
          { key: "ruleBuilder", label: t("tabs.ruleBuilder") },
          {
            key: "breakPolicies",
            label: t("tabs.breakPolicies"),
            badge: breakPolicies.length,
          },
          {
            key: "overtimePolicies",
            label: t("tabs.overtimePolicies"),
            badge: overtimePolicies.length,
          },
          {
            key: "assignments",
            label: t("tabs.assignments"),
            badge: assignments.length,
          },
          { key: "ruleHistory", label: t("tabs.ruleHistory") },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "attendancePolicies" ? (
        <DataCard title={t("tabs.attendancePolicies")}>
          <DataTable
            data={policies}
            rowKey={(p) => String(p.id)}
            searchFn={(p, q) =>
              String(p.code).toLowerCase().includes(q) ||
              String(p.name).toLowerCase().includes(q) ||
              String(p.nameAr ?? "").toLowerCase().includes(q)
            }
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
                render: (p) =>
                  localizedName(
                    p.nameAr as string | null,
                    String(p.name),
                  ),
              },
              {
                key: "type",
                header: t("attendanceType"),
                render: (p) => (
                  <StatusBadge value={String(p.attendanceType)} />
                ),
              },
              {
                key: "ver",
                header: tc("version"),
                align: "end",
                render: (p) => (
                  <span className="font-mono text-xs">
                    v{String(p.currentVersion)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (p) => <StatusBadge value={String(p.status)} />,
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "deviceRules" ? (
        <DataCard title={t("tabs.deviceRules")}>
          <DataTable
            data={deviceStageRules}
            rowKey={(r) => String(r.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (r) => (
                  <span className="font-mono font-bold">{String(r.code)}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (r) => String(r.name),
              },
              {
                key: "priority",
                header: tr("priority"),
                align: "end",
                render: (r) => (
                  <span className="font-mono">{String(r.priority)}</span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => (
                  <StatusBadge value={r.enabled ? "ACTIVE" : "INACTIVE"} />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "ruleBuilder" ? (
        <div className="space-y-6">
          <DataCard title={t("tabs.ruleBuilder")}>
            <form onSubmit={submitRule} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <FormField label={tr("ruleStage")} required>
                  <Select
                    value={ruleStage}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRuleStage(next);
                      const first = Object.keys(fieldCatalog[next] ?? {})[0];
                      if (first) {
                        setConditions([
                          { field: first, operator: "eq", value: "" },
                        ]);
                        setTestFacts([{ key: first, value: "" }]);
                      }
                    }}
                  >
                    {RULE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {translateStatus(st)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={tc("code")} required>
                  <Input
                    required
                    value={ruleCode}
                    onChange={(e) => setRuleCode(e.target.value)}
                  />
                </FormField>
                <FormField label={tc("name")} required>
                  <Input
                    required
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                  />
                </FormField>
                <FormField label={tr("priority")} required>
                  <Input
                    type="number"
                    value={rulePriority}
                    onChange={(e) => setRulePriority(Number(e.target.value))}
                  />
                </FormField>
              </div>

              {/* Visual Multi-Condition Builder */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Select
                    value={combinator}
                    onChange={(e) =>
                      setCombinator(e.target.value as "AND" | "OR")
                    }
                    className="w-64"
                  >
                    <option value="AND">{tr("matchAll")}</option>
                    <option value="OR">{tr("matchAny")}</option>
                  </Select>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setConditions([
                        ...conditions,
                        {
                          field: stageFields[0] ?? "device.code",
                          operator: "eq",
                          value: "",
                        },
                      ])
                    }
                  >
                    + {tr("addCondition")}
                  </Button>
                </div>

                {conditions.map((cond, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                  >
                    <div className="sm:col-span-4">
                      <FormField label={tr("field")}>
                        <Select
                          value={cond.field}
                          onChange={(e) => {
                            const copy = [...conditions];
                            copy[idx] = { ...cond, field: e.target.value };
                            setConditions(copy);
                          }}
                        >
                          {stageFields.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </Select>
                      </FormField>
                    </div>
                    <div className="sm:col-span-3">
                      <FormField label={tr("operator")}>
                        <Select
                          value={cond.operator}
                          onChange={(e) => {
                            const copy = [...conditions];
                            copy[idx] = { ...cond, operator: e.target.value };
                            setConditions(copy);
                          }}
                        >
                          {["eq", "neq", "gt", "gte", "lt", "lte", "contains"].map(
                            (op) => (
                              <option key={op} value={op}>
                                {tr(`operators.${op as "eq"}`)}
                              </option>
                            ),
                          )}
                        </Select>
                      </FormField>
                    </div>
                    <div className="sm:col-span-4">
                      <FormField label={tr("value")}>
                        <Input
                          required
                          value={cond.value}
                          onChange={(e) => {
                            const copy = [...conditions];
                            copy[idx] = { ...cond, value: e.target.value };
                            setConditions(copy);
                          }}
                        />
                      </FormField>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {conditions.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setConditions(
                              conditions.filter((_, i) => i !== idx),
                            )
                          }
                        >
                          ✕
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Structured Action Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <FormField label={tr("actionType")}>
                  <Select
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value)}
                  >
                    <option value="SET_DIRECTION">
                      {tr("actions.SET_DIRECTION")}
                    </option>
                    <option value="EXCLUDE_AS_DUPLICATE">
                      {tr("actions.EXCLUDE_AS_DUPLICATE")}
                    </option>
                    <option value="QUARANTINE_EVENT">
                      {tr("actions.QUARANTINE_EVENT")}
                    </option>
                    <option value="REQUIRE_APPROVAL">
                      {tr("actions.REQUIRE_APPROVAL")}
                    </option>
                  </Select>
                </FormField>
                <FormField label={tr("actionValue")}>
                  {actionType === "SET_DIRECTION" ? (
                    <Select
                      value={actionValue}
                      onChange={(e) => setActionValue(e.target.value)}
                    >
                      <option value="IN">{translateStatus("IN")}</option>
                      <option value="OUT">{translateStatus("OUT")}</option>
                      <option value="BREAK_START">
                        {translateStatus("BREAK_START")}
                      </option>
                      <option value="BREAK_END">
                        {translateStatus("BREAK_END")}
                      </option>
                    </Select>
                  ) : (
                    <Input
                      value={actionValue}
                      onChange={(e) => setActionValue(e.target.value)}
                    />
                  )}
                </FormField>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="secondary"
                    loading={submitting}
                    onClick={() => void runRuleTest()}
                  >
                    {tr("testRule")}
                  </Button>
                  <Button type="submit" loading={submitting}>
                    {tr("createRule")}
                  </Button>
                </div>
              </div>
            </form>

            {/* Form-Based Rule Tester (No Raw JSON Editing!) */}
            <div className="mt-6 border-t border-slate-200 pt-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  {tr("testRule")}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setTestFacts([
                      ...testFacts,
                      { key: stageFields[0] ?? "device.code", value: "" },
                    ])
                  }
                >
                  + {tr("addCondition")}
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {testFacts.map((tf, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Select
                      value={tf.key}
                      onChange={(e) => {
                        const copy = [...testFacts];
                        copy[idx] = { ...tf, key: e.target.value };
                        setTestFacts(copy);
                      }}
                    >
                      {stageFields.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </Select>
                    <Input
                      value={tf.value}
                      onChange={(e) => {
                        const copy = [...testFacts];
                        copy[idx] = { ...tf, value: e.target.value };
                        setTestFacts(copy);
                      }}
                      placeholder={tr("value")}
                    />
                  </div>
                ))}
              </div>
              {testOutput && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{tc("status")}:</span>
                    <StatusBadge
                      value={testOutput.matched ? "SUCCEEDED" : "INACTIVE"}
                    />
                  </div>
                  <TechnicalDetails data={testOutput} />
                </div>
              )}
            </div>
          </DataCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title={t("tabs.ruleBuilder")}>
              <DataTable
                data={rules}
                rowKey={(r) => String(r.id)}
                columns={[
                  {
                    key: "code",
                    header: tc("code"),
                    render: (r) => (
                      <span className="font-mono font-bold">
                        {String(r.code)}
                      </span>
                    ),
                  },
                  {
                    key: "stage",
                    header: tr("ruleStage"),
                    render: (r) => <StatusBadge value={String(r.stage)} />,
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (r) => (
                      <StatusBadge value={r.enabled ? "ACTIVE" : "INACTIVE"} />
                    ),
                  },
                ]}
              />
            </DataCard>

            <DataCard title={tr("templatesTitle")}>
              <DataTable
                data={ruleTemplates}
                rowKey={(tpl) => String(tpl.id)}
                columns={[
                  {
                    key: "name",
                    header: tc("name"),
                    render: (tpl) =>
                      localizedName(
                        tpl.nameAr as string | null,
                        String(tpl.nameEn ?? ""),
                      ),
                  },
                  {
                    key: "cat",
                    header: tc("status"),
                    render: (tpl) => (
                      <StatusBadge value={String(tpl.category)} />
                    ),
                  },
                ]}
              />
            </DataCard>
          </div>
        </div>
      ) : activeTab === "breakPolicies" ? (
        <DataCard title={t("tabs.breakPolicies")}>
          <DataTable
            data={breakPolicies}
            rowKey={(b) => String(b.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (b) => (
                  <span className="font-mono font-bold">{String(b.code)}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (b) => String(b.name),
              },
              {
                key: "ver",
                header: tc("version"),
                align: "end",
                render: (b) => (
                  <span className="font-mono">v{String(b.version)}</span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "overtimePolicies" ? (
        <DataCard title={t("tabs.overtimePolicies")}>
          <DataTable
            data={overtimePolicies}
            rowKey={(o) => String(o.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (o) => (
                  <span className="font-mono font-bold">{String(o.code)}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (o) => String(o.name),
              },
              {
                key: "ver",
                header: tc("version"),
                align: "end",
                render: (o) => (
                  <span className="font-mono">v{String(o.version)}</span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "assignments" ? (
        <DataCard title={t("tabs.assignments")}>
          <DataTable
            data={assignments}
            rowKey={(a) => String(a.id)}
            columns={[
              {
                key: "policy",
                header: t("tabs.attendancePolicies"),
                render: (a) => {
                  const pol = a.policy as
                    | { code?: string; name?: string }
                    | undefined;
                  return (
                    <span className="font-semibold">
                      <span className="font-mono">{pol?.code}</span> —{" "}
                      {pol?.name}
                    </span>
                  );
                },
              },
              {
                key: "scope",
                header: t("scopeType"),
                render: (a) => <StatusBadge value={String(a.scopeType)} />,
              },
              {
                key: "from",
                header: tc("effectiveFrom"),
                render: (a) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(String(a.effectiveFrom))}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("tabs.ruleHistory")}>
          <DataTable
            data={policies}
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
                key: "ver",
                header: tc("version"),
                render: (p) => (
                  <span className="font-mono">
                    v{String(p.currentVersion)}
                  </span>
                ),
              },
              {
                key: "updated",
                header: tc("updatedAt"),
                render: (p) => (
                  <span className="font-mono text-xs">
                    {formatDateTime(p.updatedAt as string | null)}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* §17 12-Section Attendance Policy Editor Modal */}
      <Modal
        open={policyModalOpen}
        onClose={() => setPolicyModalOpen(false)}
        title={t("addPolicy")}
        size="xl"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setPolicyModalOpen(false)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="policy-12-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-4 space-y-1 border-e border-slate-200 pe-3">
            {POLICY_SECTION_KEYS.map((sec, idx) => (
              <button
                key={sec}
                type="button"
                onClick={() => setActivePolicySection(sec)}
                className={`w-full text-start px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  activePolicySection === sec
                    ? "bg-emerald-700 text-white"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {idx + 1}. {t(`sections.${sec}`)}
              </button>
            ))}
          </div>

          <form
            id="policy-12-form"
            onSubmit={submitPolicy}
            className="md:col-span-8 space-y-4"
          >
            {activePolicySection === "general" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={tc("code")} required>
                  <Input
                    required
                    value={polForm.code}
                    onChange={(e) =>
                      setPolForm({ ...polForm, code: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("attendanceType")} required>
                  <Select
                    value={polForm.attendanceType}
                    onChange={(e) =>
                      setPolForm({ ...polForm, attendanceType: e.target.value })
                    }
                  >
                    {[
                      "FIXED",
                      "FLEXIBLE",
                      "OPEN",
                      "HOURLY",
                      "DAILY",
                      "WEEKLY_HOURS",
                      "MONTHLY_HOURS",
                      "SHIFT_BASED",
                      "ON_CALL",
                    ].map((at) => (
                      <option key={at} value={at}>
                        {translateStatus(at)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={tc("nameAr")} required>
                  <Input
                    required
                    value={polForm.nameAr}
                    onChange={(e) =>
                      setPolForm({ ...polForm, nameAr: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={tc("nameEn")} required>
                  <Input
                    required
                    value={polForm.name}
                    onChange={(e) =>
                      setPolForm({ ...polForm, name: e.target.value })
                    }
                  />
                </FormField>
              </div>
            )}

            {activePolicySection === "workingHours" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <FormField label={t("dailyRequiredHours")}>
                  <Input
                    type="number"
                    value={polForm.dailyRequiredHours}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        dailyRequiredHours: Number(e.target.value),
                      })
                    }
                  />
                </FormField>
                <FormField label={tc("time")}>
                  <Input
                    type="time"
                    value={polForm.scheduledStartLocal}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        scheduledStartLocal: e.target.value,
                      })
                    }
                  />
                </FormField>
                <FormField label={tc("time")}>
                  <Input
                    type="time"
                    value={polForm.scheduledEndLocal}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        scheduledEndLocal: e.target.value,
                      })
                    }
                  />
                </FormField>
              </div>
            )}

            {activePolicySection === "checkIn" && (
              <FormField label={t("sections.checkIn")}>
                <Input
                  type="number"
                  value={polForm.earlyInLimitMinutes}
                  onChange={(e) =>
                    setPolForm({
                      ...polForm,
                      earlyInLimitMinutes: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            )}

            {activePolicySection === "checkOut" && (
              <FormField label={t("sections.checkOut")}>
                <Input
                  type="number"
                  value={polForm.lateOutLimitMinutes}
                  onChange={(e) =>
                    setPolForm({
                      ...polForm,
                      lateOutLimitMinutes: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            )}

            {activePolicySection === "lateArrivals" && (
              <div className="space-y-4">
                <FormField label={t("graceInMinutes")}>
                  <Input
                    type="number"
                    value={polForm.graceInMinutes}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        graceInMinutes: Number(e.target.value),
                      })
                    }
                  />
                </FormField>
                <Switch
                  checked={polForm.deductGraceWhenLate}
                  onChange={(next) =>
                    setPolForm({ ...polForm, deductGraceWhenLate: next })
                  }
                  label={t("deductGraceWhenLate")}
                />
              </div>
            )}

            {activePolicySection === "earlyDepartures" && (
              <FormField label={t("sections.earlyDepartures")}>
                <Input
                  type="number"
                  value={polForm.graceOutMinutes}
                  onChange={(e) =>
                    setPolForm({
                      ...polForm,
                      graceOutMinutes: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            )}

            {activePolicySection === "absence" && (
              <Switch
                checked={polForm.requireVerifiedCoverageForAbsence}
                onChange={(next) =>
                  setPolForm({
                    ...polForm,
                    requireVerifiedCoverageForAbsence: next,
                  })
                }
                label={translateStatus("VERIFIED_COMPLETE")}
              />
            )}

            {activePolicySection === "breaks" && (
              <div className="space-y-4">
                <FormField label={t("breakMode")}>
                  <Select
                    value={polForm.breakMode}
                    onChange={(e) =>
                      setPolForm({ ...polForm, breakMode: e.target.value })
                    }
                  >
                    {[
                      "NONE",
                      "AUTO_DEDUCT",
                      "FIXED_WINDOW",
                      "FLEXIBLE",
                      "PUNCH_BASED",
                    ].map((bm) => (
                      <option key={bm} value={bm}>
                        {translateStatus(bm)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={t("breakMinutes")}>
                  <Input
                    type="number"
                    value={polForm.breakMinutes}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        breakMinutes: Number(e.target.value),
                      })
                    }
                  />
                </FormField>
                <Switch
                  checked={polForm.breakPaid}
                  onChange={(next) =>
                    setPolForm({ ...polForm, breakPaid: next })
                  }
                  label={t("paidBreak")}
                />
              </div>
            )}

            {activePolicySection === "overtime" && (
              <div className="space-y-4">
                <Switch
                  checked={polForm.overtimeEnabled}
                  onChange={(next) =>
                    setPolForm({ ...polForm, overtimeEnabled: next })
                  }
                  label={t("enableOvertime")}
                />
                <Switch
                  checked={polForm.overtimeRequiresApproval}
                  onChange={(next) =>
                    setPolForm({ ...polForm, overtimeRequiresApproval: next })
                  }
                  label={t("overtimeRequiresApproval")}
                />
                <FormField label={t("minOvertimeMinutes")}>
                  <Input
                    type="number"
                    value={polForm.minOvertimeMinutes}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        minOvertimeMinutes: Number(e.target.value),
                      })
                    }
                  />
                </FormField>
              </div>
            )}

            {activePolicySection === "missingPunches" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={t("missingCheckIn")}>
                  <Select
                    value={polForm.missingCheckInHandling}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        missingCheckInHandling: e.target.value,
                      })
                    }
                  >
                    {MISSING_HANDLING.map((mh) => (
                      <option key={mh} value={mh}>
                        {translateStatus(mh)}
                      </option>
                    ))}
                  </Select>
                </FormField>
                <FormField label={t("missingCheckOut")}>
                  <Select
                    value={polForm.missingCheckOutHandling}
                    onChange={(e) =>
                      setPolForm({
                        ...polForm,
                        missingCheckOutHandling: e.target.value,
                      })
                    }
                  >
                    {MISSING_HANDLING.map((mh) => (
                      <option key={mh} value={mh}>
                        {translateStatus(mh)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </div>
            )}

            {activePolicySection === "calculationMethod" && (
              <FormField label={t("calculationMethod")}>
                <Select
                  value={polForm.calculationMethod}
                  onChange={(e) =>
                    setPolForm({
                      ...polForm,
                      calculationMethod: e.target.value,
                    })
                  }
                >
                  {CALC_METHODS.map((cm) => (
                    <option key={cm} value={cm}>
                      {translateStatus(cm)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}

            {activePolicySection === "advanced" && (
              <FormField label={t("duplicateWindowSec")}>
                <Input
                  type="number"
                  value={polForm.duplicateIntervalSeconds}
                  onChange={(e) =>
                    setPolForm({
                      ...polForm,
                      duplicateIntervalSeconds: Number(e.target.value),
                    })
                  }
                />
              </FormField>
            )}
          </form>
        </div>
      </Modal>

      {/* Assign Policy Modal */}
      <Modal
        open={Boolean(assignModal)}
        onClose={() => setAssignModal(null)}
        title={t("assignPolicy")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setAssignModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              form="assign-pol-form"
              loading={submitting}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        {assignModal && (
          <form
            id="assign-pol-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              try {
                const res = await fetch("/api/v1/policies", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    op: "ASSIGN_POLICY",
                    data: {
                      organizationId: orgId,
                      policyId: assignModal.policyId,
                      scopeType: assignModal.scopeType,
                      scopeId:
                        assignModal.scopeType === "ORGANIZATION"
                          ? orgId
                          : assignModal.scopeId,
                    },
                  }),
                }).then((r) => r.json());
                if (!res.ok) {
                  toast("error", res.error?.message ?? tc("operationFailed"));
                  return;
                }
                toast("success", tc("operationSucceeded"));
                setAssignModal(null);
                await loadAll();
              } finally {
                setSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            <FormField label={t("tabs.attendancePolicies")} required>
              <Select
                required
                value={assignModal.policyId}
                onChange={(e) =>
                  setAssignModal({ ...assignModal, policyId: e.target.value })
                }
              >
                <option value="">{tc("none")}</option>
                {policies.map((p) => (
                  <option key={String(p.id)} value={String(p.id)}>
                    {String(p.code)} — {String(p.name)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("scopeType")} required>
              <Select
                value={assignModal.scopeType}
                onChange={(e) =>
                  setAssignModal({
                    ...assignModal,
                    scopeType: e.target.value as
                      | "ORGANIZATION"
                      | "BRANCH"
                      | "DEPARTMENT",
                    scopeId: "",
                  })
                }
              >
                <option value="DEPARTMENT">
                  {translateStatus("DEPARTMENT")}
                </option>
                <option value="BRANCH">{translateStatus("BRANCH")}</option>
                <option value="ORGANIZATION">
                  {translateStatus("ORGANIZATION")}
                </option>
              </Select>
            </FormField>
            {assignModal.scopeType === "DEPARTMENT" && (
              <FormField label={t("targetUnit")} required>
                <Select
                  required
                  value={assignModal.scopeId}
                  onChange={(e) =>
                    setAssignModal({ ...assignModal, scopeId: e.target.value })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {localizedName(d.nameAr, d.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
            {assignModal.scopeType === "BRANCH" && (
              <FormField label={t("targetUnit")} required>
                <Select
                  required
                  value={assignModal.scopeId}
                  onChange={(e) =>
                    setAssignModal({ ...assignModal, scopeId: e.target.value })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {localizedName(b.nameAr, b.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
          </form>
        )}
      </Modal>

      {/* Add Break Policy Modal */}
      <Modal
        open={Boolean(breakModal)}
        onClose={() => setBreakModal(null)}
        title={t("addBreakPolicy")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setBreakModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="break-pol-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {breakModal && (
          <form
            id="break-pol-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              try {
                const res = await fetch("/api/v1/policies", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    op: "SAVE_BREAK",
                    organizationId: orgId,
                    code: breakModal.code,
                    name: breakModal.name,
                    config: {
                      mode: "AUTO_DEDUCT",
                      paid: breakModal.paid,
                      durationSeconds: breakModal.minutes * 60,
                    },
                  }),
                }).then((r) => r.json());
                if (!res.ok) {
                  toast("error", res.error?.message ?? tc("operationFailed"));
                  return;
                }
                toast("success", tc("operationSucceeded"));
                setBreakModal(null);
                await loadAll();
              } finally {
                setSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={breakModal.code}
                onChange={(e) =>
                  setBreakModal({ ...breakModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("name")} required>
              <Input
                required
                value={breakModal.name}
                onChange={(e) =>
                  setBreakModal({ ...breakModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("breakMinutes")} required>
              <Input
                type="number"
                required
                value={breakModal.minutes}
                onChange={(e) =>
                  setBreakModal({
                    ...breakModal,
                    minutes: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <Switch
              checked={breakModal.paid}
              onChange={(next) => setBreakModal({ ...breakModal, paid: next })}
              label={t("paidBreak")}
            />
          </form>
        )}
      </Modal>

      {/* Add Overtime Policy Modal */}
      <Modal
        open={Boolean(otModal)}
        onClose={() => setOtModal(null)}
        title={t("addOvertimePolicy")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setOtModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="ot-pol-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {otModal && (
          <form
            id="ot-pol-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setSubmitting(true);
              try {
                const res = await fetch("/api/v1/policies", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    op: "SAVE_OVERTIME",
                    organizationId: orgId,
                    code: otModal.code,
                    name: otModal.name,
                    config: {
                      enabled: true,
                      requiresApproval: otModal.requiresApproval,
                      minOvertimeSeconds: otModal.minMinutes * 60,
                    },
                  }),
                }).then((r) => r.json());
                if (!res.ok) {
                  toast("error", res.error?.message ?? tc("operationFailed"));
                  return;
                }
                toast("success", tc("operationSucceeded"));
                setOtModal(null);
                await loadAll();
              } finally {
                setSubmitting(false);
              }
            }}
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={otModal.code}
                onChange={(e) =>
                  setOtModal({ ...otModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("name")} required>
              <Input
                required
                value={otModal.name}
                onChange={(e) =>
                  setOtModal({ ...otModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("minOvertimeMinutes")} required>
              <Input
                type="number"
                required
                value={otModal.minMinutes}
                onChange={(e) =>
                  setOtModal({
                    ...otModal,
                    minMinutes: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <Switch
              checked={otModal.requiresApproval}
              onChange={(next) =>
                setOtModal({ ...otModal, requiresApproval: next })
              }
              label={t("overtimeRequiresApproval")}
            />
          </form>
        )}
      </Modal>
    </div>
  );
}

export default function AttendancePoliciesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <PoliciesAndRulesWorkspace />
    </Suspense>
  );
}
