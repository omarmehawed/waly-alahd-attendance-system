"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function ZkbioAndAdmsConfigPage() {
  const [orgId, setOrgId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [agentName, setAgentName] = useState("Hospital-PC-Agent-01");
  const [probeOut, setProbeOut] = useState<Record<string, unknown> | null>(null);
  const [agentCreds, setAgentCreds] = useState<Record<string, unknown> | null>(null);
  const [agents, setAgents] = useState<Array<Record<string, unknown>>>([]);
  const [admsDiag, setAdmsDiag] = useState<Record<string, unknown>>({});

  async function loadAll() {
    const [o, s] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/sources").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (s.ok) {
      setAgents(s.data.agents ?? []);
      setAdmsDiag(s.data.admsDiagnostics ?? {});
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function testConnection() {
    const res = await fetch("/api/v1/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "TEST_ZKBIO", baseUrl, apiToken }),
    }).then((r) => r.json());
    if (res.ok) setProbeOut(res.data);
  }

  async function saveZkbioConfig(e: FormEvent) {
    e.preventDefault();
    await fetch("/api/v1/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "CONFIGURE",
        data: {
          kind: "ZKBIO_TIME",
          config: { baseUrl },
          secretToken: apiToken || undefined,
        },
      }),
    });
    await loadAll();
  }

  async function registerAgent(e: FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/v1/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "REGISTER_AGENT",
        organizationId: orgId,
        name: agentName,
        syncIntervalSeconds: 300,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setAgentCreds(res.data);
      await loadAll();
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إعدادات ZKBio Time والوكيل المحلي وبوابة ADMS / ZKBio Time, Local Agent & ADMS Gateway"
        subtitle="Hardware/ZKBio verification status: HARDWARE_UNVERIFIED until tested against physical hospital server/devices"
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="إعدادات اتصال ZKBio Time API / ZKBio Time Server Configuration">
          <form onSubmit={saveZkbioConfig} className="space-y-3 text-xs">
            <input
              placeholder="ZKBio Time Base URL (e.g. http://192.168.1.50:8090)"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              type="password"
              placeholder="API Token (encrypted with AES-256-GCM)"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <div className="flex gap-2">
              <ActionButton variant="secondary" onClick={() => void testConnection()}>
                اختبار التوافق والاتصال / Test Compatibility
              </ActionButton>
              <ActionButton type="submit">حفظ الإعدادات / Save Config</ActionButton>
            </div>
          </form>

          {probeOut && (
            <pre className="mt-3 p-2.5 bg-slate-900 text-emerald-300 rounded-lg text-[11px] overflow-x-auto">
              {JSON.stringify(probeOut, null, 2)}
            </pre>
          )}
        </DataCard>

        <DataCard title="تسجيل وكيل محلي (SQLite Offline Queue) / Register Local Hospital Agent">
          <form onSubmit={registerAgent} className="flex gap-2 text-xs mb-3">
            <input
              required
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <ActionButton type="submit">+ Register Agent</ActionButton>
          </form>

          {agentCreds && (
            <div className="p-3 mb-3 bg-amber-50 border border-amber-300 rounded-lg text-xs space-y-1 font-mono">
              <div className="font-sans font-bold text-amber-900">
                Save these one-time credentials in the hospital agent .env:
              </div>
              <div>AGENT_API_KEY={String(agentCreds.agentApiKeyOnce)}</div>
              <div>AGENT_HMAC_SECRET={String(agentCreds.agentHmacSecretOnce)}</div>
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            {agents.map((ag) => (
              <div key={String(ag.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                <span><strong>{String(ag.name)}</strong> ({String(ag.agentKeyPrefix)})</span>
                <StatusBadge value={String(ag.status)} />
              </div>
            ))}
          </div>
        </DataCard>
      </div>

      <DataCard title="بوابة ZKTeco ADMS Push الخفيفة وتشخيص الأجهزة المتقاعدة / ADMS Push Endpoints & Diagnostics">
        <div className="text-xs space-y-2">
          <p className="text-slate-600">
            Supported device push endpoints: <code>/iclock/cdata</code>,{" "}
            <code>/iclock/getrequest</code>, <code>/iclock/devicecmd</code>,{" "}
            <code>/iclock/ping</code>. Heartbeats stay in memory and never trigger
            attendance calculations. Devices sending traffic while ADMS is inactive
            receive HTTP 503 (unacknowledged) so records remain safe on the device.
          </p>
          <pre className="p-2.5 bg-slate-900 text-emerald-300 rounded-lg text-[11px] overflow-x-auto">
            {JSON.stringify(admsDiag, null, 2)}
          </pre>
        </div>
      </DataCard>
    </div>
  );
}
