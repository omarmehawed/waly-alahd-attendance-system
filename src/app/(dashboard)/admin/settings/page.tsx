"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

interface SettingRow {
  key: string;
  value: unknown;
  category: string;
  applyMode: string;
  description: string | null;
  version: number;
  updatedAt: string;
}

export default function SystemSettingsPage() {
  const qc = useQueryClient();
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [rawValue, setRawValue] = useState("");
  const [reason, setReason] = useState("Updated via System Settings UI");

  const { data } = useQuery({
    queryKey: ["admin-resources"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/resources");
      const json = await res.json();
      return json.data;
    },
  });

  const saveMut = useMutation({
    mutationFn: async (payload: { key: string; value: unknown; reason: string }) => {
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_setting", ...payload }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Save failed");
      return json.data;
    },
    onSuccess: () => {
      setEditingKey(null);
      qc.invalidateQueries({ queryKey: ["admin-resources"] });
    },
  });

  const settings: SettingRow[] = data?.settings ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="System, Synchronization & Alert Settings"
        subtitle="Centralized runtime settings with explicit Apply Mode metadata and versioned change history (§13.3)"
      />

      <DataCard title="All System Settings">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">Key</th>
                <th className="py-2 text-start">Category</th>
                <th className="py-2 text-start">Value</th>
                <th className="py-2 text-start">Apply Mode</th>
                <th className="py-2 text-start">Version</th>
                <th className="py-2 text-end">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settings.map((s) => (
                <tr key={s.key}>
                  <td className="py-2">
                    <div className="font-mono font-semibold text-slate-900">
                      {s.key}
                    </div>
                    {s.description && (
                      <div className="text-slate-500">{s.description}</div>
                    )}
                  </td>
                  <td className="py-2">{s.category}</td>
                  <td className="py-2 font-mono">
                    {editingKey === s.key ? (
                      <input
                        type="text"
                        value={rawValue}
                        onChange={(e) => setRawValue(e.target.value)}
                        className="px-2 py-1 border border-slate-300 rounded w-44"
                      />
                    ) : (
                      JSON.stringify(s.value)
                    )}
                  </td>
                  <td className="py-2">
                    <StatusBadge value={s.applyMode} />
                  </td>
                  <td className="py-2 tabular-nums">v{s.version}</td>
                  <td className="py-2 text-end">
                    {editingKey === s.key ? (
                      <div className="inline-flex gap-1.5">
                        <ActionButton
                          variant="primary"
                          onClick={() => {
                            let parsed: unknown = rawValue;
                            try {
                              parsed = JSON.parse(rawValue);
                            } catch {
                              parsed = rawValue;
                            }
                            saveMut.mutate({ key: s.key, value: parsed, reason });
                          }}
                        >
                          Save
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          onClick={() => setEditingKey(null)}
                        >
                          Cancel
                        </ActionButton>
                      </div>
                    ) : (
                      <ActionButton
                        variant="secondary"
                        onClick={() => {
                          setEditingKey(s.key);
                          setRawValue(JSON.stringify(s.value));
                        }}
                      >
                        Modify
                      </ActionButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 pt-3 border-t border-slate-100">
          <label className="text-xs text-slate-600">
            Change Reason:
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="ms-2 px-2.5 py-1 text-xs border border-slate-300 rounded w-80"
            />
          </label>
        </div>
      </DataCard>
    </div>
  );
}
