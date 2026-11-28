"use client";

import { useEffect, useState, type FormEvent } from "react";
import { PageHeader, DataCard, ActionButton, StatusBadge } from "@/components/ui/enterprise";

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
  dateFormat: string;
  timeFormat: string;
  weekStartsOn: number;
  workingDays: number[];
  defaultWorkStart: string | null;
  defaultWorkEnd: string | null;
  attendancePeriodType: string;
  attendancePeriodStartDay: number;
  fiscalYearStartMonth: number;
  businessDayBoundary: string;
  reportHeader: string | null;
  reportFooter: string | null;
  status: string;
  version: number;
}

const WEEK_DAYS = [
  { idx: 6, label: "Sat / السبت" },
  { idx: 0, label: "Sun / الأحد" },
  { idx: 1, label: "Mon / الإثنين" },
  { idx: 2, label: "Tue / الثلاثاء" },
  { idx: 3, label: "Wed / الأربعاء" },
  { idx: 4, label: "Thu / الخميس" },
  { idx: 5, label: "Fri / الجمعة" },
];

export default function OrganizationInfoPage() {
  const [org, setOrg] = useState<OrgData | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/v1/organizations", { signal: ctrl.signal })
      .then((r) => r.json())
      .then((res) => {
        if (res.ok) setOrg(res.data);
        else setError(res.error?.message ?? "Failed to load organization");
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/v1/organizations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(org),
      }).then((r) => r.json());
      if (!res.ok) {
        setError(res.error?.message ?? "Save failed");
      } else {
        setOrg(res.data);
        setMessage("تم حفظ بيانات المؤسسة بنجاح / Organization settings saved");
      }
    } finally {
      setSaving(false);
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

  if (!org) {
    return (
      <div className="p-6 text-sm text-slate-600">
        {error ?? "جاري تحميل بيانات المؤسسة... / Loading organization..."}
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-5">
      <PageHeader
        title="بيانات المؤسسة والإعدادات العامة / Organization Information"
        subtitle={`Code: ${org.code} · Version v${org.version}`}
        actions={
          <>
            <StatusBadge value={org.status} />
            <ActionButton type="submit" disabled={saving}>
              {saving ? "Saving..." : "حفظ التغييرات / Save Changes"}
            </ActionButton>
          </>
        }
      />

      {message && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <DataCard title="الهوية والبيانات الرسمية / Identity & Commercial Info">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الاسم بالعربية / Arabic Name</span>
              <input
                required
                value={org.nameAr}
                onChange={(e) => setOrg({ ...org, nameAr: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">English Name</span>
              <input
                required
                value={org.nameEn}
                onChange={(e) => setOrg({ ...org, nameEn: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الاسم القانوني / Legal Name</span>
              <input
                value={org.legalName ?? ""}
                onChange={(e) => setOrg({ ...org, legalName: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">السجل التجاري / Commercial Reg</span>
              <input
                value={org.commercialRegNo ?? ""}
                onChange={(e) => setOrg({ ...org, commercialRegNo: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الرقم الضريبي / Tax ID</span>
              <input
                value={org.taxNo ?? ""}
                onChange={(e) => setOrg({ ...org, taxNo: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الحالة / Active Status</span>
              <select
                value={org.status}
                onChange={(e) => setOrg({ ...org, status: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </label>
          </div>
        </DataCard>

        <DataCard title="العنوان والتواصل / Address & Contact">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-slate-700">العنوان الرئيسي / Main Address</span>
              <input
                value={org.address ?? ""}
                onChange={(e) => setOrg({ ...org, address: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الدولة / Country</span>
              <input
                value={org.country}
                onChange={(e) => setOrg({ ...org, country: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">المدينة / City</span>
              <input
                value={org.city ?? ""}
                onChange={(e) => setOrg({ ...org, city: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">الهاتف / Phone</span>
              <input
                value={org.phone ?? ""}
                onChange={(e) => setOrg({ ...org, phone: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">البريد / Email</span>
              <input
                type="email"
                value={org.email ?? ""}
                onChange={(e) => setOrg({ ...org, email: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
          </div>
        </DataCard>

        <DataCard title="التوقيت وأسبوع العمل والفترات / Timezone, Working Week & Periods">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">المنطقة الزمنية / Timezone (DST-aware)</span>
              <input
                value={org.timezone}
                onChange={(e) => setOrg({ ...org, timezone: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">اللغة الافتراضية / Default Language</span>
              <select
                value={org.defaultLocale}
                onChange={(e) => setOrg({ ...org, defaultLocale: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="ar">العربية (RTL)</option>
                <option value="en">English (LTR)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">بداية العمل الافتراضية / Default Start</span>
              <input
                value={org.defaultWorkStart ?? "08:00"}
                onChange={(e) => setOrg({ ...org, defaultWorkStart: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">نهاية العمل الافتراضية / Default End</span>
              <input
                value={org.defaultWorkEnd ?? "16:00"}
                onChange={(e) => setOrg({ ...org, defaultWorkEnd: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">حد اليوم التشغيلي / Business Day Boundary</span>
              <input
                value={org.businessDayBoundary}
                onChange={(e) => setOrg({ ...org, businessDayBoundary: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">نوع فترة الحضور / Attendance Period</span>
              <select
                value={org.attendancePeriodType}
                onChange={(e) => setOrg({ ...org, attendancePeriodType: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="MONTHLY">MONTHLY</option>
                <option value="SEMI_MONTHLY">SEMI_MONTHLY</option>
                <option value="WEEKLY">WEEKLY</option>
                <option value="CUSTOM">CUSTOM</option>
              </select>
            </label>

            <div className="sm:col-span-2 space-y-1.5 pt-1">
              <div className="font-medium text-slate-700">أيام العمل الرسمية / Working Days</div>
              <div className="flex flex-wrap gap-2">
                {WEEK_DAYS.map((wd) => {
                  const checked = org.workingDays.includes(wd.idx);
                  return (
                    <button
                      key={wd.idx}
                      type="button"
                      onClick={() => toggleWorkDay(wd.idx)}
                      className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                        checked
                          ? "bg-emerald-700 text-white border-emerald-700"
                          : "bg-white text-slate-700 border-slate-300"
                      }`}
                    >
                      {wd.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </DataCard>

        <DataCard title="هوية وترويسة التقارير / Report Branding, Header & Footer">
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">ترويسة التقارير / Report Header</span>
              <input
                value={org.reportHeader ?? ""}
                onChange={(e) => setOrg({ ...org, reportHeader: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">تذييل التقارير / Report Footer</span>
              <input
                value={org.reportFooter ?? ""}
                onChange={(e) => setOrg({ ...org, reportFooter: e.target.value || null })}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
            </label>
          </div>
        </DataCard>
      </div>
    </form>
  );
}
