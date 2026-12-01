import { randomUUID } from "node:crypto";
import { initDb, closeDb } from "@/infrastructure/db/prisma";
import {
  PERMISSIONS_CATALOG,
  DEFAULT_SYSTEM_ROLES,
} from "@/security/permissions-catalog";
import { hashPassword } from "@/security/crypto";
import { PolicyConfigSchema } from "@/shared/contracts/attendance";

// =============================================================================
// System Bootstrap & Development Seed (§23.6 Safe Runtime Defaults + §10
// Editable Arrangement Templates + Synthetic Dev Data Guarded by NODE_ENV)
// =============================================================================

export const WORK_ARRANGEMENT_TEMPLATES = [
  {
    code: "TPL_FIXED_ATTENDANCE",
    nameEn: "Fixed Working Hours (08:00–16:00)",
    nameAr: "دوام ثابت (08:00–16:00)",
    category: "WORK_ARRANGEMENT",
    description: "Standard fixed daily shift with 15m grace period and paired session calculation",
    definition: PolicyConfigSchema.parse({
      attendanceType: "FIXED",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      scheduledStartLocal: "08:00",
      scheduledEndLocal: "16:00",
      dailyRequiredSeconds: 28_800,
      graceInSeconds: 900,
    }),
  },
  {
    code: "TPL_FLEXIBLE_ATTENDANCE",
    nameEn: "Flexible Working Hours (8h Daily Target)",
    nameAr: "دوام مرن (8 ساعات يومياً)",
    category: "WORK_ARRANGEMENT",
    description: "Flexible arrival window accumulating worked sessions against 8h target",
    definition: PolicyConfigSchema.parse({
      attendanceType: "FLEXIBLE",
      calculationMethod: "FLEXIBLE_ACCUMULATION",
      scheduledStartLocal: null,
      scheduledEndLocal: null,
      dailyRequiredSeconds: 28_800,
      graceInSeconds: 0,
    }),
  },
  {
    code: "TPL_OPEN_ATTENDANCE",
    nameEn: "Open Attendance (Presence Tracking)",
    nameAr: "دوام مفتوح",
    category: "WORK_ARRANGEMENT",
    description: "Open attendance without fixed start/end lateness penalties",
    definition: PolicyConfigSchema.parse({
      attendanceType: "OPEN",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      scheduledStartLocal: null,
      scheduledEndLocal: null,
      dailyRequiredSeconds: 0,
      minDailySecondsForPresent: 600,
    }),
  },
  {
    code: "TPL_HOURLY_ATTENDANCE",
    nameEn: "Hourly Clinical / Part-Time Work",
    nameAr: "نظام الساعات",
    category: "WORK_ARRANGEMENT",
    description: "Exact worked seconds accumulated across all paired sessions",
    definition: PolicyConfigSchema.parse({
      attendanceType: "HOURLY",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      scheduledStartLocal: null,
      scheduledEndLocal: null,
      dailyRequiredSeconds: 14_400,
    }),
  },
  {
    code: "TPL_WEEKLY_REQUIRED",
    nameEn: "Weekly Required Hours (40h/week)",
    nameAr: "ساعات أسبوعية مطلوبة (40 ساعة)",
    category: "WORK_ARRANGEMENT",
    description: "Evaluates 40 weekly hours across scheduled workdays",
    definition: PolicyConfigSchema.parse({
      attendanceType: "WEEKLY_HOURS",
      calculationMethod: "PERIOD_REQUIRED_HOURS",
      dailyRequiredSeconds: 28_800,
      weeklyRequiredSeconds: 144_000,
    }),
  },
  {
    code: "TPL_MONTHLY_REQUIRED",
    nameEn: "Monthly Required Hours (176h/month)",
    nameAr: "ساعات شهرية مطلوبة (176 ساعة)",
    category: "WORK_ARRANGEMENT",
    description: "Evaluates monthly target hours across hospital roster",
    definition: PolicyConfigSchema.parse({
      attendanceType: "MONTHLY_HOURS",
      calculationMethod: "PERIOD_REQUIRED_HOURS",
      dailyRequiredSeconds: 28_800,
      monthlyRequiredSeconds: 633_600,
    }),
  },
  {
    code: "TPL_MORNING_SHIFT",
    nameEn: "Hospital Morning Shift (07:00–15:00)",
    nameAr: "وردية صباحية (07:00–15:00)",
    category: "SHIFT",
    description: "8-hour morning clinical/administrative shift",
    definition: { startTime: "07:00", endTime: "15:00", durationSeconds: 28_800, crossesMidnight: false },
  },
  {
    code: "TPL_EVENING_SHIFT",
    nameEn: "Hospital Evening Shift (15:00–23:00)",
    nameAr: "وردية مسائية (15:00–23:00)",
    category: "SHIFT",
    description: "8-hour evening clinical shift",
    definition: { startTime: "15:00", endTime: "23:00", durationSeconds: 28_800, crossesMidnight: false },
  },
  {
    code: "TPL_NIGHT_SHIFT",
    nameEn: "Hospital Night Shift Across Midnight (23:00–07:00)",
    nameAr: "وردية ليلية عابرة لمنتصف الليل (23:00–07:00)",
    category: "SHIFT",
    description: "Cross-midnight 8-hour night shift anchored to start business date",
    definition: { startTime: "23:00", endTime: "07:00", durationSeconds: 28_800, crossesMidnight: true, businessDateRule: "START_DATE" },
  },
  {
    code: "TPL_ROTATING_SHIFT",
    nameEn: "Rotating 3-Shift Cycle (M/E/N/Off)",
    nameAr: "ورديات متناوبة (صباحي/مسائي/ليلي/راحة)",
    category: "SHIFT",
    description: "4-day rotating hospital nursing pattern",
    definition: { cycleDays: 4, sequence: ["MORNING", "EVENING", "NIGHT", "OFF"] },
  },
  {
    code: "TPL_SPLIT_SHIFT",
    nameEn: "Split Shift (09:00–13:00 & 17:00–21:00)",
    nameAr: "دوام مقسم على فترتين",
    category: "WORK_ARRANGEMENT",
    description: "Two daily sessions with midday break gap",
    definition: PolicyConfigSchema.parse({
      attendanceType: "SHIFT_BASED",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      dailyRequiredSeconds: 28_800,
    }),
  },
  {
    code: "TPL_12H_SHIFT",
    nameEn: "12-Hour Extended Clinical Shift (08:00–20:00 / 20:00–08:00)",
    nameAr: "وردية ممتدة 12 ساعة",
    category: "SHIFT",
    description: "12-hour ICU/ER shift template",
    definition: { startTime: "08:00", endTime: "20:00", durationSeconds: 43_200, crossesMidnight: false, maxDurationSec: 57_600 },
  },
  {
    code: "TPL_24H_SHIFT",
    nameEn: "24-Hour Resident Duty Shift (08:00–08:00+1)",
    nameAr: "نوبتجية 24 ساعة",
    category: "SHIFT",
    description: "24-hour continuous hospital duty crossing midnight",
    definition: { startTime: "08:00", endTime: "08:00", durationSeconds: 86_400, crossesMidnight: true, maxDurationSec: 100_800 },
  },
  {
    code: "TPL_ON_CALL",
    nameEn: "On-Call Medical Duty",
    nameAr: "مناوبة تحت الطلب",
    category: "WORK_ARRANGEMENT",
    description: "On-call schedule recording call-out work sessions",
    definition: PolicyConfigSchema.parse({
      attendanceType: "ON_CALL",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      dailyRequiredSeconds: 0,
      allowUnscheduledWork: true,
    }),
  },
  {
    code: "TPL_EMERGENCY_CALLOUT",
    nameEn: "Emergency Call-Out Attendance",
    nameAr: "استدعاء طوارئ",
    category: "WORK_ARRANGEMENT",
    description: "Unscheduled emergency call-out classified for overtime approval",
    definition: PolicyConfigSchema.parse({
      attendanceType: "OPEN",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      dailyRequiredSeconds: 0,
      allowUnscheduledWork: true,
    }),
  },
  {
    code: "TPL_MULTI_DAILY_SESSIONS",
    nameEn: "Multiple Daily Work Sessions",
    nameAr: "جلسات عمل متعددة يومياً",
    category: "WORK_ARRANGEMENT",
    description: "Pairs all check-in/check-out intervals within the business day",
    definition: PolicyConfigSchema.parse({
      attendanceType: "FIXED",
      calculationMethod: "ALL_PAIRED_SESSIONS",
      dailyRequiredSeconds: 28_800,
    }),
  },
] as const;

