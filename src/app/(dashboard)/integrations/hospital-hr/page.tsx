"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function HospitalHrIntegrationPage() {
  const [orgId, setOrgId] = useState("");
  const [mappings, setMappings] = useState<Array<Record<string, unknown>>>([]);
  const [webhooks, setWebhooks] = useState<Array<Record<string, unknown>>>([]);
  const [fixtureJson, setFixtureJson] = useState(
    JSON.stringify(
      [
        {
          hospital_staff_id: "HMS-7001",
          employee_code: "DOC-7001",
          full_name: "Dr. Hany Ibrahim (HR Fixture)",
          full_name_ar: "د. هاني إبراهيم",
          staff_type: "MEDICAL",
          status: "active",
          updated_at: "2026-11-28T12:00:00Z",
          event_version: 1,
        },
      ],
      null,
      2,
    ),
  );
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    const [o, ig] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/integrations").then((r) => r.json()),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (ig.ok) {
      setMappings(ig.data.fieldMappings ?? []);
      setWebhooks(ig.data.webhooks ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function runBulkSync() {
    const employees = JSON.parse(fixtureJson);
    const res = await fetch("/api/v1/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "BULK_SYNC_FIXTURE",
        organizationId: orgId,
        employees,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setMsg(
        `HR Bulk Sync completed: ${res.data.applied} applied, ${res.data.skippedStale} stale skipped.`,
      );
      await loadAll();
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="تكامل شؤون الموظفين مع نظام المستشفى / Hospital HR API & Signed Webhooks"
        subtitle="Independent contract v1 (`/api/v1/webhooks/hospital-hr`) — zero continuous polling, zero HMS database coupling (§24)"
      />

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard
          title="مزامنة أولية / اختبار عقد البيانات / Initial Bulk Sync & Contract Fixture"
          actions={<ActionButton onClick={() => void runBulkSync()}>Apply Bulk Sync</ActionButton>}
        >
          <textarea
            rows={9}
            value={fixtureJson}
            onChange={(e) => setFixtureJson(e.target.value)}
            className="w-full p-2.5 font-mono text-xs border border-slate-300 rounded-md"
          />
        </DataCard>

        <DataCard title={`ربط الحقول الصريح / Explicit HR Field Mappings (${mappings.length})`}>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-1.5 px-2.5 text-start">HMS Field</th>
                <th className="py-1.5 px-2.5 text-start">Workforce Field</th>
                <th className="py-1.5 px-2.5 text-start">Required</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mappings.map((m) => (
                <tr key={String(m.id)}>
                  <td className="py-1.5 px-2.5 font-mono">{String(m.externalField)}</td>
                  <td className="py-1.5 px-2.5 font-mono">{String(m.internalField)}</td>
                  <td className="py-1.5 px-2.5">{m.required ? "REQUIRED" : "OPTIONAL"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataCard>
      </div>

      <DataCard title={`صندوق الوارد للويب هوك الموقع / Signed Webhook Inbox (${webhooks.length})`}>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="py-2 px-3 text-start">Received</th>
              <th className="py-2 px-3 text-start">Event ID</th>
              <th className="py-2 px-3 text-start">Type</th>
              <th className="py-2 px-3 text-start">Version</th>
              <th className="py-2 px-3 text-start">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {webhooks.map((w) => (
              <tr key={String(w.id)}>
                <td className="py-2 px-3 font-mono">{String(w.receivedAt).slice(0, 19)}</td>
                <td className="py-2 px-3 font-mono">{String(w.eventId)}</td>
                <td className="py-2 px-3 font-semibold">{String(w.eventType)}</td>
                <td className="py-2 px-3 font-mono">v{String(w.eventVersion)}</td>
                <td className="py-2 px-3"><StatusBadge value={String(w.status)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataCard>
    </div>
  );
}
