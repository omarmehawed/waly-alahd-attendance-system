"use client";

import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatCard,
  StatusBadge,
  ActionButton,
  formatSecondsHm,
} from "@/components/ui/enterprise";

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

export default function RuleSimulatorPage() {
  const [selectedPresetId, setSelectedPresetId] = useState(
    "MASTER_PROMPT_BENCHMARK_S32",
  );
  const [dateYmd, setDateYmd] = useState("2026-11-22");
  const [completeness, setCompleteness] = useState("VERIFIED_COMPLETE");
  const [shiftStart, setShiftStart] = useState("08:00");
  const [shiftEnd, setShiftEnd] = useState("16:00");
  const [crossesMidnight, setCrossesMidnight] = useState(false);

  // Policy A vs Policy B key parameters
  const [graceA, setGraceA] = useState(900);
  const [dupWindowA, setDupWindowA] = useState(120);
  const [paidBreakA, setPaidBreakA] = useState(false);
  const [otEnabledA, setOtEnabledA] = useState(true);

  const [comparePolicyB, setComparePolicyB] = useState(true);
  const [graceB, setGraceB] = useState(0);
  const [dupWindowB, setDupWindowB] = useState(120);
  const [paidBreakB, setPaidBreakB] = useState(true);
  const [otEnabledB, setOtEnabledB] = useState(false);

  const [punches, setPunches] = useState<PunchRow[]>([
    { deviceId: "dev-gate-1", localDate: "2026-11-22", localTime: "08:11:00", rawStatus: "IN" },
    { deviceId: "dev-break", localDate: "2026-11-22", localTime: "12:15:00", rawStatus: "BREAK_START" },
    { deviceId: "dev-break", localDate: "2026-11-22", localTime: "12:42:00", rawStatus: "BREAK_END" },
    { deviceId: "dev-break", localDate: "2026-11-22", localTime: "12:42:18", rawStatus: "BREAK_END" },
    { deviceId: "dev-gate-2", localDate: "2026-11-22", localTime: "16:50:00", rawStatus: "OUT" },
  ]);

  const { data: presetsData } = useQuery<{ presets: SimPreset[] }>({
    queryKey: ["sim-presets"],
    queryFn: async () => {
      const res = await fetch("/api/v1/simulator");
      const json = await res.json();
      return json.data;
    },
  });

  const simMut = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        timezone: "Africa/Cairo",
        dateFrom: dateYmd,
        dateTo: dateYmd,
        completeness,
        shifts: [
          {
            businessDate: dateYmd,
            shiftCode: "SIM_SHIFT",
            startLocal: shiftStart,
            endLocal: shiftEnd,
            crossesMidnight,
            graceInSec: graceA,
            graceOutSec: 0,
          },
        ],
        punches,
        policyA: {
          label: "Policy A",
          config: {
            attendanceType: "SHIFT_BASED",
            calculationMethod: "SCHEDULED_SHIFT",
            graceInSeconds: graceA,
            duplicateIntervalSeconds: dupWindowA,
            lateDepartureTreatment: otEnabledA
              ? "OVERTIME_IF_ELIGIBLE"
              : "CLAMP_TO_SCHEDULE",
            breaks: {
              mode: "PUNCH_BASED",
              paid: paidBreakA,
              durationSeconds: 1800,
            },
            overtime: {
              enabled: otEnabledA,
              allowAfterShift: true,
              minOvertimeSeconds: 900,
              requiresApproval: true,
            },
          },
        },
        ...(comparePolicyB
          ? {
              policyB: {
                label: "Policy B",
                config: {
                  attendanceType: "SHIFT_BASED",
                  calculationMethod: "SCHEDULED_SHIFT",
                  graceInSeconds: graceB,
                  duplicateIntervalSeconds: dupWindowB,
                  lateDepartureTreatment: otEnabledB
                    ? "OVERTIME_IF_ELIGIBLE"
                    : "CLAMP_TO_SCHEDULE",
                  breaks: {
                    mode: "PUNCH_BASED",
                    paid: paidBreakB,
                    durationSeconds: 1800,
                  },
                  overtime: {
                    enabled: otEnabledB,
                    allowAfterShift: true,
                    minOvertimeSeconds: 900,
                    requiresApproval: true,
                  },
                },
              },
            }
          : {}),
      };

      const res = await fetch("/api/v1/simulator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Simulation failed");
      return json.data;
    },
  });

  useEffect(() => {
    simMut.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const p = presetsData?.presets.find((x) => x.id === presetId);
    if (!p) return;
    const payload = p.payload as {
      dateFrom: string;
      completeness: string;
      shifts: Array<{ startLocal: string; endLocal: string; crossesMidnight: boolean }>;
      punches: PunchRow[];
    };
    setDateYmd(payload.dateFrom);
    setCompleteness(payload.completeness);
    if (payload.shifts?.[0]) {
      setShiftStart(payload.shifts[0].startLocal);
      setShiftEnd(payload.shifts[0].endLocal);
      setCrossesMidnight(payload.shifts[0].crossesMidnight);
    }
    if (payload.punches) {
      setPunches(payload.punches);
    }
  };

  const resA = simMut.data?.policyA?.output?.results?.[0];
  const resB = simMut.data?.policyB?.output?.results?.[0];
  const comp = simMut.data?.comparison?.[0];
  const interpretedA = simMut.data?.policyA?.output?.interpretedPunches ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Rule Simulator Sandbox & Policy Comparator"
        subtitle="Pure in-memory deterministic attendance evaluation — zero production database writes (§32)"
        actions={
          <ActionButton
            variant="primary"
            disabled={simMut.isPending}
            onClick={() => simMut.mutate()}
          >
            {simMut.isPending ? "Simulating..." : "Run Simulation"}
          </ActionButton>
        }
      />

      <DataCard
        title="Scenario & Shift Parameters"
        subtitle="Select a benchmark preset or build custom hypothetical punches and device modes"
      >
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Scenario Preset
            </label>
            <select
              value={selectedPresetId}
              onChange={(e) => applyPreset(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {(presetsData?.presets ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nameEn}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Business Date
            </label>
            <input
              type="date"
              value={dateYmd}
              onChange={(e) => setDateYmd(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Coverage State
            </label>
            <select
              value={completeness}
              onChange={(e) => setCompleteness(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="VERIFIED_COMPLETE">VERIFIED_COMPLETE</option>
              <option value="RECEIVED">RECEIVED</option>
              <option value="PARTIAL">PARTIAL</option>
              <option value="NOT_RECEIVED">NOT_RECEIVED</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Shift Start
              </label>
              <input
                type="time"
                value={shiftStart}
                onChange={(e) => setShiftStart(e.target.value)}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Shift End
              </label>
              <input
                type="time"
                value={shiftEnd}
                onChange={(e) => setShiftEnd(e.target.value)}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4 pt-4 border-t border-slate-200">
          <div className="p-3 rounded-lg bg-emerald-50/40 border border-emerald-200 space-y-2">
            <div className="text-xs font-bold text-emerald-900">
              Policy A Configuration
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label>
                Grace In (sec)
                <input
                  type="number"
                  value={graceA}
                  onChange={(e) => setGraceA(Number(e.target.value))}
                  className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded bg-white"
                />
              </label>
              <label>
                Duplicate Window (sec)
                <input
                  type="number"
                  value={dupWindowA}
                  onChange={(e) => setDupWindowA(Number(e.target.value))}
                  className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded bg-white"
                />
              </label>
              <label className="flex items-center gap-1.5 mt-1">
                <input
                  type="checkbox"
                  checked={paidBreakA}
                  onChange={(e) => setPaidBreakA(e.target.checked)}
                />
                Paid Break
              </label>
              <label className="flex items-center gap-1.5 mt-1">
                <input
                  type="checkbox"
                  checked={otEnabledA}
                  onChange={(e) => setOtEnabledA(e.target.checked)}
                />
                Enable Overtime
              </label>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-sky-50/40 border border-sky-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-sky-900">
                Policy B Side-by-Side Comparison
              </span>
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={comparePolicyB}
                  onChange={(e) => setComparePolicyB(e.target.checked)}
                />
                Compare Policy B
              </label>
            </div>
            {comparePolicyB && (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label>
                  Grace In (sec)
                  <input
                    type="number"
                    value={graceB}
                    onChange={(e) => setGraceB(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded bg-white"
                  />
                </label>
                <label>
                  Duplicate Window (sec)
                  <input
                    type="number"
                    value={dupWindowB}
                    onChange={(e) => setDupWindowB(Number(e.target.value))}
                    className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded bg-white"
                  />
                </label>
                <label className="flex items-center gap-1.5 mt-1">
                  <input
                    type="checkbox"
                    checked={paidBreakB}
                    onChange={(e) => setPaidBreakB(e.target.checked)}
                  />
                  Paid Break
                </label>
                <label className="flex items-center gap-1.5 mt-1">
                  <input
                    type="checkbox"
                    checked={otEnabledB}
                    onChange={(e) => setOtEnabledB(e.target.checked)}
                  />
                  Enable Overtime
                </label>
              </div>
            )}
          </div>
        </div>
      </DataCard>

      <DataCard
        title="Simulated Biometric Transactions"
        actions={
          <ActionButton
            variant="secondary"
            onClick={() =>
              setPunches([
                ...punches,
                {
                  deviceId: "dev-gate-1",
                  localDate: dateYmd,
                  localTime: "17:00:00",
                  rawStatus: "OUT",
                },
              ])
            }
          >
            + Add Punch
          </ActionButton>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-start">
                <th className="py-2 text-start">Device</th>
                <th className="py-2 text-start">Local Date</th>
                <th className="py-2 text-start">Local Time (HH:mm:ss)</th>
                <th className="py-2 text-start">Raw Status</th>
                <th className="py-2 text-start">Engine Interpretation (Policy A)</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {punches.map((row, idx) => {
                const interp = interpretedA[idx];
                return (
                  <tr key={idx}>
                    <td className="py-1.5 pe-2">
                      <select
                        value={row.deviceId}
                        onChange={(e) => {
                          const next = [...punches];
                          next[idx] = { ...row, deviceId: e.target.value };
                          setPunches(next);
                        }}
                        className="px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        <option value="dev-gate-1">GATE-1-IN (CHECK_IN_ONLY)</option>
                        <option value="dev-gate-2">GATE-2-OUT (CHECK_OUT_ONLY)</option>
                        <option value="dev-break">CANTEEN-BREAK (STATUS)</option>
                      </select>
                    </td>
                    <td className="py-1.5 pe-2">
                      <input
                        type="date"
                        value={row.localDate}
                        onChange={(e) => {
                          const next = [...punches];
                          next[idx] = { ...row, localDate: e.target.value };
                          setPunches(next);
                        }}
                        className="px-2 py-1 border border-slate-300 rounded"
                      />
                    </td>
                    <td className="py-1.5 pe-2">
                      <input
                        type="text"
                        value={row.localTime}
                        onChange={(e) => {
                          const next = [...punches];
                          next[idx] = { ...row, localTime: e.target.value };
                          setPunches(next);
                        }}
                        className="px-2 py-1 border border-slate-300 rounded w-28 tabular-nums"
                      />
                    </td>
                    <td className="py-1.5 pe-2">
                      <select
                        value={row.rawStatus}
                        onChange={(e) => {
                          const next = [...punches];
                          next[idx] = { ...row, rawStatus: e.target.value };
                          setPunches(next);
                        }}
                        className="px-2 py-1 border border-slate-300 rounded bg-white"
                      >
                        <option value="IN">IN</option>
                        <option value="OUT">OUT</option>
                        <option value="BREAK_START">BREAK_START</option>
                        <option value="BREAK_END">BREAK_END</option>
                      </select>
                    </td>
                    <td className="py-1.5 pe-2">
                      {interp ? (
                        <div className="flex items-center gap-1.5">
                          <StatusBadge value={interp.status} />
                          <span className="font-mono text-[11px] text-slate-700">
                            {interp.direction}
                          </span>
                          <span className="text-slate-500 truncate max-w-xs">
                            — {interp.reason}
                          </span>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-1.5 text-end">
                      <button
                        type="button"
                        onClick={() =>
                          setPunches(punches.filter((_, i) => i !== idx))
                        }
                        className="text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DataCard>

      {resA && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <StatCard
            label="Policy A Status"
            value={resA.attendanceStatus}
            hint={`Completeness: ${resA.completeness}`}
            tone="emerald"
          />
          <StatCard
            label="Paid Worked"
            value={formatSecondsHm(resA.paidWorkedSeconds)}
            hint={`Gross worked: ${formatSecondsHm(resA.workedSeconds)}`}
            tone="emerald"
          />
          <StatCard
            label="Break Duration"
            value={formatSecondsHm(resA.breakSeconds)}
            hint={`Unpaid: ${formatSecondsHm(resA.unpaidBreakSeconds)}`}
          />
          <StatCard
            label="Lateness"
            value={formatSecondsHm(resA.lateSeconds)}
            hint={`Early out: ${formatSecondsHm(resA.earlyDepartureSeconds)}`}
            tone={resA.lateSeconds > 0 ? "amber" : "default"}
          />
          <StatCard
            label="Overtime"
            value={formatSecondsHm(resA.overtimeSeconds)}
            hint={`Approval: ${resA.approvalState}`}
            tone={resA.overtimeSeconds > 0 ? "sky" : "default"}
          />
        </div>
      )}

      {comp && resB && (
        <DataCard
          title="Policy A vs Policy B Side-by-Side Diff"
          subtitle="Direct quantitative comparison across identical raw punches and shift windows"
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-start">Metric</th>
                  <th className="py-2 text-start">Policy A</th>
                  <th className="py-2 text-start">Policy B</th>
                  <th className="py-2 text-start">Delta (B − A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                <tr>
                  <td className="py-2 font-medium">Attendance Status</td>
                  <td className="py-2"><StatusBadge value={comp.statusA} /></td>
                  <td className="py-2"><StatusBadge value={comp.statusB ?? "UNKNOWN"} /></td>
                  <td className="py-2">{comp.statusChanged ? "CHANGED" : "IDENTICAL"}</td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">Paid Worked Hours</td>
                  <td className="py-2">{formatSecondsHm(comp.paidWorkedSecondsA)}</td>
                  <td className="py-2">{formatSecondsHm(comp.paidWorkedSecondsB)}</td>
                  <td className="py-2 font-semibold">{formatSecondsHm(comp.paidWorkedSecondsDelta)}</td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">Lateness</td>
                  <td className="py-2">{formatSecondsHm(comp.lateSecondsA)}</td>
                  <td className="py-2">{formatSecondsHm(comp.lateSecondsB)}</td>
                  <td className="py-2 font-semibold">{formatSecondsHm(comp.lateSecondsDelta)}</td>
                </tr>
                <tr>
                  <td className="py-2 font-medium">Overtime</td>
                  <td className="py-2">{formatSecondsHm(comp.overtimeSecondsA)}</td>
                  <td className="py-2">{formatSecondsHm(comp.overtimeSecondsB)}</td>
                  <td className="py-2 font-semibold">{formatSecondsHm(comp.overtimeSecondsDelta)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </DataCard>
      )}

      {resA && (
        <DataCard
          title="10-Stage Rule Trace & Human-Readable Narrative (Policy A)"
          subtitle="Every classification step and rule evaluation produced by the canonical engine"
        >
          <div className="space-y-2 mb-4">
            {(resA.narrative ?? []).map((line: string, i: number) => (
              <div
                key={i}
                className="text-xs px-3 py-1.5 rounded bg-slate-50 border border-slate-200 text-slate-800"
              >
                {line}
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-1.5 text-start">Stage</th>
                  <th className="py-1.5 text-start">Step</th>
                  <th className="py-1.5 text-start">Matched</th>
                  <th className="py-1.5 text-start">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(resA.trace ?? []).map(
                  (
                    t: {
                      stage: string;
                      step: string;
                      matched: boolean;
                      summary: string;
                    },
                    idx: number,
                  ) => (
                    <tr key={idx}>
                      <td className="py-1.5 font-mono text-[11px] text-emerald-800">
                        {t.stage}
                      </td>
                      <td className="py-1.5 font-medium">{t.step}</td>
                      <td className="py-1.5">{t.matched ? "YES" : "NO"}</td>
                      <td className="py-1.5 text-slate-600">{t.summary}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </DataCard>
      )}
    </div>
  );
}