export const PERFORMANCE_PROFILES_SEED = [
  {
    kind: "RESOURCE_SAVER" as const,
    name: "Resource Saver",
    isActive: true, // §14 & §23.6 Default profile for new installations
    settings: {
      workerConcurrency: 1,
      reportConcurrency: 1,
      recalculationConcurrency: 1,
      dbPoolMaxWeb: 4,
      dbPoolMaxWorker: 3,
      dbPoolMaxAdms: 2,
      queuePollingSeconds: 45,
      notifyPollingSeconds: 90,
      syncIntervalSeconds: 600,
      syncBatchSize: 500,
      heartbeatFlushSeconds: 120,
      telemetryRollupSeconds: 300,
      liveUpdatesEnabled: false,
      sseMaxConnections: 10,
      dashboardCacheTtlSeconds: 120,
    },
  },
  {
    kind: "BALANCED" as const,
    name: "Balanced",
    isActive: false,
    settings: {
      workerConcurrency: 2,
      reportConcurrency: 2,
      recalculationConcurrency: 2,
      dbPoolMaxWeb: 6,
      dbPoolMaxWorker: 4,
      dbPoolMaxAdms: 2,
      queuePollingSeconds: 20,
      notifyPollingSeconds: 60,
      syncIntervalSeconds: 300,
      syncBatchSize: 500,
      heartbeatFlushSeconds: 60,
      telemetryRollupSeconds: 120,
      liveUpdatesEnabled: true,
      sseMaxConnections: 25,
      dashboardCacheTtlSeconds: 60,
    },
  },
  {
    kind: "HIGH_PERFORMANCE" as const,
    name: "High Performance",
    isActive: false,
    settings: {
      workerConcurrency: 6,
      reportConcurrency: 3,
      recalculationConcurrency: 4,
      dbPoolMaxWeb: 12,
      dbPoolMaxWorker: 8,
      dbPoolMaxAdms: 4,
      queuePollingSeconds: 10,
      notifyPollingSeconds: 30,
      syncIntervalSeconds: 120,
      syncBatchSize: 1000,
      heartbeatFlushSeconds: 30,
      telemetryRollupSeconds: 60,
      liveUpdatesEnabled: true,
      sseMaxConnections: 100,
      dashboardCacheTtlSeconds: 30,
    },
  },
  {
    kind: "CUSTOM" as const,
    name: "Custom",
    isActive: false,
    settings: {
      workerConcurrency: 2,
      reportConcurrency: 1,
      recalculationConcurrency: 1,
      dbPoolMaxWeb: 5,
      dbPoolMaxWorker: 4,
      dbPoolMaxAdms: 2,
      queuePollingSeconds: 30,
      notifyPollingSeconds: 60,
      syncIntervalSeconds: 300,
      syncBatchSize: 500,
      heartbeatFlushSeconds: 60,
      telemetryRollupSeconds: 180,
      liveUpdatesEnabled: false,
      sseMaxConnections: 25,
      dashboardCacheTtlSeconds: 60,
    },
  },
];

