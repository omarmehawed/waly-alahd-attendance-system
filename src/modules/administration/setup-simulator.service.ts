import { z } from "zod";
import { getPrisma } from "@/infrastructure/db/prisma";
import { evaluateAttendanceWindow } from "@/modules/attendance-engine/engine";
import { recordAudit } from "@/modules/audit/service";
import { sha256Hex } from "@/security/crypto";
import { AppError } from "@/shared/api/kit";
import {
  CoverageCompletenessSchema,
  DeviceModeSchema,
  PolicyConfigSchema,
  PunchDirectionSchema,
  type CanonicalEngineInput,
  type CanonicalEngineOutput,
  type PolicyConfig,
  type ResolvedDeviceConfiguration,
} from "@/shared/contracts/attendance";
import {
  enumerateDatesInclusive,
  localDateAndHhMmToUtc,
} from "@/shared/time/timezone";
import type { AuthenticatedActor } from "@/security/rbac";

// =============================================================================
// §31 17-Step Initial Setup Wizard & §32 Pure In-Memory Rule Simulator Sandbox
// =============================================================================

export interface SetupStepDefinition {
  stepNumber: number;
  key: string;
  titleEn: string;
  titleAr: string;
  href: string;
  requiredForActivation: boolean;
}

export const SETUP_WIZARD_STEPS: SetupStepDefinition[] = [
  {
    stepNumber: 1,
    key: "STEP_01_ADMIN_ACCOUNT",
    titleEn: "Administrator Account",
    titleAr: "حساب مدير النظام",
    href: "/admin/users",
    requiredForActivation: true,
  },
  {
    stepNumber: 2,
    key: "STEP_02_ORG_INFO",
    titleEn: "Organization Information",
    titleAr: "بيانات المؤسسة",
    href: "/organization/info",
    requiredForActivation: true,
  },
  {
    stepNumber: 3,
    key: "STEP_03_TIMEZONE_LOCALE",
    titleEn: "Timezone & Language",
    titleAr: "المنطقة الزمنية واللغة",
    href: "/organization/info",
    requiredForActivation: true,
  },
  {
    stepNumber: 4,
    key: "STEP_04_BRANCHES",
    titleEn: "Branches Setup",
    titleAr: "إعداد الفروع",
    href: "/organization/branches",
    requiredForActivation: true,
  },
  {
    stepNumber: 5,
    key: "STEP_05_DEPARTMENTS",
    titleEn: "Departments Hierarchy",
    titleAr: "إعداد الأقسام",
    href: "/organization/departments",
    requiredForActivation: true,
  },
  {
    stepNumber: 6,
    key: "STEP_06_EMPLOYEES",
    titleEn: "Hospital HR Connection or Standalone Employees",
    titleAr: "ربط الموارد البشرية أو إضافة الموظفين",
    href: "/employees",
    requiredForActivation: true,
  },
  {
    stepNumber: 7,
    key: "STEP_07_ACTIVE_SOURCE",
    titleEn: "Select Active Attendance Source",
    titleAr: "اختيار مصدر بيانات الحضور النشط",
    href: "/sources",
    requiredForActivation: true,
  },
  {
    stepNumber: 8,
    key: "STEP_08_SOURCE_CONFIG",
    titleEn: "Configure Source Adapter",
    titleAr: "تهيئة موصل المصدر المختار",
    href: "/sources",
    requiredForActivation: true,
  },
  {
    stepNumber: 9,
    key: "STEP_09_DEVICES",
    titleEn: "Register Biometric Devices",
    titleAr: "تسجيل أجهزة البصمة",
    href: "/biometric/devices",
    requiredForActivation: false,
  },
  {
    stepNumber: 10,
    key: "STEP_10_DEVICE_MODES",
    titleEn: "Assign Device Operational Modes",
    titleAr: "تحديد أوضاع تشغيل الأجهزة",
    href: "/biometric/devices",
    requiredForActivation: false,
  },
  {
    stepNumber: 11,
    key: "STEP_11_MAPPINGS",
    titleEn: "Map Employees to Biometric PINs",
    titleAr: "ربط الموظفين بأرقام البصمة",
    href: "/biometric/employee-mapping",
    requiredForActivation: true,
  },
  {
    stepNumber: 12,
    key: "STEP_12_POLICIES",
    titleEn: "Configure Attendance Policies",
    titleAr: "إعداد سياسات الحضور والانصراف",
    href: "/workforce/policies",
    requiredForActivation: true,
  },
  {
    stepNumber: 13,
    key: "STEP_13_SHIFTS",
    titleEn: "Configure Shifts or Open Attendance",
    titleAr: "إعداد الورديات أو الدوام المفتوح",
    href: "/workforce/shifts",
    requiredForActivation: true,
  },
  {
    stepNumber: 14,
    key: "STEP_14_TEST_TRANSACTION",
    titleEn: "Test Biometric Transaction Ingestion",
    titleAr: "اختبار استقبال حركة بصمة",
    href: "/processing/simulator",
    requiredForActivation: false,
  },
  {
    stepNumber: 15,
    key: "STEP_15_CALC_PREVIEW",
    titleEn: "Preview Attendance Calculation",
    titleAr: "معاينة نتائج احتساب الحضور",
    href: "/processing/simulator",
    requiredForActivation: true,
  },
  {
    stepNumber: 16,
    key: "STEP_16_VERIFY_CONFIG",
    titleEn: "Pre-Flight Configuration Verification",
    titleAr: "التحقق الشامل من صحة الإعدادات",
    href: "/setup",
    requiredForActivation: true,
  },
  {
    stepNumber: 17,
    key: "STEP_17_ACTIVATE_PRODUCTION",
    titleEn: "Activate Production Attendance Processing",
    titleAr: "تفعيل المعالجة الفعلية للإنتاج",
    href: "/setup",
    requiredForActivation: true,
  },
];

