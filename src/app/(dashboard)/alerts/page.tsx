"use client";

import { useEffect, useState } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

export default function SystemAlertsPage() {
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);

  async function loadAlerts() {
    const res = await fetch("/api/v1/dashboard").then((r) => r.json());
    if (res.ok) setNotifications(res.data.notifications ?? []);
  }

  useEffect(() => {
    void loadAlerts();
  }, []);

  async function markRead() {
    await fetch("/api/v1/dashboard", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markAllNotificationsRead: true }),
    });
    await loadAlerts();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="تنبيهات النظام والإشعارات / System Alerts & Event-Driven Notifications"
        subtitle="Deduplicated & cooldown-protected operational alerts (§30)"
        actions={<ActionButton variant="secondary" onClick={() => void markRead()}>Mark All Read</ActionButton>}
      />
      <DataCard title={`الإشعارات (${notifications.length})`}>
        <ul className="space-y-2 text-xs">
          {notifications.map((n) => (
            <li key={String(n.id)} className="p-3 border border-slate-200 rounded-lg flex justify-between items-center">
              <div>
                <div className="font-semibold">{String(n.title)} {Number(n.occurrences) > 1 ? `(Grouped ×${String(n.occurrences)})` : ""}</div>
                <div className="text-slate-600">{String(n.body ?? "")}</div>
              </div>
              <StatusBadge value={String(n.severity)} />
            </li>
          ))}
        </ul>
      </DataCard>
    </div>
  );
}
