"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, ChevronDown, MoreHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/enterprise";

// =============================================================================
// §09 & §10 Accessible Enterprise Overlays: Modal, ConfirmDialog, Drawer & Menu
// =============================================================================

let activeOverlayLocks = 0;

function useBodyOverlayLock(open: boolean) {
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    activeOverlayLocks += 1;
    document.documentElement.dataset.overlayOpen = "true";
    return () => {
      activeOverlayLocks = Math.max(0, activeOverlayLocks - 1);
      if (activeOverlayLocks === 0) {
        delete document.documentElement.dataset.overlayOpen;
      }
    };
  }, [open]);
}

function useFocusTrapAndEscape(
  open: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onRequestClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;

    const focusTimer = setTimeout(() => {
      if (!container) return;
      const firstInput = container.querySelector<HTMLElement>(
        'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button[type="submit"]:not([disabled]), button:not([disabled])',
      );
      firstInput?.focus();
    }, 10);

    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        onRequestClose();
        return;
      }
      if (ev.key === "Tab" && container) {
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [open, containerRef, onRequestClose]);
}

const MODAL_SIZES: Record<"sm" | "md" | "lg" | "xl" | "2xl", string> = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-3xl",
  "2xl": "max-w-5xl",
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  description,
  size = "md",
  isDirty = false,
  loading = false,
  error,
  onSubmit,
  submitLabel,
  cancelLabel,
  submitVariant = "primary",
  footer,
  hideFooter = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  description?: string;
  size?: "sm" | "md" | "lg" | "xl" | "2xl";
  isDirty?: boolean;
  loading?: boolean;
  error?: string | null;
  onSubmit?: (e: FormEvent) => void;
  submitLabel?: string;
  cancelLabel?: string;
  submitVariant?: "primary" | "destructive";
  footer?: ReactNode;
  hideFooter?: boolean;
  children: ReactNode;
}) {
  const tCommon = useTranslations("common");
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useBodyOverlayLock(open);

  const safeClose = () => {
    if (loading) return;
    if (isDirty && typeof window !== "undefined") {
      if (!window.confirm(tCommon("unsavedChangesConfirm"))) return;
    }
    onClose();
  };

  useFocusTrapAndEscape(open, panelRef, safeClose);

  if (!open) return null;

  const desc = description ?? subtitle;

  const content = (
    <>
      <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-bold text-slate-900">
            {title}
          </h2>
          {desc && <p className="text-sm text-slate-600 mt-0.5">{desc}</p>}
        </div>
        <button
          type="button"
          onClick={safeClose}
          disabled={loading}
          aria-label={tCommon("close")}
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5 overflow-y-auto overscroll-contain enterprise-scroll flex-1 min-h-0 space-y-4">
        {error && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800"
          >
            {error}
          </div>
        )}
        {children}
      </div>

      {!hideFooter && (
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/80 flex items-center justify-end gap-2.5 shrink-0">
          {footer ? (
            footer
          ) : (
            <>
              <Button variant="outline" onClick={safeClose} disabled={loading}>
                {cancelLabel ?? tCommon("cancel")}
              </Button>
              {onSubmit && (
                <Button type="submit" variant={submitVariant} loading={loading}>
                  {submitLabel ?? tCommon("save")}
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </>
  );

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-6 bg-slate-950/50 backdrop-blur-[1px] overscroll-contain"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) safeClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-full ${MODAL_SIZES[size]} max-h-[calc(100dvh-2rem)] sm:max-h-[calc(100dvh-4rem)] bg-white border border-slate-200 rounded-xl shadow-xl flex flex-col overflow-hidden`}
      >
        {onSubmit ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!loading) onSubmit(e);
            }}
            className="flex flex-col flex-1 min-h-0 overflow-hidden"
          >
            {content}
          </form>
        ) : (
          content
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  variant,
  tone,
  loading = false,
  error,
  requireReason = false,
  reasonValue,
  onReasonChange,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  variant?: "primary" | "destructive";
  tone?: "primary" | "warning" | "danger";
  loading?: boolean;
  error?: string | null;
  requireReason?: boolean;
  reasonValue?: string;
  onReasonChange?: (val: string) => void;
}) {
  const tCommon = useTranslations("common");
  const [internalReason, setInternalReason] = useState("");

  useEffect(() => {
    if (!open) setInternalReason("");
  }, [open]);

  const effectiveReason = reasonValue ?? internalReason;
  const setReason = onReasonChange ?? setInternalReason;
  const effectiveVariant: "primary" | "destructive" =
    variant ?? (tone === "danger" ? "destructive" : "primary");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      loading={loading}
      error={error}
      submitVariant={effectiveVariant}
      submitLabel={confirmLabel ?? tCommon("confirm")}
      onSubmit={() => {
        if (requireReason && effectiveReason.trim().length < 3) return;
        void onConfirm(effectiveReason.trim());
      }}
    >
      <div className="flex items-start gap-3">
        <div
          className={`p-2 rounded-lg shrink-0 ${
            effectiveVariant === "destructive"
              ? "bg-rose-50 text-rose-600"
              : "bg-amber-50 text-amber-600"
          }`}
        >
          <AlertTriangle className="w-5 h-5" />
        </div>
        {description ? (
          <p className="text-sm text-slate-700 leading-relaxed">
            {description}
          </p>
        ) : (
          <p className="text-sm text-slate-700 leading-relaxed">{title}</p>
        )}
      </div>

      {requireReason && (
        <div className="pt-2">
          <label className="block text-sm font-medium text-slate-700 mb-1">
            {tCommon("reason")} <span className="text-rose-600">*</span>
          </label>
          <input
            required
            minLength={3}
            value={effectiveReason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={tCommon("reasonPlaceholder")}
            className="w-full h-9 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      )}
    </Modal>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  width = "lg",
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  width?: "md" | "lg" | "xl";
  footer?: ReactNode;
  children: ReactNode;
}) {
  const tCommon = useTranslations("common");
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useBodyOverlayLock(open);
  useFocusTrapAndEscape(open, panelRef, onClose);

  if (!open) return null;

  const widthCls =
    width === "md"
      ? "max-w-md"
      : width === "xl"
        ? "max-w-2xl"
        : "max-w-xl";

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/45 overscroll-contain"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-full ${widthCls} h-dvh bg-white border-s border-slate-200 shadow-2xl flex flex-col overflow-hidden`}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-base font-bold text-slate-900 truncate"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tCommon("close")}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain enterprise-scroll p-5 space-y-4">
          {children}
        </div>

        {footer && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export interface RowActionItem {
  key: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  destructive?: boolean;
  danger?: boolean;
  disabledReason?: string | null;
  hidden?: boolean;
}

export function RowActionsMenu({
  items,
  label,
}: {
  items: RowActionItem[];
  label?: string;
}) {
  const tCommon = useTranslations("common");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const visibleItems = items.filter((i) => !i.hidden);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  if (visibleItems.length === 0) return null;

  return (
    <div ref={wrapRef} className="relative inline-block text-start">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label ?? tCommon("actions")}
        className="inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium cursor-pointer"
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute end-0 mt-1 w-48 rounded-xl bg-white border border-slate-200 shadow-lg py-1 z-40"
        >
          {visibleItems.map((item) => {
            const disabled = Boolean(item.disabledReason);
            const isDanger = Boolean(item.destructive || item.danger);
            return (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                disabled={disabled}
                title={item.disabledReason ?? undefined}
                onClick={() => {
                  if (disabled) return;
                  setOpen(false);
                  item.onClick();
                }}
                className={`w-full px-3 py-2 text-start text-sm flex items-center gap-2 transition-colors ${
                  disabled
                    ? "opacity-45 cursor-not-allowed text-slate-400"
                    : isDanger
                      ? "text-rose-700 hover:bg-rose-50 cursor-pointer"
                      : "text-slate-700 hover:bg-slate-50 cursor-pointer"
                }`}
              >
                {item.icon && (
                  <span className="w-4 h-4 shrink-0">{item.icon}</span>
                )}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TechnicalDetails({
  data,
  label,
}: {
  data: unknown;
  label?: string;
}) {
  const tCommon = useTranslations("common");
  const [open, setOpen] = useState(false);

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50/60">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center justify-between cursor-pointer"
      >
        <span>{label ?? tCommon("technicalDetails")}</span>
        <ChevronDown
          className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <pre
          dir="ltr"
          className="p-3.5 bg-slate-900 text-emerald-300 text-xs font-mono overflow-x-auto max-h-72 enterprise-scroll"
        >
          {JSON.stringify(data, null, 2)}
        </pre>
      )}
    </div>
  );
}