export async function getSetupWizardStatus() {
  const prisma = getPrisma();
  const [
    setupState,
    activeSource,
    superAdminCount,
    org,
    branchCount,
    deptCount,
    employeeCount,
    hrConn,
    migrationBatchCount,
    deviceCount,
    mappingCount,
    activePolicyCount,
    shiftCount,
    publishedRosterCount,
    rawEventCount,
    calcRunCount,
    attendanceResultCount,
    resolvedExceptionCount,
    approvedPeriodCount,
    payrollExportCount,
    sources,
  ] = await Promise.all([
    prisma.setupState.findUnique({ where: { id: 1 } }),
    prisma.activeSourceConfiguration.findUnique({ where: { id: 1 } }),
    prisma.user.count({ where: { status: "ACTIVE", isSuperAdmin: true } }),
    prisma.organization.findFirst({ where: { status: "ACTIVE" } }),
    prisma.branch.count({ where: { status: "ACTIVE" } }),
    prisma.department.count({ where: { status: "ACTIVE" } }),
    prisma.employee.count({ where: { isActive: true } }),
    prisma.hospitalHrConnection.findFirst(),
    prisma.legacyMigrationBatch.count({ where: { stageStatus: { in: ["RECONCILED", "APPROVED"] } } }),
    prisma.device.count({ where: { status: "ACTIVE" } }),
    prisma.employeeDeviceMapping.count({ where: { validTo: null } }),
    prisma.attendancePolicyVersion.count({ where: { status: "ACTIVE" } }),
    prisma.shiftTemplate.count({ where: { status: "ACTIVE" } }),
    prisma.rosterAssignment.count({ where: { status: "PUBLISHED" } }),
    prisma.rawPunchEvent.count(),
    prisma.calculationRun.count(),
    prisma.attendanceResult.count(),
    prisma.attendanceException.count({ where: { status: "RESOLVED" } }),
    prisma.attendancePeriod.count({ where: { status: { in: ["APPROVED", "LOCKED", "EXPORTED"] } } }),
    prisma.payrollExportBatch.count(),
    prisma.integrationSource.findMany(),
  ]);

  const savedSteps = (setupState?.steps ?? {}) as Record<
    string,
    { done?: boolean; at?: string; by?: string }
  >;

  const selectedSourceObj = sources.find(
    (s) => s.kind === (activeSource?.mode as string),
  );

  const autoChecks: Record<string, { valid: boolean; detail: string }> = {
    STEP_01_ADMIN_ACCOUNT: {
      valid: superAdminCount > 0,
      detail: `${superAdminCount} active super administrator(s)`,
    },
    STEP_02_ORG_INFO: {
      valid: Boolean(org?.nameEn && org?.nameAr),
      detail: org ? `${org.nameEn} (${org.code})` : "No active organization",
    },
    STEP_03_TIMEZONE_LOCALE: {
      valid: Boolean(org?.timezone && org?.defaultLocale),
      detail: org
        ? `Timezone ${org.timezone}, Locale ${org.defaultLocale}`
        : "Missing timezone/locale",
    },
    STEP_04_BRANCHES: {
      valid: branchCount > 0,
      detail: `${branchCount} active branch(es)`,
    },
    STEP_05_DEPARTMENTS: {
      valid: deptCount > 0,
      detail: `${deptCount} active department(s)`,
    },
    STEP_06_EMPLOYEES: {
      valid: employeeCount > 0,
      detail: `${employeeCount} active employee(s)`,
    },
    STEP_07_ACTIVE_SOURCE: {
      valid: Boolean(activeSource && activeSource.mode !== "DISABLED"),
      detail: `Active source mode: ${activeSource?.mode ?? "DISABLED"}`,
    },
    STEP_08_SOURCE_CONFIG: {
      valid:
        activeSource?.mode === "MANUAL_FILE_IMPORT" ||
        Boolean(selectedSourceObj?.configured),
      detail: selectedSourceObj
        ? `${selectedSourceObj.name}: configured=${selectedSourceObj.configured}`
        : "Select an active source first",
    },
    STEP_09_DEVICES: {
      valid:
        activeSource?.mode === "MANUAL_FILE_IMPORT" || deviceCount > 0,
      detail: `${deviceCount} registered biometric device(s)`,
    },
    STEP_10_DEVICE_MODES: {
      valid:
        activeSource?.mode === "MANUAL_FILE_IMPORT" || deviceCount > 0,
      detail: `${deviceCount} device(s) with assigned operational mode`,
    },
    STEP_11_MAPPINGS: {
      valid: mappingCount > 0,
      detail: `${mappingCount} active employee biometric mapping(s)`,
    },
    STEP_12_POLICIES: {
      valid: activePolicyCount > 0,
      detail: `${activePolicyCount} active policy version(s)`,
    },
    STEP_13_SHIFTS: {
      valid: shiftCount > 0 || activePolicyCount > 0,
      detail: `${shiftCount} shift template(s), ${activePolicyCount} policy version(s)`,
    },
    STEP_14_TEST_TRANSACTION: {
      valid:
        rawEventCount > 0 || Boolean(savedSteps.STEP_14_TEST_TRANSACTION?.done),
      detail:
        rawEventCount > 0
          ? `${rawEventCount} raw event(s) present`
          : "Run simulator or ingest test punch",
    },
    STEP_15_CALC_PREVIEW: {
      valid: Boolean(savedSteps.STEP_15_CALC_PREVIEW?.done) || rawEventCount > 0,
      detail: savedSteps.STEP_15_CALC_PREVIEW?.done
        ? "Calculation preview verified"
        : "Preview calculation in simulator or wizard",
    },
    STEP_16_VERIFY_CONFIG: {
      valid: false, // computed below
      detail: "",
    },
    STEP_17_ACTIVATE_PRODUCTION: {
      valid: Boolean(activeSource?.productionProcessingEnabled),
      detail: activeSource?.productionProcessingEnabled
        ? "Production attendance processing is ACTIVE"
        : "Production processing not yet activated",
    },
  };

  const blockers: Array<{ stepKey: string; titleEn: string; reason: string }> = [];
  for (const step of SETUP_WIZARD_STEPS) {
    if (
      step.key === "STEP_16_VERIFY_CONFIG" ||
      step.key === "STEP_17_ACTIVATE_PRODUCTION"
    ) {
      continue;
    }
    const check = autoChecks[step.key]!;
    // §01 Mandatory steps MUST validate actual database records — manual marking CANNOT bypass them!
    if (step.requiredForActivation && !check.valid) {
      blockers.push({
        stepKey: step.key,
        titleEn: step.titleEn,
        reason: check.detail,
      });
    }
  }

  // Mandatory hard invariants that manual step marking CANNOT bypass (§01 & §31):
  const hardBlockers: string[] = [];
  if (!org) hardBlockers.push("Active Organization record is missing");
  if (branchCount === 0) hardBlockers.push("At least 1 active Branch is required");
  if (deptCount === 0) hardBlockers.push("At least 1 active Department is required");
  if (employeeCount === 0)
    hardBlockers.push("At least 1 active Employee is required");
  if (activePolicyCount === 0)
    hardBlockers.push("At least 1 ACTIVE AttendancePolicyVersion is required");
  if (!activeSource || activeSource.mode === "DISABLED") {
    hardBlockers.push(
      "Active attendance source mode cannot be DISABLED when activating production processing",
    );
  }
  if (
    (activeSource?.mode === "ADMS_PUSH" ||
      activeSource?.mode === "ZKBIO_TIME") &&
    deviceCount === 0
  ) {
    hardBlockers.push(
      `At least 1 registered biometric Device is required for ${activeSource.mode}`,
    );
  }

  autoChecks.STEP_16_VERIFY_CONFIG = {
    valid: hardBlockers.length === 0,
    detail:
      hardBlockers.length === 0
        ? "All mandatory pre-flight checks passed"
        : `${hardBlockers.length} pre-flight check(s) pending`,
  };

  const steps = SETUP_WIZARD_STEPS.map((def) => {
    const check = autoChecks[def.key]!;
    const manual = savedSteps[def.key];
    const isComplete = def.requiredForActivation
      ? Boolean(check.valid)
      : Boolean(check.valid || manual?.done);
    return {
      ...def,
      done: isComplete,
      autoValid: check.valid,
      detail: check.detail,
      completedAt: manual?.at ?? null,
      completedBy: manual?.by ?? null,
    };
  });

  // §01 Guided 16-Step Operational Workflow with live DB validation & dependency graph
  const rawWorkflow = [
    {
      number: 1,
      key: "OP_01_ORG",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/organization/info",
      mandatory: true,
      isComplete: Boolean(org && branchCount > 0 && deptCount > 0),
      dependsOn: [] as string[],
      titleEn: "Organization Configuration",
      titleAr: "إعداد المؤسسة والفروع والأقسام",
      moduleEn: "Organization & Branches",
      moduleAr: "المؤسسة والفروع",
      whatEn: "Configure hospital identity, Africa/Cairo timezone, branches, and clinical/administrative departments.",
      whatAr: "ضبط بيانات المستشفى والمنطقة الزمنية (Africa/Cairo) وإضافة الفروع والأقسام الطبية والإدارية.",
      whyEn: "Defines local business day boundaries, working days, and organizational hierarchy for permissions and reports.",
      whyAr: "يحدد حدود يوم العمل المحلي وأيام الدوام والهيكل الإداري للصلاحيات والتقارير.",
      dataEn: `Organization: ${org ? org.code : "Missing"}, Branches: ${branchCount}, Departments: ${deptCount}`,
      dataAr: `المؤسسة: ${org ? org.nameAr : "غير متوفرة"}، الفروع: ${branchCount}، الأقسام: ${deptCount}`,
      nextEn: "Proceed to connect Hospital HR or migrate legacy records.",
      nextAr: "انتقل لربط نظام شؤون الموظفين أو ترحيل البيانات التاريخية.",
    },
    {
      number: 2,
      key: "OP_02_HR_CONNECTION",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/integrations/hospital-hr",
      mandatory: false,
      isComplete: Boolean(hrConn?.lastSyncAt || employeeCount > 0),
      dependsOn: ["OP_01_ORG"],
      titleEn: "Hospital HR Connection",
      titleAr: "الربط مع نظام الموارد البشرية للمستشفى",
      moduleEn: "Hospital HR Integration Center",
      moduleAr: "مركز تكامل الموارد البشرية",
      whatEn: "Configure external HMS API URL & encrypted credentials or upload a signed HMS employee export.",
      whatAr: "تهيئة رابط واجهة نظام المستشفى ومفاتيح التشفير أو استيراد حزمة الموظفين الموقعة.",
      whyEn: "Keeps employee master identity, job titles, and department transfers synchronized without manual duplication.",
      whyAr: "يحافظ على تطابق بيانات الموظفين والمسميات الوظيفية والتنقلات تلقائياً دون تكرار يدوي.",
      dataEn: hrConn?.lastSyncAt ? "HMS synchronized" : `${employeeCount} local employee(s)`,
      dataAr: hrConn?.lastSyncAt ? "تمت المزامنة مع نظام المستشفى" : `${employeeCount} موظف مسجل`,
      nextEn: "Run Historical Data Migration if legacy attendance exists, or verify Employee Directory.",
      nextAr: "نفذ ترحيل البيانات التاريخية إن وجدت، أو انتقل لمراجعة دليل الموظفين.",
    },
    {
      number: 3,
      key: "OP_03_LEGACY_MIGRATION",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/admin/migration",
      mandatory: false,
      isComplete: migrationBatchCount > 0,
      dependsOn: ["OP_01_ORG"],
      titleEn: "Historical Data Migration",
      titleAr: "ترحيل البيانات التاريخية من النظام السابق",
      moduleEn: "Legacy Data Migration Center",
      moduleAr: "مركز ترحيل البيانات التاريخية",
      whatEn: "Import legacy schedules, raw biometric punches (Layer A), and historical attendance results (Layer B).",
      whatAr: "استيراد الجداول السابقة وحركات البصمة الخام (الطبقة أ) وأرشيف نتائج الحضور التاريخية (الطبقة ب).",
      whyEn: "Preserves historical attendance and finalized payroll records in an immutable archive without recalculating them automatically.",
      whyAr: "يحفظ سجل الحضور السابق والرواتب المعتمدة في أرشيف غير قابل للتغيير دون إعادة احتساب تلقائية.",
      dataEn: `${migrationBatchCount} reconciled/approved migration batch(es)`,
      dataAr: `${migrationBatchCount} دفعة ترحيل مطابقة أو معتمدة`,
      nextEn: "Verify imported and active employees in the Employee Directory.",
      nextAr: "راجع بيانات الموظفين وأنماط دوامهم في دليل الموظفين.",
    },
    {
      number: 4,
      key: "OP_04_EMPLOYEES",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/employees",
      mandatory: true,
      isComplete: employeeCount > 0,
      dependsOn: ["OP_01_ORG"],
      titleEn: "Employee Directory Verification",
      titleAr: "مراجعة واعتماد دليل الموظفين",
      moduleEn: "Employees",
      moduleAr: "دليل الموظفين",
      whatEn: "Verify active employees, departments, and working modes (Scheduled Roster vs Flexible vs Open).",
      whatAr: "التحقق من الموظفين النشطين وأقسامهم وأنماط دوامهم (مجدول بالورديات أو مرن أو مفتوح).",
      whyEn: "Every biometric punch and attendance calculation resolves against verified employee profiles.",
      whyAr: "تعتمد جميع عمليات ربط البصمة واحتساب الحضور على ملفات الموظفين المعتمدة.",
      dataEn: `${employeeCount} active employee(s)`,
      dataAr: `${employeeCount} موظف نشط`,
      nextEn: "Configure Attendance Policies.",
      nextAr: "انتقل إلى إعداد سياسات الحضور والانصراف.",
    },
    {
      number: 5,
      key: "OP_05_POLICIES",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/workforce/policies",
      mandatory: true,
      isComplete: activePolicyCount > 0,
      dependsOn: ["OP_01_ORG"],
      titleEn: "Attendance Policy Configuration",
      titleAr: "إعداد سياسات الحضور والانصراف",
      moduleEn: "Policies & Rules",
      moduleAr: "السياسات والقواعد",
      whatEn: "Configure grace periods, overtime rules, break handling, and absence evaluation windows.",
      whatAr: "ضبط فترات السماح وقواعد العمل الإضافي والاستراحات وضوابط احتساب الغياب.",
      whyEn: "Governs deterministic lateness, early departure, overtime, and incomplete punch handling.",
      whyAr: "تحكم طريقة احتساب التأخير والانصراف المبكر والإضافي والبصمات الناقصة بدقة.",
      dataEn: `${activePolicyCount} active policy version(s)`,
      dataAr: `${activePolicyCount} إصدار سياسة نشط`,
      nextEn: "Create hospital Shift Templates.",
      nextAr: "انتقل إلى إعداد قوالب الورديات.",
    },
    {
      number: 6,
      key: "OP_06_SHIFT_TEMPLATES",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/workforce/shifts?tab=templates",
      mandatory: true,
      isComplete: shiftCount > 0,
      dependsOn: ["OP_05_POLICIES"],
      titleEn: "Shift Template Configuration",
      titleAr: "إعداد قوالب الورديات والمناوبات",
      moduleEn: "Shifts & Scheduling",
      moduleAr: "الورديات وجداول الدوام",
      whatEn: "Define morning, evening, night, 12h clinical, and 24h resident duty shift templates.",
      whatAr: "تعريف قوالب الورديات الصباحية والمسائية والليلية ومناوبات 12 و24 ساعة الطبية.",
      whyEn: "Provides reusable, versioned shift windows for the Split-Screen Roster Board.",
      whyAr: "توفر قوالب زمنية موحدة ومؤرخة لاستخدامها في لوحة الجدولة المقسمة.",
      dataEn: `${shiftCount} active shift template(s)`,
      dataAr: `${shiftCount} قالب وردية نشط`,
      nextEn: "Assign and publish schedules on the Split-Screen Roster Board.",
      nextAr: "انتقل لجدولة الموظفين ونشر الجدول في لوحة الورديات.",
    },
    {
      number: 7,
      key: "OP_07_SCHEDULING",
      area: "DAILY_OPERATIONS",
      href: "/workforce/shifts?tab=rosterBoard",
      mandatory: false,
      isComplete: publishedRosterCount > 0 || employeeCount > 0,
      dependsOn: ["OP_04_EMPLOYEES", "OP_06_SHIFT_TEMPLATES"],
      titleEn: "Workforce Scheduling",
      titleAr: "جدولة القوى العاملة ونشر الجداول",
      moduleEn: "Split-Screen Roster Board",
      moduleAr: "لوحة الجدولة المقسمة",
      whatEn: "Assign shifts, days off, or flexible arrangements and publish the roster.",
      whatAr: "تعيين الورديات وأيام الراحة أو الدوام المرن ثم نشر الجدول رسمياً.",
      whyEn: "The Attendance Engine evaluates scheduled staff against PUBLISHED roster assignments.",
      whyAr: "يعتمد محرك الحضور على الجداول المنشورة (PUBLISHED) لاحتساب الالتزام بالوردية.",
      dataEn: `${publishedRosterCount} published roster assignment(s)`,
      dataAr: `${publishedRosterCount} تعيين جدول منشور`,
      nextEn: "Register Biometric Devices.",
      nextAr: "انتقل إلى تسجيل أجهزة البصمة.",
    },
    {
      number: 8,
      key: "OP_08_DEVICES",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/biometric/devices",
      mandatory: activeSource?.mode === "ADMS_PUSH" || activeSource?.mode === "ZKBIO_TIME",
      isComplete: activeSource?.mode === "MANUAL_FILE_IMPORT" || deviceCount > 0,
      dependsOn: ["OP_01_ORG"],
      titleEn: "Biometric Device Registration",
      titleAr: "تسجيل أجهزة البصمة وتحديد أوضاعها",
      moduleEn: "Biometric Devices",
      moduleAr: "أجهزة البصمة",
      whatEn: "Register ZKTeco terminals with serial numbers, branches, and IN/OUT operational modes.",
      whatAr: "تسجيل أجهزة البصمة بأرقامها التسلسلية وفروعها وأوضاع الدخول والخروج.",
      whyEn: "Authenticates terminal pushes and resolves punch directions accurately.",
      whyAr: "يتيح التعرف على الجهاز وتحديد اتجاه البصمة (دخول/خروج) بدقة.",
      dataEn: `${deviceCount} active biometric device(s)`,
      dataAr: `${deviceCount} جهاز بصمة نشط`,
      nextEn: "Map employee biometric PINs.",
      nextAr: "انتقل إلى ربط أرقام البصمة بالموظفين.",
    },
    {
      number: 9,
      key: "OP_09_PIN_MAPPING",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/employees?tab=biometricMapping",
      mandatory: true,
      isComplete: mappingCount > 0,
      dependsOn: ["OP_04_EMPLOYEES"],
      titleEn: "Employee PIN Mapping",
      titleAr: "ربط أرقام البصمة بالموظفين",
      moduleEn: "Employees → Biometric Mapping",
      moduleAr: "ربط أرقام البصمة",
      whatEn: "Link each employee to their device or namespace PIN with effective dates.",
      whatAr: "ربط كل موظف برقم البصمة الخاص به على الجهاز أو المصدر مع تاريخ السريان.",
      whyEn: "Prevents unknown-PIN quarantines and ensures punches attach to the right employee.",
      whyAr: "يمنع عزل البصمات المجهولة ويضمن نسبتها للموظف الصحيح.",
      dataEn: `${mappingCount} active PIN mapping(s)`,
      dataAr: `${mappingCount} ربط رقم بصمة نشط`,
      nextEn: "Select the exclusive Attendance Data Source.",
      nextAr: "انتقل لاختيار مصدر بيانات الحضور الحصري.",
    },
    {
      number: 10,
      key: "OP_10_SOURCE_SELECTION",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/sources",
      mandatory: true,
      isComplete: Boolean(activeSource && activeSource.mode !== "DISABLED"),
      dependsOn: ["OP_08_DEVICES"],
      titleEn: "Attendance Source Selection",
      titleAr: "اختيار وتفعيل مصدر بيانات الحضور",
      moduleEn: "Data Sources",
      moduleAr: "مصادر البيانات",
      whatEn: "Select one exclusive live source: ZKBio Time, ADMS Direct Push, or Manual File Import.",
      whatAr: "اختيار مصدر حي واحد حصري: ZKBio Time أو الدفع المباشر ADMS أو الاستيراد اليدوي للملفات.",
      whyEn: "Database-level SourceGuard prevents duplicate ingestion from competing active adapters.",
      whyAr: "يمنع ازدواجية الحركات عبر ضمان عمل مصدر حي واحد فقط في كل لحظة.",
      dataEn: `Active mode: ${activeSource?.mode ?? "DISABLED"}`,
      dataAr: `الوضع الحالي: ${activeSource?.mode ?? "DISABLED"}`,
      nextEn: "Run a zero-write Test Attendance Calculation in the Simulator.",
      nextAr: "انتقل لتجربة احتساب الحضور في محاكي القواعد.",
    },
    {
      number: 11,
      key: "OP_11_TEST_CALCULATION",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/processing/recalculation?tab=simulator",
      mandatory: true,
      isComplete: Boolean(savedSteps.STEP_15_CALC_PREVIEW?.done || calcRunCount > 0 || rawEventCount > 0),
      dependsOn: ["OP_05_POLICIES", "OP_06_SHIFT_TEMPLATES"],
      titleEn: "Test Attendance Calculation",
      titleAr: "اختبار ومعاينة احتساب الحضور",
      moduleEn: "Rule & Policy Simulator",
      moduleAr: "محاكي السياسات والقواعد",
      whatEn: "Simulate check-in/out punches against policies and shifts before enabling live production.",
      whatAr: "محاكاة بصمات الدخول والخروج مقابل السياسات والورديات قبل التفعيل الفعلي.",
      whyEn: "Confirms grace periods, overtime, and night-shift boundaries produce expected results.",
      whyAr: "يتحقق من صحة احتساب السماح والإضافي والمناوبات الليلية دون التأثير على قاعدة البيانات.",
      dataEn: `${calcRunCount} calculation/preview run(s)`,
      dataAr: `${calcRunCount} عملية احتساب أو معاينة`,
      nextEn: "Activate Production Processing below.",
      nextAr: "قم بتفعيل المعالجة الفعلية للإنتاج.",
    },
    {
      number: 12,
      key: "OP_12_PRODUCTION_ACTIVATION",
      area: "INITIAL_SETUP_MIGRATION",
      href: "/setup",
      mandatory: true,
      isComplete: Boolean(activeSource?.productionProcessingEnabled),
      dependsOn: ["OP_01_ORG", "OP_04_EMPLOYEES", "OP_05_POLICIES", "OP_09_PIN_MAPPING", "OP_10_SOURCE_SELECTION"],
      titleEn: "Production Activation",
      titleAr: "تفعيل المعالجة الفعلية للإنتاج",
      moduleEn: "Guided Setup Wizard",
      moduleAr: "معالج الإعداد والتشغيل",
      whatEn: "Pass all mandatory DB pre-flight checks and enable live attendance processing.",
      whatAr: "اجتياز جميع فحوصات الجاهزية الإلزامية وتفعيل المعالجة الحية للحضور.",
      whyEn: "Transitions the system from initial configuration into live hospital operation.",
      whyAr: "ينقل النظام رسمياً من مرحلة التهيئة إلى التشغيل الفعلي اليومي.",
      dataEn: activeSource?.productionProcessingEnabled ? "ACTIVE" : "STANDBY",
      dataAr: activeSource?.productionProcessingEnabled ? "مفعّل للإنتاج" : "في وضع الاستعداد",
      nextEn: "Monitor Daily Attendance.",
      nextAr: "ابدأ متابعة الحضور اليومي.",
    },
    {
      number: 13,
      key: "OP_13_DAILY_REVIEW",
      area: "DAILY_OPERATIONS",
      href: "/attendance/daily",
      mandatory: false,
      isComplete: attendanceResultCount > 0,
      dependsOn: ["OP_12_PRODUCTION_ACTIVATION"],
      titleEn: "Daily Attendance Review",
      titleAr: "المراجعة اليومية للحضور والانصراف",
      moduleEn: "Attendance Workspace",
      moduleAr: "سجل الحضور اليومي",
      whatEn: "Review daily check-ins, work sessions, late arrivals, and incomplete shifts.",
      whatAr: "متابعة حركات الحضور اليومية وجلسات العمل والتأخيرات والورديات غير المكتملة.",
      whyEn: "Gives department supervisors and HR visibility into daily hospital staffing compliance.",
      whyAr: "يمنح إدارة الموارد البشرية ورؤساء الأقسام رؤية يومية فورية لانضباط الدوام.",
      dataEn: `${attendanceResultCount} calculated attendance record(s)`,
      dataAr: `${attendanceResultCount} سجل حضور محتسب`,
      nextEn: "Resolve open Attendance Exceptions & Corrections.",
      nextAr: "انتقل لمعالجة الاستثناءات والتسويات اليومية.",
    },
    {
      number: 14,
      key: "OP_14_EXCEPTION_RESOLUTION",
      area: "DAILY_OPERATIONS",
      href: "/processing/exceptions",
      mandatory: false,
      isComplete: resolvedExceptionCount > 0 || attendanceResultCount > 0,
      dependsOn: ["OP_13_DAILY_REVIEW"],
      titleEn: "Exception Resolution",
      titleAr: "معالجة الاستثناءات والتسويات اليدوية",
      moduleEn: "Exceptions & Approvals",
      moduleAr: "الاستثناءات والاعتمادات",
      whatEn: "Resolve missing punches, approve manual time adjustments, and review overtime.",
      whatAr: "معالجة البصمات الناقصة واعتماد التسويات اليدوية ومراجعة ساعات العمل الإضافي.",
      whyEn: "Ensures zero unresolved anomalies remain before closing the monthly payroll period.",
      whyAr: "يضمن خلو السجلات من أي نواقص معلقة قبل إقفال الشهر المالي.",
      dataEn: `${resolvedExceptionCount} resolved exception(s)`,
      dataAr: `${resolvedExceptionCount} استثناء تمت معالجته`,
      nextEn: "Confirm Data Coverage and approve the Monthly Attendance Period.",
      nextAr: "أكد تغطية البيانات ثم اعتمد الفترة الشهرية.",
    },
    {
      number: 15,
      key: "OP_15_MONTHLY_APPROVAL",
      area: "MONTHLY_PAYROLL",
      href: "/processing/periods",
      mandatory: false,
      isComplete: approvedPeriodCount > 0,
      dependsOn: ["OP_14_EXCEPTION_RESOLUTION"],
      titleEn: "Monthly Attendance Approval",
      titleAr: "اعتماد وإقفال فترة الحضور الشهرية",
      moduleEn: "Attendance Periods & Payroll Readiness",
      moduleAr: "فترات الحضور وجاهزية الرواتب",
      whatEn: "Verify Data Coverage completeness, validate payroll readiness, and lock the period.",
      whatAr: "التحقق من اكتمال تغطية البيانات وفحص جاهزية الرواتب ثم اعتماد وإقفال الفترة.",
      whyEn: "Freezes verified monthly attendance figures against accidental retroactive edits.",
      whyAr: "يثبت أرقام الحضور الشهرية المعتمدة ويحميها من أي تعديلات لاحقة غير مصرح بها.",
      dataEn: `${approvedPeriodCount} approved/locked period(s)`,
      dataAr: `${approvedPeriodCount} فترة معتمدة أو مقفلة`,
      nextEn: "Export the approved Payroll Summary.",
      nextAr: "انتقل لتصدير ملخص الرواتب المعتمد.",
    },
    {
      number: 16,
      key: "OP_16_PAYROLL_EXPORT",
      area: "MONTHLY_PAYROLL",
      href: "/integrations/hospital-hr?tab=hospitalPayroll",
      mandatory: false,
      isComplete: payrollExportCount > 0,
      dependsOn: ["OP_15_MONTHLY_APPROVAL"],
      titleEn: "Payroll Summary Export",
      titleAr: "تصدير ملخص الحضور المعتمد للرواتب",
      moduleEn: "Hospital Payroll Integration & Reports",
      moduleAr: "تكامل الرواتب والتقارير",
      whatEn: "Dispatch idempotent signed payroll summaries to HMS or export XLSX/CSV/PDF reports.",
      whatAr: "إرسال ملخص الحضور الموقع إلى نظام رواتب المستشفى أو تصديره بصيغ XLSX وCSV وPDF.",
      whyEn: "Delivers verified worked hours, absences, lateness, and approved overtime for financial payroll.",
      whyAr: "يسلّم ساعات العمل والغياب والتأخير والإضافي المعتمد لإدارة الرواتب المالية بدقة.",
      dataEn: `${payrollExportCount} payroll export batch(es)`,
      dataAr: `${payrollExportCount} دفعة تصدير رواتب`,
      nextEn: "Monthly cycle complete.",
      nextAr: "اكتملت الدورة التشغيلية الشهرية بنجاح.",
    },
  ];

  const wfMap = new Map(rawWorkflow.map((w) => [w.key, w]));
  const operationalWorkflow = rawWorkflow.map((w) => ({
    ...w,
    missingDependencies: w.dependsOn
      .map((depKey) => wfMap.get(depKey))
      .filter((dep) => dep && !dep.isComplete)
      .map((dep) => ({
        key: dep!.key,
        titleEn: dep!.titleEn,
        titleAr: dep!.titleAr,
      })),
  }));

  return {
    completed: Boolean(setupState?.completed),
    completedAt: setupState?.completedAt ?? null,
    productionProcessingEnabled: Boolean(
      activeSource?.productionProcessingEnabled,
    ),
    activeSourceMode: activeSource?.mode ?? "DISABLED",
    readyToActivate: hardBlockers.length === 0,
    hardBlockers,
    blockers,
    steps,
    operationalWorkflow,
  };
}

