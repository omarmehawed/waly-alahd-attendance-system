// =============================================================================
// §06 & §20 Complete Permission-Aware Enterprise Navigation Catalog
// =============================================================================

export interface NavItemDef {
  href: string;
  labelEn: string;
  labelAr: string;
  permission: string;
}

export interface NavGroupDef {
  id: string;
  labelEn: string;
  labelAr: string;
  items: NavItemDef[];
}

export const SIDEBAR_NAVIGATION: NavGroupDef[] = [
  {
    id: "overview",
    labelEn: "Overview",
    labelAr: "نظرة عامة",
    items: [
      { href: "/dashboard", labelEn: "Dashboard", labelAr: "لوحة القيادة", permission: "dashboard:view" },
      { href: "/live-attendance", labelEn: "Live Attendance", labelAr: "الحضور المباشر", permission: "dashboard:view" },
      { href: "/operations", labelEn: "Operations Overview", labelAr: "ملخص العمليات", permission: "dashboard:view" },
      { href: "/alerts", labelEn: "System Alerts", labelAr: "تنبيهات النظام", permission: "alerts:view" },
    ],
  },
  {
    id: "organization",
    labelEn: "Organization",
    labelAr: "المؤسسة والهيكل",
    items: [
      { href: "/organization/info", labelEn: "Organization Information", labelAr: "بيانات المؤسسة", permission: "organizations:view" },
      { href: "/organization/branches", labelEn: "Branches", labelAr: "الفروع", permission: "branches:view" },
      { href: "/organization/departments", labelEn: "Departments", labelAr: "الأقسام", permission: "departments:view" },
      { href: "/organization/teams", labelEn: "Teams & Groups", labelAr: "الفرق والمجموعات", permission: "departments:view" },
      { href: "/organization/job-titles", labelEn: "Job Titles", labelAr: "المسميات الوظيفية", permission: "departments:view" },
      { href: "/organization/structure", labelEn: "Organizational Structure", labelAr: "الهيكل التنظيمي", permission: "departments:view" },
    ],
  },
  {
    id: "employees",
    labelEn: "Employees",
    labelAr: "الموظفون",
    items: [
      { href: "/employees", labelEn: "All Employees", labelAr: "جميع الموظفين", permission: "employees:view" },
      { href: "/employees?filter=active", labelEn: "Active Employees", labelAr: "الموظفون النشطون", permission: "employees:view" },
      { href: "/employees?filter=inactive", labelEn: "Inactive Employees", labelAr: "غير النشطين", permission: "employees:view" },
      { href: "/employees/groups", labelEn: "Employee Groups", labelAr: "مجموعات الموظفين", permission: "departments:view" },
      { href: "/employees/import-export", labelEn: "Employee Import & Export", labelAr: "استيراد وتصدير الموظفين", permission: "employees:import_export" },
      { href: "/employees/hr-sync", labelEn: "Hospital HR Synchronization", labelAr: "مزامنة شؤون الموظفين", permission: "integrations:view" },
      { href: "/biometric/employee-mapping", labelEn: "Employee Biometric Mapping", labelAr: "ربط بصمات الموظفين", permission: "mappings:view" },
    ],
  },
  {
    id: "biometric",
    labelEn: "Biometric Management",
    labelAr: "إدارة أجهزة البصمة",
    items: [
      { href: "/biometric/dashboard", labelEn: "Device Dashboard", labelAr: "لوحة الأجهزة", permission: "devices:view" },
      { href: "/biometric/devices", labelEn: "All Devices", labelAr: "جميع الأجهزة", permission: "devices:view" },
      { href: "/biometric/device-groups", labelEn: "Device Groups", labelAr: "مجموعات الأجهزة", permission: "devices:view" },
      { href: "/biometric/device-rules", labelEn: "Device Rules", labelAr: "قواعد الأجهزة", permission: "device_rules:view" },
      { href: "/biometric/device-users", labelEn: "Device Users", labelAr: "مستخدمو الأجهزة", permission: "devices:view" },
      { href: "/biometric/live-transactions", labelEn: "Live Transactions", labelAr: "الحركات الحية", permission: "raw_events:view" },
      { href: "/biometric/raw-transactions", labelEn: "Raw Transactions", labelAr: "سجل الحركات الخام", permission: "raw_events:view" },
      { href: "/biometric/commands", labelEn: "Device Commands", labelAr: "أوامر الأجهزة", permission: "devices:view" },
      { href: "/biometric/capabilities", labelEn: "Device Capabilities", labelAr: "قدرات الأجهزة", permission: "devices:view" },
      { href: "/biometric/diagnostics", labelEn: "Device Diagnostics & Health", labelAr: "التشخيص وسجل الحالة", permission: "devices:view" },
    ],
  },
  {
    id: "sources",
    labelEn: "Data Sources & Coverage",
    labelAr: "مصادر البيانات والتغطية",
    items: [
      { href: "/sources", labelEn: "Source Manager", labelAr: "مدير مصادر البيانات", permission: "sources:view" },
      { href: "/sources/coverage", labelEn: "Data Coverage Management", labelAr: "إدارة تغطية البيانات", permission: "coverage:view" },
      { href: "/sources/zkbio", labelEn: "ZKBio Time Configuration", labelAr: "إعدادات ZKBio Time", permission: "sources:view" },
      { href: "/sources/adms", labelEn: "ADMS Configuration", labelAr: "إعدادات بروتوكول ADMS", permission: "sources:view" },
      { href: "/sources/manual-import", labelEn: "Manual File Import", labelAr: "الاستيراد اليدوي للملفات", permission: "imports:preview" },
      { href: "/sources/import-history", labelEn: "Import & Sync History", labelAr: "سجل الاستيراد والمزامنة", permission: "sources:view" },
      { href: "/sources/reconciliation", labelEn: "Data Reconciliation", labelAr: "مطابقة البيانات والمكررات", permission: "sources:view" },
      { href: "/sources/failed-events", labelEn: "Failed & Unmapped Events", labelAr: "الأحداث الفاشلة وغير المربوطة", permission: "sources:view" },
    ],
  },
  {
    id: "workforce",
    labelEn: "Workforce Management",
    labelAr: "السياسات والورديات",
    items: [
      { href: "/workforce/policies", labelEn: "Attendance Policies", labelAr: "سياسات الحضور", permission: "policies:view" },
      { href: "/workforce/rule-builder", labelEn: "10-Stage Rule Builder", labelAr: "محرك القواعد الذكي", permission: "device_rules:view" },
      { href: "/workforce/shifts", labelEn: "Shift Templates", labelAr: "قوالب الورديات", permission: "shifts:view" },
      { href: "/workforce/roster", labelEn: "Roster Board & Scheduling", labelAr: "جدول المناوبات والورديات", permission: "shifts:view" },
      { href: "/workforce/breaks-overtime", labelEn: "Break & Overtime Policies", labelAr: "سياسات الراحة والإضافي", permission: "policies:view" },
      { href: "/workforce/calendars", labelEn: "Working Calendars & Holidays", labelAr: "التقاويم والعطلات الرسمية", permission: "calendars:view" },
      { href: "/workforce/leaves", labelEn: "Employee Leaves & Overrides", labelAr: "الإجازات والاستثناءات المؤقتة", permission: "leaves:view" },
    ],
  },
  {
    id: "attendance",
    labelEn: "Attendance Management",
    labelAr: "الحضور والانصراف",
    items: [
      { href: "/attendance/daily", labelEn: "Daily Attendance", labelAr: "الحضور اليومي", permission: "attendance:view" },
      { href: "/attendance/weekly", labelEn: "Weekly Attendance", labelAr: "الحضور الأسبوعي", permission: "attendance:view" },
      { href: "/attendance/monthly", labelEn: "Monthly Attendance Matrix", labelAr: "مصفوفة الحضور الشهري", permission: "attendance:view" },
      { href: "/attendance/statements", labelEn: "Employee Statements", labelAr: "كشوف حضور الموظفين", permission: "attendance:view" },
      { href: "/attendance/sessions", labelEn: "Work Sessions", labelAr: "جلسات العمل", permission: "attendance:view" },
      { href: "/attendance/anomalies", labelEn: "Late / Early / Absence / OT", labelAr: "التأخير والغياب والإضافي", permission: "attendance:view" },
      { href: "/attendance/corrections", labelEn: "Manual Attendance & Corrections", labelAr: "التسويات والبصمات اليدوية", permission: "corrections:request" },
    ],
  },
  {
    id: "processing",
    labelEn: "Processing Center",
    labelAr: "مركز المعالجة والاعتمادات",
    items: [
      { href: "/processing/exceptions", labelEn: "Exceptions Center", labelAr: "مركز الاستثناءات والمخالفات", permission: "exceptions:view" },
      { href: "/processing/approvals", labelEn: "Pending Approvals", labelAr: "الاعتمادات المعلقة", permission: "corrections:approve" },
      { href: "/processing/recalculation", labelEn: "Recalculation Center", labelAr: "مركز إعادة الاحتساب", permission: "recalculation:preview" },
      { href: "/processing/periods", labelEn: "Period Management & Locks", labelAr: "إدارة وإقفال الفترات", permission: "periods:view" },
      { href: "/processing/payroll-readiness", labelEn: "Payroll Readiness", labelAr: "جاهزية الرواتب", permission: "payroll:view" },
      { href: "/processing/explanations", labelEn: "Calculation Explanations", labelAr: "تفسير نتائج الاحتساب", permission: "attendance:view" },
      { href: "/processing/simulator", labelEn: "Rule Simulator Sandbox", labelAr: "محاكي القواعد والسياسات", permission: "policies:view" },
    ],
  },
  {
    id: "reports",
    labelEn: "Reports & Analytics",
    labelAr: "التقارير والتحليلات",
    items: [
      { href: "/reports", labelEn: "Report Center (All Families)", labelAr: "مركز التقارير الشامل", permission: "reports:view" },
      { href: "/reports/builder", labelEn: "Custom Report Builder", labelAr: "منشئ التقارير المخصصة", permission: "reports:custom" },
      { href: "/reports/history", labelEn: "Report Execution History", labelAr: "سجل التقارير والتصدير", permission: "reports:view" },
    ],
  },
  {
    id: "integrations",
    labelEn: "Integrations",
    labelAr: "التكامل والربط الخارجي",
    items: [
      { href: "/integrations/hospital-hr", labelEn: "Hospital HR API", labelAr: "ربط الموارد البشرية للمستشفى", permission: "integrations:view" },
      { href: "/integrations/hospital-payroll", labelEn: "Hospital Payroll API", labelAr: "تصدير ملخصات الرواتب", permission: "payroll:view" },
      { href: "/integrations/credentials", labelEn: "API Credentials & Webhooks", labelAr: "مفاتيح API والويب هوك", permission: "integrations:view" },
      { href: "/integrations/logs", labelEn: "Integration Logs & Outbox", labelAr: "سجلات التكامل", permission: "integrations:view" },
    ],
  },
  {
    id: "administration",
    labelEn: "Administration",
    labelAr: "الإدارة والموارد",
    items: [
      { href: "/setup", labelEn: "Setup Wizard (17 Steps)", labelAr: "معالج الإعداد الأولي", permission: "setup:manage" },
      { href: "/admin/resources", labelEn: "System Resources & Cost Control", labelAr: "مراقبة الموارد والتحكم بالتكلفة", permission: "resources:view" },
      { href: "/admin/performance-profiles", labelEn: "Performance Profiles", labelAr: "ملفات الأداء", permission: "settings:view" },
      { href: "/admin/users", labelEn: "Users, Roles & Permissions", labelAr: "المستخدمون والأدوار والصلاحيات", permission: "users:view" },
      { href: "/admin/settings", labelEn: "System & Notification Settings", labelAr: "إعدادات النظام والإشعارات", permission: "settings:view" },
      { href: "/admin/config-history", labelEn: "Historical Configuration Changes", labelAr: "سجل تغييرات الإعدادات", permission: "audit:view" },
      { href: "/admin/audit-logs", labelEn: "Immutable Audit Logs", labelAr: "سجل التدقيق غير القابل للتعديل", permission: "audit:view" },
      { href: "/admin/jobs", labelEn: "Background Jobs & Queues", labelAr: "المهام الخلفية والطوابير", permission: "jobs:manage" },
      { href: "/admin/backups", labelEn: "Backups & Data Retention", labelAr: "النسخ الاحتياطي والاحتفاظ بالبيانات", permission: "backups:manage" },
    ],
  },
];
