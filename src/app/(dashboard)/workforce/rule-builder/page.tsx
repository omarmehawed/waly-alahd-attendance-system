"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

const STAGES = [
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

export default function RuleBuilderPage() {
  const [orgId, setOrgId] = useState("");
  const [rules, setRules] = useState<Array<Record<string, unknown>>>([]);
  const [templates, setTemplates] = useState<Array<Record<string, unknown>>>([]);
  const [catalog, setCatalog] = useState<Record<string, Record<string, string>>>({});
  const [stage, setStage] = useState<string>("DEVICE_DIRECTION");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [priority, setPriority] = useState(100);
  const [combinator, setCombinator] = useState<"AND" | "OR">("AND");
  const [field, setField] = useState("device.code");
  const [operator, setOperator] = useState("eq");
  const [val, setVal] = useState("");
  const [actionType, setActionType] = useState("SET_DIRECTION");
  const [actionParam, setActionParam] = useState("IN");
  const [testFactsJson, setTestFactsJson] = useState(
    '{\n  "device.code": "DEV-GATE-IN",\n  "event.localTime": "08:05"\n}',
  );
  const [testResult, setTestResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const [o, r] = await Promise.all([
      fetch("/api/v1/organizations").then((x) => x.json()),
      fetch("/api/v1/rules").then((x) => x.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (r.ok) {
      setRules(r.data.rules);
      setTemplates(r.data.templates);
      setCatalog(r.data.fieldCatalog);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function buildPayload() {
    const conditions = {
      kind: combinator,
      children: [
        {
          kind: "LEAF",
          field,
          operator,
          value: operator === "gt" || operator === "lt" ? Number(val) : val,
        },
      ],
    };
    const actions =
      actionType === "SET_DIRECTION"
        ? [{ type: "SET_DIRECTION", direction: actionParam }]
        : actionType === "EXCLUDE_AS_DUPLICATE"
          ? [{ type: "EXCLUDE_AS_DUPLICATE", reason: actionParam || "Rule duplicate" }]
          : actionType === "QUARANTINE_EVENT"
            ? [{ type: "QUARANTINE_EVENT", reason: actionParam || "Quarantined" }]
            : [{ type: "REQUIRE_APPROVAL", reason: actionParam || "Approval required" }];
    return { conditions, actions };
  }

  async function handleSaveRule(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    const { conditions, actions } = buildPayload();
    const res = await fetch("/api/v1/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SAVE",
        rule: {
          organizationId: orgId,
          code,
          name,
          stage,
          priority,
          conditions,
          actions,
          activateImmediately: true,
        },
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setError(res.error?.message ?? "Rule validation/conflict error");
      return;
    }
    setMsg("تم حفظ وتفعيل إصدار القاعدة بنجاح / Rule version validated & activated");
    setCode("");
    setName("");
    await loadAll();
  }

  async function handleTestRule() {
    setError(null);
    try {
      const facts = JSON.parse(testFactsJson);
      const { conditions, actions } = buildPayload();
      const res = await fetch("/api/v1/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "TEST",
          stage,
          conditions,
          actions,
          facts,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        setError(res.error?.message ?? "Rule test failed");
        return;
      }
      setTestResult(JSON.stringify(res.data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid JSON facts");
    }
  }

  const stageFields = Object.keys(catalog[stage] ?? {});

  return (
    <div className="space-y-5">
      <PageHeader
        title="محرك القواعد ذو الـ 10 مراحل / 10-Stage Visual Rule Builder"
        subtitle="Controlled nested AND/OR conditions, typed operators, static conflict detection, version history & 16 editable templates (zero arbitrary SQL/JS)"
      />

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      <DataCard title="إنشاء قاعدة محكومة جديدة / Build Validated Rule">
        <form onSubmit={handleSaveRule} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={stage}
              onChange={(e) => {
                const nextStage = e.target.value;
                setStage(nextStage);
                const firstField = Object.keys(catalog[nextStage] ?? {})[0];
                if (firstField) setField(firstField);
              }}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
            >
              {STAGES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input required placeholder="Rule Code (e.g. GATE1_MORNING_IN)" value={code} onChange={(e) => setCode(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input required placeholder="Rule Name" value={name} onChange={(e) => setName(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <input type="number" placeholder="Priority (100)" value={priority} onChange={(e) => setPriority(Number(e.target.value))} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3 bg-slate-50 rounded-lg border border-slate-200">
            <select value={combinator} onChange={(e) => setCombinator(e.target.value as "AND" | "OR")} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="AND">ALL Match (AND)</option>
              <option value="OR">ANY Match (OR)</option>
            </select>
            <select value={field} onChange={(e) => setField(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              {stageFields.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <select value={operator} onChange={(e) => setOperator(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="eq">equals (eq)</option>
              <option value="neq">not equals (neq)</option>
              <option value="gt">greater than (gt)</option>
              <option value="lt">less than (lt)</option>
              <option value="contains">contains</option>
            </select>
            <input required placeholder="Comparison Value" value={val} onChange={(e) => setVal(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={actionType} onChange={(e) => setActionType(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
              <option value="SET_DIRECTION">Action: SET_DIRECTION</option>
              <option value="EXCLUDE_AS_DUPLICATE">Action: EXCLUDE_AS_DUPLICATE</option>
              <option value="QUARANTINE_EVENT">Action: QUARANTINE_EVENT</option>
              <option value="REQUIRE_APPROVAL">Action: REQUIRE_APPROVAL</option>
            </select>
            <input placeholder="Action Value (e.g. IN, OUT, or Reason)" value={actionParam} onChange={(e) => setActionParam(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md" />
            <div className="flex gap-2 justify-end">
              <ActionButton variant="secondary" onClick={() => void handleTestRule()}>
                اختبار القاعدة / Test Rule
              </ActionButton>
              <ActionButton type="submit">
                التحقق من التعارض والحفظ / Validate & Save
              </ActionButton>
            </div>
          </div>
        </form>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div>
            <div className="font-medium text-slate-700 mb-1">Sample Facts JSON (for Live Rule Tester)</div>
            <textarea
              rows={4}
              value={testFactsJson}
              onChange={(e) => setTestFactsJson(e.target.value)}
              className="w-full p-2 font-mono border border-slate-300 rounded-md"
            />
          </div>
          {testResult && (
            <div>
              <div className="font-medium text-slate-700 mb-1">Test Output</div>
              <pre className="p-2 bg-slate-900 text-emerald-300 rounded-md overflow-x-auto text-[11px]">
                {testResult}
              </pre>
            </div>
          )}
        </div>
      </DataCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`القواعد النشطة / Configured Rules (${rules.length})`}>
          <div className="space-y-2 text-xs">
            {rules.map((r) => (
              <div key={String(r.id)} className="p-2.5 border border-slate-200 rounded-lg flex justify-between items-center">
                <div>
                  <div className="font-semibold">{String(r.code)} — {String(r.name)}</div>
                  <div className="text-slate-500">Stage: {String(r.stage)} · Priority: {String(r.priority)} · v{String(r.currentVersion)}</div>
                </div>
                <StatusBadge value={r.enabled ? "ACTIVE" : "INACTIVE"} />
              </div>
            ))}
          </div>
        </DataCard>

        <DataCard title={`قوالب أنظمة العمل القابلة للتعديل / Editable System Templates (${templates.length})`}>
          <div className="space-y-2 text-xs max-h-96 overflow-y-auto">
            {templates.map((t) => (
              <div key={String(t.id)} className="p-2.5 border border-slate-200 rounded-lg">
                <div className="flex justify-between">
                  <span className="font-semibold">{String(t.nameAr)} / {String(t.nameEn)}</span>
                  <StatusBadge value={String(t.category)} />
                </div>
                <div className="text-slate-500 mt-0.5">{String(t.description ?? "")}</div>
              </div>
            ))}
          </div>
        </DataCard>
      </div>
    </div>
  );
}
