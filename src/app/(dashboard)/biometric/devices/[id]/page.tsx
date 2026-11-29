"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  Breadcrumb,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Select,
  Skeleton,
  EmptyState,
  AuditTimeline,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  Drawer,
  TechnicalDetails,
} from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

const DEVICE_MODES = [
  "CHECK_IN_ONLY",
  "CHECK_OUT_ONLY",
  "CHECK_IN_AND_OUT",
  "AUTO_DIRECTION",
  "RESPECT_DEVICE_STATUS",
  "FIRST_IN_LAST_OUT",
  "BREAK_START_ONLY",
  "BREAK_END_ONLY",
  "TEMPORARY_EXIT",
  "TEMPORARY_RETURN",
  "DEPARTMENT_ENTRY",
  "DEPARTMENT_EXIT",
  "INTERNAL_MOVEMENT",
  "MONITORING_ONLY",
  "IGNORE_FOR_ATTENDANCE",
  "CUSTOM_MAPPING",
] as const;

interface CapabilityItem {
  key: string;
  labelEn: string;
  labelAr: string;
  effectiveStatus: string;
  explanation: string;
}

function DeviceDetailsWorkspace() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations("devices");
  const te = useTranslations("employees");
  const ts = useTranslations("sources");
  const tc = useTranslations("common");
  const {
    translateStatus,
    translateDeviceMode,
    localizedName,
    formatDateTime,
  } = useEnumTranslator();
  const { toast } = useToast();

  const activeTab = searchParams.get("tab") ?? "overview";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/biometric/devices/${params.id}?${p.toString()}`, {
      scroll: false,
    });
  };

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn?: string; nameAr: string }>
  >([]);

  // Configuration form state
  const [cfgForm, setCfgForm] = useState({
    code: "",
    name: "",
    serialNumber: "",
    branchId: "",
    mode: "CHECK_IN_AND_OUT",
    ipAddress: "",
    port: "4370",
    timezone: "Africa/Cairo",
    location: "",
    changeReason: "",
  });
  const [savingCfg, setSavingCfg] = useState(false);

  // Modals & Drawers
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [txDrawer, setTxDrawer] = useState<Record<string, unknown> | null>(null);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [empSearch, setEmpSearch] = useState("");
  const [empOptions, setEmpOptions] = useState<
    Array<{ id: string; employeeCode: string; fullName: string; fullNameAr: string | null }>
  >([]);
  const [mapForm, setMapForm] = useState({ employeeId: "", pin: "" });
  const [submitting, setSubmitting] = useState(false);

  const loadDetails = useCallback(async () => {
    try {
      const [res, brRes] = await Promise.all([
        fetch(`/api/v1/devices/${params.id}`).then((r) => r.json()),
        fetch("/api/v1/branches").then((r) => r.json()),
      ]);
      if (brRes.ok) setBranches(brRes.data ?? []);
      if (res.ok) {
        setData(res.data);
        const d = res.data.device as Record<string, unknown>;
        setCfgForm({
          code: String(d.code ?? ""),
          name: String(d.name ?? ""),
          serialNumber: String(d.serialNumber ?? ""),
          branchId: String(d.branchId ?? ""),
          mode: String(d.mode ?? "CHECK_IN_AND_OUT"),
          ipAddress: String(d.ipAddress ?? ""),
          port: d.port ? String(d.port) : "4370",
          timezone: String(d.timezone ?? "Africa/Cairo"),
          location: String(d.location ?? ""),
          changeReason: "",
        });
      }
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    if (!mapModalOpen) return;
    const timer = setTimeout(() => {
      fetch(`/api/v1/employees?limit=25&search=${encodeURIComponent(empSearch)}`)
        .then((r) => r.json())
        .then((res) => {
          if (res.ok) setEmpOptions(res.data.rows ?? []);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [empSearch, mapModalOpen]);

  if (loading || !data) {
    return <Skeleton className="h-80 w-full" />;
  }

  const device = data.device as Record<string, unknown>;
  const activeSourceMode = String(data.activeSourceMode);
  const caps = (data.effectiveCapabilities as CapabilityItem[]) ?? [];
  const commands = (data.commands as Array<Record<string, unknown>>) ?? [];
  const configVersions =
    (device.configVersions as Array<Record<string, unknown>>) ?? [];
  const rawEvents = (data.rawEvents as Array<Record<string, unknown>>) ?? [];
  const mappings = (data.mappings as Array<Record<string, unknown>>) ?? [];
  const users = (data.users as Array<Record<string, unknown>>) ?? [];
  const healthLogs = (data.healthLogs as Array<Record<string, unknown>>) ?? [];
  const audits = (data.audits as Array<Record<string, unknown>>) ?? [];
  const assignedRules =
    (data.assignedRules as Array<Record<string, unknown>>) ?? [];
  const syncRuns = (data.syncRuns as Array<Record<string, unknown>>) ?? [];

  const findCapBlockReason = (capKey: string): string | null => {
    const c = caps.find((x) => x.key === capKey);
    if (!c) return translateStatus("UNAVAILABLE_IN_MODE");
    if (
      c.effectiveStatus === "UNAVAILABLE_IN_MODE" ||
      c.effectiveStatus === "UNSUPPORTED" ||
      c.effectiveStatus === "REQUIRES_CONFIGURATION"
    ) {
      return `${translateStatus(c.effectiveStatus)} — ${c.explanation}`;
    }
    return null;
  };

  async function sendCommand(command: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/device-commands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: device.id, command }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", t("commandQueued", { seq: res.data.sequence }));
      setConfirmReboot(false);
      await loadDetails();
    } finally {
      setSubmitting(false);
    }
  }

  async function saveConfiguration(e: FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    try {
      const res = await fetch("/api/v1/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: String(device.id),
          organizationId: String(device.organizationId),
          branchId: cfgForm.branchId || null,
          code: cfgForm.code,
          name: cfgForm.name,
          serialNumber: cfgForm.serialNumber || null,
          mode: cfgForm.mode,
          ipAddress: cfgForm.ipAddress || null,
          port: cfgForm.port ? Number(cfgForm.port) : null,
          timezone: cfgForm.timezone || "Africa/Cairo",
          location: cfgForm.location || null,
          changeReason: cfgForm.changeReason || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", t("savedSuccess"));
      await loadDetails();
    } finally {
      setSavingCfg(false);
    }
  }

  async function saveDevicePinMapping(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: String(device.organizationId),
          employeeId: mapForm.employeeId,
          scopeType: "DEVICE",
          deviceId: String(device.id),
          pin: mapForm.pin,
          recoverQuarantinedEvents: true,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast(
        "success",
        te("mappingSaved", { count: res.data.recoveredCount ?? 0 }),
      );
      setMapModalOpen(false);
      setMapForm({ employeeId: "", pin: "" });
      await loadDetails();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={
          <Breadcrumb
            items={[
              { label: t("title"), href: "/biometric/devices" },
              { label: `${String(device.name)} (${String(device.code)})` },
            ]}
          />
        }
        title={`${String(device.name)} (${String(device.code)})`}
        subtitle={`${t("serialNumber")}: ${String(device.serialNumber ?? t("logicalOnly"))} · ${t("operatingMode")}: ${translateDeviceMode(String(device.mode))}`}
        actions={
          <>
            <StatusBadge value={String(device.connectionState)} />
            <Button
              variant="secondary"
              disabledReason={findCapBlockReason("SYNC_DEVICE_TIME")}
              onClick={() => void sendCommand("SYNC_TIME")}
            >
              {t("synchronizeTime")}
            </Button>
            <Button
              variant="secondary"
              disabledReason={findCapBlockReason("FETCH_NEW_TRANSACTIONS")}
              onClick={() => void sendCommand("FETCH_NEW_RECORDS")}
            >
              {t("fetchNewRecords")}
            </Button>
            <Button
              variant="danger"
              disabledReason={findCapBlockReason("RESTART_DEVICE")}
              onClick={() => setConfirmReboot(true)}
            >
              {t("restartDevice")}
            </Button>
          </>
        }
      />

      {/* §13 Consolidated 8 Authentic Device Sections (Zero Duplicate Placeholders!) */}
      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "overview", label: t("detailSections.overview") },
          {
            key: "configuration",
            label: t("detailSections.configuration"),
            badge: `v${String(device.currentConfigVersion)}`,
          },
          {
            key: "rules",
            label: t("detailSections.rules"),
            badge: assignedRules.length,
          },
          {
            key: "usersMapping",
            label: t("detailSections.usersMapping"),
            badge: mappings.length,
          },
          {
            key: "transactions",
            label: t("detailSections.transactions"),
            badge: rawEvents.length,
          },
          {
            key: "commands",
            label: t("detailSections.commands"),
            badge: commands.length,
          },
          {
            key: "syncDiagnostics",
            label: t("detailSections.syncDiagnostics"),
            badge: healthLogs.length,
          },
          {
            key: "history",
            label: t("detailSections.history"),
            badge: audits.length,
          },
        ]}
      />

      {/* 1. OVERVIEW */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={t("connectionHealth")}
              value={translateStatus(String(device.connectionState))}
              hint={`${t("lastHeartbeat")}: ${formatDateTime(device.lastHeartbeatAt as string | null)}`}
              tone={
                device.connectionState === "ONLINE"
                  ? "emerald"
                  : device.connectionState === "OFFLINE"
                    ? "rose"
                    : "amber"
              }
            />
            <StatCard
              label={t("operatingMode")}
              value={translateDeviceMode(String(device.mode))}
              hint={`${t("configVersion")}: v${String(device.currentConfigVersion)}`}
              tone="sky"
            />
            <StatCard
              label={t("detailSections.transactions")}
              value={rawEvents.length}
              hint={`${t("lastTransaction")}: ${formatDateTime(device.lastTransactionAt as string | null)}`}
            />
            <StatCard
              label={t("detailSections.usersMapping")}
              value={mappings.length}
              hint={`${t("tabs.deviceUsers")}: ${users.length}`}
              tone="emerald"
            />
          </div>

          <DataCard title={t("detailSections.overview")}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
              <div>
                <div className="text-slate-500">{t("manufacturer")}</div>
                <div className="mt-1 font-semibold text-slate-900">
                  {String(device.manufacturer)} {String(device.model ?? "")}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("serialNumber")}</div>
                <div className="mt-1 font-mono font-semibold text-slate-900">
                  {String(device.serialNumber ?? t("logicalOnly"))}
                </div>
              </div>
              <div>
                <div className="text-slate-500">
                  {t("ipAddress")} / {t("port")}
                </div>
                <div className="mt-1 font-mono">
                  {String(device.ipAddress ?? "—")}:{String(device.port ?? "—")}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("timezone")}</div>
                <div className="mt-1 font-mono">
                  {String(device.timezone ?? "Africa/Cairo")}
                </div>
              </div>
            </div>
          </DataCard>
        </div>
      )}

      {/* 2. CONFIGURATION */}
      {activeTab === "configuration" && (
        <div className="space-y-6">
          <DataCard title={t("detailSections.configuration")}>
            <form
              onSubmit={saveConfiguration}
              className="grid grid-cols-1 sm:grid-cols-3 gap-4"
            >
              <FormField label={tc("code")} required>
                <Input
                  required
                  value={cfgForm.code}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, code: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("name")} required>
                <Input
                  required
                  value={cfgForm.name}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, name: e.target.value })
                  }
                />
              </FormField>
              <FormField label={t("serialNumber")}>
                <Input
                  value={cfgForm.serialNumber}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, serialNumber: e.target.value })
                  }
                />
              </FormField>
              <FormField label={t("operatingMode")} required>
                <Select
                  value={cfgForm.mode}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, mode: e.target.value })
                  }
                >
                  {DEVICE_MODES.map((m) => (
                    <option key={m} value={m}>
                      {translateDeviceMode(m)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={te("branch")}>
                <Select
                  value={cfgForm.branchId}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, branchId: e.target.value })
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
              <FormField label={tc("timezone")}>
                <Input
                  value={cfgForm.timezone}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, timezone: e.target.value })
                  }
                />
              </FormField>
              <FormField label={t("ipAddress")}>
                <Input
                  value={cfgForm.ipAddress}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, ipAddress: e.target.value })
                  }
                />
              </FormField>
              <FormField label={t("port")}>
                <Input
                  type="number"
                  value={cfgForm.port}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, port: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("reason")}>
                <Input
                  value={cfgForm.changeReason}
                  onChange={(e) =>
                    setCfgForm({ ...cfgForm, changeReason: e.target.value })
                  }
                  placeholder={tc("reasonPlaceholder")}
                />
              </FormField>
              <div className="sm:col-span-3 flex justify-end">
                <Button type="submit" loading={savingCfg}>
                  {tc("save")}
                </Button>
              </div>
            </form>
          </DataCard>

          <DataCard title={t("configVersion")}>
            <DataTable
              data={configVersions}
              rowKey={(cv) => String(cv.id)}
              columns={[
                {
                  key: "ver",
                  header: tc("version"),
                  render: (cv) => (
                    <span className="font-mono font-bold">
                      v{String(cv.version)}
                    </span>
                  ),
                },
                {
                  key: "mode",
                  header: t("operatingMode"),
                  render: (cv) => <StatusBadge value={String(cv.mode)} />,
                },
                {
                  key: "reason",
                  header: tc("reason"),
                  render: (cv) => String(cv.changeReason ?? "—"),
                },
                {
                  key: "from",
                  header: tc("effectiveFrom"),
                  render: (cv) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(String(cv.validFrom))}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {/* 3. ASSIGNED DEVICE RULES */}
      {activeTab === "rules" && (
        <DataCard
          title={t("detailSections.rules")}
          actions={
            <Link
              href={`/workforce/policies?tab=deviceRules&deviceId=${String(device.id)}`}
              className="inline-flex h-8 items-center rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              {t("detailSections.rules")}
            </Link>
          }
        >
          <DataTable
            data={assignedRules}
            rowKey={(ar) => String(ar.id)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (ar) => {
                  const rule = ar.rule as Record<string, unknown> | undefined;
                  return (
                    <span className="font-mono font-semibold">
                      {String(rule?.code ?? "—")}
                    </span>
                  );
                },
              },
              {
                key: "name",
                header: tc("name"),
                render: (ar) => {
                  const rule = ar.rule as Record<string, unknown> | undefined;
                  return String(rule?.name ?? "—");
                },
              },
              {
                key: "stage",
                header: tc("status"),
                render: (ar) => {
                  const rule = ar.rule as Record<string, unknown> | undefined;
                  return <StatusBadge value={String(rule?.stage ?? "—")} />;
                },
              },
              {
                key: "from",
                header: tc("effectiveFrom"),
                render: (ar) => (
                  <span className="font-mono text-xs text-slate-600">
                    {formatDateTime(String(ar.effectiveFrom))}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* 4. USERS & EMPLOYEE MAPPING */}
      {activeTab === "usersMapping" && (
        <div className="space-y-6">
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            {t("templatePrivacyNotice")}
          </div>

          <DataCard
            title={te("tabs.biometricMapping")}
            actions={
              <Button size="sm" onClick={() => setMapModalOpen(true)}>
                {te("mapPin")}
              </Button>
            }
          >
            <DataTable
              data={mappings}
              rowKey={(m) => String(m.id)}
              columns={[
                {
                  key: "pin",
                  header: te("devicePin"),
                  render: (m) => (
                    <span className="font-mono font-bold">{String(m.pin)}</span>
                  ),
                },
                {
                  key: "employee",
                  header: tc("name"),
                  render: (m) => {
                    const emp = m.employee as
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
                  key: "validFrom",
                  header: tc("effectiveFrom"),
                  render: (m) => (
                    <span className="font-mono text-xs">
                      {formatDateTime(String(m.validFrom))}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (m) => (
                    <StatusBadge
                      value={m.validTo ? "INACTIVE" : "ACTIVE"}
                    />
                  ),
                },
              ]}
            />
          </DataCard>

          <DataCard title={t("tabs.deviceUsers")}>
            <DataTable
              data={users}
              rowKey={(u) => String(u.id)}
              columns={[
                {
                  key: "pin",
                  header: te("devicePin"),
                  render: (u) => (
                    <span className="font-mono font-bold">{String(u.pin)}</span>
                  ),
                },
                {
                  key: "name",
                  header: tc("name"),
                  render: (u) => String(u.displayName ?? "—"),
                },
                {
                  key: "seen",
                  header: t("lastHeartbeat"),
                  render: (u) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(String(u.lastSeenAt))}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {/* 5. TRANSACTIONS */}
      {activeTab === "transactions" && (
        <DataCard title={t("detailSections.transactions")}>
          <DataTable
            data={rawEvents}
            rowKey={(ev) => String(ev.id)}
            searchFn={(ev, q) =>
              String(ev.devicePin ?? "")
                .toLowerCase()
                .includes(q)
            }
            columns={[
              {
                key: "pin",
                header: te("devicePin"),
                render: (ev) => (
                  <span className="font-mono font-bold">
                    {String(ev.devicePin)}
                  </span>
                ),
              },
              {
                key: "ts",
                header: ts("originalTimestamp"),
                render: (ev) => (
                  <span className="font-mono text-xs">
                    {String(ev.originalTimestamp)}
                  </span>
                ),
              },
              {
                key: "source",
                header: te("origin"),
                render: (ev) => <StatusBadge value={String(ev.sourceKind)} />,
              },
              {
                key: "status",
                header: tc("status"),
                render: (ev) => (
                  <StatusBadge value={String(ev.processingStatus)} />
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (ev) => (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setTxDrawer(ev)}
                  >
                    {tc("viewDetails")}
                  </Button>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* 6. COMMANDS */}
      {activeTab === "commands" && (
        <div className="space-y-6">
          <DataCard title={t("detailSections.commands")}>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabledReason={findCapBlockReason("SYNC_DEVICE_TIME")}
                onClick={() => void sendCommand("SYNC_TIME")}
              >
                {t("synchronizeTime")}
              </Button>
              <Button
                variant="secondary"
                disabledReason={findCapBlockReason("FETCH_NEW_TRANSACTIONS")}
                onClick={() => void sendCommand("FETCH_NEW_RECORDS")}
              >
                {t("fetchNewRecords")}
              </Button>
              <Button
                variant="danger"
                disabledReason={findCapBlockReason("RESTART_DEVICE")}
                onClick={() => setConfirmReboot(true)}
              >
                {t("restartDevice")}
              </Button>
            </div>
          </DataCard>

          <DataCard title={t("tabs.deviceCommands")}>
            <DataTable
              data={commands}
              rowKey={(c) => String(c.id)}
              columns={[
                {
                  key: "seq",
                  header: "#",
                  render: (c) => (
                    <span className="font-mono font-bold">
                      #{String(c.sequence)}
                    </span>
                  ),
                },
                {
                  key: "cmd",
                  header: t("tabs.deviceCommands"),
                  render: (c) => <StatusBadge value={String(c.command)} />,
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (c) => <StatusBadge value={String(c.status)} />,
                },
                {
                  key: "createdAt",
                  header: tc("createdAt"),
                  render: (c) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(String(c.createdAt))}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      )}

      {/* 7. SYNC & DIAGNOSTICS */}
      {activeTab === "syncDiagnostics" && (
        <div className="space-y-6">
          <DataCard
            title={`${t("detailSections.syncDiagnostics")} (${translateStatus(activeSourceMode)})`}
          >
            <DataTable
              data={caps}
              rowKey={(c) => c.key}
              columns={[
                {
                  key: "cap",
                  header: tc("name"),
                  render: (c) => (
                    <span className="font-medium text-slate-900">
                      {localizedName(c.labelAr, c.labelEn)}
                    </span>
                  ),
                },
                {
                  key: "status",
                  header: tc("status"),
                  render: (c) => <StatusBadge value={c.effectiveStatus} />,
                },
                {
                  key: "exp",
                  header: tc("description"),
                  render: (c) => (
                    <span className="text-slate-600">{c.explanation}</span>
                  ),
                },
              ]}
            />
          </DataCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title={ts("tabs.syncHistory")}>
              <DataTable
                data={syncRuns}
                rowKey={(sr) => String(sr.id)}
                columns={[
                  {
                    key: "source",
                    header: te("origin"),
                    render: (sr) => (
                      <StatusBadge value={String(sr.sourceKind)} />
                    ),
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (sr) => <StatusBadge value={String(sr.status)} />,
                  },
                  {
                    key: "started",
                    header: tc("createdAt"),
                    render: (sr) => (
                      <span className="font-mono text-xs">
                        {formatDateTime(String(sr.startedAt))}
                      </span>
                    ),
                  },
                ]}
              />
            </DataCard>

            <DataCard title={t("tabs.deviceHealth")}>
              <DataTable
                data={healthLogs}
                rowKey={(h) => String(h.id)}
                columns={[
                  {
                    key: "transition",
                    header: t("connectionHealth"),
                    render: (h) => (
                      <div className="flex items-center gap-1.5">
                        {Boolean(h.fromState) && (
                          <StatusBadge value={String(h.fromState)} />
                        )}
                        <span>→</span>
                        <StatusBadge value={String(h.toState)} />
                      </div>
                    ),
                  },
                  {
                    key: "reason",
                    header: tc("notes"),
                    render: (h) => String(h.reason ?? "—"),
                  },
                  {
                    key: "time",
                    header: tc("createdAt"),
                    render: (h) => (
                      <span className="font-mono text-xs">
                        {formatDateTime(String(h.createdAt))}
                      </span>
                    ),
                  },
                ]}
              />
            </DataCard>
          </div>
        </div>
      )}

      {/* 8. AUDIT & VERSION HISTORY */}
      {activeTab === "history" && (
        <DataCard title={t("detailSections.history")}>
          {audits.length === 0 ? (
            <EmptyState title={tc("noResultsTitle")} />
          ) : (
            <AuditTimeline
              items={audits.map((au) => ({
                id: String(au.id),
                title: String(au.action),
                timestamp: formatDateTime(String(au.createdAt)),
                badge: String(au.entityType),
              }))}
            />
          )}
        </DataCard>
      )}

      {/* Map PIN on Device Modal */}
      <Modal
        open={mapModalOpen}
        onClose={() => setMapModalOpen(false)}
        title={te("mapPin")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setMapModalOpen(false)}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              form="dev-map-pin-form"
              loading={submitting}
            >
              {tc("save")}
            </Button>
          </>
        }
      >
        <form
          id="dev-map-pin-form"
          onSubmit={saveDevicePinMapping}
          className="space-y-4"
        >
          <FormField label={tc("search")}>
            <Input
              value={empSearch}
              onChange={(e) => setEmpSearch(e.target.value)}
              placeholder={tc("searchPlaceholder")}
            />
          </FormField>
          <FormField label={tc("name")} required>
            <Select
              required
              value={mapForm.employeeId}
              onChange={(e) =>
                setMapForm({ ...mapForm, employeeId: e.target.value })
              }
            >
              <option value="">{tc("none")}</option>
              {empOptions.map((eo) => (
                <option key={eo.id} value={eo.id}>
                  {eo.employeeCode} — {localizedName(eo.fullNameAr, eo.fullName)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={te("devicePin")} required>
            <Input
              required
              value={mapForm.pin}
              onChange={(e) =>
                setMapForm({ ...mapForm, pin: e.target.value })
              }
            />
          </FormField>
        </form>
      </Modal>

      {/* Transaction Details Drawer */}
      <Drawer
        open={Boolean(txDrawer)}
        onClose={() => setTxDrawer(null)}
        title={ts("txDetailsTitle")}
      >
        {txDrawer && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-slate-500">{te("devicePin")}</div>
                <div className="mt-1 font-mono font-bold">
                  {String(txDrawer.devicePin)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tc("status")}</div>
                <div className="mt-1">
                  <StatusBadge value={String(txDrawer.processingStatus)} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">{ts("originalTimestamp")}</div>
                <div className="mt-1 font-mono">
                  {String(txDrawer.originalTimestamp)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{ts("occurredUtc")}</div>
                <div className="mt-1 font-mono">
                  {formatDateTime(String(txDrawer.occurredAt))}
                </div>
              </div>
            </div>
            <TechnicalDetails data={txDrawer} />
          </div>
        )}
      </Drawer>

      {/* Confirm Hardware Reboot */}
      <ConfirmDialog
        open={confirmReboot}
        onClose={() => setConfirmReboot(false)}
        title={t("confirmRestartTitle")}
        description={t("confirmRestartDesc")}
        confirmLabel={t("restartDevice")}
        tone="danger"
        loading={submitting}
        onConfirm={async () => {
          await sendCommand("REBOOT");
        }}
      />
    </div>
  );
}

export default function DeviceDetailsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-80 w-full" />}>
      <DeviceDetailsWorkspace />
    </Suspense>
  );
}
