// =============================================================================
// §19 Simplified 7-Destination Primary Operational Navigation
// -----------------------------------------------------------------------------
//  1. لوحة التحكم — Dashboard (/dashboard)
//  2. الموظفون — Employees (/employees)
//  3. جدول الورديات — Roster (/workforce/shifts)
//  4. الحضور والانصراف — Attendance (/attendance/daily)
//  5. استيراد ومزامنة البصمات — Attendance Import & Sync (/sources)
//  6. التقارير والاعتماد — Reports & Approval (/reports)
//  7. الإعدادات — Settings (/admin/settings) — houses Advanced Settings hub!
// =============================================================================

export type NavIconKey =
  | "dashboard"
  | "guide"
  | "setup"
  | "employees"
  | "organization"
  | "devices"
  | "sources"
  | "coverage"
  | "migration"
  | "transactions"
  | "attendance"
  | "shifts"
  | "policies"
  | "leaves"
  | "exceptions"
  | "processing"
  | "periods"
  | "reports"
  | "integrations"
  | "settings"
  | "resources"
  | "audit"
  | "backups";

export interface NavItemDef {
  id: string;
  href: string;
  labelKey: string;
  icon: NavIconKey;
  permission: string;
  matchPrefixes: string[];
  excludePrefixes?: string[];
}

export interface NavGroupDef {
  id: string;
  labelKey: string;
  items: NavItemDef[];
}

export const SIDEBAR_NAVIGATION: NavGroupDef[] = [
  {
    id: "primary",
    labelKey: "overview",
    items: [
      {
        id: "dashboard",
        href: "/dashboard",
        labelKey: "dashboard",
        icon: "dashboard",
        permission: "dashboard:view",
        matchPrefixes: [
          "/dashboard",
          "/live-attendance",
          "/operations",
          "/alerts",
        ],
      },
      {
        id: "employees",
        href: "/employees",
        labelKey: "employees",
        icon: "employees",
        permission: "employees:view",
        matchPrefixes: ["/employees", "/biometric/employee-mapping"],
        excludePrefixes: ["/employees/hr-sync"],
      },
      {
        id: "shiftsScheduling",
        href: "/workforce/shifts",
        labelKey: "roster",
        icon: "shifts",
        permission: "shifts:view",
        matchPrefixes: [
          "/workforce/shifts",
          "/workforce/roster",
          "/workforce/calendars",
        ],
      },
      {
        id: "attendance",
        href: "/attendance/daily",
        labelKey: "attendance",
        icon: "attendance",
        permission: "attendance:view",
        matchPrefixes: [
          "/attendance/daily",
          "/attendance/weekly",
          "/attendance/monthly",
          "/attendance/statements",
          "/attendance/sessions",
          "/attendance/anomalies",
          "/biometric/raw-transactions",
          "/biometric/live-transactions",
          "/processing/exceptions",
          "/processing/approvals",
          "/attendance/corrections",
        ],
      },
      {
        id: "dataSources",
        href: "/sources",
        labelKey: "importAndSync",
        icon: "sources",
        permission: "sources:view",
        matchPrefixes: ["/sources"],
        excludePrefixes: ["/sources/coverage"],
      },
      {
        id: "reports",
        href: "/reports",
        labelKey: "reportsAndApproval",
        icon: "reports",
        permission: "reports:view",
        matchPrefixes: [
          "/reports",
          "/sources/coverage",
          "/processing/periods",
          "/processing/payroll-readiness",
        ],
      },
      {
        id: "systemSettings",
        href: "/admin/settings",
        labelKey: "settings",
        icon: "settings",
        permission: "settings:view",
        matchPrefixes: [
          "/admin/settings",
          "/admin/users",
          "/admin/resources",
          "/admin/performance-profiles",
          "/admin/jobs",
          "/admin/audit-logs",
          "/admin/config-history",
          "/admin/backups",
          "/admin/migration",
          "/biometric/devices",
          "/biometric/dashboard",
          "/biometric/device-groups",
          "/biometric/device-users",
          "/biometric/commands",
          "/biometric/capabilities",
          "/biometric/diagnostics",
          "/biometric/device-rules",
          "/workforce/policies",
          "/workforce/rule-builder",
          "/workforce/breaks-overtime",
          "/workforce/leaves",
          "/processing/recalculation",
          "/processing/simulator",
          "/processing/explanations",
          "/organization",
          "/integrations",
          "/employees/hr-sync",
          "/setup",
          "/getting-started",
        ],
      },
    ],
  },
];
