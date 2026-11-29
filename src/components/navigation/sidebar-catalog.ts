// =============================================================================
// §01 & §04 Operational Enterprise Sidebar Catalog
// Organized around Overview + 3 Core Operational Areas + System Governance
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
    id: "overview",
    labelKey: "overview",
    items: [
      {
        id: "dashboard",
        href: "/dashboard",
        labelKey: "dashboard",
        icon: "dashboard",
        permission: "dashboard:view",
        matchPrefixes: ["/dashboard", "/live-attendance", "/operations", "/alerts"],
      },
      {
        id: "gettingStarted",
        href: "/getting-started",
        labelKey: "gettingStarted",
        icon: "guide",
        permission: "dashboard:view",
        matchPrefixes: ["/getting-started"],
      },
    ],
  },
  {
    id: "initialSetupMigration",
    labelKey: "initialSetupMigration",
    items: [
      {
        id: "setupWizard",
        href: "/setup",
        labelKey: "setupWizard",
        icon: "setup",
        permission: "settings:view",
        matchPrefixes: ["/setup"],
      },
      {
        id: "organizationBranches",
        href: "/organization/info",
        labelKey: "organizationBranches",
        icon: "organization",
        permission: "organizations:view",
        matchPrefixes: ["/organization"],
      },
      {
        id: "integrations",
        href: "/integrations/hospital-hr",
        labelKey: "integrations",
        icon: "integrations",
        permission: "integrations:view",
        matchPrefixes: ["/integrations", "/employees/hr-sync"],
      },
      {
        id: "legacyMigration",
        href: "/admin/migration",
        labelKey: "legacyMigration",
        icon: "migration",
        permission: "migration:view",
        matchPrefixes: ["/admin/migration"],
      },
      {
        id: "biometricDevices",
        href: "/biometric/devices",
        labelKey: "biometricDevices",
        icon: "devices",
        permission: "devices:view",
        matchPrefixes: [
          "/biometric/devices",
          "/biometric/dashboard",
          "/biometric/device-groups",
          "/biometric/device-users",
          "/biometric/commands",
          "/biometric/capabilities",
          "/biometric/diagnostics",
        ],
      },
      {
        id: "dataSources",
        href: "/sources",
        labelKey: "dataSources",
        icon: "sources",
        permission: "sources:view",
        matchPrefixes: ["/sources"],
        excludePrefixes: ["/sources/coverage"],
      },
    ],
  },
  {
    id: "dailyWorkforceOps",
    labelKey: "dailyWorkforceOps",
    items: [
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
        labelKey: "shiftsScheduling",
        icon: "shifts",
        permission: "shifts:view",
        matchPrefixes: [
          "/workforce/shifts",
          "/workforce/roster",
          "/workforce/calendars",
        ],
      },
      {
        id: "policiesRules",
        href: "/workforce/policies",
        labelKey: "policiesRules",
        icon: "policies",
        permission: "policies:view",
        matchPrefixes: [
          "/workforce/policies",
          "/workforce/rule-builder",
          "/workforce/breaks-overtime",
          "/biometric/device-rules",
        ],
      },
      {
        id: "leavesHolidays",
        href: "/workforce/leaves",
        labelKey: "leavesHolidays",
        icon: "leaves",
        permission: "leaves:view",
        matchPrefixes: ["/workforce/leaves"],
      },
      {
        id: "biometricTransactions",
        href: "/biometric/raw-transactions",
        labelKey: "biometricTransactions",
        icon: "transactions",
        permission: "raw_events:view",
        matchPrefixes: [
          "/biometric/raw-transactions",
          "/biometric/live-transactions",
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
        ],
      },
      {
        id: "exceptionsCorrections",
        href: "/processing/exceptions",
        labelKey: "exceptionsCorrections",
        icon: "exceptions",
        permission: "exceptions:view",
        matchPrefixes: [
          "/processing/exceptions",
          "/processing/approvals",
          "/attendance/corrections",
        ],
      },
    ],
  },
  {
    id: "monthlyPayrollReadiness",
    labelKey: "monthlyPayrollReadiness",
    items: [
      {
        id: "dataCoverage",
        href: "/sources/coverage",
        labelKey: "dataCoverage",
        icon: "coverage",
        permission: "sources:view",
        matchPrefixes: ["/sources/coverage"],
      },
      {
        id: "processingCenter",
        href: "/processing/recalculation",
        labelKey: "processingCenter",
        icon: "processing",
        permission: "recalculation:preview",
        matchPrefixes: [
          "/processing/recalculation",
          "/processing/simulator",
          "/processing/explanations",
        ],
      },
      {
        id: "periodsPayroll",
        href: "/processing/periods",
        labelKey: "periodsPayroll",
        icon: "periods",
        permission: "periods:view",
        matchPrefixes: ["/processing/periods", "/processing/payroll-readiness"],
      },
      {
        id: "reports",
        href: "/reports",
        labelKey: "reports",
        icon: "reports",
        permission: "reports:view",
        matchPrefixes: ["/reports"],
      },
    ],
  },
  {
    id: "systemGovernance",
    labelKey: "systemGovernance",
    items: [
      {
        id: "systemSettings",
        href: "/admin/settings",
        labelKey: "systemSettings",
        icon: "settings",
        permission: "settings:view",
        matchPrefixes: ["/admin/settings", "/admin/users"],
      },
      {
        id: "systemResources",
        href: "/admin/resources",
        labelKey: "systemResources",
        icon: "resources",
        permission: "resources:view",
        matchPrefixes: [
          "/admin/resources",
          "/admin/performance-profiles",
          "/admin/jobs",
        ],
      },
      {
        id: "auditHistory",
        href: "/admin/audit-logs",
        labelKey: "auditHistory",
        icon: "audit",
        permission: "audit:view",
        matchPrefixes: ["/admin/audit-logs", "/admin/config-history"],
      },
      {
        id: "backupRestore",
        href: "/admin/backups",
        labelKey: "backupRestore",
        icon: "backups",
        permission: "backups:manage",
        matchPrefixes: ["/admin/backups"],
      },
    ],
  },
];
