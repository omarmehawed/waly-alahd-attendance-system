// =============================================================================
// §04 Domain-Oriented Enterprise Sidebar Catalog (19 Main Destinations)
// =============================================================================

export type NavIconKey =
  | "dashboard"
  | "employees"
  | "organization"
  | "devices"
  | "sources"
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
    ],
  },
  {
    id: "peopleOrg",
    labelKey: "peopleOrg",
    items: [
      {
        id: "employees",
        href: "/employees",
        labelKey: "employees",
        icon: "employees",
        permission: "employees:view",
        matchPrefixes: ["/employees", "/biometric/employee-mapping"],
      },
      {
        id: "organizationBranches",
        href: "/organization/info",
        labelKey: "organizationBranches",
        icon: "organization",
        permission: "organizations:view",
        matchPrefixes: ["/organization"],
      },
    ],
  },
  {
    id: "biometricsSources",
    labelKey: "biometricsSources",
    items: [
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
    ],
  },
  {
    id: "timeWorkforce",
    labelKey: "timeWorkforce",
    items: [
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
    ],
  },
  {
    id: "workflowsPayroll",
    labelKey: "workflowsPayroll",
    items: [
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
    ],
  },
  {
    id: "analyticsIntegrations",
    labelKey: "analyticsIntegrations",
    items: [
      {
        id: "reports",
        href: "/reports",
        labelKey: "reports",
        icon: "reports",
        permission: "reports:view",
        matchPrefixes: ["/reports"],
      },
      {
        id: "integrations",
        href: "/integrations/hospital-hr",
        labelKey: "integrations",
        icon: "integrations",
        permission: "integrations:view",
        matchPrefixes: ["/integrations", "/employees/hr-sync"],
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
        matchPrefixes: ["/admin/settings", "/admin/users", "/setup"],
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