export async function markSetupWizardStep(
  actor: AuthenticatedActor,
  input: { stepKey: string; done: boolean; notes?: string },
) {
  const stepDef = SETUP_WIZARD_STEPS.find((s) => s.key === input.stepKey);
  if (!stepDef) {
    throw new AppError("INVALID_SETUP_STEP", "Unknown setup wizard step", 400);
  }

  if (input.done && stepDef.requiredForActivation) {
    const current = await getSetupWizardStatus();
    const liveStep = current.steps.find((s) => s.key === input.stepKey);
    if (!liveStep?.autoValid) {
      throw new AppError(
        "MANDATORY_STEP_DB_VALIDATION_FAILED",
        `Cannot manually mark mandatory step '${stepDef.titleEn}' complete until required database records exist (${liveStep?.detail ?? "incomplete"})`,
        422,
      );
    }
  }

  const prisma = getPrisma();
  const state = await prisma.setupState.findUnique({ where: { id: 1 } });
  const currentSteps = ((state?.steps ?? {}) as Record<string, unknown>) || {};
  const nextSteps = {
    ...currentSteps,
    [input.stepKey]: {
      done: input.done,
      at: new Date().toISOString(),
      by: actor.userId,
      notes: input.notes ?? null,
    },
  };

  await prisma.setupState.upsert({
    where: { id: 1 },
    update: { steps: nextSteps as never },
    create: { id: 1, completed: false, steps: nextSteps as never },
  });

  await recordAudit({
    actorId: actor.userId,
    action: "setup.step.update",
    entityType: "SetupState",
    entityId: "1",
    after: { stepKey: input.stepKey, done: input.done },
  });

  return getSetupWizardStatus();
}

