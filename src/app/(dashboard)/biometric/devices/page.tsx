"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Select,
  Skeleton,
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

interface DevRow {
  id: string;
  code: string;
  name: string;
  serialNumber: string | null;
  manufacturer: string;
  model: string | null;
  ipAddress: string | null;
  port: number | null;
  location: string | null;
  mode: string;
  connectionState: string;
  isActive: boolean;
  acquisitionPaused: boolean;
  status: string;
  currentConfigVersion: number;
  lastHeartbeatAt: string | null;
  lastTransactionAt: string | null;
  branch?: { id: string; code: string; nameEn?: string; nameAr: string } | null;
  effectiveCapabilities?: Array<{
    key: string;
    labelEn: string;
    labelAr: string;
    effectiveStatus: string;
    explanation: string;
  }>;
}

interface DeviceGroupRow {
  id: string;
  code: string;
  name: string;
  branchId: string | null;
  description: string | null;
  members: Array<{ deviceId: string }>;
  _count?: { members: number };
}

interface DeviceUserRow {
  id: string;
  deviceId: string;
  pin: string;
  displayName: string | null;
  privilege: string | null;
  lastSeenAt: string;
  device?: { code: string; name: string } | null;
}

interface DeviceCommandRow {
  id: string;
  deviceId: string;
  sequence: number;
  command: string;
  status: string;
  createdAt: string;
  device?: { code: string; name: string } | null;
}

interface DeviceHealthLogRow {
  id: string;
  deviceId: string;
  fromState: string | null;
  toState: string;
  reason: string | null;
  createdAt: string;
  device?: { code: string; name: string } | null;
}

