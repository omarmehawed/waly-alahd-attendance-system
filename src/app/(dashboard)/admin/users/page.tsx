"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  PageHeader,
  DataCard,
  StatusBadge,
  ActionButton,
} from "@/components/ui/enterprise";

export default function AdminUsersPage() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [roleCode, setRoleCode] = useState("HR_MANAGER");
  const [scopeType, setScopeType] = useState<
    "SYSTEM" | "ORGANIZATION" | "BRANCH" | "DEPARTMENT"
  >("SYSTEM");

  const [customRoleCode, setCustomRoleCode] = useState("");
  const [customRoleNameEn, setCustomRoleNameEn] = useState("");
  const [customRoleNameAr, setCustomRoleNameAr] = useState("");
  const [selectedPerms, setSelectedPerms] = useState<string[]>([
    "dashboard:view",
    "attendance:view",
  ]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["admin-users"],
    queryFn: async () => {
      const res = await fetch("/api/v1/admin/users");
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Failed to load users");
      return json.data;
    },
  });

  const mut = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      setErrorMsg(null);
      const res = await fetch("/api/v1/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Operation failed");
      return json.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      setEmail("");
      setName("");
      setPassword("");
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Users, Scoped Roles & Active Sessions"
        subtitle="Admin-controlled accounts (public registration disabled), 12+ roles, scoped RBAC, and instant session revocation (§28–§29)"
      />

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataCard
          title="Create Admin-Controlled User Account"
          subtitle="Argon2id hashed password with scoped role assignment"
        >
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <label>
              Full Name
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full mt-0.5 px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label>
              Email Address
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full mt-0.5 px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label>
              Initial Password (min 10 chars)
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full mt-0.5 px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label>
              Assigned Role
              <select
                value={roleCode}
                onChange={(e) => setRoleCode(e.target.value)}
                className="w-full mt-0.5 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                {(data?.roles ?? []).map((r: { code: string; nameEn: string }) => (
                  <option key={r.code} value={r.code}>
                    {r.code} — {r.nameEn}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Authorization Scope
              <select
                value={scopeType}
                onChange={(e) =>
                  setScopeType(
                    e.target.value as
                      | "SYSTEM"
                      | "ORGANIZATION"
                      | "BRANCH"
                      | "DEPARTMENT",
                  )
                }
                className="w-full mt-0.5 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              >
                <option value="SYSTEM">SYSTEM (Global)</option>
                <option value="ORGANIZATION">ORGANIZATION</option>
                <option value="BRANCH">BRANCH</option>
                <option value="DEPARTMENT">DEPARTMENT</option>
              </select>
            </label>
            <div className="flex items-end">
              <ActionButton
                variant="primary"
                className="w-full"
                disabled={mut.isPending || !email || !name || password.length < 10}
                onClick={() =>
                  mut.mutate({
                    action: "create_user",
                    email,
                    name,
                    password,
                    assignments: [{ roleCode, scopeType }],
                  })
                }
              >
                Create User
              </ActionButton>
            </div>
          </div>
        </DataCard>

        <DataCard
          title="Create or Update Custom Role"
          subtitle="Compose granular module:action permissions"
        >
          <div className="grid grid-cols-3 gap-2 text-xs mb-2">
            <input
              placeholder="ROLE_CODE"
              value={customRoleCode}
              onChange={(e) => setCustomRoleCode(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
            />
            <input
              placeholder="English Name"
              value={customRoleNameEn}
              onChange={(e) => setCustomRoleNameEn(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
            <input
              placeholder="الاسم بالعربية"
              value={customRoleNameAr}
              onChange={(e) => setCustomRoleNameAr(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="max-h-28 overflow-y-auto border border-slate-200 rounded p-2 grid grid-cols-2 gap-1 text-[11px] mb-2">
            {(data?.permissionsCatalog ?? []).map((p: { code: string }) => (
              <label key={p.code} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={selectedPerms.includes(p.code)}
                  onChange={(e) =>
                    setSelectedPerms(
                      e.target.checked
                        ? [...selectedPerms, p.code]
                        : selectedPerms.filter((x) => x !== p.code),
                    )
                  }
                />
                <span className="font-mono truncate">{p.code}</span>
              </label>
            ))}
          </div>
          <ActionButton
            variant="secondary"
            disabled={
              mut.isPending || !customRoleCode || !customRoleNameEn || !customRoleNameAr
            }
            onClick={() =>
              mut.mutate({
                action: "upsert_role",
                code: customRoleCode,
                nameEn: customRoleNameEn,
                nameAr: customRoleNameAr,
                permissionCodes: selectedPerms,
              })
            }
          >
            Save Custom Role
          </ActionButton>
        </DataCard>
      </div>

      <DataCard title="User Directory & Immediate Session Control">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 text-start">User</th>
                <th className="py-2 text-start">Status</th>
                <th className="py-2 text-start">Scoped Roles</th>
                <th className="py-2 text-start">Active Sessions</th>
                <th className="py-2 text-end">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.users ?? []).map(
                (u: {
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
                }) => (
                  <tr key={u.id}>
                    <td className="py-2">
                      <div className="font-semibold text-slate-900">{u.name}</div>
                      <div className="text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-2">
                      <StatusBadge value={u.banned ? "REJECTED" : u.status} />
                    </td>
                    <td className="py-2">
                      <div className="flex flex-wrap gap-1">
                        {u.roleAssignments.map((ra) => (
                          <span
                            key={ra.id}
                            className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px]"
                          >
                            {ra.role.code} ({ra.scopeType})
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2 tabular-nums">{u.activeSessionCount}</td>
                    <td className="py-2 text-end space-x-1.5">
                      <ActionButton
                        variant="secondary"
                        disabled={u.activeSessionCount === 0}
                        onClick={() =>
                          mut.mutate({ action: "revoke_session", userId: u.id })
                        }
                      >
                        Revoke Sessions
                      </ActionButton>
                      {!u.isSuperAdmin && (
                        <ActionButton
                          variant={u.banned ? "secondary" : "danger"}
                          onClick={() =>
                            mut.mutate({
                              action: "update_access",
                              userId: u.id,
                              banned: !u.banned,
                              banReason: "Administrative access toggle",
                            })
                          }
                        >
                          {u.banned ? "Unban" : "Suspend"}
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      </DataCard>

      <DataCard title="System & Custom Roles Matrix">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {(data?.roles ?? []).map(
            (r: {
              id: string;
              code: string;
              nameEn: string;
              nameAr: string;
              isSystem: boolean;
              permissionCodes: string[];
              assignmentsCount: number;
            }) => (
              <div
                key={r.id}
                className="p-3 rounded-lg border border-slate-200 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">
                    {r.code}
                  </span>
                  <StatusBadge value={r.isSystem ? "LOCKED" : "ACTIVE"} />
                </div>
                <div className="text-slate-700">
                  {r.nameEn} • {r.nameAr}
                </div>
                <div className="text-slate-500">
                  {r.permissionCodes.length} permissions • {r.assignmentsCount} users
                </div>
              </div>
            ),
          )}
        </div>
      </DataCard>
    </div>
  );
}
