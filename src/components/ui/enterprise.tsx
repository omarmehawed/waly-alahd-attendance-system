"use client";

import { type ReactNode, type ButtonHTMLAttributes } from "react";

// =============================================================================
// Shared Enterprise UI Components (§27)
//  - Restrained emerald/slate visual system
//  - Multi-dimension status badges (Attendance, Completeness, Processing,
//    Approval, Lock, Connection, Capability)
//  - Capability-aware ActionButton that displays explicit disabled explanation
// =============================================================================

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 mb-5 border-b border-slate-200">
      <div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="text-sm text-slate-600 mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "emerald" | "amber" | "rose" | "sky";
}) {
  const borderTone =
    tone === "emerald"
      ? "border-s-4 border-s-emerald-600"
      : tone === "amber"
        ? "border-s-4 border-s-amber-500"
        : tone === "rose"
          ? "border-s-4 border-s-rose-600"
          : tone === "sky"
            ? "border-s-4 border-s-sky-600"
            : "";

  return (
    <div
      className={`bg-white border border-slate-200 rounded-lg p-4 shadow-2xs ${borderTone}`}
    >
      <div className="text-xs font-medium text-slate-500 uppercase tracking-wider">
        {label}
      </div>
      <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
        {value}
      </div>
      {hint && <div className="text-xs text-slate-500 mt-1">{hint}</div>}
    </div>
  );
}

const BADGE_TONES: Record<string, string> = {
  // Positive / Complete / Active
  ACTIVE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PRESENT: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ONLINE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  COMPLETE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  VERIFIED_COMPLETE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  SUCCEEDED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PROCESSED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CLOSED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  SUPPORTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  RESOLVED: "bg-emerald-50 text-emerald-800 border-emerald-200",

  // Warning / Provisional / Partial
  LATE: "bg-amber-50 text-amber-800 border-amber-200",
  EARLY_DEPARTURE: "bg-amber-50 text-amber-800 border-amber-200",
  LATE_AND_EARLY: "bg-amber-50 text-amber-800 border-amber-200",
  HALF_DAY: "bg-amber-50 text-amber-800 border-amber-200",
  PROVISIONAL: "bg-amber-50 text-amber-800 border-amber-200",
  ESTIMATED: "bg-amber-50 text-amber-800 border-amber-200",
  PARTIAL: "bg-amber-50 text-amber-800 border-amber-200",
  RECEIVED: "bg-sky-50 text-sky-800 border-sky-200",
  PENDING_DATA: "bg-sky-50 text-sky-800 border-sky-200",
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
  PENDING_APPROVAL: "bg-amber-50 text-amber-800 border-amber-200",
  REVIEW_REQUIRED: "bg-amber-50 text-amber-800 border-amber-200",
  REQUIRES_CONFIGURATION: "bg-amber-50 text-amber-800 border-amber-200",
  REQUIRES_LOCAL_ACCESS: "bg-amber-50 text-amber-800 border-amber-200",
  PAUSED: "bg-amber-50 text-amber-800 border-amber-200",
  MEDIUM: "bg-amber-50 text-amber-800 border-amber-200",

  // Critical / Error / Offline / Absent
  ABSENT: "bg-rose-50 text-rose-800 border-rose-200",
  INCOMPLETE: "bg-rose-50 text-rose-800 border-rose-200",
  OFFLINE: "bg-rose-50 text-rose-800 border-rose-200",
  FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  QUARANTINED: "bg-rose-50 text-rose-800 border-rose-200",
  NOT_RECEIVED: "bg-rose-50 text-rose-800 border-rose-200",
  HIGH: "bg-rose-50 text-rose-800 border-rose-200",
  CRITICAL: "bg-rose-100 text-rose-900 border-rose-300",
  UNSUPPORTED: "bg-rose-50 text-rose-800 border-rose-200",

  // Locked / Neutral / Info
  LOCKED: "bg-purple-50 text-purple-800 border-purple-200",
  EXPORTED: "bg-purple-50 text-purple-800 border-purple-200",
  ON_LEAVE: "bg-sky-50 text-sky-800 border-sky-200",
  HOLIDAY: "bg-sky-50 text-sky-800 border-sky-200",
  WEEKEND: "bg-slate-100 text-slate-700 border-slate-200",
  OFF_DAY: "bg-slate-100 text-slate-700 border-slate-200",
  DISABLED: "bg-slate-100 text-slate-700 border-slate-200",
  INACTIVE: "bg-slate-100 text-slate-700 border-slate-200",
  ARCHIVED: "bg-slate-100 text-slate-600 border-slate-200",
  UNKNOWN: "bg-slate-100 text-slate-700 border-slate-200",
  NEVER_CONNECTED: "bg-slate-100 text-slate-700 border-slate-200",
  UNAVAILABLE_IN_MODE: "bg-slate-100 text-slate-600 border-slate-200",
};

export function StatusBadge({
  value,
  prefix,
}: {
  value: string;
  prefix?: string;
}) {
  const cls =
    BADGE_TONES[value] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${cls}`}
    >
      {prefix && <span className="opacity-70 font-normal">{prefix}:</span>}
      <span>{value}</span>
    </span>
  );
}

export function ActionButton({
  variant = "primary",
  disabledReason,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabledReason?: string | null;
}) {
  const isDisabled = Boolean(rest.disabled || disabledReason);
  const style =
    variant === "primary"
      ? "bg-emerald-700 hover:bg-emerald-800 text-white border-transparent"
      : variant === "danger"
        ? "bg-rose-600 hover:bg-rose-700 text-white border-transparent"
        : variant === "ghost"
          ? "bg-transparent hover:bg-slate-100 text-slate-700 border-transparent"
          : "bg-white hover:bg-slate-50 text-slate-800 border-slate-300";

  return (
    <button
      type={rest.type ?? "button"}
      {...rest}
      disabled={isDisabled}
      title={disabledReason ?? rest.title}
      className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${style} ${
        isDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function DataCard({
  title,
  subtitle,
  actions,
  children,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden">
      {(title || actions) && (
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
          <div>
            {title && (
              <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            )}
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-10 px-4 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
      <div className="text-sm font-semibold text-slate-800">{title}</div>
      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
        {description}
      </p>
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function formatSecondsHm(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const abs = Math.abs(Math.round(seconds));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  return `${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
