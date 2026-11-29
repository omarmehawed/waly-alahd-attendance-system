"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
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
  Select,
  Textarea,
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal, Drawer, RowActionsMenu } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";
import {
  SplitScreenRosterBoard,
  type RosterShiftTemplate,
} from "@/components/domain/split-screen-roster-board";

interface ShiftTemplateFormState {
  id?: string;
  code: string;
  name: string;
  nameAr: string;
  color: string;
  startTime: string;
  endTime: string;
  hours: number;
  crossesMidnight: boolean;
  businessDateRule: "START_DATE" | "END_DATE" | "MAJORITY";
  checkInBeforeMin: number;
  checkInAfterMin: number;
  checkOutBeforeMin: number;
  checkOutAfterMin: number;
  graceInMin: number;
  graceOutMin: number;
  maxDurationHours: number;
  effectiveFrom: string;
  effectiveTo: string;
  policyId: string;
  notes: string;
}

function ShiftsAndRosterWorkspace() {
  const t = useTranslations("shifts");
  const te = useTranslations("employees");
  const tc = useTranslations("common");
  const { localizedName, formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "rosterBoard";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/workforce/shifts?${p.toString()}`, { scroll: false });
  };

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [templates, setTemplates] = useState<RosterShiftTemplate[]>([]);
  const [rosterGroups, setRosterGroups] = useState<
    Array<Record<string, unknown>>
  >([]);
  const [policies, setPolicies] = useState<
    Array<{ id: string; code: string; name: string; nameAr: string | null }>
  >([]);
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [departments, setDepartments] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [calendars, setCalendars] = useState<Array<Record<string, unknown>>>([]);

  const [shiftModal, setShiftModal] = useState<ShiftTemplateFormState | null>(
    null,
  );
  const [duplicateModal, setDuplicateModal] = useState<{
    source: RosterShiftTemplate;
    newCode: string;
    newName: string;
    newNameAr: string;
  } | null>(null);
  const [versionDrawer, setVersionDrawer] =
    useState<RosterShiftTemplate | null>(null);

  const [rosterGroupModal, setRosterGroupModal] = useState<{
    id?: string;
    code: string;
    nameEn: string;
    nameAr: string;
    departmentId: string;
    branchId: string;
    color: string;
    description: string;
  } | null>(null);

  const loadCatalogs = useCallback(async () => {
    try {
      const [o, b, d, s, c] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/branches").then((r) => r.json()),
        fetch("/api/v1/departments").then((r) => r.json()),
        fetch("/api/v1/shifts?pageSize=10").then((r) => r.json()),
        fetch("/api/v1/calendars").then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (b.ok) setBranches(b.data ?? []);
      if (d.ok) setDepartments(d.data?.rows ?? d.data ?? []);
      if (s.ok) {
        setTemplates(s.data.templates ?? []);
        setRosterGroups(s.data.rosterGroups ?? []);
        setPolicies(s.data.policies ?? []);
      }
      if (c.ok) setCalendars(c.data.calendars ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalogs();
  }, [loadCatalogs]);

  function openCreateTemplate() {
    setShiftModal({
      code: "",
      name: "",
      nameAr: "",
      color: "#059669",
      startTime: "08:00",
      endTime: "16:00",
      hours: 8,
      crossesMidnight: false,
      businessDateRule: "START_DATE",
      checkInBeforeMin: 120,
      checkInAfterMin: 240,
      checkOutBeforeMin: 240,
      checkOutAfterMin: 240,
      graceInMin: 15,
      graceOutMin: 0,
      maxDurationHours: 16,
      effectiveFrom: "2026-01-01",
      effectiveTo: "",
      policyId: "",
      notes: "",
    });
  }

  function openEditTemplate(tpl: RosterShiftTemplate) {
    const v = (tpl.versions?.[0] ?? {}) as Record<string, unknown>;
    setShiftModal({
      id: tpl.id,
      code: tpl.code,
      name: tpl.name,
      nameAr: tpl.nameAr ?? "",
      color: tpl.color,
      startTime: String(v.startTime ?? "08:00"),
      endTime: String(v.endTime ?? "16:00"),
      hours: v.durationSeconds
        ? Math.round((Number(v.durationSeconds) / 3600) * 10) / 10
        : 8,
      crossesMidnight: Boolean(v.crossesMidnight),
      businessDateRule:
        (v.businessDateRule as "START_DATE" | "END_DATE" | "MAJORITY") ??
        "START_DATE",
      checkInBeforeMin: Math.round(
        Number(v.checkInWindowBeforeSec ?? 7200) / 60,
      ),
      checkInAfterMin: Math.round(
        Number(v.checkInWindowAfterSec ?? 14_400) / 60,
      ),
      checkOutBeforeMin: Math.round(
        Number(v.checkOutWindowBeforeSec ?? 14_400) / 60,
      ),
      checkOutAfterMin: Math.round(
        Number(v.checkOutWindowAfterSec ?? 14_400) / 60,
      ),
      graceInMin: Math.round(Number(v.graceInSec ?? 900) / 60),
      graceOutMin: Math.round(Number(v.graceOutSec ?? 0) / 60),
      maxDurationHours: Math.round(Number(v.maxDurationSec ?? 57_600) / 3600),
      effectiveFrom: v.effectiveFrom
        ? String(v.effectiveFrom).slice(0, 10)
        : "2026-01-01",
      effectiveTo: v.effectiveTo ? String(v.effectiveTo).slice(0, 10) : "",
      policyId: v.policyId ? String(v.policyId) : "",
      notes: String(tpl.notes ?? v.notes ?? ""),
    });
  }

  async function submitSaveTemplate(e: FormEvent) {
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
            ...(shiftModal.id ? { id: shiftModal.id } : {}),
            organizationId: orgId,
            code: shiftModal.code,
            name: shiftModal.name,
            nameAr: shiftModal.nameAr || null,
            color: shiftModal.color,
            startTime: shiftModal.startTime,
            endTime: shiftModal.endTime,
            durationSeconds: Math.round(shiftModal.hours * 3600),
            crossesMidnight: shiftModal.crossesMidnight,
            businessDateRule: shiftModal.businessDateRule,
            checkInWindowBeforeSec: shiftModal.checkInBeforeMin * 60,
            checkInWindowAfterSec: shiftModal.checkInAfterMin * 60,
            checkOutWindowBeforeSec: shiftModal.checkOutBeforeMin * 60,
            checkOutWindowAfterSec: shiftModal.checkOutAfterMin * 60,
            graceInSec: shiftModal.graceInMin * 60,
            graceOutSec: shiftModal.graceOutMin * 60,
            maxDurationSec: Math.max(
              3600,
              Math.round(shiftModal.maxDurationHours * 3600),
            ),
            effectiveFrom: shiftModal.effectiveFrom,
            effectiveTo: shiftModal.effectiveTo || null,
            policyId: shiftModal.policyId || null,
            notes: shiftModal.notes || null,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setShiftModal(null);
      await loadCatalogs();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitDuplicateTemplate(e: FormEvent) {
    e.preventDefault();
    if (!duplicateModal) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "DUPLICATE_TEMPLATE",
          templateId: duplicateModal.source.id,
          newCode: duplicateModal.newCode,
          newName: duplicateModal.newName,
          newNameAr: duplicateModal.newNameAr || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setDuplicateModal(null);
      await loadCatalogs();
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleTemplateStatus(
    tpl: RosterShiftTemplate,
    nextStatus: "ACTIVE" | "ARCHIVED",
  ) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SET_TEMPLATE_STATUS",
          templateId: tpl.id,
          status: nextStatus,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadCatalogs();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitRosterGroup(e: FormEvent) {
    e.preventDefault();
    if (!rosterGroupModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/shifts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "SAVE_ROSTER_GROUP",
          data: {
            ...(rosterGroupModal.id ? { id: rosterGroupModal.id } : {}),
            organizationId: orgId,
            code: rosterGroupModal.code,
            nameEn: rosterGroupModal.nameEn,
            nameAr: rosterGroupModal.nameAr,
            departmentId: rosterGroupModal.departmentId || null,
            branchId: rosterGroupModal.branchId || null,
            color: rosterGroupModal.color,
            description: rosterGroupModal.description || null,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setRosterGroupModal(null);
      await loadCatalogs();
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
          <>
            {activeTab === "rosterGroups" && (
              <Button
                variant="secondary"
                onClick={() =>
                  setRosterGroupModal({
                    code: "",
                    nameEn: "",
                    nameAr: "",
                    departmentId: "",
                    branchId: "",
                    color: "#0f766e",
                    description: "",
                  })
                }
              >
                {t("addRosterGroup")}
              </Button>
            )}
            <Button onClick={openCreateTemplate}>{t("addShift")}</Button>
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "rosterBoard", label: t("tabs.rosterBoard") },
          {
            key: "templates",
            label: t("tabs.templates"),
            badge: templates.length,
          },
          {
            key: "rosterGroups",
            label: te("rosterGroup"),
            badge: rosterGroups.length,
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
      ) : activeTab === "rosterBoard" ? (
        <SplitScreenRosterBoard
          orgId={orgId}
          branches={branches}
          departments={departments}
        />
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
                      {Math.round((Number(ver.durationSeconds) / 3600) * 10) /
                        10}
                      h)
                    </span>
                  ) : (
                    "—"
                  );
                },
              },
              {
                key: "grace",
                header: t("graceInMinutes"),
                render: (tpl) => {
                  const ver = tpl.versions?.[0];
                  return ver ? (
                    <span className="font-mono text-xs">
                      +{Math.round(Number(ver.graceInSec ?? 0) / 60)}m / -
                      {Math.round(Number(ver.graceOutSec ?? 0) / 60)}m
                    </span>
                  ) : (
                    "—"
                  );
                },
              },
              {
                key: "ver",
                header: tc("version"),
                render: (tpl) => (
                  <span className="font-mono text-xs">
                    v{String(tpl.versions?.[0]?.version ?? 1)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (tpl) => <StatusBadge value={tpl.status} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (tpl) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "edit",
                        label: tc("edit"),
                        onClick: () => openEditTemplate(tpl),
                      },
                      {
                        key: "duplicate",
                        label: t("duplicateTemplate"),
                        onClick: () =>
                          setDuplicateModal({
                            source: tpl,
                            newCode: `${tpl.code}-COPY`,
                            newName: `${tpl.name} (Copy)`,
                            newNameAr: tpl.nameAr ? `${tpl.nameAr} (نسخة)` : "",
                          }),
                      },
                      {
                        key: "versions",
                        label: t("viewVersions"),
                        onClick: () => setVersionDrawer(tpl),
                      },
                      {
                        key: "archive",
                        label:
                          tpl.status === "ARCHIVED"
                            ? tc("activate")
                            : tc("archive"),
                        onClick: () =>
                          void toggleTemplateStatus(
                            tpl,
                            tpl.status === "ARCHIVED" ? "ACTIVE" : "ARCHIVED",
                          ),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "rosterGroups" ? (
        <DataCard title={te("rosterGroup")}>
          <DataTable
            data={rosterGroups}
            rowKey={(rg) => String(rg.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (rg) => (
                  <span className="inline-flex items-center gap-2 font-mono font-bold">
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: String(rg.color ?? "#0f766e") }}
                    />
                    {String(rg.code)}
                  </span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (rg) =>
                  localizedName(rg.nameAr as string, rg.nameEn as string),
              },
              {
                key: "status",
                header: tc("status"),
                render: (rg) => <StatusBadge value={String(rg.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (rg) => (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setRosterGroupModal({
                        id: String(rg.id),
                        code: String(rg.code),
                        nameEn: String(rg.nameEn),
                        nameAr: String(rg.nameAr),
                        departmentId: rg.departmentId
                          ? String(rg.departmentId)
                          : "",
                        branchId: rg.branchId ? String(rg.branchId) : "",
                        color: String(rg.color ?? "#0f766e"),
                        description: String(rg.description ?? ""),
                      })
                    }
                  >
                    {tc("edit")}
                  </Button>
                ),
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

      {/* Full 15-Parameter Shift Template Create / Edit Modal (§07) */}
      <Modal
        open={Boolean(shiftModal)}
        onClose={() => setShiftModal(null)}
        title={shiftModal?.id ? tc("edit") : t("addShift")}
        size="xl"
        loading={submitting}
        onSubmit={submitSaveTemplate}
      >
        {shiftModal && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <FormField label={tc("code")} required>
              <Input
                required
                value={shiftModal.code}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, code: e.target.value })
                }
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
                min={0.5}
                max={48}
                step={0.5}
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
            <FormField label={t("maxDurationHours")}>
              <Input
                type="number"
                min={1}
                max={48}
                value={shiftModal.maxDurationHours}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    maxDurationHours: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <div className="flex items-end pb-1.5">
              <Switch
                checked={shiftModal.crossesMidnight}
                onChange={(v) =>
                  setShiftModal({ ...shiftModal, crossesMidnight: v })
                }
                label={t("crossesMidnight")}
              />
            </div>

            <FormField label={t("checkInBeforeMin")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.checkInBeforeMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    checkInBeforeMin: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <FormField label={t("checkInAfterMin")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.checkInAfterMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    checkInAfterMin: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <FormField label={t("graceInMinutes")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.graceInMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    graceInMin: Number(e.target.value),
                  })
                }
              />
            </FormField>

            <FormField label={t("checkOutBeforeMin")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.checkOutBeforeMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    checkOutBeforeMin: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <FormField label={t("checkOutAfterMin")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.checkOutAfterMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    checkOutAfterMin: Number(e.target.value),
                  })
                }
              />
            </FormField>
            <FormField label={t("graceOutMinutes")}>
              <Input
                type="number"
                min={0}
                value={shiftModal.graceOutMin}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    graceOutMin: Number(e.target.value),
                  })
                }
              />
            </FormField>

            <FormField label={tc("effectiveFrom")} required>
              <Input
                type="date"
                required
                value={shiftModal.effectiveFrom}
                onChange={(e) =>
                  setShiftModal({
                    ...shiftModal,
                    effectiveFrom: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tc("effectiveTo")}>
              <Input
                type="date"
                value={shiftModal.effectiveTo}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, effectiveTo: e.target.value })
                }
              />
            </FormField>
            <FormField label={te("assignedPolicy")}>
              <Select
                value={shiftModal.policyId}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, policyId: e.target.value })
                }
              >
                <option value="">{tc("none")}</option>
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {localizedName(p.nameAr, p.name)}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label={tc("notes")} className="sm:col-span-3">
              <Textarea
                rows={2}
                value={shiftModal.notes}
                onChange={(e) =>
                  setShiftModal({ ...shiftModal, notes: e.target.value })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Duplicate Shift Template Modal */}
      <Modal
        open={Boolean(duplicateModal)}
        onClose={() => setDuplicateModal(null)}
        title={t("duplicateTemplate")}
        loading={submitting}
        onSubmit={submitDuplicateTemplate}
      >
        {duplicateModal && (
          <div className="space-y-4">
            <FormField label={tc("code")} required>
              <Input
                required
                value={duplicateModal.newCode}
                onChange={(e) =>
                  setDuplicateModal({
                    ...duplicateModal,
                    newCode: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={duplicateModal.newNameAr}
                onChange={(e) =>
                  setDuplicateModal({
                    ...duplicateModal,
                    newNameAr: e.target.value,
                  })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={duplicateModal.newName}
                onChange={(e) =>
                  setDuplicateModal({
                    ...duplicateModal,
                    newName: e.target.value,
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Roster Group Create / Edit Modal */}
      <Modal
        open={Boolean(rosterGroupModal)}
        onClose={() => setRosterGroupModal(null)}
        title={t("addRosterGroup")}
        loading={submitting}
        onSubmit={submitRosterGroup}
      >
        {rosterGroupModal && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={tc("code")} required>
                <Input
                  required
                  value={rosterGroupModal.code}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      code: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={t("colorTag")}>
                <input
                  type="color"
                  value={rosterGroupModal.color}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      color: e.target.value,
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white p-1"
                />
              </FormField>
              <FormField label={tc("nameAr")} required>
                <Input
                  required
                  value={rosterGroupModal.nameAr}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      nameAr: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={tc("nameEn")} required>
                <Input
                  required
                  value={rosterGroupModal.nameEn}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      nameEn: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={te("department")}>
                <Select
                  value={rosterGroupModal.departmentId}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      departmentId: e.target.value,
                    })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {localizedName(d.nameAr, d.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={te("branch")}>
                <Select
                  value={rosterGroupModal.branchId}
                  onChange={(e) =>
                    setRosterGroupModal({
                      ...rosterGroupModal,
                      branchId: e.target.value,
                    })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {localizedName(b.nameAr, b.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <FormField label={tc("description")}>
              <Input
                value={rosterGroupModal.description}
                onChange={(e) =>
                  setRosterGroupModal({
                    ...rosterGroupModal,
                    description: e.target.value,
                  })
                }
              />
            </FormField>
          </div>
        )}
      </Modal>

      {/* Shift Template Historical Versions Drawer (§07) */}
      <Drawer
        open={Boolean(versionDrawer)}
        onClose={() => setVersionDrawer(null)}
        title={
          versionDrawer
            ? `${versionDrawer.code} — ${t("viewVersions")}`
            : t("viewVersions")
        }
      >
        {versionDrawer && (
          <div className="space-y-3 text-xs">
            {(versionDrawer.versions ?? []).map((v, idx) => (
              <div
                key={String(v.id ?? idx)}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1"
              >
                <div className="flex items-center justify-between font-bold text-slate-900">
                  <span>v{String(v.version)}</span>
                  <span className="font-mono text-slate-500">
                    {formatDateTime(String(v.createdAt))}
                  </span>
                </div>
                <div className="font-mono">
                  {String(v.startTime)} → {String(v.endTime)} (
                  {Math.round(Number(v.durationSeconds) / 3600)}h)
                </div>
                <div className="text-slate-600">
                  {tc("effectiveFrom")}:{" "}
                  {String(v.effectiveFrom).slice(0, 10)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function ShiftTemplatesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ShiftsAndRosterWorkspace />
    </Suspense>
  );
}