export async function activateProductionProcessing(
  actor: AuthenticatedActor,
  input: { reason?: string },
) {
  const status = await getSetupWizardStatus();
  if (!status.readyToActivate) {
    throw new AppError(
      "SETUP_VALIDATION_FAILED",
      "Cannot activate production processing while mandatory configuration checks fail",
      422,
      { hardBlockers: status.hardBlockers },
    );
  }

  const prisma = getPrisma();
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.activeSourceConfiguration.update({
      where: { id: 1 },
      data: {
        productionProcessingEnabled: true,
        activatedAt: now,
        activatedBy: actor.userId,
      },
    });

    const cur = await tx.setupState.findUnique({ where: { id: 1 } });
    const stepsObj = ((cur?.steps ?? {}) as Record<string, unknown>) || {};
    await tx.setupState.upsert({
      where: { id: 1 },
      update: {
        completed: true,
        completedAt: now,
        steps: {
          ...stepsObj,
          STEP_16_VERIFY_CONFIG: {
            done: true,
            at: now.toISOString(),
            by: actor.userId,
          },
          STEP_17_ACTIVATE_PRODUCTION: {
            done: true,
            at: now.toISOString(),
            by: actor.userId,
          },
        } as never,
      },
      create: {
        id: 1,
        completed: true,
        completedAt: now,
        steps: {
          STEP_17_ACTIVATE_PRODUCTION: {
            done: true,
            at: now.toISOString(),
            by: actor.userId,
          },
        } as never,
      },
    });
  });

  await recordAudit({
    actorId: actor.userId,
    action: "setup.activate_production",
    entityType: "ActiveSourceConfiguration",
    entityId: "1",
    after: {
      productionProcessingEnabled: true,
      activeSourceMode: status.activeSourceMode,
      reason: input.reason ?? "Setup Wizard completed",
    },
  });

  return getSetupWizardStatus();
}

