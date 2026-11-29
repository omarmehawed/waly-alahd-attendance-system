"use client";

import {
  DndContext,
  useDraggable,
  useDroppable,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal, ConfirmDialog } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface ShiftTpl {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  color: string;
  status: string;
  versions?: Array<Record<string, unknown>>;
}

interface RosterItem {
  id: string;
  employeeId: string;
  businessDate: string;
  shiftCode: string | null;
  status: string;
}

function DraggableShiftChip({
  shift,
  label,
}: {
  shift: ShiftTpl;
  label: string;
}) {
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
      <span className="font-mono">{shift.code}</span>
      <span className="text-slate-500 font-normal">{label}</span>
    </div>
  );
}

function DroppableRosterCell({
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
            <span className="font-mono font-semibold text-emerald-900">
              {it.shiftCode ?? "—"}
            </span>
            <StatusBadge value={it.status} />
          </div>
        ))}
      </div>
    </td>
  );
}

function ShiftsWorkspace() {
  const t = useTranslations("shifts");
  const tc = useTranslations("common");
  const { localizedName } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "templates";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/workforce/shifts?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [weekStart, setWeekStart] = useState(today);
  const [templates, setTemplates] = useState<ShiftTpl[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState("");
  const [employees, setEmployees] = useState<
    Array<{
      id: string;
      employeeCode: string;
      fullName: string;
      fullNameAr: string | null;
    }>
  >([]);
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [calendars, setCalendars] = useState<Array<Record<string, unknown>>>([]);

  const [shiftModal, setShiftModal] = useState<{
    code: string;
    name: string;
    nameAr: string;
    color: string;
    startTime: string;
    endTime: string;
    hours: number;
    graceMinutes: number;
    crossesMidnight: boolean;
  } | null>(null);

  const [batchConfirm, setBatchConfirm] = useState<
    "PUBLISH" | "UNDO_DRAFTS" | null
  >(null);
  const [submitting, setSubmitting] = useState(false);

  const weekDates = useMemo(() => {
    const [y, m, d] = weekStart.split("-").map(Number);
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(Date.UTC(y!, m! - 1, d! + i));
      return dt.toISOString().slice(0, 10);
    });
  }, [weekStart]);

  const dateTo = weekDates[6]!;

  const loadAll = useCallback(async () => {
    try {
      const [o, e, s, c] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/employees?limit=40&statusFilter=active").then((r) =>
          r.json(),
        ),
        fetch(`/api/v1/shifts?dateFrom=${weekStart}&dateTo=${dateTo}`).then(
          (r) => r.json(),
        ),
        fetch("/api/v1/calendars").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (e.ok) setEmployees(e.data.rows ?? []);
      if (s.ok) {
        const tpls: ShiftTpl[] = s.data.templates ?? [];
        setTemplates(tpls);
        if (!selectedShiftId && tpls[0]) setSelectedShiftId(tpls[0].id);
        setRoster(s.data.roster ?? []);
      }
      if (c.ok) setCalendars(c.data.calendars ?? []);
    } finally {
      setLoading(false);
    }
  }, [weekStart, dateTo, selectedShiftId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveShiftTemplate(e: FormEvent) {
    e.preventDefault();
    if (!shiftModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SAVE_TEMPLATE",
          data: {
            organizationId: orgId,
            code: shiftModal.code,
            name: shiftModal.name,
            nameAr: shiftModal.nameAr || null,
            color: shiftModal.color,
            startTime: shiftModal.startTime,
            endTime: shiftModal.endTime,
            durationSeconds: shiftModal.hours * 3600,
            crossesMidnight: shiftModal.crossesMidnight,
            graceInSec: shiftModal.graceMinutes * 60,
            maxDurationSec: Math.max(57_600, (shiftModal.hours + 4) * 3600),
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setShiftModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function assignToCell(
    employeeId: string,
    ymd: string,
    shiftId: string,
  ) {
    if (!shiftId || !orgId) return;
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
      toast("error", res.error?.message ?? tc("operationFailed"));
      return;
    }
    await loadAll();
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
    setSubmitting(true);
    try {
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
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setBatchConfirm(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Button
            onClick={() =>
              setShiftModal({
                code: "",
                name: "",
                nameAr: "",
                color: "#059669",
                startTime: "08:00",
                endTime: "16:00",
                hours: 8,
                graceMinutes: 15,
                crossesMidnight: false,
              })
            }
          >
            {t("addShift")}
          </Button>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "templates",
            label: t("tabs.templates"),
            badge: templates.length,
          },
          { key: "rosterBoard", label: t("tabs.rosterBoard") },
          {
            key: "assignments",
            label: t("tabs.assignments"),
            badge: roster.length,
          },
          {
            key: "calendars",
            label: t("tabs.calendars"),
            badge: calendars.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "templates" ? (
        <DataCard title={t("tabs.templates")}>
          <DataTable
            data={templates}
            rowKey={(tpl) => tpl.id}
            searchFn={(tpl, q) =>
              tpl.code.toLowerCase().includes(q) ||
              tpl.name.toLowerCase().includes(q) ||
              (tpl.nameAr ?? "").toLowerCase().includes(q)
            }
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (tpl) => (
                  <span className="inline-flex items-center gap-2 font-mono font-bold">
                    <span
                      className="w-3 h-3 rounded-full inline-block"
                      style={{ backgroundColor: tpl.color }}
                    />
                    {tpl.code}
                  </span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (tpl) => localizedName(tpl.nameAr, tpl.name),
              },
              {
                key: "window",
                header: `${t("startTime")} → ${t("endTime")}`,
                render: (tpl) => {
                  const ver = tpl.versions?.[0];
                  return ver ? (
                    <span className="font-mono text-xs">
                      {String(ver.startTime)} → {String(ver.endTime)} (
                      {Math.round(Number(ver.durationSeconds) / 3600)}h)
                    </span>
                  ) : (
                    "—"
                  );
                },
              },
              {
                key: "status",
                header: tc("status"),
                render: (tpl) => <StatusBadge value={tpl.status} />,
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "rosterBoard" ? (
        <DndContext onDragEnd={handleDragEnd}>
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-600">
                  {t("weekStarting")}:
                </span>
                <input
                  type="date"
                  value={weekStart}
                  onChange={(e) => setWeekStart(e.target.value)}
                  className="h-9 rounded-lg border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void runBatchAction("COPY_PREVIOUS_WEEK")}
                >
                  {t("copyPreviousWeek")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setBatchConfirm("UNDO_DRAFTS")}
                >
                  {t("undoDrafts")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => setBatchConfirm("PUBLISH")}
                >
                  {t("publishSchedule")}
                </Button>
              </div>
            </div>

            <DataCard title={t("shiftPalette")}>
              <div className="flex flex-wrap items-center gap-2">
                {templates.map((sh) => (
                  <div
                    key={sh.id}
                    onClick={() => setSelectedShiftId(sh.id)}
                    className={
                      selectedShiftId === sh.id
                        ? "ring-2 ring-emerald-600 rounded-lg"
                        : ""
                    }
                  >
                    <DraggableShiftChip
                      shift={sh}
                      label={localizedName(sh.nameAr, sh.name)}
                    />
                  </div>
                ))}
              </div>
            </DataCard>

            <DataCard title={`${weekStart} → ${dateTo}`}>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700">
                      <th className="p-2 border border-slate-200 text-start min-w-44">
                        {tc("name")}
                      </th>
                      {weekDates.map((d) => (
                        <th
                          key={d}
                          className="p-2 border border-slate-200 font-mono"
                        >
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
                          <div>{localizedName(emp.fullNameAr, emp.fullName)}</div>
                        </td>
                        {weekDates.map((ymd) => {
                          const items = roster.filter(
                            (r) =>
                              r.employeeId === emp.id &&
                              r.businessDate.slice(0, 10) === ymd,
                          );
                          return (
                            <DroppableRosterCell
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
      ) : activeTab === "assignments" ? (
        <DataCard title={t("tabs.assignments")}>
          <DataTable
            data={roster}
            rowKey={(r) => r.id}
            columns={[
              {
                key: "date",
                header: tc("date"),
                render: (r) => (
                  <span className="font-mono text-xs">
                    {r.businessDate.slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "emp",
                header: tc("name"),
                render: (r) => {
                  const emp = employees.find((e) => e.id === r.employeeId);
                  return emp
                    ? `${emp.employeeCode} — ${localizedName(emp.fullNameAr, emp.fullName)}`
                    : "—";
                },
              },
              {
                key: "shift",
                header: t("tabs.templates"),
                render: (r) => (
                  <span className="font-mono font-semibold">
                    {r.shiftCode ?? "—"}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => <StatusBadge value={r.status} />,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t("tabs.calendars")}>
          <DataTable
            data={calendars}
            rowKey={(c) => String(c.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (c) => (
                  <span className="font-mono font-semibold">
                    {String(c.code)}
                  </span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (c) => String(c.name),
              },
              {
                key: "status",
                header: tc("status"),
                render: (c) => <StatusBadge value={String(c.status)} />,
              },
            ]}
          />
        </DataCard>
      )}

      {/* Add Shift Template Modal */}
      <Modal
        open={Boolean(shiftModal)}
        onClose={() => setShiftModal(null)}
        title={t("addShift")}
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setShiftModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="shift-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {shiftModal && (
          <form
            id="shift-form"
            onSubmit={saveShiftTemplate}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={shiftModal.code}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("colorTag")}>
              <input
                type="color"
                value={shiftModal.color}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, color: e.target.value })
                }
                className="h-9 w-full rounded-lg border border-slate-300 bg-white p-1"
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={shiftModal.nameAr}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={shiftModal.name}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("startTime")} required>
              <Input
                type="time"
                required
                value={shiftModal.startTime}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, startTime: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("endTime")} required>
              <Input
                type="time"
                required
                value={shiftModal.endTime}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, endTime: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("durationHours")} required>
              <Input
                type="number"
                min={1}
                max={24}
                required
                value={shiftModal.hours}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    hours: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <FormField label={t("graceInMinutes")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.graceMinutes}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    graceMinutes: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <div className="sm:col-span-2">
              <Switch
                checked={shiftModal.crossesMidnight}
                onChange={(next) =>
                  setShiftModal({ ...shiftModal, crossesMidnight: next })
                }
                label={t("crossesMidnight")}
              />
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(batchConfirm)}
        onClose={() => setBatchConfirm(null)}
        title={
          batchConfirm === "PUBLISH"
            ? t("publishSchedule")
            : t("undoDrafts")
        }
        description={`${weekStart} → ${dateTo}`}
        confirmLabel={tc("confirm")}
        tone={batchConfirm === "UNDO_DRAFTS" ? "danger" : "primary"}
        loading={submitting}
        onConfirm={async () => {
          if (batchConfirm) await runBatchAction(batchConfirm);
        }}
      />
    </div>
  );
}

export default function ShiftTemplatesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <ShiftsWorkspace />
    </Suspense>
  );
}
