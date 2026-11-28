import type { CapabilityStatus, SourceMode } from "@/generated/prisma/client";

// =============================================================================
// §10 Explicit Device Capability Registry
// -----------------------------------------------------------------------------
// Differentiates SUPPORTED, UNSUPPORTED, UNKNOWN, REQUIRES_CONFIGURATION,
// REQUIRES_LOCAL_ACCESS, and UNAVAILABLE_IN_MODE.
// In MANUAL_FILE_IMPORT or DISABLED mode, physical remote commands ALWAYS
// resolve to UNAVAILABLE_IN_MODE with an explicit human-readable explanation!
// =============================================================================

export const DEVICE_CAPABILITIES = [
  {
    key: "READ_TRANSACTIONS",
    labelEn: "Read Attendance Transactions",
    labelAr: "قراءة حركات الحضور",
    physicalCommand: false,
    destructive: false,
  },
  {
    key: "DISCOVER_DEVICE_INFO",
    labelEn: "Discover Device Information",
    labelAr: "اكتشاف معلومات الجهاز",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "READ_USERS",
    labelEn: "Read Device Users",
    labelAr: "قراءة مستخدمي الجهاز",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "WRITE_USERS",
    labelEn: "Create or Update Device Users",
    labelAr: "إنشاء أو تحديث المستخدمين",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "TOGGLE_USERS",
    labelEn: "Enable or Disable Device Users",
    labelAr: "تفعيل أو تعطيل المستخدمين",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "CHANGE_USER_NAMES",
    labelEn: "Change Device User Names",
    labelAr: "تعديل أسماء المستخدمين",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "CHANGE_ADMIN_PRIVILEGE",
    labelEn: "Change Device Administrator Permissions",
    labelAr: "تعديل صلاحيات مدير الجهاز",
    physicalCommand: true,
    destructive: true,
  },
  {
    key: "SYNC_DEVICE_TIME",
    labelEn: "Synchronize Device Time",
    labelAr: "ضبط وقت الجهاز",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "RESTART_DEVICE",
    labelEn: "Restart Physical Device",
    labelAr: "إعادة تشغيل الجهاز",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "FETCH_HISTORICAL_TRANSACTIONS",
    labelEn: "Retrieve Historical Transactions",
    labelAr: "سحب السجل التاريخي للحركات",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "FETCH_NEW_TRANSACTIONS",
    labelEn: "Retrieve New Transactions",
    labelAr: "سحب الحركات الجديدة",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "CONFIGURE_STATES",
    labelEn: "Configure Attendance States",
    labelAr: "ضبط حالات الحضور",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "READ_CAPACITY",
    labelEn: "Read Memory Capacity",
    labelAr: "قراءة سعة الذاكرة",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "RECEIVE_HEARTBEATS",
    labelEn: "Receive Device Heartbeats",
    labelAr: "استقبال نبضات الاتصال",
    physicalCommand: true,
    destructive: false,
  },
  {
    key: "PUSH_COMMANDS",
    labelEn: "Push Remote Device Commands",
    labelAr: "إرسال أوامر عن بُعد",
    physicalCommand: true,
    destructive: false,
  },
] as const;

export type DeviceCapabilityKey = (typeof DEVICE_CAPABILITIES)[number]["key"];

export const COMMAND_TO_CAPABILITY: Record<
  string,
  { capability: DeviceCapabilityKey; destructive: boolean; admsTemplate?: (payload?: Record<string, unknown>) => string }
> = {
  SYNC_TIME: {
    capability: "SYNC_DEVICE_TIME",
    destructive: false,
    admsTemplate: () => `SET OPTIONS DateTime=${Math.floor(Date.now() / 1000)}`,
  },
  REBOOT: {
    capability: "RESTART_DEVICE",
    destructive: false,
    admsTemplate: () => "REBOOT",
  },
  FETCH_NEW_RECORDS: {
    capability: "FETCH_NEW_TRANSACTIONS",
    destructive: false,
    admsTemplate: () => "CHECK",
  },
  FETCH_HISTORICAL_RECORDS: {
    capability: "FETCH_HISTORICAL_TRANSACTIONS",
    destructive: false,
    admsTemplate: (p) =>
      `DATA QUERY ATTLOG StartTime=${String(p?.from ?? "2026-01-01 00:00:00")}\tEndTime=${String(p?.to ?? "2026-12-31 23:59:59")}`,
  },
  INFO: {
    capability: "DISCOVER_DEVICE_INFO",
    destructive: false,
    admsTemplate: () => "INFO",
  },
  READ_USERS: {
    capability: "READ_USERS",
    destructive: false,
    admsTemplate: () => "DATA QUERY USERINFO",
  },
  CLEAR_DEVICE_LOGS: {
    capability: "PUSH_COMMANDS",
    destructive: true,
    admsTemplate: () => "CLEAR LOG",
  },
};

export interface EffectiveCapability {
  key: DeviceCapabilityKey;
  labelEn: string;
  labelAr: string;
  storedStatus: CapabilityStatus;
  effectiveStatus: CapabilityStatus;
  destructive: boolean;
  explanation: string;
}

export function resolveEffectiveCapabilities(
  stored: Array<{ capability: string; status: CapabilityStatus; detail: string | null }>,
  activeSourceMode: SourceMode,
  hasSerialNumber: boolean,
): EffectiveCapability[] {
  const byKey = new Map(stored.map((s) => [s.capability, s]));

  return DEVICE_CAPABILITIES.map((def) => {
    const row = byKey.get(def.key);
    const storedStatus: CapabilityStatus = row?.status ?? "UNKNOWN";

    if (
      def.physicalCommand &&
      (activeSourceMode === "MANUAL_FILE_IMPORT" || activeSourceMode === "DISABLED")
    ) {
      return {
        key: def.key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        storedStatus,
        effectiveStatus: "UNAVAILABLE_IN_MODE",
        destructive: def.destructive,
        explanation: `Unavailable while active source mode is ${activeSourceMode}. Logical attendance rules remain active.`,
      };
    }

    if (def.physicalCommand && !hasSerialNumber) {
      return {
        key: def.key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        storedStatus,
        effectiveStatus: "REQUIRES_CONFIGURATION",
        destructive: def.destructive,
        explanation: "Device serial number must be configured before physical communication.",
      };
    }

    if (
      activeSourceMode === "ZKBIO_TIME" &&
      (def.key === "RESTART_DEVICE" ||
        def.key === "SYNC_DEVICE_TIME" ||
        def.key === "CHANGE_ADMIN_PRIVILEGE")
    ) {
      return {
        key: def.key,
        labelEn: def.labelEn,
        labelAr: def.labelAr,
        storedStatus,
        effectiveStatus:
          storedStatus === "SUPPORTED" ? "SUPPORTED" : "REQUIRES_LOCAL_ACCESS",
        destructive: def.destructive,
        explanation:
          row?.detail ??
          "Managed by the hospital ZKBio Time server unless explicitly supported by the verified API version.",
      };
    }

    return {
      key: def.key,
      labelEn: def.labelEn,
      labelAr: def.labelAr,
      storedStatus,
      effectiveStatus: storedStatus,
      destructive: def.destructive,
      explanation:
        row?.detail ??
        (storedStatus === "UNKNOWN"
          ? "Hardware capability not yet verified against physical device firmware."
          : `Capability status: ${storedStatus}`),
    };
  });
}