// =============================================================================
// §32 Pure In-Memory Rule Simulator Sandbox + Side-by-Side Policy Comparison
// =============================================================================

export const RuleSimulationRequestSchema = z.object({
  timezone: z.string().default("Africa/Cairo"),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  evaluationTimeUtc: z.string().datetime({ offset: true }).optional(),
  completeness: CoverageCompletenessSchema.default("VERIFIED_COMPLETE"),
  employee: z
    .object({
      employeeCode: z.string().default("SIM-EMP-001"),
      employmentStatus: z
        .enum(["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED", "RETIRED", "UNKNOWN"])
        .default("ACTIVE"),
      isActive: z.boolean().default(true),
      hireDate: z.string().nullable().default(null),
      terminationDate: z.string().nullable().default(null),
    })
    .default({
      employeeCode: "SIM-EMP-001",
      employmentStatus: "ACTIVE",
      isActive: true,
      hireDate: null,
      terminationDate: null,
    }),
  devices: z
    .array(
      z.object({
        deviceId: z.string(),
        deviceCode: z.string(),
        mode: DeviceModeSchema,
        statusMapping: z.record(z.string(), PunchDirectionSchema).default({}),
      }),
    )
    .default([
      {
        deviceId: "dev-gate-1",
        deviceCode: "GATE-1-IN",
        mode: "CHECK_IN_ONLY",
        statusMapping: {},
      },
      {
        deviceId: "dev-gate-2",
        deviceCode: "GATE-2-OUT",
        mode: "CHECK_OUT_ONLY",
        statusMapping: {},
      },
      {
        deviceId: "dev-break",
        deviceCode: "CANTEEN-BREAK",
        mode: "RESPECT_DEVICE_STATUS",
        statusMapping: {
          BREAK_START: "BREAK_START",
          BREAK_END: "BREAK_END",
        },
      },
    ]),
  punches: z.array(
    z.object({
      id: z.string().optional(),
      deviceId: z.string().nullable().default("dev-gate-1"),
      localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      localTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/).optional(),
      occurredAtUtc: z.string().datetime({ offset: true }).optional(),
      rawStatus: z.string().nullable().default(null),
    }),
  ),
  shifts: z
    .array(
      z.object({
        businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        shiftCode: z.string().default("MORNING"),
        startLocal: z.string().regex(/^\d{2}:\d{2}$/),
        endLocal: z.string().regex(/^\d{2}:\d{2}$/),
        crossesMidnight: z.boolean().default(false),
        graceInSec: z.number().int().min(0).default(900),
        graceOutSec: z.number().int().min(0).default(0),
      }),
    )
    .default([]),
  holidays: z
    .array(
      z.object({
        name: z.string(),
        dateFrom: z.string(),
        dateTo: z.string(),
        isPaid: z.boolean().default(true),
      }),
    )
    .default([]),
  leaves: z
    .array(
      z.object({
        dateFrom: z.string(),
        dateTo: z.string(),
        isPaid: z.boolean().default(true),
      }),
    )
    .default([]),
  policyA: z.object({
    label: z.string().default("Policy A"),
    config: PolicyConfigSchema,
  }),
  policyB: z
    .object({
      label: z.string().default("Policy B"),
      config: PolicyConfigSchema,
    })
    .optional(),
});

