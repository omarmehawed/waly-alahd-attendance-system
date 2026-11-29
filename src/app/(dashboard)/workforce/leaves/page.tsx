"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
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
import { Modal, RowActionsMenu } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

function LeavesAndHolidaysWorkspace() {
  const t = useTranslations("leaves");
  const tc = useTranslations("common");
  const { localizedName, translateStatus } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "employeeLeaves";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/workforce/leaves?${p.toString()}`, { scroll: false });
  };

  const today = new Date().toISOString().slice(0, 10);
  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [leaves, setLeaves] = useState<Array<Record<string, unknown>>>([]);
  const [leaveTypes, setLeaveTypes] = useState<
    Array<{
      id: string;
      code: string;
      nameEn: string;
      nameAr: string;
      isPaid: boolean;
    }>
  >([]);
  const [holidays, setHolidays] = useState<Array<Record<string, unknown>>>([]);
  const [calendars, setCalendars] = useState<Array<Record<string, unknown>>>([]);
  const [employees, setEmployees] = useState<
    Array<{
      id: string;
      employeeCode: string;
      fullName: string;
      fullNameAr: string | null;
    }>
  >([]);

  const [leaveModal, setLeaveModal] = useState<{
    employeeId: string;
    leaveTypeId: string;
    dateFrom: string;
    dateTo: string;
    reason: string;
  } | null>(null);

  const [typeModal, setTypeModal] = useState<{
    code: string;
    nameAr: string;
    nameEn: string;
    isPaid: boolean;
  } | null>(null);

  const [holidayModal, setHolidayModal] = useState<{
    nameAr: string;
    name: string;
    dateFrom: string;
    dateTo: string;
    isPaid: boolean;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [o, c, e] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/calendars").then((r) => r.json()),
        fetch("/api/v1/employees?limit=50&statusFilter=active").then((r) =>
          r.json(),
        ),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (c.ok) {
        setLeaves(c.data.leaves ?? []);
        setLeaveTypes(c.data.leaveTypes ?? []);
        setHolidays(c.data.holidays ?? []);
        setCalendars(c.data.calendars ?? []);
      }
      if (e.ok) setEmployees(e.data.rows ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function submitCalendarOp(
    e: FormEvent,
    payload: Record<string, unknown>,
    closeFn: () => void,
  ) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/calendars", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      closeFn();
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function decideLeave(
    leaveId: string,
    status: "APPROVED" | "REJECTED" | "CANCELLED",
  ) {
    const res = await fetch("/api/v1/calendars", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "DECIDE_LEAVE", leaveId, status }),
    }).then((r) => r.json());
    if (res.ok) {
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } else {
      toast("error", res.error?.message ?? tc("operationFailed"));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {activeTab === "leaveTypes" ? (
              <Button
                onClick={() =>
                  setTypeModal({
                    code: "",
                    nameAr: "",
                    nameEn: "",
                    isPaid: true,
                  })
                }
              >
                {t("addLeaveType")}
              </Button>
            ) : activeTab === "holidays" ? (
              <Button
                onClick={() =>
                  setHolidayModal({
                    nameAr: "",
                    name: "",
                    dateFrom: today,
                    dateTo: today,
                    isPaid: true,
                  })
                }
              >
                {t("addHoliday")}
              </Button>
            ) : (
              <Button
                onClick={() =>
                  setLeaveModal({
                    employeeId: employees[0]?.id ?? "",
                    leaveTypeId: leaveTypes[0]?.id ?? "",
                    dateFrom: today,
                    dateTo: today,
                    reason: "",
                  })
                }
              >
                {t("requestLeave")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "employeeLeaves",
            label: t("tabs.employeeLeaves"),
            badge: leaves.length,
          },
          {
            key: "leaveTypes",
            label: t("tabs.leaveTypes"),
            badge: leaveTypes.length,
          },
          {
            key: "holidays",
            label: t("tabs.holidays"),
            badge: holidays.length,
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
      ) : activeTab === "employeeLeaves" ? (
        <DataCard title={t("tabs.employeeLeaves")}>
          <DataTable
            data={leaves}
            rowKey={(l) => String(l.id)}
            columns={[
              {
                key: "employee",
                header: tc("name"),
                render: (l) => {
                  const emp = l.employee as
                    | {
                        employeeCode: string;
                        fullName: string;
                        fullNameAr?: string | null;
                      }
                    | undefined;
                  return emp ? (
                    <span>
                      <strong className="font-mono">{emp.employeeCode}</strong>{" "}
                      — {localizedName(emp.fullNameAr, emp.fullName)}
                    </span>
                  ) : (
                    "—"
                  );
                },
              },
              {
                key: "type",
                header: t("tabs.leaveTypes"),
                render: (l) => {
                  const lt = l.leaveType as
                    | { code: string; nameEn: string; nameAr: string }
                    | undefined;
                  return lt
                    ? `${lt.code} — ${localizedName(lt.nameAr, lt.nameEn)}`
                    : "—";
                },
              },
              {
                key: "dates",
                header: `${tc("dateFrom")} → ${tc("dateTo")}`,
                render: (l) => (
                  <span className="font-mono text-xs">
                    {String(l.dateFrom).slice(0, 10)} →{" "}
                    {String(l.dateTo).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (l) => <StatusBadge value={String(l.status)} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (l) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "approve",
                        label: translateStatus("APPROVED"),
                        onClick: () =>
                          void decideLeave(String(l.id), "APPROVED"),
                      },
                      {
                        key: "reject",
                        label: translateStatus("REJECTED"),
                        danger: true,
                        onClick: () =>
                          void decideLeave(String(l.id), "REJECTED"),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "leaveTypes" ? (
        <DataCard title={t("tabs.leaveTypes")}>
          <DataTable
            data={leaveTypes}
            rowKey={(lt) => lt.id}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (lt) => (
                  <span className="font-mono font-bold">{lt.code}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (lt) => localizedName(lt.nameAr, lt.nameEn),
              },
              {
                key: "paid",
                header: t("paidLeave"),
                render: (lt) => (lt.isPaid ? tc("yes") : tc("no")),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "holidays" ? (
        <DataCard title={t("tabs.holidays")}>
          <DataTable
            data={holidays}
            rowKey={(h) => String(h.id)}
            columns={[
              {
                key: "name",
                header: tc("name"),
                render: (h) =>
                  localizedName(
                    h.nameAr as string | null,
                    String(h.name),
                  ),
              },
              {
                key: "dates",
                header: `${tc("dateFrom")} → ${tc("dateTo")}`,
                render: (h) => (
                  <span className="font-mono text-xs">
                    {String(h.dateFrom).slice(0, 10)} →{" "}
                    {String(h.dateTo).slice(0, 10)}
                  </span>
                ),
              },
              {
                key: "paid",
                header: t("paidHoliday"),
                render: (h) => (h.isPaid ? tc("yes") : tc("no")),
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
                  <span className="font-mono font-bold">{String(c.code)}</span>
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

      {/* Record Employee Leave Modal */}
      <Modal
        open={Boolean(leaveModal)}
        onClose={() => setLeaveModal(null)}
        title={t("requestLeave")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setLeaveModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="leave-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {leaveModal && (
          <form
            id="leave-form"
            onSubmit={(e) =>
              void submitCalendarOp(
                e,
                {
                  op: "CREATE_LEAVE",
                  data: {
                    organizationId: orgId,
                    employeeId: leaveModal.employeeId,
                    leaveTypeId: leaveModal.leaveTypeId,
                    dateFrom: leaveModal.dateFrom,
                    dateTo: leaveModal.dateTo,
                    reason: leaveModal.reason || null,
                    approveImmediately: true,
                  },
                },
                () => setLeaveModal(null),
              )
            }
            className="space-y-4"
          >
            <FormField label={tc("name")} required>
              <Select
                required
                value={leaveModal.employeeId}
                onChange={(e) =>
                  setLeaveModal({ ...leaveModal, employeeId: e.target.value })
                }
              >
                <option value="">{tc("none")}</option>
                {employees.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.employeeCode} — {localizedName(em.fullNameAr, em.fullName)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={t("tabs.leaveTypes")} required>
              <Select
                required
                value={leaveModal.leaveTypeId}
                onChange={(e) =>
                  setLeaveModal({ ...leaveModal, leaveTypeId: e.target.value })
                }
              >
                <option value="">{tc("none")}</option>
                {leaveTypes.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.code} — {localizedName(lt.nameAr, lt.nameEn)}
                  </option>
                ))}
              </Select>
            </FormField>
            <div className="grid grid-cols-2 gap-4">
              <FormField label={tc("dateFrom")} required>
                <Input
                  type="date"
                  required
                  value={leaveModal.dateFrom}
                  onChange={(e) =>
                    setLeaveModal({ ...leaveModal, dateFrom: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <Input
                  type="date"
                  required
                  value={leaveModal.dateTo}
                  onChange={(e) =>
                    setLeaveModal({ ...leaveModal, dateTo: e.target.value })
                  }
                />
              </FormField>
            </div>
            <FormField label={tc("reason")}>
              <Textarea
                rows={2}
                value={leaveModal.reason}
                onChange={(e) =>
                  setLeaveModal({ ...leaveModal, reason: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Add Leave Type Modal */}
      <Modal
        open={Boolean(typeModal)}
        onClose={() => setTypeModal(null)}
        title={t("addLeaveType")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setTypeModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="leavetype-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {typeModal && (
          <form
            id="leavetype-form"
            onSubmit={(e) =>
              void submitCalendarOp(
                e,
                {
                  op: "CREATE_LEAVE_TYPE",
                  organizationId: orgId,
                  code: typeModal.code,
                  nameAr: typeModal.nameAr,
                  nameEn: typeModal.nameEn,
                  isPaid: typeModal.isPaid,
                },
                () => setTypeModal(null),
              )
            }
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={typeModal.code}
                onChange={(e) =>
                  setTypeModal({ ...typeModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={typeModal.nameAr}
                onChange={(e) =>
                  setTypeModal({ ...typeModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={typeModal.nameEn}
                onChange={(e) =>
                  setTypeModal({ ...typeModal, nameEn: e.target.value })
                }
              />
            </FormField>
            <Switch
              checked={typeModal.isPaid}
              onChange={(next) =>
                setTypeModal({ ...typeModal, isPaid: next })
              }
              label={t("paidLeave")}
            />
          </form>
        )}
      </Modal>

      {/* Add Holiday Modal */}
      <Modal
        open={Boolean(holidayModal)}
        onClose={() => setHolidayModal(null)}
        title={t("addHoliday")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setHolidayModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="holiday-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {holidayModal && (
          <form
            id="holiday-form"
            onSubmit={(e) =>
              void submitCalendarOp(
                e,
                {
                  op: "CREATE_HOLIDAY",
                  data: {
                    organizationId: orgId,
                    name: holidayModal.name,
                    nameAr: holidayModal.nameAr || null,
                    dateFrom: holidayModal.dateFrom,
                    dateTo: holidayModal.dateTo,
                    isPaid: holidayModal.isPaid,
                  },
                },
                () => setHolidayModal(null),
              )
            }
            className="space-y-4"
          >
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={holidayModal.nameAr}
                onChange={(e) =>
                  setHolidayModal({ ...holidayModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={holidayModal.name}
                onChange={(e) =>
                  setHolidayModal({ ...holidayModal, name: e.target.value })
                }
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={tc("dateFrom")} required>
                <Input
                  type="date"
                  required
                  value={holidayModal.dateFrom}
                  onChange={(e) =>
                    setHolidayModal({
                      ...holidayModal,
                      dateFrom: e.target.value,
                    })
                  }
                />
              </FormField>
              <FormField label={tc("dateTo")} required>
                <Input
                  type="date"
                  required
                  value={holidayModal.dateTo}
                  onChange={(e) =>
                    setHolidayModal({ ...holidayModal, dateTo: e.target.value })
                  }
                />
              </FormField>
            </div>
            <Switch
              checked={holidayModal.isPaid}
              onChange={(next) =>
                setHolidayModal({ ...holidayModal, isPaid: next })
              }
              label={t("paidHoliday")}
            />
          </form>
        )}
      </Modal>
    </div>
  );
}

export default function LeavesAndOverridesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <LeavesAndHolidaysWorkspace />
    </Suspense>
  );
}
