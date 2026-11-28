"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

const DEVICE_TABS = [
  { key: "overview", label: "1. Overview" },
  { key: "general", label: "2. General Info" },
  { key: "connection", label: "3. Connection Settings" },
  { key: "rules", label: "4. Attendance Rules" },
  { key: "users", label: "5. Device Users" },
  { key: "mapping", label: "6. Employee Mapping" },
  { key: "transactions", label: "7. Raw Transactions" },
  { key: "commands", label: "8. Commands" },
  { key: "sync", label: "9. Synchronization" },
  { key: "diagnostics", label: "10. Diagnostics" },
  { key: "capabilities", label: "11. Capabilities" },
  { key: "config_history", label: "12. Config History" },
  { key: "audit", label: "13. Audit History" },
] as const;

export default function DeviceDetailsPage() {
  const params = useParams<{ id: string }>();
  const [tab, setTab] = useState<string>("overview");
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [cmdMsg, setCmdMsg] = useState<string | null>(null);
  const [cmdErr, setCmdErr] = useState<string | null>(null);

  async function loadDetails() {
    const res = await fetch(`/api/v1/devices/${params.id}`).then((r) => r.json());
    if (res.ok) setData(res.data);
  }

  useEffect(() => {
    void loadDetails();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  if (!data) {
    return <div className="p-6 text-xs text-slate-500">Loading device details...</div>;
  }

  const device = data.device as Record<string, unknown>;
  const activeSourceMode = String(data.activeSourceMode);
  const caps = data.effectiveCapabilities as Array<{
    key: string;
    labelEn: string;
    labelAr: string;
    effectiveStatus: string;
    explanation: string;
  }>;
  const commands = data.commands as Array<Record<string, unknown>>;
  const configVersions = (device.configVersions as Array<Record<string, unknown>>) ?? [];
  const rawEvents = data.rawEvents as Array<Record<string, unknown>>;
  const mappings = data.mappings as Array<Record<string, unknown>>;
  const users = data.users as Array<Record<string, unknown>>;
  const healthLogs = data.healthLogs as Array<Record<string, unknown>>;
  const audits = data.audits as Array<Record<string, unknown>>;

  const findCapBlockReason = (capKey: string): string | null => {
    const c = caps.find((x) => x.key === capKey);
    if (!c) return "Capability unknown";
    if (
      c.effectiveStatus === "UNAVAILABLE_IN_MODE" ||
      c.effectiveStatus === "UNSUPPORTED" ||
      c.effectiveStatus === "REQUIRES_CONFIGURATION"
    ) {
      return c.explanation;
    }
    return null;
  };

  async function sendCommand(command: string) {
    setCmdMsg(null);
    setCmdErr(null);
    const res = await fetch("/api/v1/device-commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: device.id, command }),
    }).then((r) => r.json());

    if (!res.ok) {
      setCmdErr(res.error?.message ?? "Command rejected");
      return;
    }
    setCmdMsg(
      `Command '${command}' queued (Sequence #${res.data.sequence}, Status: QUEUED — awaiting physical device confirmation).`,
    );
    await loadDetails();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${String(device.name)} (${String(device.code)})`}
        subtitle={`Serial: ${String(device.serialNumber ?? "Logical Only")} · Mode: ${String(device.mode)} · Active Source: ${activeSourceMode}`}
        actions={
          <>
            <StatusBadge value={String(device.connectionState)} prefix="Conn" />
            <ActionButton
              variant="secondary"
              disabledReason={findCapBlockReason("SYNC_DEVICE_TIME")}
              onClick={() => void sendCommand("SYNC_TIME")}
            >
              Set Device Time
            </ActionButton>
            <ActionButton
              variant="secondary"
              disabledReason={findCapBlockReason("FETCH_NEW_TRANSACTIONS")}
              onClick={() => void sendCommand("FETCH_NEW_RECORDS")}
            >
              Fetch New Records
            </ActionButton>
            <ActionButton
              variant="secondary"
              disabledReason={findCapBlockReason("RESTART_DEVICE")}
              onClick={() => void sendCommand("REBOOT")}
            >
              Restart Device
            </ActionButton>
          </>
        }
      />

      {cmdMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {cmdMsg}
        </div>
      )}
      {cmdErr && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {cmdErr}
        </div>
      )}

      {/* 13 Device Page Tabs (§09) */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-xl border border-slate-200">
        {DEVICE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === t.key
                ? "bg-emerald-700 text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {(tab === "overview" || tab === "general" || tab === "connection") && (
        <DataCard title="Device Overview, General & Connection Settings">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div><span className="text-slate-500">Internal ID:</span><div className="font-mono break-all">{String(device.id)}</div></div>
            <div><span className="text-slate-500">Manufacturer / Model:</span><div>{String(device.manufacturer)} {String(device.model ?? "")}</div></div>
            <div><span className="text-slate-500">Serial Number:</span><div className="font-mono">{String(device.serialNumber ?? "—")}</div></div>
            <div><span className="text-slate-500">IP / Port:</span><div className="font-mono">{String(device.ipAddress ?? "—")}:{String(device.port ?? "—")}</div></div>
            <div><span className="text-slate-500">Timezone:</span><div>{String(device.timezone ?? "Africa/Cairo")}</div></div>
            <div><span className="text-slate-500">Last Heartbeat:</span><div className="font-mono">{String(device.lastHeartbeatAt ?? "Never")}</div></div>
            <div><span className="text-slate-500">Last Transaction:</span><div className="font-mono">{String(device.lastTransactionAt ?? "Never")}</div></div>
            <div><span className="text-slate-500">Config Version:</span><div className="font-mono">v{String(device.currentConfigVersion)}</div></div>
          </div>
        </DataCard>
      )}

      {tab === "capabilities" && (
        <DataCard title="Explicit Capability Registry (Source-Mode Aware — §10)">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Capability</th>
                <th className="py-2 px-3 text-start">Effective Status</th>
                <th className="py-2 px-3 text-start">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {caps.map((c) => (
                <tr key={c.key}>
                  <td className="py-2 px-3">
                    <div className="font-semibold">{c.labelAr}</div>
                    <div className="text-slate-500">{c.labelEn}</div>
                  </td>
                  <td className="py-2 px-3"><StatusBadge value={c.effectiveStatus} /></td>
                  <td className="py-2 px-3 text-slate-600">{c.explanation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "commands" && (
        <DataCard title={`Device Command Queue & Confirmed History (${commands.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-3 text-start">Seq</th>
                <th className="py-2 px-3 text-start">Command</th>
                <th className="py-2 px-3 text-start">Protocol Line</th>
                <th className="py-2 px-3 text-start">Status</th>
                <th className="py-2 px-3 text-start">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {commands.map((c) => (
                <tr key={String(c.id)}>
                  <td className="py-2 px-3 font-mono">#{String(c.sequence)}</td>
                  <td className="py-2 px-3 font-semibold">{String(c.command)}</td>
                  <td className="py-2 px-3 font-mono text-slate-600">{String(c.protocolCommand ?? "—")}</td>
                  <td className="py-2 px-3"><StatusBadge value={String(c.status)} /></td>
                  <td className="py-2 px-3 font-mono">{String(c.createdAt).slice(0, 19)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      )}

      {tab === "config_history" && (
        <DataCard title={`Immutable Configuration Versions (${configVersions.length})`}>
          <ul className="space-y-2 text-xs">
            {configVersions.map((cv) => (
              <li key={String(cv.id)} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                <span><strong>v{String(cv.version)}</strong> · Mode: {String(cv.mode)} · Reason: {String(cv.changeReason ?? "—")}</span>
                <span className="font-mono text-slate-500">{String(cv.validFrom).slice(0, 19)}</span>
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {tab === "transactions" && (
        <DataCard title={`Device Raw Transactions (${rawEvents.length})`}>
          <ul className="space-y-1.5 text-xs font-mono">
            {rawEvents.map((ev) => (
              <li key={String(ev.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                <span>PIN {String(ev.devicePin)} @ {String(ev.originalTimestamp)}</span>
                <StatusBadge value={String(ev.processingStatus)} />
              </li>
            ))}
          </ul>
        </DataCard>
      )}

      {(tab === "users" || tab === "mapping" || tab === "rules" || tab === "sync" || tab === "diagnostics" || tab === "audit") && (
        <DataCard title={`Device ${tab.toUpperCase()} Records`}>
          <div className="text-xs text-slate-700 space-y-2">
            <div>Device Users Synced: <strong>{users.length}</strong> (biometric templates are never stored per §10)</div>
            <div>Active Employee PIN Mappings: <strong>{mappings.length}</strong></div>
            <div>Health Transition Logs: <strong>{healthLogs.length}</strong></div>
            <div>Audit Entries: <strong>{audits.length}</strong></div>
          </div>
        </DataCard>
      )}
    </div>
  );
}