function BiometricDevicesWorkspace() {
  const t = useTranslations("devices");
  const tc = useTranslations("common");
  const {
    translateStatus,
    translateDeviceMode,
    localizedName,
    formatDateTime,
  } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "allDevices";
  const branchIdFilter = searchParams.get("branchId") ?? "";

  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/biometric/devices?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [orgId, setOrgId] = useState("");
  const [sourceMode, setSourceMode] = useState("DISABLED");
  const [devices, setDevices] = useState<DevRow[]>([]);
  const [branches, setBranches] = useState<
    Array<{ id: string; code: string; nameEn?: string; nameAr: string }>
  >([]);
  const [deviceGroups, setDeviceGroups] = useState<DeviceGroupRow[]>([]);
  const [deviceUsers, setDeviceUsers] = useState<DeviceUserRow[]>([]);
  const [recentCommands, setRecentCommands] = useState<DeviceCommandRow[]>([]);
  const [healthLogs, setHealthLogs] = useState<DeviceHealthLogRow[]>([]);

  const [devModal, setDevModal] = useState<{
    id?: string;
    code: string;
    name: string;
    serialNumber: string;
    branchId: string;
    mode: string;
    ipAddress: string;
    port: string;
    location: string;
  } | null>(null);

  const [groupModal, setGroupModal] = useState<{
    code: string;
    name: string;
    branchId: string;
    description: string;
    deviceIds: string[];
  } | null>(null);

  const [diagDrawer, setDiagDrawer] = useState<DevRow | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<{
    device: DevRow;
    action: "ARCHIVE" | "DEACTIVATE";
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        includeMeta: "true",
        ...(branchIdFilter ? { branchId: branchIdFilter } : {}),
      });
      const [o, b, d] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/branches").then((r) => r.json()),
        fetch(`/api/v1/devices?${qs.toString()}`).then((r) => r.json()),
      ]);
      if (o.ok) setOrgId(o.data.id);
      if (b.ok) setBranches(b.data ?? []);
      if (d.ok) {
        setDevices(d.data.rows ?? []);
        setSourceMode(d.data.activeSourceMode ?? "DISABLED");
        setDeviceGroups(d.data.deviceGroups ?? []);
        setDeviceUsers(d.data.deviceUsers ?? []);
        setRecentCommands(d.data.recentCommands ?? []);
        setHealthLogs(d.data.healthLogs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [branchIdFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function findCapBlockReason(dev: DevRow, capKey: string): string | null {
    const c = dev.effectiveCapabilities?.find((x) => x.key === capKey);
    if (!c) return translateStatus("UNAVAILABLE_IN_MODE");
    if (
      c.effectiveStatus === "UNAVAILABLE_IN_MODE" ||
      c.effectiveStatus === "UNSUPPORTED" ||
      c.effectiveStatus === "REQUIRES_CONFIGURATION"
    ) {
      return `${translateStatus(c.effectiveStatus)} (${c.explanation})`;
    }
    return null;
  }

  async function handleSaveDevice(e: FormEvent) {
    e.preventDefault();
    if (!devModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(devModal.id ? { id: devModal.id } : {}),
          organizationId: orgId,
          branchId: devModal.branchId || null,
          code: devModal.code,
          name: devModal.name,
          serialNumber: devModal.serialNumber || null,
          mode: devModal.mode,
          ipAddress: devModal.ipAddress || null,
          port: devModal.port ? Number(devModal.port) : null,
          location: devModal.location || null,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", t("savedSuccess"));
      setDevModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveGroup(e: FormEvent) {
    e.preventDefault();
    if (!groupModal || !orgId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/devices", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgId,
          branchId: groupModal.branchId || null,
          code: groupModal.code,
          name: groupModal.name,
          description: groupModal.description || null,
          deviceIds: groupModal.deviceIds,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setGroupModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function runDeviceLifecycle(
    id: string,
    action:
      | "ACTIVATE"
      | "DEACTIVATE"
      | "PAUSE_ACQUISITION"
      | "RESUME_ACQUISITION"
      | "ARCHIVE",
  ) {
    setSubmitting(true);
    try {
      const res = await fetch(`/api/v1/devices/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setConfirmTarget(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function queueDeviceCommand(deviceId: string, command: string) {
    const res = await fetch("/api/v1/device-commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, command }),
    }).then((r) => r.json());
    if (!res.ok) {
      toast("error", res.error?.message ?? tc("operationFailed"));
      return;
    }
    toast("success", t("commandQueued", { seq: res.data.sequence }));
    await loadAll();
  }

  const devColumns: DataColumn<DevRow>[] = [
    {
      key: "code",
      header: tc("code"),
      sortable: true,
      sortValue: (d) => d.code,
      render: (d) => (
        <Link
          href={`/biometric/devices/${d.id}`}
          className="font-mono font-bold text-emerald-800 hover:underline"
        >
          {d.code}
        </Link>
      ),
    },
    {
      key: "name",
      header: tc("name"),
      sortable: true,
      sortValue: (d) => d.name,
      render: (d) => (
        <div>
          <div className="font-medium text-slate-900">{d.name}</div>
          <div className="font-mono text-[11px] text-slate-500">
            {d.serialNumber ?? t("logicalOnly")}
          </div>
        </div>
      ),
    },
    {
      key: "branch",
      header: tc("name"),
      render: (d) =>
        d.branch
          ? `${d.branch.code} — ${localizedName(d.branch.nameAr, d.branch.nameEn)}`
          : "—",
    },
    {
      key: "mode",
      header: t("operatingMode"),
      render: (d) => <StatusBadge value={d.mode} />,
    },
    {
      key: "health",
      header: t("connectionHealth"),
      render: (d) => (
        <div className="flex flex-wrap gap-1">
          <StatusBadge value={d.connectionState} />
          {d.acquisitionPaused && <StatusBadge value="PAUSED" />}
        </div>
      ),
    },
    {
      key: "version",
      header: t("configVersion"),
      align: "end",
      render: (d) => (
        <span className="font-mono text-xs">v{d.currentConfigVersion}</span>
      ),
    },
    {
      key: "actions",
      header: tc("actions"),
      align: "end",
      render: (d) => (
        <RowActionsMenu
          items={[
            {
              key: "details",
              label: tc("viewDetails"),
              onClick: () => router.push(`/biometric/devices/${d.id}`),
            },
            {
              key: "edit",
              label: t("editDevice"),
              onClick: () =>
                setDevModal({
                  id: d.id,
                  code: d.code,
                  name: d.name,
                  serialNumber: d.serialNumber ?? "",
                  branchId: d.branch?.id ?? "",
                  mode: d.mode,
                  ipAddress: d.ipAddress ?? "",
                  port: d.port ? String(d.port) : "4370",
                  location: d.location ?? "",
                }),
            },
            {
              key: "diag",
              label: t("detailSections.syncDiagnostics"),
              onClick: () => setDiagDrawer(d),
            },
            {
              key: "tx",
              label: t("detailSections.transactions"),
              onClick: () =>
                router.push(`/biometric/devices/${d.id}?tab=transactions`),
            },
            {
              key: "syncTime",
              label: t("synchronizeTime"),
              disabledReason: findCapBlockReason(d, "SYNC_DEVICE_TIME"),
              onClick: () => void queueDeviceCommand(d.id, "SYNC_TIME"),
            },
            {
              key: "duplicate",
              label: tc("duplicate"),
              onClick: async () => {
                const res = await fetch("/api/v1/devices", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    duplicateFromId: d.id,
                    code: `${d.code}-COPY`,
                    name: `${d.name} (2)`,
                  }),
                }).then((r) => r.json());
                if (res.ok) {
                  toast("success", t("savedSuccess"));
                  await loadAll();
                } else {
                  toast("error", res.error?.message ?? tc("operationFailed"));
                }
              },
            },
            d.acquisitionPaused
              ? {
                  key: "resume",
                  label: t("resumeAcquisition"),
                  onClick: () =>
                    void runDeviceLifecycle(d.id, "RESUME_ACQUISITION"),
                }
              : {
                  key: "pause",
                  label: t("pauseAcquisition"),
                  onClick: () =>
                    void runDeviceLifecycle(d.id, "PAUSE_ACQUISITION"),
                },
            d.isActive
              ? {
                  key: "deactivate",
                  label: tc("deactivate"),
                  onClick: () =>
                    setConfirmTarget({ device: d, action: "DEACTIVATE" }),
                }
              : {
                  key: "activate",
                  label: tc("activate"),
                  onClick: () => void runDeviceLifecycle(d.id, "ACTIVATE"),
                },
            ...(d.status !== "ARCHIVED"
              ? [
                  {
                    key: "archive",
                    label: tc("archive"),
                    danger: true,
                    onClick: () =>
                      setConfirmTarget({ device: d, action: "ARCHIVE" }),
                  },
                ]
              : []),
          ]}
        />
      ),
    },
  ];

  const onlineCount = devices.filter(
    (d) => d.connectionState === "ONLINE",
  ).length;
  const offlineCount = devices.filter(
    (d) => d.connectionState === "OFFLINE",
  ).length;
  const unknownCount = devices.filter(
    (d) =>
      d.connectionState === "UNKNOWN" ||
      d.connectionState === "NEVER_CONNECTED",
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            <StatusBadge value={sourceMode} />
            {activeTab === "deviceGroups" ? (
              <Button
                onClick={() =>
                  setGroupModal({
                    code: "",
                    name: "",
                    branchId: "",
                    description: "",
                    deviceIds: [],
                  })
                }
              >
                {t("addDeviceGroup")}
              </Button>
            ) : (
              <Button
                onClick={() =>
                  setDevModal({
                    code: "",
                    name: "",
                    serialNumber: "",
                    branchId: branchIdFilter,
                    mode: "CHECK_IN_AND_OUT",
                    ipAddress: "",
                    port: "4370",
                    location: "",
                  })
                }
              >
                {t("addDevice")}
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
            key: "allDevices",
            label: t("tabs.allDevices"),
            badge: devices.length,
          },
          {
            key: "deviceGroups",
            label: t("tabs.deviceGroups"),
            badge: deviceGroups.length,
          },
          {
            key: "deviceHealth",
            label: t("tabs.deviceHealth"),
            badge: healthLogs.length,
          },
          {
            key: "deviceUsers",
            label: t("tabs.deviceUsers"),
            badge: deviceUsers.length,
          },
          {
            key: "deviceCommands",
            label: t("tabs.deviceCommands"),
            badge: recentCommands.length,
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "allDevices" ? (
        <DataCard title={t("tabs.allDevices")}>
          <DataTable
            data={devices}
            columns={devColumns}
            rowKey={(d) => d.id}
            searchFn={(d, q) =>
              d.code.toLowerCase().includes(q) ||
              d.name.toLowerCase().includes(q) ||
              (d.serialNumber ?? "").toLowerCase().includes(q)
            }
          />
        </DataCard>
      ) : activeTab === "deviceGroups" ? (
        <DataCard title={t("tabs.deviceGroups")}>
          <DataTable
            data={deviceGroups}
            rowKey={(g) => g.id}
            searchFn={(g, q) =>
              g.code.toLowerCase().includes(q) ||
              g.name.toLowerCase().includes(q)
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
                render: (g) => g.name,
              },
              {
                key: "members",
                header: t("tabs.allDevices"),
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
                            code: g.code,
                            name: g.name,
                            branchId: g.branchId ?? "",
                            description: g.description ?? "",
                            deviceIds: g.members.map((m) => m.deviceId),
                          }),
                      },
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "deviceHealth" ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard
              label={translateStatus("ONLINE")}
              value={onlineCount}
              tone="emerald"
            />
            <StatCard
              label={translateStatus("OFFLINE")}
              value={offlineCount}
              tone={offlineCount > 0 ? "rose" : "slate"}
            />
            <StatCard
              label={translateStatus("UNKNOWN")}
              value={unknownCount}
              tone="amber"
            />
          </div>

          <DataCard title={t("tabs.deviceHealth")}>
            <DataTable
              data={healthLogs}
              rowKey={(h) => h.id}
              searchFn={(h, q) =>
                (h.device?.code ?? "").toLowerCase().includes(q) ||
                (h.reason ?? "").toLowerCase().includes(q)
              }
              columns={[
                {
                  key: "device",
                  header: tc("code"),
                  render: (h) => (
                    <span className="font-mono font-semibold">
                      {h.device ? `${h.device.code} — ${h.device.name}` : "—"}
                    </span>
                  ),
                },
                {
                  key: "state",
                  header: t("connectionHealth"),
                  render: (h) => (
                    <div className="flex items-center gap-2">
                      {h.fromState && <StatusBadge value={h.fromState} />}
                      <span>→</span>
                      <StatusBadge value={h.toState} />
                    </div>
                  ),
                },
                {
                  key: "reason",
                  header: tc("notes"),
                  render: (h) => h.reason ?? "—",
                },
                {
                  key: "time",
                  header: tc("createdAt"),
                  render: (h) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(h.createdAt)}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      ) : activeTab === "deviceUsers" ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            {t("templatePrivacyNotice")}
          </div>
          <DataCard title={t("tabs.deviceUsers")}>
            <DataTable
              data={deviceUsers}
              rowKey={(u) => u.id}
              searchFn={(u, q) =>
                u.pin.toLowerCase().includes(q) ||
                (u.displayName ?? "").toLowerCase().includes(q) ||
                (u.device?.code ?? "").toLowerCase().includes(q)
              }
              columns={[
                {
                  key: "device",
                  header: tc("code"),
                  render: (u) => (
                    <span className="font-mono font-semibold">
                      {u.device ? `${u.device.code} — ${u.device.name}` : "—"}
                    </span>
                  ),
                },
                {
                  key: "pin",
                  header: "PIN",
                  render: (u) => (
                    <span className="font-mono font-bold">{u.pin}</span>
                  ),
                },
                {
                  key: "name",
                  header: tc("name"),
                  render: (u) => u.displayName ?? "—",
                },
                {
                  key: "seen",
                  header: t("lastHeartbeat"),
                  render: (u) => (
                    <span className="font-mono text-xs text-slate-600">
                      {formatDateTime(u.lastSeenAt)}
                    </span>
                  ),
                },
              ]}
            />
          </DataCard>
        </div>
      ) : (
        <DataCard title={t("tabs.deviceCommands")}>
          <DataTable
            data={recentCommands}
            rowKey={(c) => c.id}
            searchFn={(c, q) =>
              c.command.toLowerCase().includes(q) ||
              (c.device?.code ?? "").toLowerCase().includes(q)
            }
            columns={[
              {
                key: "seq",
                header: "#",
                render: (c) => (
                  <span className="font-mono font-semibold">#{c.sequence}</span>
                ),
              },
              {
                key: "device",
                header: tc("code"),
                render: (c) => (
                  <span className="font-mono">
                    {c.device ? `${c.device.code} — ${c.device.name}` : "—"}
                  </span>
                ),
              },
              {
                key: "cmd",
                header: t("tabs.deviceCommands"),
                render: (c) => <StatusBadge value={c.command} />,
              },
              {
                key: "status",
                header: tc("status"),
                render: (c) => <StatusBadge value={c.status} />,
              },
              {
                key: "createdAt",
                header: tc("createdAt"),
                render: (c) => (
                  <span className="font-mono text-xs text-slate-600">
                    {formatDateTime(c.createdAt)}
                  </span>
                ),
              },
            ]}
          />
        </DataCard>
      )}

      {/* Add / Edit Device Modal */}
      <Modal
        open={Boolean(devModal)}
        onClose={() => setDevModal(null)}
        title={devModal?.id ? t("editDevice") : t("addDevice")}
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setDevModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="device-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {devModal && (
          <form
            id="device-form"
            onSubmit={handleSaveDevice}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            <FormField label={tc("code")} required>
              <Input
                required
                value={devModal.code}
                onChange={(e) =>
                  setDevModal({ ...devModal, code: e.target.value })
                }
              />
            </FormField>
            <FormField label={tc("name")} required>
              <Input
                required
                value={devModal.name}
                onChange={(e) =>
                  setDevModal({ ...devModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("serialNumber")}>
              <Input
                value={devModal.serialNumber}
                onChange={(e) =>
                  setDevModal({ ...devModal, serialNumber: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("operatingMode")} required>
              <Select
                value={devModal.mode}
                onChange={(e) =>
                  setDevModal({ ...devModal, mode: e.target.value })
                }
              >
                {DEVICE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {translateDeviceMode(m)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label={tc("name")}>
              <Select
                value={devModal.branchId}
                onChange={(e) =>
                  setDevModal({ ...devModal, branchId: e.target.value })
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
            <FormField label={t("location")}>
              <Input
                value={devModal.location}
                onChange={(e) =>
                  setDevModal({ ...devModal, location: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("ipAddress")}>
              <Input
                value={devModal.ipAddress}
                onChange={(e) =>
                  setDevModal({ ...devModal, ipAddress: e.target.value })
                }
              />
            </FormField>
            <FormField label={t("port")}>
              <Input
                type="number"
                value={devModal.port}
                onChange={(e) =>
                  setDevModal({ ...devModal, port: e.target.value })
                }
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Add / Edit Device Group Modal */}
      <Modal
        open={Boolean(groupModal)}
        onClose={() => setGroupModal(null)}
        title={t("addDeviceGroup")}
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
            <Button type="submit" form="dev-group-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {groupModal && (
          <form
            id="dev-group-form"
            onSubmit={handleSaveGroup}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label={tc("code")} required>
                <Input
                  required
                  value={groupModal.code}
                  onChange={(e) =>
                    setGroupModal({ ...groupModal, code: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("name")} required>
                <Input
                  required
                  value={groupModal.name}
                  onChange={(e) =>
                    setGroupModal({ ...groupModal, name: e.target.value })
                  }
                />
              </FormField>
            </div>
            <FormField label={tc("description")}>
              <Input
                value={groupModal.description}
                onChange={(e) =>
                  setGroupModal({ ...groupModal, description: e.target.value })
                }
              />
            </FormField>
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700">
                {t("tabs.allDevices")}
              </div>
              <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 p-2.5 space-y-1.5">
                {devices.map((d) => {
                  const checked = groupModal.deviceIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setGroupModal({
                            ...groupModal,
                            deviceIds: e.target.checked
                              ? [...groupModal.deviceIds, d.id]
                              : groupModal.deviceIds.filter(
                                  (id) => id !== d.id,
                                ),
                          })
                        }
                        className="rounded border-slate-300 text-emerald-700"
                      />
                      <span className="font-mono font-semibold">{d.code}</span>
                      <span>— {d.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Device Diagnostics Drawer */}
      <Drawer
        open={Boolean(diagDrawer)}
        onClose={() => setDiagDrawer(null)}
        title={t("detailSections.syncDiagnostics")}
        subtitle={diagDrawer ? `${diagDrawer.code} — ${diagDrawer.name}` : ""}
      >
        {diagDrawer && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-slate-500">{t("connectionHealth")}</div>
                <div className="mt-1">
                  <StatusBadge value={diagDrawer.connectionState} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("operatingMode")}</div>
                <div className="mt-1">
                  <StatusBadge value={diagDrawer.mode} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("lastHeartbeat")}</div>
                <div className="mt-1 font-mono">
                  {formatDateTime(diagDrawer.lastHeartbeatAt)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{t("lastTransaction")}</div>
                <div className="mt-1 font-mono">
                  {formatDateTime(diagDrawer.lastTransactionAt)}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {(diagDrawer.effectiveCapabilities ?? []).map((cap) => (
                <div
                  key={cap.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {localizedName(cap.labelAr, cap.labelEn)}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cap.explanation}
                    </div>
                  </div>
                  <StatusBadge value={cap.effectiveStatus} />
                </div>
              ))}
            </div>
          </div>
        )}
      </Drawer>

      {/* Confirm Archive / Deactivate Device */}
      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        title={
          confirmTarget?.action === "ARCHIVE"
            ? t("confirmArchiveTitle")
            : tc("deactivate")
        }
        description={
          confirmTarget?.action === "ARCHIVE"
            ? t("confirmArchiveDesc")
            : confirmTarget
              ? `${confirmTarget.device.code} — ${confirmTarget.device.name}`
              : ""
        }
        confirmLabel={
          confirmTarget?.action === "ARCHIVE" ? tc("archive") : tc("deactivate")
        }
        tone={confirmTarget?.action === "ARCHIVE" ? "danger" : "warning"}
        loading={submitting}
        onConfirm={async () => {
          if (confirmTarget) {
            await runDeviceLifecycle(
              confirmTarget.device.id,
              confirmTarget.action,
            );
          }
        }}
      />
    </div>
  );
}

export default function BiometricDevicesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <BiometricDevicesWorkspace />
    </Suspense>
  );
}
