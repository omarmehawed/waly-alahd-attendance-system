"use client";

import { useLocale, useTranslations } from "next-intl";

// =============================================================================
// §11 Centralized Canonical Enum Localization & Cairo Locale Formatters
// =============================================================================

export type LocalizableEntity = {
  name?: string | null;
  nameEn?: string | null;
  nameAr?: string | null;
  fullName?: string | null;
  fullNameAr?: string | null;
  titleEn?: string | null;
  titleAr?: string | null;
};

export function useEnumTranslator() {
  const tStatuses = useTranslations("statuses");
  const tDeviceModes = useTranslations("deviceModes");
  const tCapabilities = useTranslations("deviceCapabilities");
  const locale = useLocale();

  function translateStatus(raw: string | null | undefined): string {
    if (!raw) return "—";
    const clean = String(raw).trim();
    if (!clean) return "—";
    if (tStatuses.has(clean as never)) {
      return tStatuses(clean as never);
    }
    if (tDeviceModes.has(clean as never)) {
      return tDeviceModes(clean as never);
    }
    if (tCapabilities.has(clean as never)) {
      return tCapabilities(clean as never);
    }
    return clean
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/\b\w/g, (m) => m.toUpperCase());
  }

  function translateDeviceMode(mode: string | null | undefined): string {
    if (!mode) return "—";
    if (tDeviceModes.has(mode as never)) {
      return tDeviceModes(mode as never);
    }
    return translateStatus(mode);
  }

  function translateCapability(cap: string | null | undefined): string {
    if (!cap) return "—";
    if (tCapabilities.has(cap as never)) {
      return tCapabilities(cap as never);
    }
    return translateStatus(cap);
  }

  function localizedName(
    entityOrAr: LocalizableEntity | string | null | undefined,
    fallbackEn?: string | null,
  ): string {
    if (typeof entityOrAr === "string" || fallbackEn !== undefined) {
      const ar = typeof entityOrAr === "string" ? entityOrAr : null;
      const en = fallbackEn ?? null;
      return locale === "ar" ? ar || en || "—" : en || ar || "—";
    }
    const entity = entityOrAr;
    if (!entity) return "—";
    if (locale === "ar") {
      return (
        entity.nameAr ||
        entity.fullNameAr ||
        entity.titleAr ||
        entity.nameEn ||
        entity.fullName ||
        entity.titleEn ||
        entity.name ||
        "—"
      );
    }
    return (
      entity.nameEn ||
      entity.fullName ||
      entity.titleEn ||
      entity.name ||
      entity.nameAr ||
      entity.fullNameAr ||
      entity.titleAr ||
      "—"
    );
  }

  function formatDateTime(
    isoOrDate: string | Date | null | undefined,
    opts?: {
      dateOnly?: boolean;
      timeOnly?: boolean;
      dateStyle?: "full" | "long" | "medium" | "short";
      timeStyle?: "full" | "long" | "medium" | "short";
    },
  ): string {
    if (!isoOrDate) return "—";
    const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
    if (Number.isNaN(d.getTime())) return String(isoOrDate);

    const localeTag = locale === "ar" ? "ar-EG" : "en-GB";
    if (opts?.dateOnly) {
      return new Intl.DateTimeFormat(localeTag, {
        timeZone: "Africa/Cairo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
    }
    if (opts?.timeOnly || (opts && "dateStyle" in opts && !opts.dateStyle)) {
      return new Intl.DateTimeFormat(localeTag, {
        timeZone: "Africa/Cairo",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(d);
    }
    return new Intl.DateTimeFormat(localeTag, {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  }

  function formatNumber(val: number | string | null | undefined): string {
    if (val === null || val === undefined || val === "") return "—";
    const num = typeof val === "string" ? Number(val) : val;
    if (!Number.isFinite(num)) return String(val);
    return new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US").format(
      num,
    );
  }

  return {
    locale,
    isRtl: locale === "ar",
    translateStatus,
    translateDeviceMode,
    translateCapability,
    localizedName,
    formatDateTime,
    formatNumber,
  };
}
