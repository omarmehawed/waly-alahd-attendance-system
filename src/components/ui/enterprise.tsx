"use client";

import Link from "next/link";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, Check, ChevronRight, Loader2 } from "lucide-react";
import { useEnumTranslator } from "@/i18n/enums";

// =============================================================================
// §07, §08, §10, §11 Complete Enterprise Design System
// =============================================================================

export function PageHeader({
  title,
  subtitle,
  breadcrumb,
  breadcrumbs,
  actions,
}: {
  title: string;
  subtitle?: string;
  breadcrumb?: ReactNode;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  actions?: ReactNode;
}) {
  return (
    <div className="pb-4 mb-5 border-b border-slate-200 space-y-2">
      {breadcrumb}
      {breadcrumbs && breadcrumbs.length > 0 && (
        <Breadcrumb items={breadcrumbs} />
      )}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {title}
          </h1>
          {subtitle && (
            <p className="text-sm text-slate-600 mt-1 max-w-3xl leading-relaxed">
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}

export function Breadcrumb({
  items,
}: {
  items: Array<{ label: string; href?: string }>;
}) {
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex items-center gap-1.5 text-xs text-slate-500"
    >
      {items.map((item, idx) => (
        <span key={idx} className="inline-flex items-center gap-1.5">
          {idx > 0 && (
            <ChevronRight className="w-3.5 h-3.5 rtl:rotate-180 opacity-60" />
          )}
          {item.href ? (
            <Link
              href={item.href}
              className="hover:text-emerald-700 font-medium"
            >
              {item.label}
            </Link>
          ) : (
            <span className="text-slate-800 font-semibold">{item.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageToolbar({
  start,
  end,
}: {
  start?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-white border border-slate-200 rounded-xl shadow-2xs">
      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
        {start}
      </div>
      {end && <div className="flex flex-wrap items-center gap-2">{end}</div>}
    </div>
  );
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        {description && (
          <p className="text-sm text-slate-600 mt-0.5">{description}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  subValue,
  icon,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  subValue?: string;
  icon?: ReactNode;
  tone?: "default" | "slate" | "emerald" | "amber" | "rose" | "sky";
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

  const displayHint = hint ?? subValue;

  return (
    <div
      className={`bg-white border border-slate-200 rounded-xl p-4 shadow-2xs ${borderTone}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500">{label}</span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <div className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
        {value}
      </div>
      {displayHint && <div className="text-xs text-slate-500 mt-1">{displayHint}</div>}
    </div>
  );
}

const BADGE_TONES: Record<string, string> = {
  ACTIVE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ENABLED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  READY: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PRESENT: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ONLINE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  COMPLETE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  VERIFIED_COMPLETE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  APPROVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  SUCCEEDED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PROCESSED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  ACCEPTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PUBLISHED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  CLOSED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  SUPPORTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  RESOLVED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  IMMEDIATE: "bg-emerald-50 text-emerald-800 border-emerald-200",
  LOW: "bg-emerald-50 text-emerald-800 border-emerald-200",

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
  QUEUED: "bg-amber-50 text-amber-800 border-amber-200",
  RUNNING: "bg-sky-50 text-sky-800 border-sky-200",
  PENDING_APPROVAL: "bg-amber-50 text-amber-800 border-amber-200",
  REVIEW_REQUIRED: "bg-amber-50 text-amber-800 border-amber-200",
  REQUIRES_CONFIGURATION: "bg-amber-50 text-amber-800 border-amber-200",
  REQUIRES_LOCAL_ACCESS: "bg-amber-50 text-amber-800 border-amber-200",
  RESTART_REQUIRED: "bg-amber-50 text-amber-800 border-amber-200",
  PAUSED: "bg-amber-50 text-amber-800 border-amber-200",
  MEDIUM: "bg-amber-50 text-amber-800 border-amber-200",
  MODERATE: "bg-amber-50 text-amber-800 border-amber-200",
  WARNING: "bg-amber-50 text-amber-800 border-amber-200",

  ABSENT: "bg-rose-50 text-rose-800 border-rose-200",
  INCOMPLETE: "bg-rose-50 text-rose-800 border-rose-200",
  INCOMPLETE_MISSING_IN: "bg-rose-50 text-rose-800 border-rose-200",
  INCOMPLETE_MISSING_OUT: "bg-rose-50 text-rose-800 border-rose-200",
  OFFLINE: "bg-rose-50 text-rose-800 border-rose-200",
  FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  BLOCKED: "bg-rose-50 text-rose-800 border-rose-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  QUARANTINED: "bg-rose-50 text-rose-800 border-rose-200",
  UNRESOLVED_IDENTITY: "bg-rose-50 text-rose-800 border-rose-200",
  UNRESOLVED_DIRECTION: "bg-rose-50 text-rose-800 border-rose-200",
  NOT_RECEIVED: "bg-rose-50 text-rose-800 border-rose-200",
  HIGH: "bg-rose-50 text-rose-800 border-rose-200",
  CRITICAL: "bg-rose-100 text-rose-900 border-rose-300",
  UNSUPPORTED: "bg-rose-50 text-rose-800 border-rose-200",

  LOCKED: "bg-purple-50 text-purple-800 border-purple-200",
  VERIFIED_LOCKED: "bg-purple-50 text-purple-800 border-purple-200",
  EXPORTED: "bg-purple-50 text-purple-800 border-purple-200",
  ON_LEAVE: "bg-sky-50 text-sky-800 border-sky-200",
  LEAVE: "bg-sky-50 text-sky-800 border-sky-200",
  DAY_OFF: "bg-slate-100 text-slate-700 border-slate-300",
  FLEXIBLE_DAY: "bg-teal-50 text-teal-800 border-teal-200",
  SCHEDULED_SHIFT: "bg-emerald-50 text-emerald-800 border-emerald-200",
  SCHEDULED_ROSTER: "bg-emerald-50 text-emerald-800 border-emerald-200",
  FLEXIBLE: "bg-teal-50 text-teal-800 border-teal-200",
  OPEN: "bg-sky-50 text-sky-800 border-sky-200",
  CONNECTED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  RECONCILED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REPLACED_BY_APPROVED_RECALC: "bg-emerald-50 text-emerald-800 border-emerald-200",
  LEGACY_UNVERIFIED: "bg-amber-50 text-amber-800 border-amber-200",
  PAUSED_RESUMABLE: "bg-amber-50 text-amber-800 border-amber-200",
  CODE_COLLISION: "bg-rose-50 text-rose-800 border-rose-200",
  UNREACHABLE: "bg-rose-50 text-rose-800 border-rose-200",
  AUTH_FAILED: "bg-rose-50 text-rose-800 border-rose-200",
  ROLLED_BACK: "bg-slate-200 text-slate-700 border-slate-300",
  LEGACY_MIGRATION: "bg-indigo-50 text-indigo-800 border-indigo-200",
  HOLIDAY: "bg-sky-50 text-sky-800 border-sky-200",
  INFRASTRUCTURE: "bg-sky-50 text-sky-800 border-sky-200",
  STANDBY: "bg-sky-50 text-sky-800 border-sky-200",
};

export function StatusBadge({
  value,
  prefix,
}: {
  value: string;
  prefix?: string;
}) {
  const { translateStatus } = useEnumTranslator();
  const cls =
    BADGE_TONES[value] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${cls}`}
    >
      {prefix && <span className="opacity-75 font-normal">{prefix}:</span>}
      <span>{translateStatus(value)}</span>
    </span>
  );
}

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "outline"
  | "ghost"
  | "destructive"
  | "danger";

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  disabledReason,
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  disabledReason?: string | null;
}) {
  const isDisabled = Boolean(rest.disabled || loading || disabledReason);

  const variantCls =
    variant === "primary"
      ? "bg-emerald-700 hover:bg-emerald-800 text-white border-transparent shadow-2xs"
      : variant === "destructive" || variant === "danger"
        ? "bg-rose-600 hover:bg-rose-700 text-white border-transparent shadow-2xs"
        : variant === "secondary"
          ? "bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-200"
          : variant === "ghost"
            ? "bg-transparent hover:bg-slate-100 text-slate-700 border-transparent"
            : "bg-white hover:bg-slate-50 text-slate-800 border-slate-300";

  const sizeCls =
    size === "sm"
      ? "h-8 px-2.5 text-xs"
      : size === "lg"
        ? "h-11 px-5 text-sm"
        : "h-9 px-3.5 text-sm";

  return (
    <button
      type={rest.type ?? "button"}
      {...rest}
      disabled={isDisabled}
      title={disabledReason ?? rest.title}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold border transition-colors whitespace-nowrap ${sizeCls} ${variantCls} ${
        isDisabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
      } ${className}`}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
      {children}
    </button>
  );
}

export const ActionButton = Button;

export function IconButton({
  label,
  variant = "outline",
  children,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  variant?: ButtonVariant;
}) {
  return (
    <Button
      variant={variant}
      size="sm"
      aria-label={label}
      title={label}
      className={`w-8 px-0 ${className}`}
      {...rest}
    >
      {children}
    </Button>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  noPadding = false,
  children,
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  noPadding?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl shadow-2xs overflow-hidden min-w-0">
      {(title || actions) && (
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50">
          <div className="min-w-0">
            {title && (
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          )}
        </div>
      )}
      <div className={noPadding ? "" : "p-5"}>{children}</div>
    </section>
  );
}

export const DataCard = Card;

export interface TabDef {
  key: string;
  label: string;
  count?: number | string;
  badge?: number | string;
  icon?: ReactNode;
}

export function Tabs({
  tabs,
  items,
  activeKey,
  value,
  onChange,
}: {
  tabs?: TabDef[];
  items?: TabDef[];
  activeKey?: string;
  value?: string;
  onChange: (key: string) => void;
}) {
  const list = items ?? tabs ?? [];
  const current = value ?? activeKey ?? "";

  return (
    <div
      role="tablist"
      className="flex items-center gap-1 overflow-x-auto overscroll-x-contain enterprise-scroll bg-white p-1.5 rounded-xl border border-slate-200 shadow-2xs no-print"
    >
      {list.map((tab) => {
        const active = tab.key === current;
        const badgeVal = tab.badge ?? tab.count;
        return (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.key)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              active
                ? "bg-emerald-700 text-white shadow-2xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {badgeVal !== undefined && (
              <span
                className={`px-1.5 py-0.2 rounded-full text-xs tabular-nums ${
                  active
                    ? "bg-emerald-800 text-emerald-50"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {badgeVal}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// =============================================================================
// Form Primitives
// =============================================================================

export function FormField({
  label,
  required,
  hint,
  error,
  className = "",
  children,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label className="block text-sm font-medium text-slate-700">
        {label}
        {required && <span className="text-rose-600 ms-1">*</span>}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
      {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}
    </div>
  );
}

export function Input({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  const widthCls = /\bw-/.test(className) ? "" : "w-full";
  return (
    <input
      {...props}
      className={`${widthCls} h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 disabled:text-slate-500 ${className}`}
    />
  );
}

export function Textarea({
  className = "",
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full p-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 ${className}`}
    />
  );
}

export function Select({
  className = "",
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  const widthCls = /\bw-/.test(className) ? "" : "w-full";
  return (
    <select
      {...props}
      className={`${widthCls} h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 ${className}`}
    >
      {children}
    </select>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors ${
          checked ? "bg-emerald-600" : "bg-slate-300"
        } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
            checked ? "translate-x-4 rtl:-translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
      {label && <span className="text-sm text-slate-700">{label}</span>}
    </label>
  );
}

export function DateRangePicker({
  dateFrom,
  dateTo,
  onChangeFrom,
  onChangeTo,
}: {
  dateFrom: string;
  dateTo: string;
  onChangeFrom: (v: string) => void;
  onChangeTo: (v: string) => void;
}) {
  const tCommon = useTranslations("common");
  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-1.5">
        <span className="text-xs font-medium text-slate-500">
          {tCommon("dateFrom")}
        </span>
        <Input
          type="date"
          value={dateFrom}
          onChange={(e) => onChangeFrom(e.target.value)}
          className="w-36"
        />
      </div>
      <div className="inline-flex items-center gap-1.5">
        <span className="text-xs font-medium text-slate-500">
          {tCommon("dateTo")}
        </span>
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => onChangeTo(e.target.value)}
          className="w-36"
        />
      </div>
    </div>
  );
}

// =============================================================================
// Feedback, Steppers & Timelines
// =============================================================================

export function Skeleton({ className = "h-6 w-full" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-lg bg-slate-200/75 ${className}`}
      aria-hidden="true"
    />
  );
}

export function ProgressBar({
  value,
  max = 100,
}: {
  value: number;
  max?: number;
}) {
  const pct = Math.min(
    100,
    Math.max(0, Math.round((value / Math.max(1, max)) * 100)),
  );
  return (
    <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
      <div
        className="h-full bg-emerald-600 transition-all"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function Stepper({
  steps,
  currentIndex,
  onStepClick,
}: {
  steps: Array<{ key: string; label: string } | string>;
  currentIndex: number;
  onStepClick?: (index: number) => void;
}) {
  return (
    <ol className="flex items-center gap-2 overflow-x-auto enterprise-scroll py-1">
      {steps.map((raw, idx) => {
        const step =
          typeof raw === "string" ? { key: `step-${idx}`, label: raw } : raw;
        const done = idx < currentIndex;
        const active = idx === currentIndex;
        return (
          <li key={step.key} className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!onStepClick}
              onClick={() => onStepClick?.(idx)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                active
                  ? "bg-emerald-700 text-white border-emerald-700"
                  : done
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                    : "bg-white text-slate-500 border-slate-200"
              } ${onStepClick ? "cursor-pointer" : ""}`}
            >
              {done && <Check className="w-3.5 h-3.5" />}
              <span>{step.label}</span>
            </button>
            {idx < steps.length - 1 && (
              <div className="w-4 h-px bg-slate-300 shrink-0" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-10 px-4 text-center border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
      <div className="text-sm font-bold text-slate-800">{title}</div>
      {description && (
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          {description}
        </p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  const tCommon = useTranslations("common");
  return (
    <div
      role="alert"
      className="py-8 px-4 text-center border border-rose-200 rounded-xl bg-rose-50/50"
    >
      <AlertCircle className="w-6 h-6 text-rose-600 mx-auto mb-2" />
      <div className="text-sm font-bold text-rose-900">
        {title ?? tCommon("errorTitle")}
      </div>
      <p className="text-sm text-rose-700 mt-1 max-w-md mx-auto">{message}</p>
      {onRetry && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="sm" onClick={onRetry}>
            {tCommon("retry")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function AuditTimeline({
  items,
}: {
  items: Array<{
    id: string;
    title: string;
    subtitle?: string;
    timestamp: string;
    badge?: string;
    onInspect?: () => void;
  }>;
}) {
  const tCommon = useTranslations("common");
  if (items.length === 0) {
    return (
      <EmptyState
        title={tCommon("noResultsTitle")}
        description={tCommon("noResultsDescription")}
      />
    );
  }
  return (
    <ol className="relative border-s-2 border-slate-200 ms-3 space-y-4">
      {items.map((item) => (
        <li key={item.id} className="ms-4">
          <span className="absolute -start-[7px] mt-1.5 w-3 h-3 rounded-full bg-emerald-600 ring-4 ring-white" />
          <div className="p-3 bg-slate-50/80 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                <span>{item.title}</span>
                {item.badge && <StatusBadge value={item.badge} />}
              </div>
              {item.subtitle && (
                <p className="text-xs text-slate-600 mt-0.5">{item.subtitle}</p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-mono text-slate-500">
                {item.timestamp}
              </span>
              {item.onInspect && (
                <Button variant="outline" size="sm" onClick={item.onInspect}>
                  {tCommon("viewDetails")}
                </Button>
              )}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ContextualHelpBanner({
  title,
  description,
  actions,
  tone = "emerald",
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  tone?: "emerald" | "sky" | "amber";
}) {
  const toneCls =
    tone === "amber"
      ? "bg-amber-50/80 border-amber-200 text-amber-950"
      : tone === "sky"
        ? "bg-sky-50/80 border-sky-200 text-sky-950"
        : "bg-emerald-50/70 border-emerald-200 text-emerald-950";
  return (
    <div
      className={`rounded-xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 no-print ${toneCls}`}
    >
      <div className="space-y-0.5 min-w-0">
        <div className="text-xs sm:text-sm font-bold">{title}</div>
        <p className="text-xs opacity-90 leading-relaxed max-w-4xl">
          {description}
        </p>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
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