export async function bootstrapSystemCatalog(): Promise<void> {
  const { prisma } = initDb("web");

  // 1. Permissions
  for (const p of PERMISSIONS_CATALOG) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: {
        module: p.module,
        action: p.action,
        description: p.description,
        sensitive: Boolean(p.sensitive),
      },
      create: {
        code: p.code,
        module: p.module,
        action: p.action,
        description: p.description,
        sensitive: Boolean(p.sensitive),
      },
    });
  }

  const allPerms = await prisma.permission.findMany();
  const permIdByCode = new Map(allPerms.map((p) => [p.code, p.id]));

  // 2. 12 Default System Roles
  for (const r of DEFAULT_SYSTEM_ROLES) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: {
        nameEn: r.nameEn,
        nameAr: r.nameAr,
        description: r.description,
        isSystem: true,
      },
      create: {
        code: r.code,
        nameEn: r.nameEn,
        nameAr: r.nameAr,
        description: r.description,
        isSystem: true,
      },
    });

    const wantedCodes =
      r.permissions === "*"
        ? allPerms.map((p) => p.code)
        : r.permissions;

    for (const code of wantedCodes) {
      const pid = permIdByCode.get(code);
      if (!pid) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: pid } },
        update: {},
        create: { roleId: role.id, permissionId: pid },
      });
    }
  }

  // 3. Singleton Active Source Configuration (§02 & §04: Manual Import ready out-of-the-box; Auto Sync optional; ADMS retired)
  await prisma.activeSourceConfiguration.upsert({
    where: { id: 1 },
    update: { admsRetired: true },
    create: {
      id: 1,
      mode: "MANUAL_FILE_IMPORT",
      autoSyncEnabled: false,
      manualImportEnabled: true,
      admsRetired: true,
      maintenanceLocked: false,
      configVersion: 1,
      productionProcessingEnabled: false,
    },
  });

  // 4. Singleton Setup State
  await prisma.setupState.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      completed: false,
      steps: {},
    },
  });

  // 5. Two Complementary Attendance Sources (§02: ZKBio Time Auto Sync + Manual USB File Import)
  const sources = [
    {
      kind: "ZKBIO_TIME" as const,
      name: "ZKBio Time Automatic Sync (Local Agent)",
      description: "Incremental batched synchronization from hospital ZKBio Time server via Windows Local Sync Agent",
    },
    {
      kind: "MANUAL_FILE_IMPORT" as const,
      name: "Manual Biometric File Import (USB)",
      description: "Multi-device file import for ZKTeco DAT, LOG, TXT, CSV, and XLSX exports with automatic format & profile detection",
    },
  ];
  for (const s of sources) {
    await prisma.integrationSource.upsert({
      where: { kind: s.kind },
      update: { name: s.name, description: s.description },
      create: {
        kind: s.kind,
        name: s.name,
        description: s.description,
        runtimeState: s.kind === "MANUAL_FILE_IMPORT" ? "ACTIVE" : "INACTIVE",
        configured: s.kind === "MANUAL_FILE_IMPORT",
        healthStatus: "IDLE",
      },
    });
  }
  await prisma.integrationSource.updateMany({
    where: { kind: "ADMS_PUSH" },
    data: { runtimeState: "INACTIVE", healthStatus: "RETIRED" },
  });

  // 6. Performance Profiles & Safe Runtime System Settings (§13.3, §14, §23.6)
  for (const prof of PERFORMANCE_PROFILES_SEED) {
    await prisma.performanceProfile.upsert({
      where: { name: prof.name },
      update: { settings: prof.settings },
      create: {
        kind: prof.kind,
        name: prof.name,
        settings: prof.settings,
        isActive: prof.isActive,
      },
    });
  }

  const defaultSettings: Array<{
    key: string;
    value: unknown;
    category: string;
    applyMode: "IMMEDIATE" | "RESTART_REQUIRED" | "INFRASTRUCTURE";
    description: string;
  }> = [
    {
      key: "performance.activeProfile",
      value: "RESOURCE_SAVER",
      category: "PERFORMANCE",
      applyMode: "IMMEDIATE",
      description: "Active system-wide performance profile",
    },
    {
      key: "realtime.liveUpdatesEnabled",
      value: false,
      category: "PERFORMANCE",
      applyMode: "IMMEDIATE",
      description: "Enable optional SSE live updates on permitted pages",
    },
    {
      key: "realtime.sseMaxConnections",
      value: 10,
      category: "PERFORMANCE",
      applyMode: "IMMEDIATE",
      description: "Maximum simultaneous SSE client connections",
    },
    {
      key: "worker.concurrency",
      value: 1,
      category: "WORKER",
      applyMode: "RESTART_REQUIRED",
      description: "Background worker concurrency per queue",
    },
    {
      key: "worker.queuePollingSeconds",
      value: 45,
      category: "WORKER",
      applyMode: "RESTART_REQUIRED",
      description: "Base queue polling interval in seconds",
    },
    {
      key: "db.poolMaxWeb",
      value: 4,
      category: "DATABASE",
      applyMode: "INFRASTRUCTURE",
      description: "Maximum PostgreSQL pool connections for Web process (env DB_POOL_MAX_WEB)",
    },
    {
      key: "sync.intervalSeconds",
      value: 600,
      category: "SYNCHRONIZATION",
      applyMode: "IMMEDIATE",
      description: "ZKBio Time agent synchronization interval in seconds",
    },
    {
      key: "sync.batchSize",
      value: 500,
      category: "SYNCHRONIZATION",
      applyMode: "IMMEDIATE",
      description: "Maximum transactions per synchronization batch",
    },
    {
      key: "adms.heartbeatFlushSeconds",
      value: 120,
      category: "DEVICES",
      applyMode: "IMMEDIATE",
      description: "Debounced interval for flushing in-memory device heartbeats to PostgreSQL",
    },
    {
      key: "integrations.hospitalHrEnabled",
      value: false,
      category: "INTEGRATIONS",
      applyMode: "IMMEDIATE",
      description: "Enable Hospital HR API synchronization and webhooks",
    },
    {
      key: "integrations.hospitalPayrollEnabled",
      value: false,
      category: "INTEGRATIONS",
      applyMode: "IMMEDIATE",
      description: "Enable Hospital Payroll summary export API",
    },
    {
      key: "employees.allowStandaloneCreation",
      value: true,
      category: "EMPLOYEES",
      applyMode: "IMMEDIATE",
      description: "Allow creating standalone employees when HR integration is disabled",
    },
    {
      key: "system.maintenanceMode",
      value: false,
      category: "SYSTEM",
      applyMode: "IMMEDIATE",
      description: "Pause non-admin writes and background acquisition for maintenance",
    },
    {
      key: "alerts.maxIdleQueriesPerMin",
      value: 15,
      category: "ALERTS",
      applyMode: "IMMEDIATE",
      description: "Alert threshold for idle database queries per minute",
    },
    {
      key: "alerts.maxQueueDepth",
      value: 5000,
      category: "ALERTS",
      applyMode: "IMMEDIATE",
      description: "Alert threshold for pending background jobs",
    },
  ];

  for (const s of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: {
        key: s.key,
        value: s.value as never,
        category: s.category,
        applyMode: s.applyMode,
        description: s.description,
      },
    });
  }

  // 7. 16 Editable Work Arrangement / Shift Templates (§10)
  for (const tpl of WORK_ARRANGEMENT_TEMPLATES) {
    await prisma.ruleTemplate.upsert({
      where: { code: tpl.code },
      update: {
        nameEn: tpl.nameEn,
        nameAr: tpl.nameAr,
        category: tpl.category,
        description: tpl.description,
        definition: tpl.definition as never,
      },
      create: {
        code: tpl.code,
        nameEn: tpl.nameEn,
        nameAr: tpl.nameAr,
        category: tpl.category,
        description: tpl.description,
        definition: tpl.definition as never,
        isSystem: true,
      },
    });
  }

  // 8. Default Hospital HR Explicit Field Mappings (§02 Q1)
  const hrMappings = [
    { entity: "EMPLOYEE", externalField: "hospital_staff_id", internalField: "hospitalStaffId", required: true },
    { entity: "EMPLOYEE", externalField: "employee_code", internalField: "employeeCode", required: true },
    { entity: "EMPLOYEE", externalField: "full_name", internalField: "fullName", required: true },
    { entity: "EMPLOYEE", externalField: "full_name_ar", internalField: "fullNameAr", required: false },
    { entity: "EMPLOYEE", externalField: "department_id", internalField: "departmentExternalId", required: false },
    { entity: "EMPLOYEE", externalField: "branch_id", internalField: "branchExternalId", required: false },
    { entity: "EMPLOYEE", externalField: "hr_job_title_id", internalField: "jobTitleExternalId", required: false },
    { entity: "EMPLOYEE", externalField: "staff_type", internalField: "staffType", required: false },
    { entity: "EMPLOYEE", externalField: "employment_status", internalField: "employmentStatus", required: false },
    { entity: "EMPLOYEE", externalField: "status", internalField: "status", required: true },
    { entity: "EMPLOYEE", externalField: "hire_date", internalField: "hireDate", required: false },
    { entity: "EMPLOYEE", externalField: "manager_id", internalField: "managerExternalId", required: false },
    { entity: "EMPLOYEE", externalField: "updated_at", internalField: "hrUpdatedAt", required: true },
    { entity: "EMPLOYEE", externalField: "event_version", internalField: "hrEventVersion", required: true },
  ];
  for (const m of hrMappings) {
    await prisma.hrFieldMapping.upsert({
      where: {
        entity_externalField: {
          entity: m.entity,
          externalField: m.externalField,
        },
      },
      update: {},
      create: m,
    });
  }

  // 9. Data Retention Policies (disabled by default until authorized)
  const retentions = [
    { dataset: "DEVICE_HEALTH", retainDays: 90 },
    { dataset: "METRICS", retainDays: 60 },
    { dataset: "NOTIFICATIONS", retainDays: 90 },
    { dataset: "REPORT_FILES", retainDays: 30 },
    { dataset: "JOB_ARCHIVE", retainDays: 14 },
    { dataset: "AUDIT_LOGS", retainDays: 1825 }, // 5 years
    { dataset: "RAW_EVENTS", retainDays: 1825 }, // 5 years
  ];
  for (const r of retentions) {
    await prisma.dataRetentionPolicy.upsert({
      where: { dataset: r.dataset },
      update: {},
      create: {
        dataset: r.dataset,
        retainDays: r.retainDays,
        enabled: false,
        requiresApproval: true,
      },
    });
  }

  // 10. Justified Scheduled Jobs Registry (§12)
  const scheduled = [
    {
      name: "sweeper.unprocessed_raw_events",
      queue: "proc.sweeper",
      cron: "*/15 * * * *",
      justification: "Crash recovery: re-enqueues any accepted PENDING/FAILED raw events older than 5 minutes",
      enabled: true,
    },
    {
      name: "coverage.daily_evaluation",
      queue: "proc.coverage_eval",
      cron: "15 4 * * *",
      justification: "Evaluates closed attendance windows once daily after business-day boundary",
      enabled: true,
    },
    {
      name: "retention.daily_cleanup",
      queue: "proc.retention",
      cron: "30 3 * * *",
      justification: "Purges expired report artifacts and metrics according to authorized retention policies",
      enabled: true,
    },
  ];
  for (const sj of scheduled) {
    await prisma.scheduledJob.upsert({
      where: { name: sj.name },
      update: { cron: sj.cron, justification: sj.justification },
      create: sj,
    });
  }

  // 11. System Import Templates
  const sysTemplates = [
    {
      id: "00000000-0000-7000-8000-000000000101",
      name: "ZKTeco Standard ATTLOG (.dat / .log)",
      format: "DAT",
      kind: "ATTENDANCE",
      delimiter: "\t",
      hasHeader: false,
      columnMapping: {
        pin: 0,
        timestamp: 1,
        deviceStatus: 2,
        verifyMethod: 3,
        workCode: 4,
      },
      statusMapping: { "0": "IN", "1": "OUT", "2": "TEMP_EXIT", "3": "TEMP_RETURN", "4": "IN", "5": "OUT" },
      isSystem: true,
    },
    {
      id: "00000000-0000-7000-8000-000000000102",
      name: "ZKBio Time Transaction CSV Export",
      format: "CSV",
      kind: "ATTENDANCE",
      delimiter: ",",
      hasHeader: true,
      columnMapping: {
        externalEventId: "id",
        pin: "emp_code",
        timestamp: "punch_time",
        rawStatus: "punch_state",
        verifyMethod: "verify_type",
        deviceSerial: "terminal_sn",
      },
      statusMapping: { "0": "IN", "1": "OUT", "I": "IN", "O": "OUT" },
      isSystem: true,
    },
  ];
  for (const t of sysTemplates) {
    await prisma.importTemplate.upsert({
      where: { id: t.id },
      update: {},
      create: {
        id: t.id,
        name: t.name,
        format: t.format,
        kind: t.kind,
        delimiter: t.delimiter,
        hasHeader: t.hasHeader,
        columnMapping: t.columnMapping,
        statusMapping: t.statusMapping,
        isSystem: true,
      },
    });
  }
}

