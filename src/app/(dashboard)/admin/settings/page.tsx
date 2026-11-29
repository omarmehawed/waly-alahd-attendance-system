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
  Switch,
  Skeleton,
} from "@/components/ui/enterprise";
import {
  Modal,
  ConfirmDialog,
  RowActionsMenu,
} from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface SettingRow {
  key: string;
  value: unknown;
  category: string;
  applyMode: string;
  description: string | null;
  version: number;
  updatedAt: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  status: string;
  banned: boolean;
  isSuperAdmin: boolean;
  activeSessionCount: number;
  roleAssignments: Array<{
    id: string;
    scopeType: string;
    role: { code: string };
  }>;
}

interface RoleRow {
  id: string;
  code: string;
  nameEn: string;
  nameAr: string;
  isSystem: boolean;
  permissionCodes: string[];
  assignmentsCount: number;
}

function SystemSettingsWorkspace() {
  const t = useTranslations("settings");
  const ta = useTranslations("auth");
  const tc = useTranslations("common");
  const { translateStatus, localizedName } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const activeTab = searchParams.get("tab") ?? "general";
  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/admin/settings?${p.toString()}`, { scroll: false });
  };

  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [permissionsCatalog, setPermissionsCatalog] = useState<
    Array<{ code: string; description?: string }>
  >([]);

  // Modals
  const [settingModal, setSettingModal] = useState<{
    row: SettingRow;
    editVal: string;
    boolVal: boolean;
    reason: string;
  } | null>(null);

  const [userModal, setUserModal] = useState<{
    name: string;
    email: string;
    password: string;
    roleCode: string;
    scopeType: "SYSTEM" | "ORGANIZATION" | "BRANCH" | "DEPARTMENT";
  } | null>(null);

  const [roleModal, setRoleModal] = useState<{
    code: string;
    nameAr: string;
    nameEn: string;
    permissionCodes: string[];
  } | null>(null);

  const [userConfirm, setUserConfirm] = useState<{
    user: UserRow;
    action: "REVOKE" | "TOGGLE_BAN";
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [resRes, usrRes] = await Promise.all([
        fetch("/api/v1/admin/resources").then((r) => r.json()),
        fetch("/api/v1/admin/users").then((r) => r.json()),
      ]);
      if (resRes.ok) setSettings(resRes.data.settings ?? []);
      if (usrRes.ok) {
        setUsers(usrRes.data.users ?? []);
        setRoles(usrRes.data.roles ?? []);
        setPermissionsCatalog(usrRes.data.permissionsCatalog ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveSetting(e: FormEvent) {
    e.preventDefault();
    if (!settingModal) return;
    setSubmitting(true);
    try {
      const orig = settingModal.row.value;
      const nextVal =
        typeof orig === "boolean"
          ? settingModal.boolVal
          : typeof orig === "number"
            ? Number(settingModal.editVal)
            : settingModal.editVal;
      const res = await fetch("/api/v1/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_setting",
          key: settingModal.row.key,
          value: nextVal,
          reason: settingModal.reason || "Updated from System Settings",
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setSettingModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitCreateUser(e: FormEvent) {
    e.preventDefault();
    if (!userModal) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_user",
          name: userModal.name,
          email: userModal.email,
          password: userModal.password,
          assignments: [
            {
              roleCode: userModal.roleCode,
              scopeType: userModal.scopeType,
            },
          ],
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setUserModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  async function submitCustomRole(e: FormEvent) {
    e.preventDefault();
    if (!roleModal) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_role",
          code: roleModal.code,
          nameAr: roleModal.nameAr,
          nameEn: roleModal.nameEn,
          permissionCodes: roleModal.permissionCodes,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setRoleModal(null);
      await loadAll();
    } finally {
      setSubmitting(false);
    }
  }

  const filteredSettings = settings.filter((s) => {
    const cat = s.category.toLowerCase();
    if (activeTab === "notifications") return cat.includes("alert") || cat.includes("notif");
    if (activeTab === "security") return cat.includes("sec") || cat.includes("auth");
    if (activeTab === "localization") return cat.includes("loc") || cat.includes("i18n");
    if (activeTab === "appearance") return cat.includes("ui") || cat.includes("theme");
    return true;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {activeTab === "users" && (
              <Button
                onClick={() =>
                  setUserModal({
                    name: "",
                    email: "",
                    password: "",
                    roleCode: roles[0]?.code ?? "HR_MANAGER",
                    scopeType: "SYSTEM",
                  })
                }
              >
                {t("createUser")}
              </Button>
            )}
            {activeTab === "roles" && (
              <Button
                onClick={() =>
                  setRoleModal({
                    code: "",
                    nameAr: "",
                    nameEn: "",
                    permissionCodes: ["dashboard:view", "attendance:view"],
                  })
                }
              >
                {t("createCustomRole")}
              </Button>
            )}
          </>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          { key: "general", label: t("tabs.general") },
          { key: "appearance", label: t("tabs.appearance") },
          { key: "localization", label: t("tabs.localization") },
          { key: "users", label: t("tabs.users"), badge: users.length },
          { key: "roles", label: t("tabs.roles"), badge: roles.length },
          {
            key: "permissions",
            label: t("tabs.permissions"),
            badge: permissionsCatalog.length,
          },
          { key: "notifications", label: t("tabs.notifications") },
          { key: "security", label: t("tabs.security") },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "users" ? (
        <DataCard title={t("tabs.users")}>
          <DataTable
            data={users}
            rowKey={(u) => u.id}
            searchFn={(u, q) =>
              u.name.toLowerCase().includes(q) ||
              u.email.toLowerCase().includes(q)
            }
            columns={[
              {
                key: "name",
                header: tc("name"),
                render: (u) => (
                  <div>
                    <div className="font-semibold text-slate-900">{u.name}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </div>
                ),
              },
              {
                key: "roles",
                header: t("tabs.roles"),
                render: (u) => (
                  <div className="flex flex-wrap gap-1">
                    {u.roleAssignments.map((ra) => (
                      <StatusBadge key={ra.id} value={ra.role.code} />
                    ))}
                  </div>
                ),
              },
              {
                key: "sessions",
                header: t("activeSessions"),
                align: "end",
                render: (u) => (
                  <span className="font-mono font-semibold">
                    {u.activeSessionCount}
                  </span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (u) => (
                  <StatusBadge value={u.banned ? "SUSPENDED" : u.status} />
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (u) => (
                  <RowActionsMenu
                    items={[
                      {
                        key: "revoke",
                        label: t("revokeSessions"),
                        disabledReason:
                          u.activeSessionCount === 0 ? tc("none") : null,
                        onClick: () =>
                          setUserConfirm({ user: u, action: "REVOKE" }),
                      },
                      ...(!u.isSuperAdmin
                        ? [
                            {
                              key: "ban",
                              label: u.banned
                                ? t("unbanUser")
                                : t("suspendUser"),
                              danger: !u.banned,
                              onClick: () =>
                                setUserConfirm({
                                  user: u,
                                  action: "TOGGLE_BAN",
                                }),
                            },
                          ]
                        : []),
                    ]}
                  />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "roles" ? (
        <DataCard title={t("tabs.roles")}>
          <DataTable
            data={roles}
            rowKey={(r) => r.id}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (r) => <StatusBadge value={r.code} />,
              },
              {
                key: "name",
                header: tc("name"),
                render: (r) => localizedName(r.nameAr, r.nameEn),
              },
              {
                key: "perms",
                header: t("tabs.permissions"),
                align: "end",
                render: (r) => (
                  <span className="font-mono">{r.permissionCodes.length}</span>
                ),
              },
              {
                key: "users",
                header: t("tabs.users"),
                align: "end",
                render: (r) => (
                  <span className="font-mono">{r.assignmentsCount}</span>
                ),
              },
              {
                key: "status",
                header: tc("status"),
                render: (r) => (
                  <StatusBadge value={r.isSystem ? "LOCKED" : "ACTIVE"} />
                ),
              },
            ]}
          />
        </DataCard>
      ) : activeTab === "permissions" ? (
        <DataCard title={t("tabs.permissions")}>
          <DataTable
            data={permissionsCatalog}
            rowKey={(p) => p.code}
            searchFn={(p, q) => p.code.toLowerCase().includes(q)}
            columns={[
              {
                key: "code",
                header: tc("code"),
                render: (p) => (
                  <span className="font-mono font-semibold text-emerald-800">
                    {p.code}
                  </span>
                ),
              },
              {
                key: "desc",
                header: tc("description"),
                render: (p) => p.description ?? "—",
              },
            ]}
          />
        </DataCard>
      ) : (
        <DataCard title={t(`tabs.${activeTab as "general"}`)}>
          <DataTable
            data={filteredSettings.length > 0 ? filteredSettings : settings}
            rowKey={(s) => s.key}
            searchFn={(s, q) =>
              s.key.toLowerCase().includes(q) ||
              (s.description ?? "").toLowerCase().includes(q)
            }
            columns={[
              {
                key: "key",
                header: tc("code"),
                render: (s) => (
                  <div>
                    <div className="font-mono font-semibold text-slate-900">
                      {s.key}
                    </div>
                    {s.description && (
                      <div className="text-xs text-slate-500">
                        {s.description}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                key: "val",
                header: tc("status"),
                render: (s) =>
                  typeof s.value === "boolean" ? (
                    <StatusBadge value={s.value ? "ENABLED" : "DISABLED"} />
                  ) : (
                    <span className="font-mono font-semibold text-slate-800">
                      {String(s.value ?? "—")}
                    </span>
                  ),
              },
              {
                key: "apply",
                header: t("applyMode"),
                render: (s) => <StatusBadge value={s.applyMode} />,
              },
              {
                key: "ver",
                header: tc("version"),
                align: "end",
                render: (s) => (
                  <span className="font-mono text-xs">v{s.version}</span>
                ),
              },
              {
                key: "actions",
                header: tc("actions"),
                align: "end",
                render: (s) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setSettingModal({
                        row: s,
                        editVal: String(s.value ?? ""),
                        boolVal: Boolean(s.value),
                        reason: "",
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
      )}

      {/* Typed System Setting Edit Modal */}
      <Modal
        open={Boolean(settingModal)}
        onClose={() => setSettingModal(null)}
        title={settingModal?.row.key ?? tc("edit")}
        size="sm"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setSettingModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="setting-edit-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {settingModal && (
          <form
            id="setting-edit-form"
            onSubmit={saveSetting}
            className="space-y-4"
          >
            {typeof settingModal.row.value === "boolean" ? (
              <Switch
                checked={settingModal.boolVal}
                onChange={(next) =>
                  setSettingModal({ ...settingModal, boolVal: next })
                }
                label={settingModal.row.description ?? settingModal.row.key}
              />
            ) : (
              <FormField label={settingModal.row.key} required>
                <Input
                  type={
                    typeof settingModal.row.value === "number"
                      ? "number"
                      : "text"
                  }
                  required
                  value={settingModal.editVal}
                  onChange={(e) =>
                    setSettingModal({
                      ...settingModal,
                      editVal: e.target.value,
                    })
                  }
                />
              </FormField>
            )}
            <FormField label={tc("reason")}>
              <Input
                value={settingModal.reason}
                onChange={(e) =>
                  setSettingModal({ ...settingModal, reason: e.target.value })
                }
                placeholder={tc("reasonPlaceholder")}
              />
            </FormField>
          </form>
        )}
      </Modal>

      {/* Create User Modal */}
      <Modal
        open={Boolean(userModal)}
        onClose={() => setUserModal(null)}
        title={t("createUser")}
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setUserModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="user-create-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {userModal && (
          <form
            id="user-create-form"
            onSubmit={submitCreateUser}
            className="space-y-4"
          >
            <FormField label={tc("name")} required>
              <Input
                required
                value={userModal.name}
                onChange={(e) =>
                  setUserModal({ ...userModal, name: e.target.value })
                }
              />
            </FormField>
            <FormField label={ta("emailLabel")} required>
              <Input
                type="email"
                required
                value={userModal.email}
                onChange={(e) =>
                  setUserModal({ ...userModal, email: e.target.value })
                }
              />
            </FormField>
            <FormField label={ta("passwordLabel")} required>
              <Input
                type="password"
                minLength={10}
                required
                value={userModal.password}
                onChange={(e) =>
                  setUserModal({ ...userModal, password: e.target.value })
                }
              />
            </FormField>
            <div className="grid grid-cols-2 gap-4">
              <FormField label={t("tabs.roles")} required>
                <Select
                  value={userModal.roleCode}
                  onChange={(e) =>
                    setUserModal({ ...userModal, roleCode: e.target.value })
                  }
                >
                  {roles.map((r) => (
                    <option key={r.code} value={r.code}>
                      {localizedName(r.nameAr, r.nameEn)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label={tc("status")} required>
                <Select
                  value={userModal.scopeType}
                  onChange={(e) =>
                    setUserModal({
                      ...userModal,
                      scopeType: e.target.value as "SYSTEM",
                    })
                  }
                >
                  {["SYSTEM", "ORGANIZATION", "BRANCH", "DEPARTMENT"].map(
                    (sc) => (
                      <option key={sc} value={sc}>
                        {translateStatus(sc)}
                      </option>
                    ),
                  )}
                </Select>
              </FormField>
            </div>
          </form>
        )}
      </Modal>

      {/* Create Custom Role Modal */}
      <Modal
        open={Boolean(roleModal)}
        onClose={() => setRoleModal(null)}
        title={t("createCustomRole")}
        size="lg"
        loading={submitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => setRoleModal(null)}
            >
              {tc("cancel")}
            </Button>
            <Button type="submit" form="role-create-form" loading={submitting}>
              {tc("save")}
            </Button>
          </>
        }
      >
        {roleModal && (
          <form
            id="role-create-form"
            onSubmit={submitCustomRole}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField label={tc("code")} required>
                <Input
                  required
                  value={roleModal.code}
                  onChange={(e) =>
                    setRoleModal({ ...roleModal, code: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("nameAr")} required>
                <Input
                  required
                  value={roleModal.nameAr}
                  onChange={(e) =>
                    setRoleModal({ ...roleModal, nameAr: e.target.value })
                  }
                />
              </FormField>
              <FormField label={tc("nameEn")} required>
                <Input
                  required
                  value={roleModal.nameEn}
                  onChange={(e) =>
                    setRoleModal({ ...roleModal, nameEn: e.target.value })
                  }
                />
              </FormField>
            </div>
            <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 p-3 grid grid-cols-2 gap-2 text-xs">
              {permissionsCatalog.map((p) => {
                const checked = roleModal.permissionCodes.includes(p.code);
                return (
                  <label
                    key={p.code}
                    className="flex items-center gap-2 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setRoleModal({
                          ...roleModal,
                          permissionCodes: e.target.checked
                            ? [...roleModal.permissionCodes, p.code]
                            : roleModal.permissionCodes.filter(
                                (c) => c !== p.code,
                              ),
                        })
                      }
                      className="rounded border-slate-300 text-emerald-700"
                    />
                    <span className="font-mono">{p.code}</span>
                  </label>
                );
              })}
            </div>
          </form>
        )}
      </Modal>

      {/* Confirm Revoke Sessions / Suspend User */}
      <ConfirmDialog
        open={Boolean(userConfirm)}
        onClose={() => setUserConfirm(null)}
        title={
          userConfirm?.action === "REVOKE"
            ? t("revokeSessions")
            : userConfirm?.user.banned
              ? t("unbanUser")
              : t("suspendUser")
        }
        description={userConfirm?.user.email ?? ""}
        confirmLabel={tc("confirm")}
        tone={
          userConfirm?.action === "TOGGLE_BAN" && !userConfirm.user.banned
            ? "danger"
            : "warning"
        }
        loading={submitting}
        onConfirm={async () => {
          if (!userConfirm) return;
          setSubmitting(true);
          try {
            const payload =
              userConfirm.action === "REVOKE"
                ? { action: "revoke_session", userId: userConfirm.user.id }
                : {
                    action: "update_access",
                    userId: userConfirm.user.id,
                    banned: !userConfirm.user.banned,
                    banReason: "Admin toggle",
                  };
            const res = await fetch("/api/v1/admin/users", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }).then((r) => r.json());
            if (res.ok) {
              toast("success", tc("operationSucceeded"));
              setUserConfirm(null);
              await loadAll();
            }
          } finally {
            setSubmitting(false);
          }
        }}
      />
    </div>
  );
}

export default function SystemSettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-72 w-full" />}>
      <SystemSettingsWorkspace />
    </Suspense>
  );
}