export type RuleSimulationRequest = z.infer<typeof RuleSimulationRequestSchema>;

function localDateTimeWithSecondsToUtc(
  ymd: string,
  hms: string,
  tz: string,
): Date {
  const parts = hms.split(":");
  const hhmm = `${parts[0]}:${parts[1]}`;
  const sec = parts[2] ? Number(parts[2]) : 0;
  const base = localDateAndHhMmToUtc(ymd, hhmm, tz);
  return new Date(base.getTime() + sec * 1000);
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

function buildSimulationEngineInput(
  req: RuleSimulationRequest,
  policyLabel: string,
  policyConfig: PolicyConfig,
): CanonicalEngineInput {
  const tz = req.timezone;
  const dates = enumerateDatesInclusive(req.dateFrom, req.dateTo);
  const orgId = "00000000-0000-0000-0000-000000000001";
  const empId = "00000000-0000-0000-0000-000000000099";

  const devicesById: Record<string, ResolvedDeviceConfiguration> = {};
  for (const d of req.devices) {
    devicesById[d.deviceId] = {
      deviceId: d.deviceId,
      deviceCode: d.deviceCode,
      serialNumber: `SIM-${d.deviceCode}`,
      branchId: null,
      groupIds: [],
      timezone: tz,
      mode: d.mode,
      statusMapping: d.statusMapping,
      configVersionId: `sim-cfg-${d.deviceId}`,
      configVersion: 1,
      isActive: true,
      maxClockDriftSeconds: 300,
    };
  }

  const rawEvents = req.punches.map((p, idx) => {
    const occurredDate = p.occurredAtUtc
      ? new Date(p.occurredAtUtc)
      : localDateTimeWithSecondsToUtc(
          p.localDate ?? req.dateFrom,
          p.localTime ?? "08:00:00",
          tz,
        );
    const occurredIso = occurredDate.toISOString();
    const id = p.id ?? `sim-raw-${idx + 1}`;
    return {
      id,
      organizationId: orgId,
      sourceKind: "SIMULATION" as const,
      sourceConfigVersion: 1,
      externalEventId: id,
      deviceId: p.deviceId,
      deviceSerial: p.deviceId ? `SIM-${p.deviceId}` : null,
      deviceExternalId: null,
      devicePin: req.employee.employeeCode,
      originalTimestamp: p.localTime
        ? `${p.localDate ?? req.dateFrom} ${p.localTime}`
        : occurredIso,
      occurredAtUtc: occurredIso,
      sourceTimezone: tz,
      receivedAtUtc: occurredIso,
      rawStatus: p.rawStatus,
      verifyMethod: "FINGERPRINT",
      workCode: null,
      fingerprint: sha256Hex(
        `${p.deviceId ?? "none"}|${req.employee.employeeCode}|${occurredIso}|${p.rawStatus ?? ""}`,
      ),
      isManual: false,
      excludedManually: false,
      qualityFlags: [],
    };
  });

  const shifts = req.shifts.map((s, idx) => {
    const startUtc = localDateAndHhMmToUtc(s.businessDate, s.startLocal, tz);
    const endDateYmd = s.crossesMidnight
      ? addDaysYmd(s.businessDate, 1)
      : s.businessDate;
    const endUtc = localDateAndHhMmToUtc(endDateYmd, s.endLocal, tz);
    const requiredSeconds = Math.max(
      0,
      Math.round((endUtc.getTime() - startUtc.getTime()) / 1000),
    );
    return {
      rosterAssignmentId: `sim-shift-${idx + 1}`,
      shiftTemplateVersionId: `sim-tpl-${idx + 1}`,
      shiftCode: s.shiftCode,
      businessDate: s.businessDate,
      startAtUtc: startUtc.toISOString(),
      endAtUtc: endUtc.toISOString(),
      requiredSeconds,
      crossesMidnight: s.crossesMidnight,
      checkInWindowBeforeSec: 7200,
      checkInWindowAfterSec: 21_600,
      checkOutWindowBeforeSec: 21_600,
      checkOutWindowAfterSec: 21_600,
      graceInSec: s.graceInSec,
      graceOutSec: s.graceOutSec,
      maxDurationSec: 86_400,
      overlapAuthorized: false,
      policyOverrideId: null,
    };
  });

  const resolvedPolicy = {
    policyId: `sim-policy-${policyLabel}`,
    policyCode: policyLabel,
    policyVersionId: `sim-pol-ver-${policyLabel}`,
    policyVersion: 1,
    precedenceLevel: 6,
    resolvedFromScope: "ORGANIZATION" as const,
    overrideId: null,
    config: { ...policyConfig, timezone: tz },
  };

  const policiesByDate: CanonicalEngineInput["policiesByDate"] = {};
  for (const d of dates) {
    policiesByDate[d] = resolvedPolicy;
  }

  const rangeStart = new Date(
    localDateAndHhMmToUtc(req.dateFrom, "00:00", tz).getTime() - 86_400_000,
  ).toISOString();
  const rangeEnd = new Date(
    localDateAndHhMmToUtc(req.dateTo, "23:59", tz).getTime() + 86_400_000 * 2,
  ).toISOString();

  const evalTime =
    req.evaluationTimeUtc ??
    new Date(
      localDateAndHhMmToUtc(req.dateTo, "23:59", tz).getTime() + 36_000_000,
    ).toISOString();

  return {
    evaluationTimeUtc: evalTime,
    dateFrom: req.dateFrom,
    dateTo: req.dateTo,
    employee: {
      employeeId: empId,
      employeeCode: req.employee.employeeCode,
      hospitalStaffId: null,
      organizationId: orgId,
      branchId: null,
      departmentId: null,
      teamId: null,
      groupIds: [],
      employmentStatus: req.employee.employmentStatus,
      isActive: req.employee.isActive,
      hireDate: req.employee.hireDate,
      terminationDate: req.employee.terminationDate,
      mappingVersionId: "sim-mapping-v1",
      resolvedVia: "SIMULATION",
    },
    rawEvents,
    devicesById,
    policiesByDate,
    shifts,
    holidays: req.holidays.map((h, i) => ({
      holidayId: `sim-hol-${i + 1}`,
      ...h,
    })),
    leaves: req.leaves.map((l, i) => ({
      leaveId: `sim-leave-${i + 1}`,
      ...l,
      partialStartLocal: null,
      partialEndLocal: null,
    })),
    coverageWindows: [
      {
        deviceId: null,
        branchId: null,
        sourceKind: "SIMULATION",
        rangeStartUtc: rangeStart,
        rangeEndUtc: rangeEnd,
        completeness: req.completeness,
      },
    ],
    lockedDates: [],
    approvedAdjustments: [],
    rules: [],
    calendarId: null,
    calendarDayOverrides: {},
  };
}

function compareSimulationOutputs(
  outA: CanonicalEngineOutput,
  outB: CanonicalEngineOutput,
) {
  const byDateB = new Map(
    outB.results.map((r) => [`${r.businessDate}:${r.resultKey}`, r]),
  );

  return outA.results.map((resA) => {
    const resB = byDateB.get(`${resA.businessDate}:${resA.resultKey}`);
    return {
      businessDate: resA.businessDate,
      resultKey: resA.resultKey,
      statusA: resA.attendanceStatus,
      statusB: resB?.attendanceStatus ?? null,
      statusChanged: resA.attendanceStatus !== resB?.attendanceStatus,
      workedSecondsA: resA.workedSeconds,
      workedSecondsB: resB?.workedSeconds ?? 0,
      workedSecondsDelta: (resB?.workedSeconds ?? 0) - resA.workedSeconds,
      paidWorkedSecondsA: resA.paidWorkedSeconds,
      paidWorkedSecondsB: resB?.paidWorkedSeconds ?? 0,
      paidWorkedSecondsDelta:
        (resB?.paidWorkedSeconds ?? 0) - resA.paidWorkedSeconds,
      lateSecondsA: resA.lateSeconds,
      lateSecondsB: resB?.lateSeconds ?? 0,
      lateSecondsDelta: (resB?.lateSeconds ?? 0) - resA.lateSeconds,
      earlyDepartureSecondsA: resA.earlyDepartureSeconds,
      earlyDepartureSecondsB: resB?.earlyDepartureSeconds ?? 0,
      overtimeSecondsA: resA.overtimeSeconds,
      overtimeSecondsB: resB?.overtimeSeconds ?? 0,
      overtimeSecondsDelta: (resB?.overtimeSeconds ?? 0) - resA.overtimeSeconds,
    };
  });
}

/**
 * Pure in-memory Rule Simulator Sandbox (§32). Never writes to production tables!
 */
export function runRuleSimulation(rawReq: unknown) {
  const req = RuleSimulationRequestSchema.parse(rawReq);
  const inputA = buildSimulationEngineInput(
    req,
    req.policyA.label,
    req.policyA.config,
  );
  const outputA = evaluateAttendanceWindow(inputA);

  let outputB: CanonicalEngineOutput | null = null;
  let comparison: ReturnType<typeof compareSimulationOutputs> | null = null;

  if (req.policyB) {
    const inputB = buildSimulationEngineInput(
      req,
      req.policyB.label,
      req.policyB.config,
    );
    outputB = evaluateAttendanceWindow(inputB);
    comparison = compareSimulationOutputs(outputA, outputB);
  }

  return {
    persistedToDatabase: false as const,
    policyA: {
      label: req.policyA.label,
      output: outputA,
    },
    policyB:
      req.policyB && outputB
        ? {
            label: req.policyB.label,
            output: outputB,
          }
        : null,
    comparison,
  };
}

export const SIMULATOR_PRESETS = [
  {
    id: "MASTER_PROMPT_BENCHMARK_S32",
    nameEn: "§32 Benchmark: 08:00–16:00 Shift + Break + 18s Duplicate + OT",
    nameAr: "سيناريو الاختبار القياسي (§32): وردية 08:00–16:00 مع استراحة ومكرر وإضافي",
    payload: {
      timezone: "Africa/Cairo",
      dateFrom: "2026-11-22",
      dateTo: "2026-11-22",
      completeness: "VERIFIED_COMPLETE",
      shifts: [
        {
          businessDate: "2026-11-22",
          shiftCode: "MORNING_08_16",
          startLocal: "08:00",
          endLocal: "16:00",
          crossesMidnight: false,
          graceInSec: 900,
          graceOutSec: 0,
        },
      ],
      punches: [
        {
          deviceId: "dev-gate-1",
          localDate: "2026-11-22",
          localTime: "08:11:00",
          rawStatus: "IN",
        },
        {
          deviceId: "dev-break",
          localDate: "2026-11-22",
          localTime: "12:15:00",
          rawStatus: "BREAK_START",
        },
        {
          deviceId: "dev-break",
          localDate: "2026-11-22",
          localTime: "12:42:00",
          rawStatus: "BREAK_END",
        },
        {
          deviceId: "dev-break",
          localDate: "2026-11-22",
          localTime: "12:42:18",
          rawStatus: "BREAK_END",
        },
        {
          deviceId: "dev-gate-2",
          localDate: "2026-11-22",
          localTime: "16:50:00",
          rawStatus: "OUT",
        },
      ],
      policyA: {
        label: "Standard Hospital Policy (15m Grace, Unpaid Break, OT Approval)",
        config: PolicyConfigSchema.parse({
          attendanceType: "SHIFT_BASED",
          calculationMethod: "SCHEDULED_SHIFT",
          graceInSeconds: 900,
          duplicateIntervalSeconds: 120,
          lateDepartureTreatment: "OVERTIME_IF_ELIGIBLE",
          breaks: {
            mode: "PUNCH_BASED",
            paid: false,
            durationSeconds: 1800,
          },
          overtime: {
            enabled: true,
            allowAfterShift: true,
            minOvertimeSeconds: 600,
            requiresApproval: true,
          },
        }),
      },
      policyB: {
        label: "Strict Policy (0m Grace, Paid Break, Clamped Departure)",
        config: PolicyConfigSchema.parse({
          attendanceType: "SHIFT_BASED",
          calculationMethod: "SCHEDULED_SHIFT",
          graceInSeconds: 0,
          duplicateIntervalSeconds: 120,
          lateDepartureTreatment: "CLAMP_TO_SCHEDULE",
          breaks: {
            mode: "PUNCH_BASED",
            paid: true,
            durationSeconds: 1800,
          },
          overtime: {
            enabled: false,
          },
        }),
      },
    },
  },
  {
    id: "NIGHT_SHIFT_CROSS_MIDNIGHT",
    nameEn: "Cross-Midnight ICU Night Shift (23:00–07:00+1)",
    nameAr: "وردية عناية مركزة ليلية عابرة لمنتصف الليل (23:00–07:00)",
    payload: {
      timezone: "Africa/Cairo",
      dateFrom: "2026-11-22",
      dateTo: "2026-11-22",
      completeness: "VERIFIED_COMPLETE",
      shifts: [
        {
          businessDate: "2026-11-22",
          shiftCode: "ICU_NIGHT",
          startLocal: "23:00",
          endLocal: "07:00",
          crossesMidnight: true,
          graceInSec: 900,
          graceOutSec: 0,
        },
      ],
      punches: [
        {
          deviceId: "dev-gate-1",
          localDate: "2026-11-22",
          localTime: "22:54:00",
          rawStatus: "IN",
        },
        {
          deviceId: "dev-gate-2",
          localDate: "2026-11-23",
          localTime: "07:18:00",
          rawStatus: "OUT",
        },
      ],
      policyA: {
        label: "Night Shift Clamp Early Arrival + OT After Shift",
        config: PolicyConfigSchema.parse({
          attendanceType: "SHIFT_BASED",
          calculationMethod: "SCHEDULED_SHIFT",
          earlyArrivalTreatment: "CLAMP_TO_SCHEDULE",
          lateDepartureTreatment: "OVERTIME_IF_ELIGIBLE",
        }),
      },
    },
  },
];
