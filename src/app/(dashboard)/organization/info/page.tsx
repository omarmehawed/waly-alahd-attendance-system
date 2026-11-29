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
  Skeleton,
  EmptyState,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  Drawer,
  RowActionsMenu,
} from "@/components/ui/overlays";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface OrgData {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  legalName: string | null;
  commercialRegNo: string | null;
  taxNo: string | null;
  address: string | null;
  city: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  timezone: string;
  defaultLocale: string;
  defaultWorkStart: string | null;
  defaultWorkEnd: string | null;
  attendancePeriodType: string;
  businessDayBoundary: string;
  workingDays: number[];
  reportHeader: string | null;
  reportFooter: string | null;
  status: string;
  version: number;
}

interface BranchRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  address: string | null;
  timezone: string | null;
  status: string;
  _count?: { departments: number; devices: number };
}

interface DeptRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  kind: string;
  branchId: string | null;
  parentId: string | null;
  hrOwned: boolean;
  status: string;
  branch?: { id: string; code: string; nameEn: string; nameAr: string } | null;
}

interface DeptTreeNode extends DeptRow {
  children: DeptTreeNode[];
}

interface TeamRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  departmentId: string | null;
  status: string;
  department?: { id: string; code: string; nameEn: string; nameAr: string } | null;
}

interface EmpGroupRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  description: string | null;
  status: string;
  _count?: { members: number };
}

interface JobTitleRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  status: string;
}

const WEEK_DAY_INDICES = [6, 0, 1, 2, 3, 4, 5] as const;

