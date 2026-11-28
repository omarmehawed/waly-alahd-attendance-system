"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type FormEvent } from "react";
import {
  PageHeader,
  DataCard,
  ActionButton,
  StatusBadge,
  EmptyState,
} from "@/components/ui/enterprise";

interface EmpRow {
  id: string;
  employeeCode: string;
  hospitalStaffId: string | null;
  fullName: string;
  fullNameAr: string | null;
  employmentStatus: string;
  isActive: boolean;
  origin: string;
  deviceMappings: Array<{ id: string; scopeKey: string; pin: string }>;
}

function EmployeesDirectoryInner() {
  const sp = useSearchParams();
  const initialFilter =
    sp.get("filter") === "active" || sp.get("filter") === "inactive"
      ? (sp.get("filter") as "active" | "inactive")
      : "all";

  const [orgId, setOrgId] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">(
    initialFilter,
  );
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [rows, setRows] = useState<EmpRow[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newEmp, setNewEmp] = useState({
    employeeCode: "",
    fullName: "",
    fullNameAr: "",
  });
  const [error, setError] = useState<string | null>(null);

  // §11 Debounced search (300ms) — never queries on every keystroke!
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  async function loadEmployees(cursor?: string | null) {
    const qs = new URLSearchParams({
      statusFilter,
      limit: "25",
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(cursor ? { cursor } : {}),
    });
    const res = await fetch(`/api/v1/employees?${qs.toString()}`).then((r) =>
      r.json(),
    );
    if (res.ok) {
      setRows((prev) => (cursor ? [...prev, ...res.data.rows] : res.data.rows));
      setTotal(res.data.total);
      setNextCursor(res.data.nextCursor);
    }
  }

  useEffect(() => {
    fetch("/api/v1/organizations")
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setOrgId(res.data.id);
      });
  }, []);

  useEffect(() => {
    void loadEmployees(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, debouncedSearch]);

  async function handleCreateStandalone(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/employees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: orgId,
        employeeCode: newEmp.employeeCode,
        fullName: newEmp.fullName,
        fullNameAr: newEmp.fullNameAr || null,
      }),
    }).then((r) => r.json());
    if (!res.ok) {
      setError(res.error?.message ?? "Failed to create employee");
      return;
    }
    setNewEmp({ employeeCode: "", fullName: "", fullNameAr: "" });
    setShowCreate(false);
    await loadEmployees(null);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="دليل الموظفين / Employee Directory"
        subtitle={`Synchronized local workforce directory (${total} records)`}
        actions={
          <>
            <Link
              href="/employees/import-export"
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50"
            >
              Import / Export
            </Link>
            <ActionButton onClick={() => setShowCreate((v) => !v)}>
              + إضافة موظف مستقل / Add Standalone Employee
            </ActionButton>
          </>
        }
      />

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {showCreate && (
        <DataCard title="إضافة موظف مستقل / New Standalone Employee">
          <form onSubmit={handleCreateStandalone} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <input
              required
              placeholder="Employee Code (e.g. EMP-2001)"
              value={newEmp.employeeCode}
              onChange={(e) => setNewEmp({ ...newEmp, employeeCode: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              required
              placeholder="الاسم بالعربية"
              value={newEmp.fullNameAr}
              onChange={(e) => setNewEmp({ ...newEmp, fullNameAr: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <input
              required
              placeholder="Full Name (English)"
              value={newEmp.fullName}
              onChange={(e) => setNewEmp({ ...newEmp, fullName: e.target.value })}
              className="px-2.5 py-1.5 border border-slate-300 rounded-md"
            />
            <div className="flex gap-2 justify-end">
              <ActionButton variant="secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </ActionButton>
              <ActionButton type="submit">Create</ActionButton>
            </div>
          </form>
        </DataCard>
      )}

      <DataCard
        title="البحث والتصفية / Filter & Search"
        actions={
          <div className="flex gap-1.5">
            {(["all", "active", "inactive"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer ${
                  statusFilter === f
                    ? "bg-emerald-700 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        }
      >
        <div className="mb-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالكود أو الاسم أو رقم المستشفى... / Search by code, name, or Hospital Staff ID..."
            className="w-full max-w-md px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
        </div>

        {rows.length === 0 ? (
          <EmptyState
            title="لا يوجد موظفون مطابقون / No matching employees"
            description="Synchronize from Hospital HR API or create standalone employees."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 text-start">Code</th>
                  <th className="py-2.5 px-3 text-start">الاسم / Name</th>
                  <th className="py-2.5 px-3 text-start">Hospital ID</th>
                  <th className="py-2.5 px-3 text-start">Origin</th>
                  <th className="py-2.5 px-3 text-start">Active PINs</th>
                  <th className="py-2.5 px-3 text-start">Status</th>
                  <th className="py-2.5 px-3 text-start">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 font-mono font-semibold">{e.employeeCode}</td>
                    <td className="py-2 px-3">
                      <div className="font-medium text-slate-900">{e.fullNameAr ?? e.fullName}</div>
                      {e.fullNameAr && <div className="text-slate-500">{e.fullName}</div>}
                    </td>
                    <td className="py-2 px-3 font-mono">{e.hospitalStaffId ?? "—"}</td>
                    <td className="py-2 px-3">
                      <StatusBadge value={e.origin} />
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {e.deviceMappings.map((m) => m.pin).join(", ") || "Unmapped"}
                    </td>
                    <td className="py-2 px-3">
                      <StatusBadge value={e.isActive ? "ACTIVE" : "INACTIVE"} />
                    </td>
                    <td className="py-2 px-3">
                      <Link
                        href={`/employees/${e.id}`}
                        className="text-emerald-700 font-semibold hover:underline"
                      >
                        ملف الموظف (15 Tabs) →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor && (
          <div className="mt-3 flex justify-center">
            <ActionButton
              variant="secondary"
              onClick={() => void loadEmployees(nextCursor)}
            >
              تحميل المزيد / Load More
            </ActionButton>
          </div>
        )}
      </DataCard>
    </div>
  );
}

export default function EmployeesPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-slate-500">Loading...</div>}>
      <EmployeesDirectoryInner />
    </Suspense>
  );
}
