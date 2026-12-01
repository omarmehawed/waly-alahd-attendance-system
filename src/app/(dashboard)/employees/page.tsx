"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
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
import {
  Modal,
  ConfirmDialog,
  RowActionsMenu,
} from "@/components/ui/overlays";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface EmpRow {
  id: string;
  employeeCode: string;
  hospitalStaffId: string | null;
  fullName: string;
  fullNameAr: string | null;
  employmentStatus: string;
  isActive: boolean;
  origin: string;
  branchId: string | null;
  departmentId: string | null;
  jobTitleId: string | null;
  attendanceNotes: string | null;
  branch?: { id: string; code: string; nameEn: string; nameAr: string } | null;
  department?: { id: string; code: string; nameEn: string; nameAr: string } | null;
  jobTitle?: { id: string; code: string; nameEn: string; nameAr: string } | null;
  deviceMappings: Array<{ id: string; scopeKey: string; pin: string }>;
}

interface MappingRow {
  id: string;
  scopeType: string;
  scopeKey: string;
  pin: string;
  validFrom: string;
  validTo: string | null;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    fullNameAr: string | null;
  };
}

interface GroupRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  description: string | null;
  status: string;
  _count?: { members: number };
}

function EmployeesWorkspace() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const t = useTranslations("employees");
  const td = useTranslations("departments");
  const tc = useTranslations("common");
  const { localizedName, formatDateTime, translateStatus } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Bulk Attendance Configuration state (§13)
  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkEffectiveFrom, setBulkEffectiveFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [bulkReason, setBulkReason] = useState("");
  const [bulkApplyWorkMode, setBulkApplyWorkMode] = useState(false);
  const [bulkWorkMode, setBulkWorkMode] = useState<"FIXED_HOURS" | "SCHEDULED_ROSTER" | "FLEXIBLE" | "OPEN">("FIXED_HOURS");
  const [bulkApplyDaily, setBulkApplyDaily] = useState(false);
  const [bulkDailyHours, setBulkDailyHours] = useState("8");
  const [bulkApplyMonthly, setBulkApplyMonthly] = useState(false);
  const [bulkMonthlyHours, setBulkMonthlyHours] = useState("160");
  const [bulkPreview, setBulkPreview] = useState<Record<string, unknown> | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const tabParam = searchParams.get("tab") ?? searchParams.get("filter") ?? "all";
  const activeTab = ["all", "active", "inactive", "groups", "biometricMapping"].includes(
    tabParam,
  )
    ? tabParam
    : "all";

  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.delete("filter");
    p.delete("modal");
    p.set("tab", next);
    router.replace(`/employees?${p.toString()}`, { scroll: false });
  };

  const [orgId, setOrgId] = useState("");
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<EmpRow[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");

  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [departments, setDepartments] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [jobTitles, setJobTitles] = useState<
    Array<{ id: string; code: string; nameEn: string; nameAr: string }>
  >([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [mappings, setMappings] = useState<MappingRow[]>([]);
  const [devices, setDevices] = useState<
    Array<{ id: string; code: string; name: string }>
  >([]);

  // Modals
  const [empModal, setEmpModal] = useState<{
    id?: string;
    origin?: string;
    employeeCode: string;
    fullNameAr: string;
    fullName: string;
    branchId: string;
    departmentId: string;
    jobTitleId: string;
    hireDate: string;
    attendanceNotes: string;
    isActive: boolean;
  } | null>(null);

  const [importModalOpen, setImportModalOpen] = useState(
    searchParams.get("modal") === "import",
  );
  // §02 & §16: Production import modal starts completely clean (zero prefilled sample employee!)
  const [csvContent, setCsvContent] = useState("");
  const [importResult, setImportResult] = useState<{
    created: number;
    updated: number;
    errors: string[];
  } | null>(null);

  const [groupModal, setGroupModal] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
    description: string;
  } | null>(null);

  const [mappingModal, setMappingModal] = useState<{
    employeeId: string;
    scopeType: "DEVICE" | "SOURCE_NAMESPACE";
    deviceId: string;
    namespace: string;
    pin: string;
    recoverQuarantinedEvents: boolean;
  } | null>(null);
  const [empPickerSearch, setEmpPickerSearch] = useState("");
  const [empPickerOptions, setEmpPickerOptions] = useState<EmpRow[]>([]);

  const [closeMappingTarget, setCloseMappingTarget] = useState<MappingRow | null>(
    null,
  );
  const [deactivateTarget, setDeactivateTarget] = useState<EmpRow | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Debounced search (300ms)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const ensureOrgId = useCallback(async () => {
    if (orgId) return orgId;
    const o = await fetch("/api/v1/organizations")
      .then((r) => r.json())
      .catch(() => ({ ok: false }));
    if (o.ok && o.data?.id) {
      setOrgId(o.data.id);
      return o.data.id as string;
    }
    return "";
  }, [orgId]);

  const loadCatalogs = useCallback(async () => {
    fetch("/api/v1/organizations")
      .then((r) => r.json())
      .then((o) => {
        if (o.ok) setOrgId(o.data.id);
      })
      .catch(() => {});

    const [b, d, m, dev] = await Promise.all([
      fetch("/api/v1/branches").then((r) => r.json()),
      fetch("/api/v1/departments?includeCatalog=true").then((r) => r.json()),
      fetch("/api/v1/mappings")
        .then((r) => r.json())
        .catch(() => ({ ok: false })),
      fetch("/api/v1/devices")
        .then((r) => r.json())
        .catch(() => ({ ok: false })),
    ]);
    if (b.ok) setBranches(b.data ?? []);
    if (d.ok) {
      setDepartments(d.data.rows ?? []);
      setJobTitles(d.data.jobTitles ?? []);
      setGroups(d.data.employeeGroups ?? []);
    }
    if (m.ok) setMappings(m.data.rows ?? []);
    if (dev.ok) setDevices(dev.data.rows ?? []);
  }, []);

  const loadEmployees = useCallback(
    async (cursor?: string | null) => {
      const statusFilter =
        activeTab === "active" || activeTab === "inactive" ? activeTab : "all";
      const qs = new URLSearchParams({
        statusFilter,
        limit: "50",
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(branchFilter ? { branchId: branchFilter } : {}),
        ...(deptFilter ? { departmentId: deptFilter } : {}),
        ...(cursor ? { cursor } : {}),
      });
      const res = await fetch(`/api/v1/employees?${qs.toString()}`).then((r) =>
        r.json(),
      );
      if (res.ok) {
        setRows((prev) =>
          cursor ? [...prev, ...res.data.rows] : res.data.rows,
        );
        setTotal(res.data.total);
        setNextCursor(res.data.nextCursor);
      }
      setLoading(false);
    },
    [activeTab, debouncedSearch, branchFilter, deptFilter],
  );

  useEffect(() => {
    void loadCatalogs();
  }, [loadCatalogs]);

  useEffect(() => {
    void loadEmployees(null);
  }, [loadEmployees]);

  // Async employee search inside Map PIN modal
  useEffect(() => {
    if (!mappingModal) return;
    const timer = setTimeout(() => {
      fetch(
        `/api/v1/employees?limit=25&search=${encodeURIComponent(empPickerSearch)}`,
      )
        .then((r) => r.json())
        .then((res) => {
          if (res.ok) setEmpPickerOptions(res.data.rows ?? []);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [empPickerSearch, mappingModal]);

  async function handleSubmitEmployee(e: FormEvent) {
    e.preventDefault();
    if (!empModal) return;
    setSubmitting(true);
    try {
      const resolvedOrgId = await ensureOrgId();
      if (!resolvedOrgId) {
        toast("error", tc("operationFailed"));
        return;
      }
      if (empModal.id) {
        const isHr = empModal.origin === "HOSPITAL_HR";
        const body = isHr
          ? {
              attendanceNotes: empModal.attendanceNotes || null,
              isActive: empModal.isActive,
            }
          : {
              employeeCode: empModal.employeeCode,
              fullName: empModal.fullName,
              fullNameAr: empModal.fullNameAr || null,
              branchId: empModal.branchId || null,
              departmentId: empModal.departmentId || null,
              jobTitleId: empModal.jobTitleId || null,
              attendanceNotes: empModal.attendanceNotes || null,
              isActive: empModal.isActive,
            };
        const res = await fetch(`/api/v1/employees/${empModal.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }).then((r) => r.json());
        if (!res.ok) {
          toast("error", res.error?.message ?? tc("operationFailed"));
          return;
        }
      } else {
        const res = await fetch("/api/v1/employees", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: resolvedOrgId,
            employeeCode: empModal.employeeCode,
            fullName: empModal.fullName,
            fullNameAr: empModal.fullNameAr || null,
            branchId: empModal.branchId || null,
            departmentId: empModal.departmentId || null,
            jobTitleId: empModal.jobTitleId || null,
            hireDate: empModal.hireDate || null,
            attendanceNotes: empModal.attendanceNotes || null,
          }),
        }).then((r) => r.json());
        if (!res.ok) {
          toast("error", res.error?.message ?? tc("operationFailed"));
          return;
        }
      }
      toast("success", t("savedSuccess"));
      setEmpModal(null);
      await loadEmployees(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImportCsv(e: FormEvent) {
    e.preventDefault();
    if (!csvContent.trim()) return;
    setSubmitting(true);
    try {
      const resolvedOrgId = await ensureOrgId();
      if (!resolvedOrgId) return;
      const res = await fetch("/api/v1/employees/import-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: resolvedOrgId, csvContent }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setImportResult(res.data);
      toast(
        "success",
        t("importResult", {
          created: res.data.created,
          updated: res.data.updated,
        }),
      );
      await loadEmployees(null);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveGroup(e: FormEvent) {
    e.preventDefault();
    if (!groupModal) return;
    setSubmitting(true);
    try {
      const resolvedOrgId = await ensureOrgId();
      if (!resolvedOrgId) return;
      const res = await fetch("/api/v1/departments", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity: "EMPLOYEE_GROUP",
          ...(groupModal.id ? { id: groupModal.id } : {}),
          organizationId: resolvedOrgId,
          code: groupModal.code,
          nameAr: groupModal.nameAr,
          nameEn: groupModal.nameEn,
          description: groupModal.description || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", td("savedSuccess"));
      setGroupModal(null);
      await loadCatalogs();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveMapping(e: FormEvent) {
    e.preventDefault();
    if (!mappingModal) return;
    setSubmitting(true);
    try {
      const resolvedOrgId = await ensureOrgId();
      if (!resolvedOrgId) return;
      const res = await fetch("/api/v1/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: resolvedOrgId,
          employeeId: mappingModal.employeeId,
          scopeType: mappingModal.scopeType,
          deviceId:
            mappingModal.scopeType === "DEVICE" ? mappingModal.deviceId : null,
          namespace:
            mappingModal.scopeType === "SOURCE_NAMESPACE"
              ? mappingModal.namespace
              : null,
          pin: mappingModal.pin,
          recoverQuarantinedEvents: mappingModal.recoverQuarantinedEvents,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast(
        "success",
        t("mappingSaved", { count: res.data.recoveredCount ?? 0 }),
      );
      setMappingModal(null);
      await Promise.all([loadCatalogs(), loadEmployees(null)]);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitBulkConfig(previewOnly: boolean) {
    if (!orgId || selectedEmpIds.length === 0) return;
    const fields: Record<string, unknown> = {};
    if (bulkApplyWorkMode) fields.workMode = bulkWorkMode;
    if (bulkApplyDaily) fields.requiredDailySeconds = Math.round(Number(bulkDailyHours) * 3600);
    if (bulkApplyMonthly) fields.requiredMonthlySeconds = Math.round(Number(bulkMonthlyHours) * 3600);
    if (Object.keys(fields).length === 0) {
      toast("error", isAr ? "يرجى تحديد حقل واحد على الأقل للتعديل" : "Select at least one field to update");
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch("/api/v1/employees/bulk-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          employeeIds: selectedEmpIds,
          effectiveFrom: bulkEffectiveFrom,
          reason: bulkReason.trim() || "Bulk attendance configuration",
          previewOnly,
          fields,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Bulk update failed");
      if (previewOnly) {
        setBulkPreview(json.data);
      } else {
        toast(
          "success",
          isAr
            ? `تم تحديث إعدادات ${json.data.updatedCount} موظف وإعادة حساب الحضور`
            : `Updated ${json.data.updatedCount} employee(s) and recalculated attendance`,
        );
        setBulkModalOpen(false);
        setBulkPreview(null);
        setSelectedEmpIds([]);
        await loadEmployees(null);
      }
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Bulk update failed");
    } finally {
      setBulkBusy(false);
    }
  }

  const empColumns: DataColumn<EmpRow>[] = [
    {
      key: "select",
      header: "",
      render: (e) => (
        <input
          type="checkbox"
          checked={selectedEmpIds.includes(e.id)}
          onChange={(ev) =>
            setSelectedEmpIds((prev) =>
              ev.target.checked
                ? [...new Set([...prev, e.id])]
                : prev.filter((id) => id !== e.id),
            )
          }
        />
      ),
    },
    {
      key: "code",
      header: t("employeeCode"),
      sortable: true,
      sortValue: (e) => e.employeeCode,
      render: (e) => (
        <Link
          href={`/employees/${e.id}`}
          className="font-mono font-semibold text-emerald-800 hover:underline"
        >
          {e.employeeCode}
        </Link>
      ),
    },
    {
      key: "name",
      header: tc("name"),
      sortable: true,
      sortValue: (e) => localizedName(e.fullNameAr, e.fullName),
      render: (e) => (
        <div>
          <div className="font-medium text-slate-900">
            {localizedName(e.fullNameAr, e.fullName)}
          </div>
          {e.hospitalStaffId && (
            <div className="font-mono text-[11px] text-slate-500">
              {t("hospitalStaffId")}: {e.hospitalStaffId}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "branchDept",
      header: `${t("branch")} / ${t("department")}`,
      render: (e) => (
        <div className="text-xs">
          <div className="font-medium text-slate-800">
            {e.branch
              ? localizedName(e.branch.nameAr, e.branch.nameEn)
              : "—"}
          </div>
          <div className="text-slate-500">
            {e.department
              ? localizedName(e.department.nameAr, e.department.nameEn)
              : "—"}
          </div>
        </div>
      ),
    },
    {
      key: "origin",
      header: t("origin"),
      render: (e) => <StatusBadge value={e.origin} />,
    },
    {
      key: "pins",
      header: t("activePins"),
      render: (e) =>
        e.deviceMappings.length > 0 ? (
          <span className="font-mono font-semibold text-slate-800">
            {e.deviceMappings.map((m) => m.pin).join(", ")}
          </span>
        ) : (
          <span className="text-slate-400">{t("unmapped")}</span>
        ),
    },
    {
      key: "status",
      header: tc("status"),
      render: (e) => <StatusBadge value={e.isActive ? "ACTIVE" : "INACTIVE"} />,
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (e) => (
        <RowActionsMenu
          items={[
            {
              key: "profile",
              label: t("viewProfile"),
              onClick: () => router.push(`/employees/${e.id}`),
            },
            {
              key: "edit",
              label: t("editEmployee"),
              onClick: () =>
                setEmpModal({
                  id: e.id,
                  origin: e.origin,
                  employeeCode: e.employeeCode,
                  fullNameAr: e.fullNameAr ?? "",
                  fullName: e.fullName,
                  branchId: e.branchId ?? "",
                  departmentId: e.departmentId ?? "",
                  jobTitleId: e.jobTitleId ?? "",
                  hireDate: "",
                  attendanceNotes: e.attendanceNotes ?? "",
                  isActive: e.isActive,
                }),
            },
            {
              key: "mapPin",
              label: t("mapPin"),
              onClick: () =>
                setMappingModal({
                  employeeId: e.id,
                  scopeType: devices.length > 0 ? "DEVICE" : "SOURCE_NAMESPACE",
                  deviceId: devices[0]?.id ?? "",
                  namespace: "ZKBIO_TIME",
                  pin: "",
                  recoverQuarantinedEvents: true,
                }),
            },
            ...(e.isActive
              ? [
                  {
                    key: "deactivate",
                    label: tc("deactivate"),
                    danger: true,
                    onClick: () => setDeactivateTarget(e),
                  },
                ]
              : [
                  {
                    key: "activate",
                    label: tc("activate"),
                    onClick: async () => {
                      await fetch(`/api/v1/employees/${e.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ isActive: true }),
                      });
                      toast("success", tc("operationSucceeded"));
                      await loadEmployees(null);
                    },
                  },
                ]),
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {selectedEmpIds.length > 0 && (
              <Button
                variant="secondary"
                onClick={() => {
                  setBulkPreview(null);
                  setBulkModalOpen(true);
                }}
              >
                {isAr
                  ? `تعديل إعدادات الحضور جماعياً (${selectedEmpIds.length})`
                  : `Bulk Attendance Config (${selectedEmpIds.length})`}
              </Button>
            )}
            <Link
              href="/integrations/hospital-hr?tab=hospitalHr"
              className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
            >
              {t("hrSync")}
            </Link>
            <Button
              variant="secondary"
              onClick={() => {
                setImportResult(null);
                setImportModalOpen(true);
              }}
            >
              {t("importExport")}
            </Button>
            {activeTab === "groups" ? (
              <Button
                onClick={() =>
                  setGroupModal({
                    code: "",
                    nameAr: "",
                    nameEn: "",
                    description: "",
                  })
                }
              >
                {td("addEmployeeGroup")}
              </Button>
            ) : activeTab === "biometricMapping" ? (
              <Button
                onClick={() =>
                  setMappingModal({
                    employeeId: "",
                    scopeType:
                      devices.length > 0 ? "DEVICE" : "SOURCE_NAMESPACE",
                    deviceId: devices[0]?.id ?? "",
                    namespace: "ZKBIO_TIME",
                    pin: "",
                    recoverQuarantinedEvents: true,
                  })
                }
              >
                {t("mapPin")}
              </Button>
            ) : (
              <Button
                onClick={() =>
                  setEmpModal({
                    employeeCode: "",
                    fullNameAr: "",
                    fullName: "",
                    branchId: "",
                    departmentId: "",
                    jobTitleId: "",
                    hireDate: "",
                    attendanceNotes: "",
                    isActive: true,
                  })
                }
              >
                {t("addEmployee")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "all", label: t("tabs.all"), badge: total },
          { key: "active", label: t("tabs.active") },
          { key: "inactive", label: t("tabs.inactive") },
          {
            key: "groups",
            label: t("tabs.groups"),
            badge: groups.length,
          },
          {
            key: "biometricMapping",
            label: t("tabs.biometricMapping"),
            badge: mappings.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "groups" ? (
        <DataCard title={td("groupsTitle")}>
          <DataTable
            data={groups}
            rowKey={(g) => g.id}
            searchFn={(g, q) =>
              g.code.toLowerCase().includes(q) ||
              g.nameAr.toLowerCase().includes(q) ||
              g.nameEn.toLowerCase().includes(q)
            }
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (g) => (
                  <span className="font-mono font-semibold">{g.code}</span>
                ),
              },
              {
                key: "name",
                header: tc("name"),
                render: (g) => localizedName(g.nameAr, g.nameEn),
              },
              {
                key: "members",
                header: td("membersCount"),
                align: "end",
                render: (g) => (
                  <span className="font-mono">{g._count?.members ?? 0}</span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (g) => <StatusBadge value={g.status} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (g) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "edit",
                        label: tc("edit"),
                        onClick: () =>
                          setGroupModal({
                            id: g.id,
                            code: g.code,
                            nameAr: g.nameAr,
                            nameEn: g.nameEn,
                            description: g.description ?? "",
                          }),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "biometricMapping" ? (
        <DataCard title={t("tabs.biometricMapping")}>
          <DataTable
            data={mappings}
            rowKey={(m) => m.id}
            searchFn={(m, q) =>
              m.pin.toLowerCase().includes(q) ||
              m.employee.employeeCode.toLowerCase().includes(q) ||
              m.employee.fullName.toLowerCase().includes(q) ||
              (m.employee.fullNameAr ?? "").toLowerCase().includes(q)
            }
            columns={[
              {
                key: "employee",
                header: tc("name"),
                render: (m) => (
                  <Link
                    href={`/employees/${m.employee.id}?tab=mapping`}
                    className="font-medium text-emerald-800 hover:underline"
                  >
                    <span className="font-mono font-bold">
                      {m.employee.employeeCode}
                    </span>{" "}
                    — {localizedName(m.employee.fullNameAr, m.employee.fullName)}
                  </Link>
                ),
              },
              {
                key: "pin",
                header: t("devicePin"),
                render: (m) => (
                  <span className="font-mono font-bold text-slate-900">
                    {m.pin}
                  </span>
                ),
              },
              {
                key: "scope",
                header: t("mappingScope"),
                render: (m) => {
                  const devId = m.scopeKey.startsWith("D:")
                    ? m.scopeKey.slice(2)
                    : null;
                  const dev = devId
                    ? devices.find((d) => d.id === devId)
                    : null;
                  return (
                    <span className="font-mono text-xs text-slate-700">
                      {dev
                        ? `${dev.code} — ${dev.name}`
                        : m.scopeKey.startsWith("N:")
                          ? translateStatus(m.scopeKey.slice(2))
                          : m.scopeKey}
                    </span>
                  );
                },
              },
              {
                key: "validFrom",
                header: tc("effectiveFrom"),
                render: (m) => (
                  <span className="font-mono text-xs text-slate-600">
                    {formatDateTime(m.validFrom)}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (m) => (
                  <StatusBadge value={m.validTo ? "INACTIVE" : "ACTIVE"} />
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (m) =>
                  !m.validTo ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setCloseMappingTarget(m)}
                    >
                      {t("closeMapping")}
                    </Button>
                  ) : null,
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t(`tabs.${activeTab as "all" | "active" | "inactive"}`)}>
          <DataTable
            data={rows}
            columns={empColumns}
            rowKey={(e) => e.id}
            searchValue={search}
            onSearchChange={setSearch}
            filters={
              <>
                <Select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="w-44"
                >
                  <option value="">
                    {tc("all")} — {t("branch")}
                  </option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} — {localizedName(b.nameAr, b.nameEn)}
                    </option>
                  ))}
                </Select>
                <Select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="w-44"
                >
                  <option value="">
                    {tc("all")} — {t("department")}
                  </option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {localizedName(d.nameAr, d.nameEn)}
                    </option>
                  ))}
                </Select>
              </>
            }
          />
          {nextCursor && (
            <div className="mt-4 flex justify-center">
              <Button
                variant="secondary"
                onClick={() => void loadEmployees(nextCursor)}
              >
                {tc("loadMore")}
              </Button>
            </div>
          )}
        </DataCard>
      )}

      {/* Add / Edit Employee Modal */}
      <Modal
        open={Boolean(empModal)}
        onClose={() => setEmpModal(null)}
        title={empModal?.id ? t("editEmployee") : t("addEmployee")}
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setEmpModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="employee-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {empModal && (
          <form
            id="employee-form"
            onSubmit={handleSubmitEmployee}
            className="space-y-4"
          >
            {empModal.origin === "HOSPITAL_HR" && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900">
                {t("hrLockedNotice")}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("employeeCode")} required>
                <Input
                  required
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.employeeCode}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, employeeCode: e.target.value })
                  }
                />
              </FormField>
              {!empModal.id && (
                <FormField label={t("hireDate")}>
                  <Input
                    type="date"
                    value={empModal.hireDate}
                    onChange={(e) =>
                      setEmpModal({ ...empModal, hireDate: e.target.value })
                    }
                  />
                </FormField>
              )}
              <FormField label={tc("nameAr")} required>
                <Input
                  required
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.fullNameAr}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, fullNameAr: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("nameEn")} required>
                <Input
                  required
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.fullName}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, fullName: e.target.value })
                  }
                />
              </FormField>
              <FormField label={t("branch")}>
                <Select
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.branchId}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, branchId: e.target.value })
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
              <FormField label={t("department")}>
                <Select
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.departmentId}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, departmentId: e.target.value })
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
              <FormField label={t("jobTitle")}>
                <Select
                  disabled={empModal.origin === "HOSPITAL_HR"}
                  value={empModal.jobTitleId}
                  onChange={(e) =>
                    setEmpModal({ ...empModal, jobTitleId: e.target.value })
                  }
                >
                  <option value="">{tc("none")}</option>
                  {jobTitles.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.code} — {localizedName(j.nameAr, j.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
              {empModal.id && (
                <div className="flex items-end">
                  <Switch
                    checked={empModal.isActive}
                    onChange={(next) =>
                      setEmpModal({ ...empModal, isActive: next })
                    }
                    label={tc("active")}
                  />
                </div>
              )}
              <FormField label={t("attendanceNotes")} className="sm:col-span-2">
                <Textarea
                  rows={2}
                  value={empModal.attendanceNotes}
                  onChange={(e) =>
                    setEmpModal({
                      ...empModal,
                      attendanceNotes: e.target.value,
                    })
                  }
                />
              </FormField>
            </div>
          </form>
        )}
      </Modal>

      {/* Bulk CSV Import / Export Modal (Clean Empty Initial State) */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title={t("importModalTitle")}
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setImportModalOpen(false)}
            >
              {tc("close")}
            </Button>
            <Button
              type="submit"
              form="emp-import-form"
              loading={submitting}
              disabled={!csvContent.trim()}
            >
              {tc("import")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <span className="text-xs text-slate-700">{t("csvInstructions")}</span>
            <a
              href="/api/v1/employees/import-export"
              className="inline-flex h-8 items-center rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {t("downloadCsv")}
            </a>
          </div>

          <form
            id="emp-import-form"
            onSubmit={handleImportCsv}
            className="space-y-3"
          >
            <FormField label={tc("import")}>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const txt = await file.text();
                    setCsvContent(txt);
                  }
                }}
                className="block w-full text-xs text-slate-700 file:me-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold hover:file:bg-slate-200"
              />
            </FormField>
            <FormField label={t("csvInstructions")}>
              <Textarea
                rows={6}
                value={csvContent}
                onChange={(e) => setCsvContent(e.target.value)}
                placeholder="employee_code,full_name,full_name_ar"
                className="font-mono"
              />
            </FormField>
          </form>

          {importResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-950 space-y-1">
              <div className="font-semibold">
                {t("importResult", {
                  created: importResult.created,
                  updated: importResult.updated,
                })}
              </div>
              {importResult.errors.map((err, i) => (
                <div key={i} className="text-rose-700">
                  {err}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Add / Edit Employee Group Modal */}
      <Modal
        open={Boolean(groupModal)}
        onClose={() => setGroupModal(null)}
        title={
          groupModal?.id ? td("editEmployeeGroup") : td("addEmployeeGroup")
        }
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setGroupModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              form="emp-group-form"
              loading={submitting}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        {groupModal && (
          <form
            id="emp-group-form"
            onSubmit={handleSaveGroup}
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={groupModal.code}
                onChange={(e) =>
                  setGroupModal({ ...groupModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={groupModal.nameAr}
                onChange={(e) =>
                  setGroupModal({ ...groupModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={groupModal.nameEn}
                onChange={(e) =>
                  setGroupModal({ ...groupModal, nameEn: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("description")}>
              <Input
                value={groupModal.description}
                onChange={(e) =>
                  setGroupModal({ ...groupModal, description: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Map Biometric PIN Modal */}
      <Modal
        open={Boolean(mappingModal)}
        onClose={() => setMappingModal(null)}
        title={t("mapPin")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setMappingModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="map-pin-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {mappingModal && (
          <form
            id="map-pin-form"
            onSubmit={handleSaveMapping}
            className="space-y-4"
          >
            <FormField label={tc("search")}>
              <Input
                value={empPickerSearch}
                onChange={(e) => setEmpPickerSearch(e.target.value)}
                placeholder={tc("searchPlaceholder")}
              />
            </FormField>
            <FormField label={tc("name")} required>
              <Select
                required
                value={mappingModal.employeeId}
                onChange={(e) =>
                  setMappingModal({
                    ...mappingModal,
                    employeeId: e.target.value,
                  })
                }
              >
                <option value="">{tc("none")}</option>
                {empPickerOptions.map((eo) => (
                  <option key={eo.id} value={eo.id}>
                    {eo.employeeCode} — {localizedName(eo.fullNameAr, eo.fullName)}
                  </option>
                ))}
              </Select>
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={t("mappingScope")} required>
                <Select
                  value={mappingModal.scopeType}
                  onChange={(e) =>
                    setMappingModal({
                      ...mappingModal,
                      scopeType: e.target.value as
                        | "DEVICE"
                        | "SOURCE_NAMESPACE",
                    })
                  }
                >
                  <option value="DEVICE">{t("selectDevice")}</option>
                  <option value="SOURCE_NAMESPACE">
                    {t("selectNamespace")}
                  </option>
                </Select>
              </FormField>

              {mappingModal.scopeType === "DEVICE" ? (
                <FormField label={t("selectDevice")} required>
                  <Select
                    required
                    value={mappingModal.deviceId}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        deviceId: e.target.value,
                      })
                    }
                  >
                    <option value="">{tc("none")}</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : (
                <FormField label={t("selectNamespace")} required>
                  <Select
                    value={mappingModal.namespace}
                    onChange={(e) =>
                      setMappingModal({
                        ...mappingModal,
                        namespace: e.target.value,
                      })
                    }
                  >
                    <option value="ZKBIO_TIME">
                      {translateStatus("ZKBIO_TIME")}
                    </option>
                    <option value="ADMS_PUSH">
                      {translateStatus("ADMS_PUSH")}
                    </option>
                    <option value="MANUAL_FILE_IMPORT">
                      {translateStatus("MANUAL_FILE_IMPORT")}
                    </option>
                  </Select>
                </FormField>
              )}
            </div>

            <FormField label={t("devicePin")} required>
              <Input
                required
                value={mappingModal.pin}
                onChange={(e) =>
                  setMappingModal({ ...mappingModal, pin: e.target.value })
                }
              />
            </FormField>

            <Switch
              checked={mappingModal.recoverQuarantinedEvents}
              onChange={(next) =>
                setMappingModal({
                  ...mappingModal,
                  recoverQuarantinedEvents: next,
                })
              }
              label={t("recoverEventsLabel")}
            />
          </form>
        )}
      </Modal>

      {/* Close PIN Mapping ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(closeMappingTarget)}
        onClose={() => setCloseMappingTarget(null)}
        title={t("closeMapping")}
        description={t("closeMappingConfirm")}
        confirmLabel={t("closeMapping")}
        tone="warning"
        requireReason
        loading={submitting}
        onConfirm={async (reason) => {
          if (!closeMappingTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch("/api/v1/mappings", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mappingId: closeMappingTarget.id,
                reason: reason || "Closed",
              }),
            }).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setCloseMappingTarget(null);
            await Promise.all([loadCatalogs(), loadEmployees(null)]);
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Deactivate Employee ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onClose={() => setDeactivateTarget(null)}
        title={tc("deactivate")}
        description={
          deactivateTarget
            ? `${deactivateTarget.employeeCode} — ${localizedName(deactivateTarget.fullNameAr, deactivateTarget.fullName)}`
            : ""
        }
        confirmLabel={tc("deactivate")}
        tone="danger"
        loading={submitting}
        onConfirm={async () => {
          if (!deactivateTarget) return;
          setSubmitting(true);
          try {
            const res = await fetch(
              `/api/v1/employees/${deactivateTarget.id}`,
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ isActive: false }),
              },
            ).then((r) => r.json());
            if (!res.ok) {
              toast("error", res.error?.message ?? tc("operationFailed"));
              return;
            }
            toast("success", tc("operationSucceeded"));
            setDeactivateTarget(null);
            await loadEmployees(null);
          } finally {
            setSubmitting(false);
          }
        }}
      />

      {/* Bulk Employee Attendance Configuration Modal (§13) */}
      <Modal
        open={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        title={
          isAr
            ? `تعديل إعدادات الحضور جماعياً (${selectedEmpIds.length} موظف)`
            : `Bulk Attendance Configuration (${selectedEmpIds.length} employees)`
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600">
            {isAr
              ? "يتم تعديل الحقول المحددة فقط مع الحفاظ الكامل على السجل التاريخي ودون المساس ببيانات نظام المستشفى الأساسية."
              : "Only explicitly checked fields are updated. Historical configuration versions are preserved and Hospital HR master fields are never modified."}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <FormField label={isAr ? "تاريخ سريان التعديل" : "Effective Start Date"} required>
              <Input
                type="date"
                value={bulkEffectiveFrom}
                onChange={(e) => setBulkEffectiveFrom(e.target.value)}
              />
            </FormField>
            <FormField label={isAr ? "سبب التعديل" : "Reason"}>
              <Input
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                placeholder={isAr ? "مثال: تحديث نظام الدوام لشهر ديسمبر" : "e.g., December schedule update"}
              />
            </FormField>
          </div>

          <div className="space-y-2 border-t border-slate-100 pt-2">
            <label className="flex items-center gap-2 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={bulkApplyWorkMode}
                onChange={(e) => setBulkApplyWorkMode(e.target.checked)}
              />
              <span>{isAr ? "تحديث نمط الدوام" : "Update Work Mode"}</span>
            </label>
            {bulkApplyWorkMode && (
              <Select
                value={bulkWorkMode}
                onChange={(e) => setBulkWorkMode(e.target.value as typeof bulkWorkMode)}
              >
                <option value="FIXED_HOURS">{isAr ? "ساعات عمل ثابتة" : "Fixed Hours"}</option>
                <option value="SCHEDULED_ROSTER">{isAr ? "جدول ورديات" : "Scheduled Shifts"}</option>
                <option value="FLEXIBLE">{isAr ? "دوام مرن" : "Flexible Hours"}</option>
                <option value="OPEN">{isAr ? "مفتوح" : "Open Attendance"}</option>
              </Select>
            )}

            <label className="flex items-center gap-2 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={bulkApplyDaily}
                onChange={(e) => setBulkApplyDaily(e.target.checked)}
              />
              <span>{isAr ? "تحديث الساعات اليومية المطلوبة" : "Update Required Daily Hours"}</span>
            </label>
            {bulkApplyDaily && (
              <Input
                type="number"
                min="0"
                max="24"
                step="0.5"
                value={bulkDailyHours}
                onChange={(e) => setBulkDailyHours(e.target.value)}
              />
            )}

            <label className="flex items-center gap-2 font-medium text-slate-800">
              <input
                type="checkbox"
                checked={bulkApplyMonthly}
                onChange={(e) => setBulkApplyMonthly(e.target.checked)}
              />
              <span>{isAr ? "تحديث الساعات الشهرية المطلوبة" : "Update Required Monthly Hours"}</span>
            </label>
            {bulkApplyMonthly && (
              <Input
                type="number"
                min="0"
                max="400"
                step="1"
                value={bulkMonthlyHours}
                onChange={(e) => setBulkMonthlyHours(e.target.value)}
              />
            )}
          </div>

          {bulkPreview && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-blue-900">
              <div>
                <strong>{isAr ? "معاينة التأثير:" : "Preview Impact:"}</strong>{" "}
                {String(bulkPreview.affectedCount)} {isAr ? "موظف" : "employees"} ·{" "}
                {isAr ? "الحقول:" : "Fields:"} {((bulkPreview.selectedFields as string[]) ?? []).join(", ")}
              </div>
              {((bulkPreview.lockedPeriodWarnings as string[]) ?? []).length > 0 && (
                <div className="text-red-700 mt-1">
                  {isAr ? "تحذير فترات مقفلة:" : "Locked period warning:"}{" "}
                  {((bulkPreview.lockedPeriodWarnings as string[]) ?? []).join(", ")}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button size="sm" variant="secondary" onClick={() => setBulkModalOpen(false)}>
              {tc("cancel")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={bulkBusy}
              onClick={() => void submitBulkConfig(true)}
            >
              {isAr ? "معاينة التغييرات" : "Preview Changes"}
            </Button>
            <Button
              size="sm"
              loading={bulkBusy}
              onClick={() => void submitBulkConfig(false)}
            >
              {isAr ? "حفظ وإعادة الاحتساب" : "Save & Recalculate"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function EmployeesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <EmployeesWorkspace />
    </Suspense>
  );
}