function OrganizationWorkspace() {
  const t = useTranslations("organization");
  const tb = useTranslations("branches");
  const td = useTranslations("departments");
  const tc = useTranslations("common");
  const { localizedName, translateStatus } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "info";
  const branchIdFilter = searchParams.get("branchId") ?? "";

  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/organization/info?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [org, setOrg] = useState<OrgData | null>(null);
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [departments, setDepartments] = useState<DeptRow[]>([]);
  const [tree, setTree] = useState<DeptTreeNode[]>([]);
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [groups, setGroups] = useState<EmpGroupRow[]>([]);
  const [jobTitles, setJobTitles] = useState<JobTitleRow[]>([]);
  const [savingOrg, setSavingOrg] = useState(false);

  // Modals & Drawers state
  const [branchModal, setBranchModal] = useState<Partial<BranchRow> | null>(null);
  const [branchDetails, setBranchDetails] = useState<BranchRow | null>(null);
  const [branchConfirm, setBranchConfirm] = useState<{
    branch: BranchRow;
    action: "DEACTIVATE" | "ARCHIVE";
  } | null>(null);

  const [deptModal, setDeptModal] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
    kind: string;
    branchId: string;
    parentId: string;
  } | null>(null);

  const [teamModal, setTeamModal] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
    departmentId: string;
  } | null>(null);

  const [groupModal, setGroupModal] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
    description: string;
  } | null>(null);

  const [jobTitleModal, setJobTitleModal] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
  } | null>(null);

  const [submittingModal, setSubmittingModal] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [orgRes, brRes, depRes] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/branches").then((r) => r.json()),
        fetch("/api/v1/departments?includeCatalog=true").then((r) => r.json()),
      ]);
      if (orgRes.ok) setOrg(orgRes.data);
      if (brRes.ok) setBranches(brRes.data);
      if (depRes.ok) {
        setDepartments(depRes.data.rows ?? []);
        setTree(depRes.data.tree ?? []);
        setTeams(depRes.data.teams ?? []);
        setGroups(depRes.data.employeeGroups ?? []);
        setJobTitles(depRes.data.jobTitles ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleSaveOrg(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    setSavingOrg(true);
    try {
      const res = await fetch("/api/v1/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(org),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
      } else {
        setOrg(res.data);
        toast("success", t("savedSuccess"));
      }
    } finally {
      setSavingOrg(false);
    }
  }

  function toggleWorkDay(day: number) {
    if (!org) return;
    const has = org.workingDays.includes(day);
    setOrg({
      ...org,
      workingDays: has
        ? org.workingDays.filter((d) => d !== day)
        : [...org.workingDays, day].sort(),
    });
  }

  async function submitBranch(e: FormEvent) {
    e.preventDefault();
    if (!branchModal || !org) return;
    setSubmittingModal(true);
    try {
      const res = await fetch("/api/v1/branches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: branchModal.id ?? null,
          organizationId: org.id,
          code: branchModal.code ?? "",
          nameEn: branchModal.nameEn ?? "",
          nameAr: branchModal.nameAr ?? "",
          address: branchModal.address || null,
          timezone: branchModal.timezone || "Africa/Cairo",
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tb("savedSuccess"));
      setBranchModal(null);
      await loadAll();
    } finally {
      setSubmittingModal(false);
    }
  }

  async function changeBranchStatus(
    id: string,
    action: "ACTIVATE" | "DEACTIVATE" | "ARCHIVE",
  ) {
    setSubmittingModal(true);
    try {
      const res = await fetch("/api/v1/branches", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setBranchConfirm(null);
      await loadAll();
    } finally {
      setSubmittingModal(false);
    }
  }

  async function submitDepartment(e: FormEvent) {
    e.preventDefault();
    if (!deptModal || !org) return;
    setSubmittingModal(true);
    try {
      const res = await fetch("/api/v1/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: deptModal.id ?? null,
          organizationId: org.id,
          code: deptModal.code,
          nameAr: deptModal.nameAr,
          nameEn: deptModal.nameEn,
          kind: deptModal.kind,
          branchId: deptModal.branchId || null,
          parentId: deptModal.parentId || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", td("savedSuccess"));
      setDeptModal(null);
      await loadAll();
    } finally {
      setSubmittingModal(false);
    }
  }

  async function submitCatalogEntity(
    e: FormEvent,
    payload: Record<string, unknown>,
    closeFn: () => void,
  ) {
    e.preventDefault();
    if (!org) return;
    setSubmittingModal(true);
    try {
      const res = await fetch("/api/v1/departments", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: org.id, ...payload }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", td("savedSuccess"));
      closeFn();
      await loadAll();
    } finally {
      setSubmittingModal(false);
    }
  }

  function renderTreeNodes(nodes: DeptTreeNode[], depth = 0): React.ReactNode {
    if (nodes.length === 0) return null;
    return (
      <ul
        className={
          depth > 0
            ? "ps-5 border-s border-slate-200 mt-1.5 space-y-1.5"
            : "space-y-2"
        }
      >
        {nodes.map((n) => (
          <li key={n.id} className="text-xs">
            <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
              <span className="font-mono font-semibold text-emerald-800">
                {n.code}
              </span>
              <span className="font-medium text-slate-900">
                {localizedName(n.nameAr, n.nameEn)}
              </span>
              <StatusBadge value={n.kind} />
              <StatusBadge value={n.status} />
            </div>
            {renderTreeNodes(n.children, depth + 1)}
          </li>
        ))}
      </ul>
    );
  }

  const branchColumns: DataColumn<BranchRow>[] = [
    {
      key: "code",
      header: tc("code"),
      sortable: true,
      sortValue: (b) => b.code,
      render: (b) => (
        <span className="font-mono font-semibold text-slate-900">{b.code}</span>
      ),
    },
    {
      key: "name",
      header: tc("name"),
      sortable: true,
      sortValue: (b) => localizedName(b.nameAr, b.nameEn),
      render: (b) => (
        <div>
          <div className="font-medium text-slate-900">
            {localizedName(b.nameAr, b.nameEn)}
          </div>
          {b.address && (
            <div className="text-[11px] text-slate-500">{b.address}</div>
          )}
        </div>
      ),
    },
    {
      key: "timezone",
      header: tc("timezone"),
      render: (b) => (
        <span className="font-mono text-xs text-slate-600">
          {b.timezone ?? "Africa/Cairo"}
        </span>
      ),
    },
    {
      key: "departments",
      header: tb("departmentsCount"),
      align: "end",
      render: (b) => (
        <span className="font-mono">{b._count?.departments ?? 0}</span>
      ),
    },
    {
      key: "devices",
      header: tb("devicesCount"),
      align: "end",
      render: (b) => (
        <span className="font-mono">{b._count?.devices ?? 0}</span>
      ),
    },
    {
      key: "status",
      header: tc("status"),
      render: (b) => <StatusBadge value={b.status} />,
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (b) => (
        <RowActionsMenu
          items={[
            {
              key: "details",
              label: tc("viewDetails"),
              onClick: () => setBranchDetails(b),
            },
            {
              key: "edit",
              label: tc("edit"),
              onClick: () => setBranchModal(b),
            },
            {
              key: "devices",
              label: tb("devicesCount"),
              onClick: () =>
                router.push(`/biometric/devices?branchId=${b.id}`),
            },
            {
              key: "depts",
              label: t("tabs.departments"),
              onClick: () =>
                router.push(`/organization/info?tab=departments&branchId=${b.id}`),
            },
            ...(b.status !== "ACTIVE"
              ? [
                  {
                    key: "activate",
                    label: tc("activate"),
                    onClick: () => void changeBranchStatus(b.id, "ACTIVATE"),
                  },
                ]
              : [
                  {
                    key: "deactivate",
                    label: tc("deactivate"),
                    onClick: () =>
                      setBranchConfirm({ branch: b, action: "DEACTIVATE" }),
                  },
                ]),
            ...(b.status !== "ARCHIVED"
              ? [
                  {
                    key: "archive",
                    label: tc("archive"),
                    danger: true,
                    onClick: () =>
                      setBranchConfirm({ branch: b, action: "ARCHIVE" }),
                  },
                ]
              : []),
          ]}
        />
      ),
    },
  ];

  const deptColumns: DataColumn<DeptRow>[] = [
    {
      key: "code",
      header: tc("code"),
      sortable: true,
      sortValue: (d) => d.code,
      render: (d) => (
        <span className="font-mono font-semibold text-slate-900">{d.code}</span>
      ),
    },
    {
      key: "name",
      header: tc("name"),
      sortable: true,
      sortValue: (d) => localizedName(d.nameAr, d.nameEn),
      render: (d) => (
        <span className="font-medium text-slate-900">
          {localizedName(d.nameAr, d.nameEn)}
        </span>
      ),
    },
    {
      key: "branch",
      header: td("branch"),
      render: (d) =>
        d.branch
          ? `${d.branch.code} — ${localizedName(d.branch.nameAr, d.branch.nameEn)}`
          : "—",
    },
    {
      key: "kind",
      header: td("kind"),
      render: (d) => <StatusBadge value={d.kind} />,
    },
    {
      key: "authority",
      header: td("authority"),
      render: (d) => <StatusBadge value={d.hrOwned ? "HOSPITAL_HR" : "LOCAL"} />,
    },
    {
      key: "status",
      header: tc("status"),
      render: (d) => <StatusBadge value={d.status} />,
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (d) => (
        <RowActionsMenu
          items={[
            {
              key: "edit",
              label: tc("edit"),
              disabledReason: d.hrOwned
                ? translateStatus("HOSPITAL_HR")
                : null,
              onClick: () =>
                setDeptModal({
                  id: d.id,
                  code: d.code,
                  nameAr: d.nameAr,
                  nameEn: d.nameEn,
                  kind: d.kind,
                  branchId: d.branchId ?? "",
                  parentId: d.parentId ?? "",
                }),
            },
          ]}
        />
      ),
    },
  ];

  const filteredDepartments = branchIdFilter
    ? departments.filter((d) => d.branchId === branchIdFilter)
    : departments;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {activeTab === "branches" && (
              <Button
                onClick={() =>
                  setBranchModal({
                    code: "",
                    nameAr: "",
                    nameEn: "",
                    address: "",
                    timezone: "Africa/Cairo",
                  })
                }
              >
                {tb("addBranch")}
              </Button>
            )}
            {activeTab === "departments" && (
              <Button
                onClick={() =>
                  setDeptModal({
                    code: "",
                    nameAr: "",
                    nameEn: "",
                    kind: "DEPARTMENT",
                    branchId: branchIdFilter,
                    parentId: "",
                  })
                }
              >
                {td("addDepartment")}
              </Button>
            )}
            {activeTab === "teamsGroups" && (
              <>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setTeamModal({
                      code: "",
                      nameAr: "",
                      nameEn: "",
                      departmentId: "",
                    })
                  }
                >
                  {td("addTeam")}
                </Button>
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
              </>
            )}
            {activeTab === "jobTitles" && (
              <Button
                onClick={() =>
                  setJobTitleModal({ code: "", nameAr: "", nameEn: "" })
                }
              >
                {td("addJobTitle")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "info", label: t("tabs.info") },
          {
            key: "branches",
            label: t("tabs.branches"),
            badge: branches.length,
          },
          {
            key: "departments",
            label: t("tabs.departments"),
            badge: departments.length,
          },
          {
            key: "teamsGroups",
            label: t("tabs.teamsGroups"),
            badge: teams.length + groups.length,
          },
          {
            key: "jobTitles",
            label: t("tabs.jobTitles"),
            badge: jobTitles.length,
          },
          { key: "structure", label: t("tabs.structure") },
        ]}
      />

      {loading || !org ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "info" ? (
        <form onSubmit={handleSaveOrg} className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard
              title={t("identityCard")}
              actions={<StatusBadge value={org.status} />}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={tc("nameAr")} required>
                  <Input
                    required
                    value={org.nameAr}
                    onChange={(e) => setOrg({ ...org, nameAr: e.target.value })}
                  />
                </FormField>
                <FormField label={tc("nameEn")} required>
                  <Input
                    required
                    value={org.nameEn}
                    onChange={(e) => setOrg({ ...org, nameEn: e.target.value })}
                  />
                </FormField>
                <FormField label={t("legalName")}>
                  <Input
                    value={org.legalName ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, legalName: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={t("commercialRegNo")}>
                  <Input
                    value={org.commercialRegNo ?? ""}
                    onChange={(e) =>
                      setOrg({
                        ...org,
                        commercialRegNo: e.target.value || null,
                      })
                    }
                  />
                </FormField>
                <FormField label={t("taxNo")}>
                  <Input
                    value={org.taxNo ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, taxNo: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={tc("status")}>
                  <Select
                    value={org.status}
                    onChange={(e) => setOrg({ ...org, status: e.target.value })}
                  >
                    <option value="ACTIVE">{translateStatus("ACTIVE")}</option>
                    <option value="INACTIVE">
                      {translateStatus("INACTIVE")}
                    </option>
                  </Select>
                </FormField>
              </div>
            </DataCard>

            <DataCard title={t("contactCard")}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={t("address")} className="sm:col-span-2">
                  <Input
                    value={org.address ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, address: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={t("country")}>
                  <Input
                    value={org.country}
                    onChange={(e) =>
                      setOrg({ ...org, country: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("city")}>
                  <Input
                    value={org.city ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, city: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={t("phone")}>
                  <Input
                    value={org.phone ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, phone: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={t("email")}>
                  <Input
                    type="email"
                    value={org.email ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, email: e.target.value || null })
                    }
                  />
                </FormField>
              </div>
            </DataCard>

            <DataCard title={t("scheduleCard")}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={tc("timezone")}>
                  <Input
                    value={org.timezone}
                    onChange={(e) =>
                      setOrg({ ...org, timezone: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("defaultLocale")}>
                  <Select
                    value={org.defaultLocale}
                    onChange={(e) =>
                      setOrg({ ...org, defaultLocale: e.target.value })
                    }
                  >
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </Select>
                </FormField>
                <FormField label={t("defaultWorkStart")}>
                  <Input
                    type="time"
                    value={org.defaultWorkStart ?? "08:00"}
                    onChange={(e) =>
                      setOrg({ ...org, defaultWorkStart: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("defaultWorkEnd")}>
                  <Input
                    type="time"
                    value={org.defaultWorkEnd ?? "16:00"}
                    onChange={(e) =>
                      setOrg({ ...org, defaultWorkEnd: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("businessDayBoundary")}>
                  <Input
                    type="time"
                    value={org.businessDayBoundary}
                    onChange={(e) =>
                      setOrg({ ...org, businessDayBoundary: e.target.value })
                    }
                  />
                </FormField>
                <FormField label={t("periodType")}>
                  <Select
                    value={org.attendancePeriodType}
                    onChange={(e) =>
                      setOrg({ ...org, attendancePeriodType: e.target.value })
                    }
                  >
                    <option value="MONTHLY">
                      {translateStatus("MONTHLY")}
                    </option>
                    <option value="SEMI_MONTHLY">
                      {translateStatus("SEMI_MONTHLY")}
                    </option>
                    <option value="WEEKLY">{translateStatus("WEEKLY")}</option>
                    <option value="CUSTOM">{translateStatus("CUSTOM")}</option>
                  </Select>
                </FormField>
                <div className="sm:col-span-2 space-y-2 pt-1">
                  <div className="text-xs font-medium text-slate-700">
                    {t("workingDays")}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {WEEK_DAY_INDICES.map((idx) => {
                      const checked = org.workingDays.includes(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => toggleWorkDay(idx)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            checked
                              ? "bg-emerald-700 text-white border-emerald-700"
                              : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
                          }`}
                        >
                          {t(`weekDays.${idx}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </DataCard>

            <DataCard title={t("brandingCard")}>
              <div className="space-y-4">
                <FormField label={t("reportHeader")}>
                  <Input
                    value={org.reportHeader ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, reportHeader: e.target.value || null })
                    }
                  />
                </FormField>
                <FormField label={t("reportFooter")}>
                  <Input
                    value={org.reportFooter ?? ""}
                    onChange={(e) =>
                      setOrg({ ...org, reportFooter: e.target.value || null })
                    }
                  />
                </FormField>
              </div>
            </DataCard>
          </div>

          <div className="flex justify-end">
            <Button type="submit" loading={savingOrg}>
              {tc("save")}
            </Button>
          </div>
        </form>
      ) : activeTab === "branches" ? (
        <DataCard title={t("tabs.branches")}>
          <DataTable
            data={branches}
            columns={branchColumns}
            rowKey={(b) => b.id}
            searchFn={(b, q) =>
              b.code.toLowerCase().includes(q) ||
              b.nameAr.toLowerCase().includes(q) ||
              b.nameEn.toLowerCase().includes(q)
            }
            emptyTitle={tb("emptyTitle")}
            emptyDescription={tb("emptyDesc")}
          />
        </DataCard>
      ) : activeTab === "departments" ? (
        <DataCard title={t("tabs.departments")}>
          <DataTable
            data={filteredDepartments}
            columns={deptColumns}
            rowKey={(d) => d.id}
            searchFn={(d, q) =>
              d.code.toLowerCase().includes(q) ||
              d.nameAr.toLowerCase().includes(q) ||
              d.nameEn.toLowerCase().includes(q)
            }
            emptyTitle={td("emptyTitle")}
            emptyDescription={td("emptyDesc")}
          />
        </DataCard>
      ) : activeTab === "teamsGroups" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <DataCard title={td("teamsTitle")}>
            <DataTable
              data={teams}
              rowKey={(tm) => tm.id}
              searchFn={(tm, q) =>
                tm.code.toLowerCase().includes(q) ||
                tm.nameAr.toLowerCase().includes(q) ||
                tm.nameEn.toLowerCase().includes(q)
              }
              columns={[
                {
                  key: "code",
                  header: tc("code"),
                  render: (tm) => (
                    <span className="font-mono font-semibold">{tm.code}</span>
                  ),
                },
                {
                  key: "name",
                  header: tc("name"),
                  render: (tm) => localizedName(tm.nameAr, tm.nameEn),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (tm) => <StatusBadge value={tm.status} />,
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  align: "end",
                  render: (tm) => (
                    <RowActionsMenu
                      items={[
                        {
                          key: "edit",
                          label: tc("edit"),
                          onClick: () =>
                            setTeamModal({
                              id: tm.id,
                              code: tm.code,
                              nameAr: tm.nameAr,
                              nameEn: tm.nameEn,
                              departmentId: tm.departmentId ?? "",
                            }),
                        },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </DataCard>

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
        </div>
      ) : activeTab === "jobTitles" ? (
        <DataCard title={td("jobTitlesTitle")}>
          <DataTable
            data={jobTitles}
            rowKey={(j) => j.id}
            searchFn={(j, q) =>
              j.code.toLowerCase().includes(q) ||
              j.nameAr.toLowerCase().includes(q) ||
              j.nameEn.toLowerCase().includes(q)
            }
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (j) => (
                  <span className="font-mono font-semibold">{j.code}</span>
                ),
              },
              {
                key: "nameAr",
                header: tc("nameAr"),
                render: (j) => j.nameAr,
              },
              {
                key: "nameEn",
                header: tc("nameEn"),
                render: (j) => j.nameEn,
              },
              {
                key: "status",
                header: tc("status"),
                render: (j) => <StatusBadge value={j.status} />,
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (j) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "edit",
                        label: tc("edit"),
                        onClick: () =>
                          setJobTitleModal({
                            id: j.id,
                            code: j.code,
                            nameAr: j.nameAr,
                            nameEn: j.nameEn,
                          }),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <DataCard title={t("structureTree")}>
            {tree.length === 0 ? (
              <EmptyState title={td("emptyTitle")} />
            ) : (
              renderTreeNodes(tree)
            )}
          </DataCard>

          <DataCard title={t("structureTable")}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 text-start">{t("level")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("code")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("name")}</th>
                    <th className="py-2.5 px-3 text-start">{tc("status")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {branches.map((b) => (
                    <tr key={`br-${b.id}`}>
                      <td className="py-2 px-3">
                        <StatusBadge value="BRANCH" />
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold">
                        {b.code}
                      </td>
                      <td className="py-2 px-3">
                        {localizedName(b.nameAr, b.nameEn)}
                      </td>
                      <td className="py-2 px-3">
                        <StatusBadge value={b.status} />
                      </td>
                    </tr>
                  ))}
                  {departments.map((d) => (
                    <tr key={`dp-${d.id}`}>
                      <td className="py-2 px-3">
                        <StatusBadge value={d.kind} />
                      </td>
                      <td className="py-2 px-3 font-mono">{d.code}</td>
                      <td className="py-2 px-3">
                        {localizedName(d.nameAr, d.nameEn)}
                      </td>
                      <td className="py-2 px-3">
                        <StatusBadge value={d.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </DataCard>
        </div>
      )}

      {/* Add / Edit Branch Modal */}
      <Modal
        open={Boolean(branchModal)}
        onClose={() => setBranchModal(null)}
        title={branchModal?.id ? tb("editBranch") : tb("addBranch")}
        loading={submittingModal}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submittingModal}
              onClick={() => setBranchModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              form="branch-form"
              loading={submittingModal}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        {branchModal && (
          <form
            id="branch-form"
            onSubmit={submitBranch}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={branchModal.code ?? ""}
                onChange={(e) =>
                  setBranchModal({ ...branchModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("timezone")}>
              <Input
                value={branchModal.timezone ?? "Africa/Cairo"}
                onChange={(e) =>
                  setBranchModal({ ...branchModal, timezone: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={branchModal.nameAr ?? ""}
                onChange={(e) =>
                  setBranchModal({ ...branchModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={branchModal.nameEn ?? ""}
                onChange={(e) =>
                  setBranchModal({ ...branchModal, nameEn: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("address")} className="sm:col-span-2">
              <Input
                value={branchModal.address ?? ""}
                onChange={(e) =>
                  setBranchModal({ ...branchModal, address: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Branch Details Drawer */}
      <Drawer
        open={Boolean(branchDetails)}
        onClose={() => setBranchDetails(null)}
        title={tb("branchDetails")}
        subtitle={
          branchDetails
            ? `${branchDetails.code} — ${localizedName(branchDetails.nameAr, branchDetails.nameEn)}`
            : undefined
        }
      >
        {branchDetails && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-slate-500">{tc("code")}</div>
                <div className="font-mono font-bold text-slate-900">
                  {branchDetails.code}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("status")}</div>
                <div className="mt-0.5">
                  <StatusBadge value={branchDetails.status} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("nameAr")}</div>
                <div className="font-medium text-slate-900">
                  {branchDetails.nameAr}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("nameEn")}</div>
                <div className="font-medium text-slate-900">
                  {branchDetails.nameEn}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tb("departmentsCount")}</div>
                <div className="font-mono font-semibold">
                  {branchDetails._count?.departments ?? 0}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tb("devicesCount")}</div>
                <div className="font-mono font-semibold">
                  {branchDetails._count?.devices ?? 0}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">{t("address")}</div>
                <div>{branchDetails.address ?? "—"}</div>
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* Branch Deactivate / Archive ConfirmDialog */}
      <ConfirmDialog
        open={Boolean(branchConfirm)}
        onClose={() => setBranchConfirm(null)}
        title={
          branchConfirm?.action === "ARCHIVE"
            ? tb("confirmArchiveTitle")
            : tb("confirmDeactivateTitle")
        }
        description={
          branchConfirm?.action === "ARCHIVE"
            ? tb("confirmArchiveDesc")
            : tb("confirmDeactivateDesc")
        }
        confirmLabel={
          branchConfirm?.action === "ARCHIVE" ? tc("archive") : tc("deactivate")
        }
        tone={branchConfirm?.action === "ARCHIVE" ? "danger" : "warning"}
        loading={submittingModal}
        onConfirm={async () => {
          if (branchConfirm) {
            await changeBranchStatus(
              branchConfirm.branch.id,
              branchConfirm.action,
            );
          }
        }}
      />

      {/* Add / Edit Department Modal */}
      <Modal
        open={Boolean(deptModal)}
        onClose={() => setDeptModal(null)}
        title={deptModal?.id ? td("editDepartment") : td("addDepartment")}
        loading={submittingModal}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submittingModal}
              onClick={() => setDeptModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="dept-form" loading={submittingModal}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {deptModal && (
          <form
            id="dept-form"
            onSubmit={submitDepartment}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={deptModal.code}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={td("kind")}>
              <Select
                value={deptModal.kind}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, kind: e.target.value })
                }
              >
                <option value="DEPARTMENT">
                  {translateStatus("DEPARTMENT")}
                </option>
                <option value="SUB_DEPARTMENT">
                  {translateStatus("SUB_DEPARTMENT")}
                </option>
                <option value="UNIT">{translateStatus("UNIT")}</option>
              </Select>
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={deptModal.nameAr}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={deptModal.nameEn}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, nameEn: e.target.value })
                }
              />
            </FormField>
            <FormField label={td("branch")}>
              <Select
                value={deptModal.branchId}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, branchId: e.target.value })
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
            <FormField label={td("parentDepartment")}>
              <Select
                value={deptModal.parentId}
                onChange={(e) =>
                  setDeptModal({ ...deptModal, parentId: e.target.value })
                }
              >
                <option value="">{td("rootDepartment")}</option>
                {departments
                  .filter((d) => d.id !== deptModal.id)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} — {localizedName(d.nameAr, d.nameEn)}
                    </option>
                  ))}
              </Select>
            </FormField>
          </form>
        )}
      </Modal>

      {/* Add / Edit Team Modal */}
      <Modal
        open={Boolean(teamModal)}
        onClose={() => setTeamModal(null)}
        title={teamModal?.id ? td("editTeam") : td("addTeam")}
        size="sm"
        loading={submittingModal}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submittingModal}
              onClick={() => setTeamModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="team-form" loading={submittingModal}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {teamModal && (
          <form
            id="team-form"
            onSubmit={(e) =>
              void submitCatalogEntity(
                e,
                {
                  entity: "TEAM",
                  ...(teamModal.id ? { id: teamModal.id } : {}),
                  code: teamModal.code,
                  nameAr: teamModal.nameAr,
                  nameEn: teamModal.nameEn,
                  departmentId: teamModal.departmentId || null,
                },
                () => setTeamModal(null),
              )
            }
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={teamModal.code}
                onChange={(e) =>
                  setTeamModal({ ...teamModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={teamModal.nameAr}
                onChange={(e) =>
                  setTeamModal({ ...teamModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={teamModal.nameEn}
                onChange={(e) =>
                  setTeamModal({ ...teamModal, nameEn: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Add / Edit Employee Group Modal */}
      <Modal
        open={Boolean(groupModal)}
        onClose={() => setGroupModal(null)}
        title={
          groupModal?.id ? td("editEmployeeGroup") : td("addEmployeeGroup")
        }
        size="sm"
        loading={submittingModal}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submittingModal}
              onClick={() => setGroupModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="group-form" loading={submittingModal}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {groupModal && (
          <form
            id="group-form"
            onSubmit={(e) =>
              void submitCatalogEntity(
                e,
                {
                  entity: "EMPLOYEE_GROUP",
                  ...(groupModal.id ? { id: groupModal.id } : {}),
                  code: groupModal.code,
                  nameAr: groupModal.nameAr,
                  nameEn: groupModal.nameEn,
                  description: groupModal.description || null,
                },
                () => setGroupModal(null),
              )
            }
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

      {/* Add / Edit Job Title Modal */}
      <Modal
        open={Boolean(jobTitleModal)}
        onClose={() => setJobTitleModal(null)}
        title={jobTitleModal?.id ? td("editJobTitle") : td("addJobTitle")}
        size="sm"
        loading={submittingModal}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submittingModal}
              onClick={() => setJobTitleModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              form="jobtitle-form"
              loading={submittingModal}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        {jobTitleModal && (
          <form
            id="jobtitle-form"
            onSubmit={(e) =>
              void submitCatalogEntity(
                e,
                {
                  entity: "JOB_TITLE",
                  ...(jobTitleModal.id ? { id: jobTitleModal.id } : {}),
                  code: jobTitleModal.code,
                  nameAr: jobTitleModal.nameAr,
                  nameEn: jobTitleModal.nameEn,
                },
                () => setJobTitleModal(null),
              )
            }
            className="space-y-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={jobTitleModal.code}
                onChange={(e) =>
                  setJobTitleModal({ ...jobTitleModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameAr")} required>
              <Input
                required
                value={jobTitleModal.nameAr}
                onChange={(e) =>
                  setJobTitleModal({ ...jobTitleModal, nameAr: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("nameEn")} required>
              <Input
                required
                value={jobTitleModal.nameEn}
                onChange={(e) =>
                  setJobTitleModal({ ...jobTitleModal, nameEn: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>
    </div>
  );
}

export default function OrganizationInfoPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <OrganizationWorkspace />
    </Suspense>
  );
}
