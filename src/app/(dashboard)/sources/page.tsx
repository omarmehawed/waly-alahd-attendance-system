"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface SourceCard {
  id: string;
  kind: "ZKBIO_TIME" | "ADMS_PUSH" | "MANUAL_FILE_IMPORT";
  name: string;
  description: string | null;
  configured: boolean;
  runtimeState: string;
  lastSuccessAt: string | null;
  receivedCount: string;
  errorCount: string;
  healthStatus: string;
}

export default function SourceManagerPage() {
  const [activeMode, setActiveMode] = useState("DISABLED");
  const [configVersion, setConfigVersion] = useState(1);
  const [sources, setSources] = useState<SourceCard[]>([]);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [reason, setReason] = useState("Operational source cutover");
  const [lastReport, setLastReport] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadOverview() {
    const res = await fetch("/api/v1/sources").then((r) => r.json());
    if (res.ok) {
      setActiveMode(res.data.active.mode);
      setConfigVersion(res.data.active.configVersion);
      setSources(res.data.sources);
      setHistory(res.data.history);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  async function switchMode(
    targetMode: "DISABLED" | "ZKBIO_TIME" | "ADMS_PUSH" | "MANUAL_FILE_IMPORT",
  ) {
    setError(null);
    const res = await fetch("/api/v1/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "SWITCH_MODE",
        targetMode,
        reason,
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setError(res.error?.message ?? "Source switch failed");
      return;
    }
    setLastReport(res.data.report);
    await loadOverview();
  }

  const configHref: Record<string, string> = {
    ZKBIO_TIME: "/sources/zkbio",
    ADMS_PUSH: "/sources/adms",
    MANUAL_FILE_IMPORT: "/sources/manual-import",
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="مدير مصادر البيانات الحصري / Exclusive Data Source Manager"
        subtitle={`System-wide Active Mode: ${activeMode} (Config v${configVersion}) — Only ONE acquisition source may be active at a time (§08)`}
        actions={
          activeMode !== "DISABLED" ? (
            <ActionButton
              variant="danger"
              onClick={() => void switchMode("DISABLED")}
            >
              إيقاف الاستقبال (DISABLED) / Disable All Acquisition
            </ActionButton>
          ) : undefined
        }
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Three Large Selectable Acquisition Source Cards (§08) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {sources.map((src) => {
          const isActive = activeMode === src.kind;
          return (
            <div
              key={src.id}
              className={`rounded-xl border-2 p-5 bg-white shadow-2xs flex flex-col justify-between gap-4 ${
                isActive
                  ? "border-emerald-600 ring-2 ring-emerald-100"
                  : "border-slate-200"
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-slate-500">
                    {src.kind}
                  </span>
                  <StatusBadge value={isActive ? "ACTIVE" : "INACTIVE"} />
                </div>
                <h2 className="text-base font-bold text-slate-900">{src.name}</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {src.description}
                </p>

                <div className="grid grid-cols-2 gap-2 pt-2 text-xs border-t border-slate-100">
                  <div>
                    <span className="text-slate-500">Configured:</span>{" "}
                    <strong>{src.configured ? "Yes" : "No"}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Health:</span>{" "}
                    <StatusBadge value={src.healthStatus} />
                  </div>
                  <div>
                    <span className="text-slate-500">Received:</span>{" "}
                    <strong className="font-mono">{src.receivedCount}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Errors:</span>{" "}
                    <strong className="font-mono">{src.errorCount}</strong>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-500">Last Success:</span>{" "}
                    <span className="font-mono text-[11px]">
                      {src.lastSuccessAt ? src.lastSuccessAt.slice(0, 19) : "Never"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                <Link
                  href={configHref[src.kind] ?? "/sources"}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                >
                  Configure
                </Link>
                <Link
                  href="/sources/import-history"
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                >
                  View Logs
                </Link>
                {!isActive && (
                  <ActionButton onClick={() => void switchMode(src.kind)}>
                    تفعيل حصري / Activate Exclusively
                  </ActionButton>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <DataCard title="سبب التبديل الآمن / Cutover Audit Reason">
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full max-w-lg px-3 py-1.5 text-xs border border-slate-300 rounded-md"
        />
      </DataCard>

      {lastReport && (
        <DataCard title="تقرير عملية التبديل الذرية / Atomic Source Switching Report">
          <pre className="p-3 bg-slate-900 text-emerald-300 rounded-lg text-xs overflow-x-auto">
            {JSON.stringify(lastReport, null, 2)}
          </pre>
        </DataCard>
      )}

      <DataCard title={`سجل تفعيل وتبديل المصادر / Source Activation History (${history.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Cutover Time</th>
              <th className="py-2 px-3 text-start">Transition</th>
              <th className="py-2 px-3 text-start">Version Bump</th>
              <th className="py-2 px-3 text-start">Reason</th>
              <th className="py-2 px-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {history.map((h) => (
              <tr key={String(h.id)}>
                <td className="py-2 px-3 font-mono">{String(h.cutoverAt ?? h.startedAt).slice(0, 19)}</td>
                <td className="py-2 px-3 font-semibold">{String(h.fromMode)} → {String(h.toMode)}</td>
                <td className="py-2 px-3 font-mono">v{String(h.fromConfigVersion)} → v{String(h.toConfigVersion)}</td>
                <td className="py-2 px-3">{String(h.reason ?? "—")}</td>
                <td className="py-2 px-3"><StatusBadge value={String(h.status)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
