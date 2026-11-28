"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
  EmptyState,
} from "@/components/ui/enterprise";

interface BranchRow {
  id: string;
  organizationId: string;
  code: string;
  nameEn: string;
  nameAr: string;
  address: string | null;
  timezone: string | null;
  status: string;
  _count?: { departments: number; devices: number };
}

export default function BranchesPage() {
  const [orgId, setOrgId] = useState<string>("");
  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [editing, setEditing] = useState<Partial<BranchRow> | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<BranchRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    const [orgRes, brRes] = await Promise.all([
      fetch("/api/v1/organizations").then((r) => r.json()),
      fetch("/api/v1/branches").then((r) => r.json()),
    ]);
    if (orgRes.ok) setOrgId(orgRes.data.id);
    if (brRes.ok) setBranches(brRes.data);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function saveBranch(e: FormEvent) {
    e.preventDefault();
    if (!editing || !orgId) return;
    setError(null);
    const res = await fetch("/api/v1/branches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: editing.id ?? null,
        organizationId: orgId,
        code: editing.code ?? "",
        nameEn: editing.nameEn ?? "",
        nameAr: editing.nameAr ?? "",
        address: editing.address ?? null,
        timezone: editing.timezone ?? "Africa/Cairo",
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setError(res.error?.message ?? "Failed to save branch");
      return;
    }
    setEditing(null);
    await loadAll();
  }

  async function changeBranchStatus(
    id: string,
    action: "ACTIVATE" | "DEACTIVATE" | "ARCHIVE",
  ) {
    await fetch("/api/v1/branches", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="إدارة الفروع / Branches Management"
        subtitle="Configure hospital campuses, clinics, branch timezones, devices, departments, and policies"
        actions={
          <ActionButton
            onClick={() =>
              setEditing({
                code: "",
                nameEn: "",
                nameAr: "",
                timezone: "Africa/Cairo",
              })
            }
          >
            + إضافة فرع / Add Branch
          </ActionButton>
        }
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {editing && (
        <DataCard title={editing.id ? "تعديل الفرع / Edit Branch" : "إضافة فرع جديد / New Branch"}>
          <form onSubmit={saveBranch} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input
              required
              placeholder="Code (e.g. CLINICS)"
              value={editing.code ?? ""}
              onChange={(e) => setEditing({ ...editing, code: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              required
              placeholder="الاسم بالعربية / Arabic Name"
              value={editing.nameAr ?? ""}
              onChange={(e) => setEditing({ ...editing, nameAr: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              required
              placeholder="English Name"
              value={editing.nameEn ?? ""}
              onChange={(e) => setEditing({ ...editing, nameEn: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              placeholder="Timezone (Africa/Cairo)"
              value={editing.timezone ?? "Africa/Cairo"}
              onChange={(e) => setEditing({ ...editing, timezone: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              placeholder="Address"
              value={editing.address ?? ""}
              onChange={(e) => setEditing({ ...editing, address: e.target.value })}
              className="sm:col-span-2 px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <div className="sm:col-span-2 flex justify-end gap-2">
              <ActionButton variant="secondary" onClick={() => setEditing(null)}>
                إلغاء / Cancel
              </ActionButton>
              <ActionButton type="submit">حفظ / Save</ActionButton>
            </div>
          </form>
        </DataCard>
      )}

      <DataCard title={`الفروع المسجلة / Registered Branches (${branches.length})`}>
        {branches.length === 0 ? (
          <EmptyState
            title="No branches configured"
            description="Add your main hospital campus and satellite clinics."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-start">Code</th>
                  <th className="py-2.5 px-3 text-start">الاسم / Name</th>
                  <th className="py-2.5 px-3 text-start">Timezone</th>
                  <th className="py-2.5 px-3 text-start">Departments</th>
                  <th className="py-2.5 px-3 text-start">Devices</th>
                  <th className="py-2.5 px-3 text-start">Status</th>
                  <th className="py-2.5 px-3 text-start">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {branches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-semibold">{b.code}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-slate-900">{b.nameAr}</div>
                      <div className="text-slate-500">{b.nameEn}</div>
                    </td>
                    <td className="py-2.5 px-3">{b.timezone ?? "Africa/Cairo"}</td>
                    <td className="py-2.5 px-3">{b._count?.departments ?? 0}</td>
                    <td className="py-2.5 px-3">{b._count?.devices ?? 0}</td>
                    <td className="py-2.5 px-3">
                      <StatusBadge value={b.status} />
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1.5">
                        <ActionButton
                          variant="secondary"
                          onClick={() => setSelectedDetails(b)}
                        >
                          Details
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          onClick={() => setEditing(b)}
                        >
                          Edit
                        </ActionButton>
                        <Link
                          href={`/biometric/devices?branchId=${b.id}`}
                          className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Assign Devices
                        </Link>
                        <Link
                          href={`/organization/departments?branchId=${b.id}`}
                          className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Departments
                        </Link>
                        <Link
                          href={`/workforce/rule-builder?branchId=${b.id}`}
                          className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Rules
                        </Link>
                        <Link
                          href={`/reports?branchId=${b.id}`}
                          className="px-2 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Reports
                        </Link>
                        {b.status !== "ACTIVE" ? (
                          <ActionButton
                            variant="secondary"
                            onClick={() => void changeBranchStatus(b.id, "ACTIVATE")}
                          >
                            Activate
                          </ActionButton>
                        ) : (
                          <ActionButton
                            variant="secondary"
                            onClick={() => void changeBranchStatus(b.id, "DEACTIVATE")}
                          >
                            Deactivate
                          </ActionButton>
                        )}
                        {b.status !== "ARCHIVED" && (
                          <ActionButton
                            variant="ghost"
                            onClick={() => void changeBranchStatus(b.id, "ARCHIVE")}
                          >
                            Archive
                          </ActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      {selectedDetails && (
        <DataCard
          title={`تفاصيل الفرع / Branch Details: ${selectedDetails.nameAr} (${selectedDetails.code})`}
          actions={
            <ActionButton variant="secondary" onClick={() => setSelectedDetails(null)}>
              Close
            </ActionButton>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-slate-500">Branch ID:</span>
              <div className="font-mono text-[11px] break-all">{selectedDetails.id}</div>
            </div>
            <div>
              <span className="text-slate-500">Address:</span>
              <div>{selectedDetails.address ?? "—"}</div>
            </div>
            <div>
              <span className="text-slate-500">Departments:</span>
              <div>{selectedDetails._count?.departments ?? 0}</div>
            </div>
            <div>
              <span className="text-slate-500">Assigned Devices:</span>
              <div>{selectedDetails._count?.devices ?? 0}</div>
            </div>
          </div>
        </DataCard>
      )}
    </div>
  );
}
