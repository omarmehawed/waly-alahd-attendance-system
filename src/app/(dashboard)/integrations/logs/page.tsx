"use client";

import { useEffect, useState } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function IntegrationLogsPage() {
  const [outbox, setOutbox] = useState<Array<Record<string, unknown>>>([]);
  const [webhooks, setWebhooks] = useState<Array<Record<string, unknown>>>([]);

  async function loadAll() {
    const res = await fetch("/api/v1/integrations").then((r) => r.json());
    if (res.ok) {
      setOutbox(res.data.outbox ?? []);
      setWebhooks(res.data.webhooks ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function dispatchNow() {
    await fetch("/api/v1/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "DISPATCH_OUTBOX" }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="سجلات التكامل وصندوق الصادر الموثوق / Integration Logs & Transactional Outbox"
        actions={<ActionButton variant="secondary" onClick={() => void dispatchNow()}>Dispatch Pending Outbox</ActionButton>}
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title={`Transactional Outbox (${outbox.length})`}>
          <ul className="space-y-1.5 text-xs">
            {outbox.map((o) => (
              <li key={String(o.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                <span><strong>{String(o.topic)}</strong> · {String(o.idempotencyKey)}</span>
                <StatusBadge value={String(o.status)} />
              </li>
            ))}
          </ul>
        </DataCard>
        <DataCard title={`Signed Webhook Inbox (${webhooks.length})`}>
          <ul className="space-y-1.5 text-xs">
            {webhooks.map((w) => (
              <li key={String(w.id)} className="p-2 border border-slate-200 rounded flex justify-between">
                <span><strong>{String(w.eventType)}</strong> ({String(w.eventId)})</span>
                <StatusBadge value={String(w.status)} />
              </li>
            ))}
          </ul>
        </DataCard>
      </div>
    </div>
  );
}
