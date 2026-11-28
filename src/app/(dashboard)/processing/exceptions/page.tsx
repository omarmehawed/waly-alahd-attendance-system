"use client";

import { useEffect, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

export default function ExceptionsCenterPage() {
  const [status, setStatus] = useState("OPEN");
  const [exceptions, setExceptions] = useState<Array<Record<string, unknown>>>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [note, setNote] = useState("Reviewed and resolved by Attendance Supervisor");

  async function loadAll() {
    const qs = status ? `?status=${status}` : "";
    const res = await fetch(`/api/v1/exceptions${qs}`).then((r) => r.json());
    if (res.ok) setExceptions(res.data.exceptions);
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  async function bulkAct(
    ids: string[],
    action: "RESOLVE" | "ESCALATE" | "IGNORE_WITH_REASON",
  ) {
    if (ids.length === 0) return;
    await fetch("/api/v1/exceptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "ACT_EXCEPTION",
        data: { exceptionIds: ids, action, note },
      }),
    });
    setSelectedIds([]);
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="مركز إدارة الاستثناءات والمخالفات / Centralized Exceptions Center"
        subtitle="Detects 25+ operational, mapping, direction, shift overlap, timestamp, coverage & locked-period exceptions — never silently discarded (§19)"
        actions={
          selectedIds.length > 0 ? (
            <>
              <ActionButton onClick={() => void bulkAct(selectedIds, "RESOLVE")}>
                معالجة المحدد ({selectedIds.length}) / Bulk Resolve
              </ActionButton>
              <ActionButton
                variant="secondary"
                onClick={() => void bulkAct(selectedIds, "ESCALATE")}
              >
                تصعيد / Escalate
              </ActionButton>
              <ActionButton
                variant="ghost"
                onClick={() => void bulkAct(selectedIds, "IGNORE_WITH_REASON")}
              >
                تجاهل مسبب / Ignore With Reason
              </ActionButton>
            </>
          ) : undefined
        }
      />

      <DataCard title="عوامل التصفية وملاحظة القرار / Filter & Resolution Note">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white">
            <option value="">ALL</option>
            {["OPEN", "ASSIGNED", "ESCALATED", "RESOLVED", "IGNORED"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Mandatory audit reason / resolution note..."
            className="sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-md"
          />
        </div>
      </DataCard>

      <DataCard title={`الاستثناءات (${exceptions.length})`}>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-2 text-start">Select</th>
                <th className="py-2 px-2 text-start">Type & Date</th>
                <th className="py-2 px-2 text-start">Severity</th>
                <th className="py-2 px-2 text-start">Explanation & Suggested Resolution</th>
                <th className="py-2 px-2 text-start">Status</th>
                <th className="py-2 px-2 text-start">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {exceptions.map((ex) => {
                const id = String(ex.id);
                const checked = selectedIds.includes(id);
                return (
                  <tr key={id}>
                    <td className="py-2 px-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked
                              ? [...prev, id]
                              : prev.filter((x) => x !== id),
                          )
                        }
                      />
                    </td>
                    <td className="py-2 px-2">
                      <div className="font-semibold">{String(ex.type)}</div>
                      <div className="font-mono text-slate-500">
                        {ex.businessDate ? String(ex.businessDate).slice(0, 10) : "—"}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <StatusBadge value={String(ex.severity)} />
                    </td>
                    <td className="py-2 px-2">
                      <div>{String(ex.explanation)}</div>
                      <div className="text-slate-500 text-[11px]">
                        Suggested: {String(ex.suggestedResolution ?? "—")}
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <StatusBadge value={String(ex.status)} />
                    </td>
                    <td className="py-2 px-2">
                      {ex.status !== "RESOLVED" && (
                        <ActionButton
                          variant="secondary"
                          onClick={() => void bulkAct([id], "RESOLVE")}
                        >
                          Resolve
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DataCard>
    </div>
  );
}
