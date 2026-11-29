"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  PageHeader,
  DataCard,
  ContextualHelpBanner,
  StatusBadge,
} from "@/components/ui/enterprise";
import {
  ArchiveRestore,
  CalendarClock,
  CheckCircle2,
  Compass,
  Database,
  ExternalLink,
  Network,
  ShieldCheck,
  Users,
  Workflow,
} from "lucide-react";

export default function GettingStartedPage() {
  const t = useTranslations("gettingStarted");

  const pillars = [
    {
      icon: <Compass className="w-5 h-5 text-emerald-700" />,
      title: t("pillar1Title"),
      subtitle: t("pillar1Subtitle"),
      steps: [
        { label: t("p1Step1"), href: "/organization/info" },
        { label: t("p1Step2"), href: "/integrations/hospital-hr" },
        { label: t("p1Step3"), href: "/admin/migration" },
        { label: t("p1Step4"), href: "/biometric/devices" },
        { label: t("p1Step5"), href: "/sources" },
        { label: t("p1Step6"), href: "/setup" },
      ],
    },
    {
      icon: <CalendarClock className="w-5 h-5 text-sky-700" />,
      title: t("pillar2Title"),
      subtitle: t("pillar2Subtitle"),
      steps: [
        { label: t("p2Step1"), href: "/employees" },
        { label: t("p2Step2"), href: "/workforce/shifts" },
        { label: t("p2Step3"), href: "/workforce/policies" },
        { label: t("p2Step4"), href: "/workforce/leaves" },
        { label: t("p2Step5"), href: "/attendance/daily" },
        { label: t("p2Step6"), href: "/processing/exceptions" },
      ],
    },
    {
      icon: <ShieldCheck className="w-5 h-5 text-purple-700" />,
      title: t("pillar3Title"),
      subtitle: t("pillar3Subtitle"),
      steps: [
        { label: t("p3Step1"), href: "/sources/coverage" },
        { label: t("p3Step2"), href: "/processing/recalculation" },
        { label: t("p3Step3"), href: "/processing/periods" },
        { label: t("p3Step4"), href: "/integrations/hospital-hr?tab=hospitalPayroll" },
        { label: t("p3Step5"), href: "/reports" },
      ],
    },
  ];

  const keyConcepts = [
    {
      icon: <Database className="w-4 h-4 text-emerald-700" />,
      badge: "ACTIVE",
      title: t("conceptSourcesTitle"),
      body: t("conceptSourcesBody"),
      href: "/sources",
    },
    {
      icon: <Users className="w-4 h-4 text-teal-700" />,
      badge: "SCHEDULED_ROSTER",
      title: t("conceptRosterTitle"),
      body: t("conceptRosterBody"),
      href: "/workforce/shifts",
    },
    {
      icon: <ArchiveRestore className="w-4 h-4 text-indigo-700" />,
      badge: "LEGACY_MIGRATION",
      title: t("conceptMigrationTitle"),
      body: t("conceptMigrationBody"),
      href: "/admin/migration",
    },
    {
      icon: <Network className="w-4 h-4 text-sky-700" />,
      badge: "CONNECTED",
      title: t("conceptHmsTitle"),
      body: t("conceptHmsBody"),
      href: "/integrations/hospital-hr",
    },
    {
      icon: <Workflow className="w-4 h-4 text-amber-700" />,
      badge: "VERIFIED_COMPLETE",
      title: t("conceptCoverageTitle"),
      body: t("conceptCoverageBody"),
      href: "/sources/coverage",
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <Link
            href="/setup"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 text-sm font-semibold text-white shadow-2xs"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{t("openSetupWizard")}</span>
          </Link>
        }
      />

      <ContextualHelpBanner
        title={t("welcomeBannerTitle")}
        description={t("welcomeBannerDesc")}
        tone="emerald"
      />

      {/* 3 Core Operational Areas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {pillars.map((pillar, idx) => (
          <DataCard
            key={idx}
            title={pillar.title}
            subtitle={pillar.subtitle}
            actions={pillar.icon}
          >
            <ol className="space-y-2.5">
              {pillar.steps.map((s, sIdx) => (
                <li key={sIdx}>
                  <Link
                    href={s.href}
                    className="group flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200/80 bg-slate-50/70 hover:bg-emerald-50/60 hover:border-emerald-200 transition-colors"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-white border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0">
                        {sIdx + 1}
                      </span>
                      <span className="text-xs font-semibold text-slate-800 group-hover:text-emerald-900 truncate">
                        {s.label}
                      </span>
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-700 shrink-0" />
                  </Link>
                </li>
              ))}
            </ol>
          </DataCard>
        ))}
      </div>

      {/* Architectural & Operational Guarantees */}
      <DataCard title={t("conceptsSectionTitle")} subtitle={t("conceptsSectionSubtitle")}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {keyConcepts.map((c, idx) => (
            <div
              key={idx}
              className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    {c.icon}
                    <span>{c.title}</span>
                  </div>
                  <StatusBadge value={c.badge} />
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {c.body}
                </p>
              </div>
              <div className="pt-2">
                <Link
                  href={c.href}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  <span>{t("goToModule")}</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      </DataCard>
    </div>
  );
}
