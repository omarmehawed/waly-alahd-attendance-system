"use client";

import {
  DndContext,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { useEffect, useMemo, useState } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
} from "@/components/ui/enterprise";

interface ShiftTpl {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  color: string;
}

interface RosterItem {
  id: string;
  employeeId: string;
  businessDate: string;
  shiftCode: string | null;
  status: string;
}

function DraggableShiftChip({ shift }: { shift: ShiftTpl }) {
  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: `shift:${shift.id}`,
    data: { shiftId: shift.id },
  });
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white shadow-2xs text-xs font-semibold flex items-center gap-2 cursor-grab select-none"
    >
      <span
        className="w-2.5 h-2.5 rounded-full"
        style={{ backgroundColor: shift.color }}
      />
      <span>{shift.code}</span>
      <span className="text-slate-500 font-normal">
        {shift.nameAr ?? shift.name}
      </span>
    </div>
  );
}

function DroppableCell({
  cellId,
  items,
  onQuickClick,
}: {
  cellId: string;
  items: RosterItem[];
  onQuickClick: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: cellId });
  return (
    <td
      ref={setNodeRef}
      onClick={onQuickClick}
      className={`p-1.5 border border-slate-200 align-top min-w-28 h-14 transition-colors cursor-pointer ${
        isOver ? "bg-emerald-50 border-emerald-400" : "hover:bg-slate-50"
      }`}
    >
      <div className="space-y-1">
        {items.map((it) => (
          <div
            key={it.id}
            className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] flex items-center justify-between gap-1"
          >
            <span className="font-semibold text-emerald-900">
              {it.shiftCode ?? "SHIFT"}
            </span>
            <StatusBadge value={it.status} />
          </div>
        ))}
      </div>
    </td>
  );
}

export default function RosterBoardPage() {
  const [orgId, setOrgId] = useState("");
  const [weekStart, setWeekStart] = useState("2026-11-28");
  const [shifts, setShifts] = useState<ShiftTpl[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [employees, setEmployees] = useState<
    Array<{ id: string; employeeCode: string; fullName: string; fullNameAr: string | null }>
  >([]);
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const weekDates = useMemo(() => {
    const [y, m, d] = weekStart.split("-").map(Number);
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(Date.UTC(y!, m! - 1, d! + i));
      return dt.toISOString().slice(0, 10);
    });
  }, [weekStart]);

  const dateTo = weekDates[6]!;

  async function loadBoard() {
    const [o, e, s] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/employees?limit=30&statusFilter=active").then((r) =>
        r.json(),
      ),
      fetch(`/api/v1/shifts?dateFrom=${weekStart}&dateTo=${dateTo}`).then((r) =>
        r.json(),
      ),
    ]);
    if (o.ok) setOrgId(o.data.id);
    if (e.ok) setEmployees(e.data.rows);
    if (s.ok) {
      setShifts(s.data.templates);
      if (!selectedShiftId && s.data.templates[0]) {
        setSelectedShiftId(s.data.templates[0].id);
      }
      setRoster(s.data.roster);
    }
  }

  useEffect(() => {
    void loadBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart]);

  async function assignToCell(employeeId: string, ymd: string, shiftId: string) {
    if (!shiftId || !orgId) return;
    setErr(null);
    setMsg(null);
    const res = await fetch("/api/v1/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "ASSIGN_ROSTER",
        data: {
          organizationId: orgId,
          employeeIds: [employeeId],
          dates: [ymd],
          shiftTemplateId: shiftId,
          publishImmediately: false,
        },
      }),
    }).then((r) => r.json());

    if (!res.ok) {
      setErr(res.error?.message ?? "Schedule conflict");
      return;
    }
    await loadBoard();
  }

  function handleDragEnd(ev: DragEndEvent) {
    const overId = ev.over?.id ? String(ev.over.id) : null;
    const shiftId = String(ev.active.data.current?.shiftId ?? "");
    if (!overId || !shiftId || !overId.startsWith("cell:")) return;
    const [, employeeId, ymd] = overId.split(":");
    if (employeeId && ymd) {
      void assignToCell(employeeId, ymd, shiftId);
    }
  }

  async function runBatchAction(
    action: "PUBLISH" | "UNDO_DRAFTS" | "COPY_PREVIOUS_WEEK",
  ) {
    setErr(null);
    const res = await fetch("/api/v1/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        op: "BATCH_ACTION",
        organizationId: orgId,
        dateFrom: weekStart,
        dateTo,
        action,
      }),
    }).then((r) => r.json());
    if (res.ok) {
      setMsg(`${action}: ${res.data.affected} assignment(s) updated.`);
      await loadBoard();
    }
  }

  return (
    <DndContext onDragEnd={handleDragEnd}>
      <div className="space-y-5">
        <PageHeader
          title="لوحة المناوبات والورديات التفاعلية (سحب وإفلات) / Drag-and-Drop Roster Board"
          subtitle="Drag shift chips onto employee × day cells (or click a cell with the selected shift). Overlapping shifts are automatically validated."
          actions={
            <>
              <input
                type="date"
                value={weekStart}
                onChange={(e) => setWeekStart(e.target.value)}
                className="px-2.5 py-1 text-xs border border-slate-300 rounded-lg bg-white"
              />
              <ActionButton
                variant="secondary"
                onClick={() => void runBatchAction("COPY_PREVIOUS_WEEK")}
              >
                نسخ الأسبوع السابق / Copy Previous Week
              </ActionButton>
              <ActionButton
                variant="secondary"
                onClick={() => void runBatchAction("UNDO_DRAFTS")}
              >
                التراجع عن المسودات / Undo Unpublished
              </ActionButton>
              <ActionButton onClick={() => void runBatchAction("PUBLISH")}>
                نشر الجدول / Publish Schedule
              </ActionButton>
            </>
          }
        />

        {msg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {msg}
          </div>
        )}
        {err && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {err}
          </div>
        )}

        <DataCard title="شريط قوالب الورديات (اسحب للخلية أو اختر للنقر السريع) / Shift Palette">
          <div className="flex flex-wrap items-center gap-2">
            {shifts.map((sh) => (
              <div
                key={sh.id}
                onClick={() => setSelectedShiftId(sh.id)}
                className={
                  selectedShiftId === sh.id
                    ? "ring-2 ring-emerald-600 rounded-lg"
                    : ""
                }
              >
                <DraggableShiftChip shift={sh} />
              </div>
            ))}
          </div>
        </DataCard>

        <DataCard title={`مصفوفة الأسبوع (${weekStart} → ${dateTo})`}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700">
                  <th className="p-2 border border-slate-200 text-start min-w-44">
                    الموظف / Employee
                  </th>
                  {weekDates.map((d) => (
                    <th key={d} className="p-2 border border-slate-200 font-mono">
                      {d}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {employees.map((emp) => (
                  <tr key={emp.id}>
                    <td className="p-2 border border-slate-200 font-medium">
                      <div className="font-mono text-[11px] text-slate-500">
                        {emp.employeeCode}
                      </div>
                      <div>{emp.fullNameAr ?? emp.fullName}</div>
                    </td>
                    {weekDates.map((ymd) => {
                      const items = roster.filter(
                        (r) =>
                          r.employeeId === emp.id &&
                          r.businessDate.slice(0, 10) === ymd,
                      );
                      return (
                        <DroppableCell
                          key={`${emp.id}:${ymd}`}
                          cellId={`cell:${emp.id}:${ymd}`}
                          items={items}
                          onQuickClick={() =>
                            void assignToCell(emp.id, ymd, selectedShiftId)
                          }
                        />
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataCard>
      </div>
    </DndContext>
  );
}