export async function seedDevelopmentFixtures(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed synthetic development fixtures in production");
  }
  const { prisma } = initDb("web");

  // Primary Organization: Waly Al Ahd Hospital (configuration entity, not fake stats)
  const org = await prisma.organization.upsert({
    where: { code: "WALY-HOSP" },
    update: {},
    create: {
      code: "WALY-HOSP",
      nameEn: "Waly Al Ahd Hospital",
      nameAr: "مستشفى ولي العهد",
      legalName: "Waly Al Ahd Specialized Hospital",
      country: "EG",
      city: "Cairo",
      timezone: "Africa/Cairo",
      defaultLocale: "ar",
      weekStartsOn: 6,
      workingDays: [0, 1, 2, 3, 4],
      defaultWorkStart: "08:00",
      defaultWorkEnd: "16:00",
      businessDayBoundary: "00:00",
      reportHeader: "Waly Al Ahd Hospital — Workforce & Biometric Management",
      reportFooter: "Confidential — Generated by Waly Al Ahd Workforce System",
    },
  });

  // Main Branch & Clinic Branch
  const mainBranch = await prisma.branch.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "MAIN" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "MAIN",
      nameEn: "Main Hospital Campus",
      nameAr: "المقر الرئيسي للمستشفى",
      timezone: "Africa/Cairo",
      address: "Cairo, Egypt",
    },
  });

  const outBranch = await prisma.branch.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "CLINICS" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "CLINICS",
      nameEn: "Outpatient Clinics Center",
      nameAr: "مركز العيادات الخارجية",
      timezone: "Africa/Cairo",
      address: "Cairo, Egypt",
    },
  });

  // Departments
  const erDept = await prisma.department.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "ER" } },
    update: {},
    create: {
      organizationId: org.id,
      branchId: mainBranch.id,
      code: "ER",
      nameEn: "Emergency & Trauma",
      nameAr: "الطوارئ والحوادث",
    },
  });

  const nursingDept = await prisma.department.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "NURSING" } },
    update: {},
    create: {
      organizationId: org.id,
      branchId: mainBranch.id,
      code: "NURSING",
      nameEn: "Nursing Services",
      nameAr: "التمريض",
    },
  });

  await prisma.department.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "ADMIN" } },
    update: {},
    create: {
      organizationId: org.id,
      branchId: outBranch.id,
      code: "ADMIN",
      nameEn: "Hospital Administration",
      nameAr: "الإدارة",
    },
  });

  // Job Titles & Leave Types
  const nurseTitle = await prisma.jobTitle.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "RN" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "RN",
      nameEn: "Registered Nurse",
      nameAr: "ممرض قانوني",
    },
  });

  await prisma.leaveType.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "ANNUAL" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "ANNUAL",
      nameEn: "Annual Paid Leave",
      nameAr: "إجازة اعتيادية مدفوعة",
      isPaid: true,
    },
  });

  await prisma.leaveType.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "UNPAID" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "UNPAID",
      nameEn: "Unpaid Leave",
      nameAr: "إجازة بدون أجر",
      isPaid: false,
    },
  });

  // Working Calendar
  const cal = await prisma.workCalendar.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "EG-STD" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "EG-STD",
      name: "Standard Hospital Calendar (Sun–Thu)",
      workingDays: [0, 1, 2, 3, 4],
      timezone: "Africa/Cairo",
    },
  });

  // Default Attendance Policy + Version 1
  let policy = await prisma.attendancePolicy.findUnique({
    where: { organizationId_code: { organizationId: org.id, code: "POL-STD-8H" } },
  });
  if (!policy) {
    policy = await prisma.attendancePolicy.create({
      data: {
        organizationId: org.id,
        code: "POL-STD-8H",
        name: "Standard 8-Hour Hospital Policy",
        nameAr: "سياسة الدوام القياسي 8 ساعات",
        attendanceType: "SHIFT_BASED",
        currentVersion: 1,
        templateCode: "TPL_FIXED_ATTENDANCE",
      },
    });
    await prisma.attendancePolicyVersion.create({
      data: {
        policyId: policy.id,
        version: 1,
        status: "ACTIVE",
        config: PolicyConfigSchema.parse({}) as never,
        effectiveFrom: new Date("2026-01-01"),
        activatedAt: new Date(),
      },
    });
    await prisma.policyAssignment.create({
      data: {
        organizationId: org.id,
        policyId: policy.id,
        scopeType: "ORGANIZATION",
        scopeId: org.id,
        effectiveFrom: new Date("2026-01-01"),
      },
    });
    await prisma.organization.update({
      where: { id: org.id },
      data: { defaultPolicyId: policy.id, defaultCalendarId: cal.id },
    });
  }

  // Standard Shift Templates (Morning / Evening / Night)
  const shiftSeeds = [
    { code: "SH-MORN", name: "Morning Shift", nameAr: "الوردية الصباحية", start: "08:00", end: "16:00", cross: false, color: "#059669" },
    { code: "SH-EVEN", name: "Evening Shift", nameAr: "الوردية المسائية", start: "16:00", end: "00:00", cross: true, color: "#0284c7" },
    { code: "SH-NIGHT", name: "Night Shift", nameAr: "الوردية الليلية", start: "00:00", end: "08:00", cross: false, color: "#7c3aed" },
  ];
  for (const sh of shiftSeeds) {
    const existing = await prisma.shiftTemplate.findUnique({
      where: { organizationId_code: { organizationId: org.id, code: sh.code } },
    });
    if (!existing) {
      const created = await prisma.shiftTemplate.create({
        data: {
          organizationId: org.id,
          code: sh.code,
          name: sh.name,
          nameAr: sh.nameAr,
          color: sh.color,
          currentVersion: 1,
        },
      });
      await prisma.shiftTemplateVersion.create({
        data: {
          shiftTemplateId: created.id,
          version: 1,
          startTime: sh.start,
          endTime: sh.end,
          durationSeconds: 28_800,
          crossesMidnight: sh.cross,
          graceInSec: 900,
          effectiveFrom: new Date("2026-01-01"),
        },
      });
    }
  }

  // Dev Super Administrator Account (Better Auth compatible)
  const adminEmail = "admin@walyalahd.local";
  let adminUser = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!adminUser) {
    const userId = randomUUID();
    const passwordHash = await hashPassword("WalyAdmin#2026!");
    adminUser = await prisma.user.create({
      data: {
        id: userId,
        email: adminEmail,
        emailVerified: true,
        name: "System Administrator",
        displayNameAr: "مدير النظام",
        username: "admin",
        locale: "ar",
        isSuperAdmin: true,
        status: "ACTIVE",
      },
    });
    await prisma.account.create({
      data: {
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      },
    });
    const superRole = await prisma.role.findUnique({
      where: { code: "SUPER_ADMIN" },
    });
    if (superRole) {
      await prisma.userRoleAssignment.create({
        data: {
          userId,
          roleId: superRole.id,
          scopeType: "SYSTEM",
        },
      });
    }
  }

  // Synthetic dev employees (explicitly marked STANDALONE synthetic dev records)
  const syntheticEmployees = [
    { code: "SYN-1001", name: "Ahmed Hassan (Synthetic Dev)", nameAr: "أحمد حسن (بيانات تطوير)", deptId: erDept.id, pin: "1001" },
    { code: "SYN-1002", name: "Sara Mahmoud (Synthetic Dev)", nameAr: "سارة محمود (بيانات تطوير)", deptId: nursingDept.id, pin: "1002" },
  ];

  // Initial Hospital Biometric Devices (§04: IN-01 Attendance Entrance + OUT-01 Attendance Exit)
  const devDevices = [
    { code: "IN-01", name: "Attendance Entrance", serial: "WALY-IN-01", mode: "CHECK_IN_ONLY" as const },
    { code: "OUT-01", name: "Attendance Exit", serial: "WALY-OUT-01", mode: "CHECK_OUT_ONLY" as const },
  ];
  const createdDeviceIds: string[] = [];
  for (const dd of devDevices) {
    let dev = await prisma.device.findUnique({
      where: { organizationId_code: { organizationId: org.id, code: dd.code } },
    });
    if (!dev) {
      dev = await prisma.device.create({
        data: {
          organizationId: org.id,
          branchId: mainBranch.id,
          code: dd.code,
          name: dd.name,
          serialNumber: dd.serial,
          mode: dd.mode,
          connectionState: "NEVER_CONNECTED",
          timezone: "Africa/Cairo",
          currentConfigVersion: 1,
        },
      });
      await prisma.deviceConfigurationVersion.create({
        data: {
          deviceId: dev.id,
          version: 1,
          mode: dd.mode,
          timezone: "Africa/Cairo",
          branchId: mainBranch.id,
          snapshot: { code: dd.code, mode: dd.mode, serial: dd.serial },
          validFrom: new Date("2026-01-01T00:00:00Z"),
        },
      });
    }
    createdDeviceIds.push(dev.id);
  }

  for (const emp of syntheticEmployees) {
    let e = await prisma.employee.findUnique({
      where: { organizationId_employeeCode: { organizationId: org.id, employeeCode: emp.code } },
    });
    if (!e) {
      e = await prisma.employee.create({
        data: {
          organizationId: org.id,
          employeeCode: emp.code,
          fullName: emp.name,
          fullNameAr: emp.nameAr,
          branchId: mainBranch.id,
          departmentId: emp.deptId,
          jobTitleId: nurseTitle.id,
          origin: "STANDALONE",
          hireDate: new Date("2025-01-01"),
          calendarId: cal.id,
        },
      });
      for (const devId of createdDeviceIds) {
        await prisma.employeeDeviceMapping.create({
          data: {
            organizationId: org.id,
            employeeId: e.id,
            scopeType: "DEVICE",
            deviceId: devId,
            scopeKey: `D:${devId}`,
            pin: emp.pin,
            validFrom: new Date("2025-01-01T00:00:00Z"),
          },
        });
      }
    }
  }
}

async function main() {
  await bootstrapSystemCatalog();
  if (process.env.NODE_ENV !== "production") {
    await seedDevelopmentFixtures();
  }
  console.log("System catalog and synthetic development seed completed.");
}

const isDirectRun =
  process.argv[1]?.endsWith("seed.ts") ||
  process.argv[1]?.endsWith("prisma/seed.ts");

if (isDirectRun) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => closeDb());
}
