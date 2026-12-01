"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import {
  Undo2,
  Redo2,
  ArrowLeftRight,
  Copy,
  FolderOpen,
  Settings2,
  History,
  FileCheck2,
} from "lucide-react";
import {
  PageHeader,
  DataCard,
  StatCard,
  Button,
  StatusBadge,
  Tabs,
  FormField,
  Input,
  Skeleton,
} from "@/components/ui/enterprise";
import { Modal } from "@/components/ui/overlays";
import { DataTable } from "@/components/ui/data-table";
import { DataCoveragePanel } from "@/components/domain/data-coverage-panel";
import { useToast } from "@/components/ui/toast";
import { useEnumTranslator } from "@/i18n/enums";

interface ConfiguredDeviceSlot {
  id: string;
  code: string;
  name: string;
  mode: string;
  serialNumber: string | null;
  location: string | null;
  timezone: string;
  importProfile: Record<string, unknown> | null;
}

interface SelectedDeviceFile {
  fileName: string;
  fileSize: number;
  contentBase64: string;
  customPinCol: string;
  customTsCol: string;
  customStatusCol: string;
  showAdvanced: boolean;
}

interface MultiWarning {
  code: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  deviceCode?: string;
  count?: number;
  samples?: string[];
  messageEn: string;
  messageAr: string;
}

interface MultiAnalysisResult {
  importSessionGroupId: string;
  periodStartDate: string;
  periodEndDate: string;
  batchIds: string[];
  files: Array<{
    batchId: string;
    deviceId: string;
    deviceCode: string;
    deviceName: string;
    deviceMode: string;
    fileName: string;
    format: string;
    fileHash: string;
    stats: Record<string, unknown>;
  }>;
  summary: {
    filesCount: number;
    totalRows: number;
    validRows: number;
    invalidRows: number;
    duplicateRows: number;
    crossSourceOverlapRows: number;
    outOfPeriodBoundaryRows: number;
    lockedConflictRows: number;
    unknownEmployeeRows: number;
    hasPartialDeviceCoverageWarning: boolean;
  };
  warnings: MultiWarning[];
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function defaultPeriodDates(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return { start: `${y}-${m}-01`, end: `${y}-${m}-${d}` };
}

function AttendanceImportAndSyncWorkspace() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const t = useTranslations("sources");
  const tc = useTranslations("common");
  const { translateStatus, formatDateTime } = useEnumTranslator();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = searchParams.get("tab") ?? "fileImport";
  const activeTab =
    rawTab === "manualImport" || rawTab === "activeSource"
      ? "fileImport"
      : rawTab;

  const setTab = (next: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("tab", next);
    router.replace(`/sources?${p.toString()}`, { scroll: false });
  };

  const defaults = defaultPeriodDates();
  const [loading, setLoading] = useState(true);
  const [orgId, setOrgId] = useState("");
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [manualImportEnabled, setManualImportEnabled] = useState(true);
  const [configVersion, setConfigVersion] = useState(1);

  const [devices, setDevices] = useState<ConfiguredDeviceSlot[]>([]);
  const [batches, setBatches] = useState<Array<Record<string, unknown>>>([]);
  const [agents, setAgents] = useState<Array<Record<string, unknown>>>([]);

  // Multi-device import session state
  const [periodStartDate, setPeriodStartDate] = useState(defaults.start);
  const [periodEndDate, setPeriodEndDate] = useState(defaults.end);
  const [saveDeviceProfiles, setSaveDeviceProfiles] = useState(true);
  const [selectedFiles, setSelectedFiles] = useState<
    Record<string, SelectedDeviceFile>
  >({});
  const [analyzing, setAnalyzing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [analysis, setAnalysis] = useState<MultiAnalysisResult | null>(null);
  const [lastCompletedSummary, setLastCompletedSummary] = useState<{
    totalInsertedEvents: number;
    batchesCompleted: number;
  } | null>(null);

  // Batch reversal, Git-style Revert/Reapply, Active Drafts & Paginated History state
  const [reversingBatchId, setReversingBatchId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [allDevices, setAllDevices] = useState<Array<ConfiguredDeviceSlot & { isActive: boolean; status: string; manualImportEnabled: boolean }>>([]);
  const [showDeviceManager, setShowDeviceManager] = useState(false);
  const [activeDrafts, setActiveDrafts] = useState<Array<{ id: string; title: string | null; status: string; updatedAt: string; employeeDecisions: Record<string, { status: string }> }>>([]);
  const [deviceDates, setDeviceDates] = useState<Record<string, { startDate: string; endDate: string }>>({});
  const [creatingDraft, setCreatingDraft] = useState(false);

  // Paginated Git-style History state
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotalPages, setHistoryTotalPages] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatus, setHistoryStatus] = useState("ALL");
  const [historyDeviceId, setHistoryDeviceId] = useState("");
  const [historyDateFrom, setHistoryDateFrom] = useState("");
  const [historyDateTo, setHistoryDateTo] = useState("");
  const [operationLogs, setOperationLogs] = useState<Array<Record<string, unknown>>>([]);
  const [showTimeline, setShowTimeline] = useState(false);

  // Revert / Reapply Impact Preview Modal
  const [opModal, setOpModal] = useState<{
    operation: "REVERT" | "REAPPLY";
    batchId?: string;
    sessionId?: string;
    fileName?: string;
  } | null>(null);
  const [opImpact, setOpImpact] = useState<Record<string, unknown> | null>(null);
  const [opReason, setOpReason] = useState("");
  const [opLoading, setOpLoading] = useState(false);

  // Optional Automatic Sync (ZKBio Time + Windows Local Agent) state
  const [baseUrl, setBaseUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [agentName, setAgentName] = useState("");
  const [probeResult, setProbeResult] = useState<Record<string, unknown> | null>(
    null,
  );
  const [agentCreds, setAgentCreds] = useState<Record<string, unknown> | null>(
    null,
  );
  const [submittingSync, setSubmittingSync] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const impQs = new URLSearchParams({
        page: String(historyPage),
        pageSize: "20",
        ...(historySearch.trim() ? { search: historySearch.trim() } : {}),
        ...(historyStatus !== "ALL" ? { status: historyStatus } : {}),
        ...(historyDeviceId ? { deviceId: historyDeviceId } : {}),
        ...(historyDateFrom ? { dateFrom: historyDateFrom } : {}),
        ...(historyDateTo ? { dateTo: historyDateTo } : {}),
      });
      const [o, s, imp] = await Promise.all([
        fetch("/api/v1/organizations").then((r) => r.json()),
        fetch("/api/v1/sources").then((r) => r.json()),
        fetch(`/api/v1/imports?${impQs.toString()}`).then((r) => r.json()),
      ]);
      if (o.ok && o.data?.id) setOrgId(o.data.id);
      if (s.ok) {
        setAutoSyncEnabled(Boolean(s.data.active?.autoSyncEnabled));
        setManualImportEnabled(s.data.active?.manualImportEnabled !== false);
        setConfigVersion(Number(s.data.active?.configVersion ?? 1));
        setAgents(s.data.agents ?? []);
      }
      if (imp.ok) {
        setDevices(imp.data.devices ?? []);
        setAllDevices(imp.data.allDevices ?? []);
        setBatches(imp.data.batches ?? []);
        setActiveDrafts(imp.data.activeDrafts ?? []);
        setHistoryTotal(imp.data.history?.total ?? 0);
        setHistoryTotalPages(imp.data.history?.totalPages ?? 1);
        setOperationLogs(imp.data.history?.operationLogs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [historyPage, historySearch, historyStatus, historyDeviceId, historyDateFrom, historyDateTo]);

  function getDeviceRange(deviceId: string) {
    return deviceDates[deviceId] ?? { startDate: periodStartDate, endDate: periodEndDate };
  }

  function setDeviceRange(deviceId: string, patch: Partial<{ startDate: string; endDate: string }>) {
    setDeviceDates((prev) => {
      const cur = prev[deviceId] ?? { startDate: periodStartDate, endDate: periodEndDate };
      return { ...prev, [deviceId]: { ...cur, ...patch } };
    });
  }

  function copyDatesToAllDevices(sourceRange: { startDate: string; endDate: string }) {
    setPeriodStartDate(sourceRange.startDate);
    setPeriodEndDate(sourceRange.endDate);
    setDeviceDates(() => {
      const next: Record<string, { startDate: string; endDate: string }> = {};
      for (const d of devices) {
        next[d.id] = { ...sourceRange };
      }
      return next;
    });
    toast("success", isAr ? "تم نسخ نطاق التاريخ لجميع الأجهزة" : "Date range copied to all devices");
  }

  function swapEntranceExitFiles() {
    const entryDev = devices.find((d) => d.mode === "CHECK_IN_ONLY" || d.mode === "DEPARTMENT_ENTRY");
    const exitDev = devices.find((d) => d.mode === "CHECK_OUT_ONLY" || d.mode === "DEPARTMENT_EXIT");
    if (!entryDev || !exitDev) return;
    setAnalysis(null);
    setSelectedFiles((prev) => {
      const next = { ...prev };
      const inFile = prev[entryDev.id];
      const outFile = prev[exitDev.id];
      if (outFile) next[entryDev.id] = outFile;
      else delete next[entryDev.id];
      if (inFile) next[exitDev.id] = inFile;
      else delete next[exitDev.id];
      return next;
    });
    toast("success", isAr ? "تم تبديل ملف الحضور بملف الانصراف بنجاح" : "Swapped Entrance and Exit files");
  }

  async function handleAnalyzeAndOpenReview() {
    const entries = Object.entries(selectedFiles);
    if (!orgId || entries.length === 0) {
      toast(
        "error",
        isAr
          ? "يرجى اختيار ملف واحد على الأقل قبل فتح شاشة المراجعة"
          : "Please choose at least one device file before opening review",
      );
      return;
    }
    setCreatingDraft(true);
    try {
      const filesPayload = entries.map(([deviceId, item]) => {
        const range = getDeviceRange(deviceId);
        return {
          deviceId,
          fileName: item.fileName,
          contentBase64: item.contentBase64,
          startDate: range.startDate,
          endDate: range.endDate,
          format: "AUTO" as const,
        };
      });
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CREATE_DRAFT",
          data: {
            organizationId: orgId,
            timezone: "Africa/Cairo",
            files: filesPayload,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to create import review draft");
      toast(
        "success",
        isAr
          ? "تم تحليل الملفات وإنشاء مسودة مراجعة معزولة — جاري الفتح..."
          : "Files analyzed into isolated review draft — opening Import Review...",
      );
      router.push(`/sources/imports/${json.data.draftId}/review`);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Error creating import draft");
    } finally {
      setCreatingDraft(false);
    }
  }

  async function openOperationModal(
    operation: "REVERT" | "REAPPLY",
    target: { batchId?: string; sessionId?: string; fileName?: string },
  ) {
    setOpModal({ operation, ...target });
    setOpImpact(null);
    setOpReason("");
    setOpLoading(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "PREVIEW_IMPACT",
          operation,
          batchId: target.batchId,
          sessionId: target.sessionId,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to preview impact");
      setOpImpact(json.data);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Preview impact failed");
    } finally {
      setOpLoading(false);
    }
  }

  async function executeGitOperation() {
    if (!opModal || opReason.trim().length < 3) return;
    setOpLoading(true);
    try {
      const op =
        opModal.operation === "REVERT"
          ? opModal.sessionId && !opModal.batchId
            ? "REVERT_SESSION"
            : "REVERSE"
          : opModal.sessionId && !opModal.batchId
            ? "REAPPLY_SESSION"
            : "REAPPLY";
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op,
          ...(opModal.batchId ? { batchId: opModal.batchId } : {}),
          ...(opModal.sessionId && !opModal.batchId ? { sessionId: opModal.sessionId } : {}),
          reason: opReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Operation failed");
      toast(
        "success",
        opModal.operation === "REVERT"
          ? isAr
            ? "تم التراجع عن الاستيراد وإعادة حساب الحضور بنجاح"
            : "Import reverted and affected attendance recalculated"
          : isAr
            ? "تمت إعادة تطبيق الاستيراد وإعادة حساب الحضور بنجاح"
            : "Import reapplied and affected attendance recalculated",
      );
      setOpModal(null);
      await loadAll();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Operation failed");
    } finally {
      setOpLoading(false);
    }
  }

  async function handleToggleDeviceImport(deviceId: string, patch: { manualImportEnabled?: boolean; archive?: boolean }) {
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "TOGGLE_DEVICE_IMPORT", deviceId, ...patch }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? "Failed to update device");
      toast("success", isAr ? "تم تحديث إعدادات الجهاز مع حفظ جميع سجلاته التاريخية" : "Device import settings updated (historical records preserved)");
      await loadAll();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Update failed");
    }
  }

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleFileSelect(
    deviceId: string,
    e: ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const b64 = await fileToBase64(file);
    setAnalysis(null);
    setLastCompletedSummary(null);
    setSelectedFiles((prev) => ({
      ...prev,
      [deviceId]: {
        fileName: file.name,
        fileSize: file.size,
        contentBase64: b64,
        customPinCol: prev[deviceId]?.customPinCol ?? "",
        customTsCol: prev[deviceId]?.customTsCol ?? "",
        customStatusCol: prev[deviceId]?.customStatusCol ?? "",
        showAdvanced: prev[deviceId]?.showAdvanced ?? false,
      },
    }));
  }

  function clearDeviceFile(deviceId: string) {
    setAnalysis(null);
    setSelectedFiles((prev) => {
      const next = { ...prev };
      delete next[deviceId];
      return next;
    });
  }

  async function handleAnalyzeFiles() {
    const entries = Object.entries(selectedFiles);
    if (!orgId || entries.length === 0) {
      toast(
        "error",
        isAr
          ? "يرجى اختيار ملف واحد على الأقل لأحد الأجهزة قبل التحليل"
          : "Please choose at least one device file before analyzing",
      );
      return;
    }
    setAnalyzing(true);
    setLastCompletedSummary(null);
    try {
      const filesPayload = entries.map(([deviceId, item]) => {
        const hasCustom =
          item.customPinCol.trim() !== "" && item.customTsCol.trim() !== "";
        const parseSelector = (val: string) =>
          /^\d+$/.test(val.trim()) ? Number(val.trim()) : val.trim();
        return {
          deviceId,
          fileName: item.fileName,
          contentBase64: item.contentBase64,
          format: "AUTO" as const,
          ...(hasCustom
            ? {
                columnMapping: {
                  pin: parseSelector(item.customPinCol),
                  timestamp: parseSelector(item.customTsCol),
                  ...(item.customStatusCol.trim()
                    ? { rawStatus: parseSelector(item.customStatusCol) }
                    : {}),
                },
              }
            : {}),
        };
      });

      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "ANALYZE_MULTI",
          data: {
            organizationId: orgId,
            periodStartDate,
            periodEndDate,
            saveDeviceProfiles,
            files: filesPayload,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setAnalysis(res.data as MultiAnalysisResult);
      toast(
        "success",
        isAr
          ? "تم تحليل الملفات بنجاح — راجع الملخص والتحذيرات قبل التأكيد"
          : "Files analyzed — review summary and warnings before confirming",
      );
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleConfirmImport() {
    if (!analysis || !orgId) return;
    setConfirming(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CONFIRM_MULTI",
          data: {
            organizationId: orgId,
            importSessionGroupId: analysis.importSessionGroupId,
            batchIds: analysis.batchIds,
          },
        }),
      }).then((r) => r.json());

      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setLastCompletedSummary({
        totalInsertedEvents: Number(res.data?.totalInsertedEvents ?? 0),
        batchesCompleted: Number(res.data?.batchesCompleted ?? 0),
      });
      setAnalysis(null);
      setSelectedFiles({});
      toast(
        "success",
        isAr
          ? "تم استيراد البصمات وحساب الحضور تلقائياً بنجاح"
          : "Attendance files imported and attendance calculated automatically",
      );
      await loadAll();
    } finally {
      setConfirming(false);
    }
  }

  async function handleReverseBatch(batchId: string) {
    if (reverseReason.trim().length < 3) return;
    setSubmittingSync(true);
    try {
      const res = await fetch("/api/v1/imports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "REVERSE",
          batchId,
          reason: reverseReason.trim(),
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setReversingBatchId(null);
      setReverseReason("");
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmittingSync(false);
    }
  }

  async function toggleAutoSync(nextEnabled: boolean) {
    setSubmittingSync(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "UPDATE_AUTHORIZATION",
          data: {
            autoSyncEnabled: nextEnabled,
            manualImportEnabled: true,
            reason: nextEnabled
              ? "Enabled complementary ZKBio Time automatic synchronization"
              : "Paused ZKBio Time automatic synchronization (Manual File Import remains active)",
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmittingSync(false);
    }
  }

  async function testZkbioConnection() {
    if (!baseUrl.trim()) return;
    setSubmittingSync(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "TEST_ZKBIO",
          baseUrl,
          apiToken: apiToken || undefined,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setProbeResult(res.data);
      toast("success", tc("operationSucceeded"));
    } finally {
      setSubmittingSync(false);
    }
  }

  async function saveZkbioConfig(e: FormEvent) {
    e.preventDefault();
    setSubmittingSync(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "CONFIGURE",
          data: {
            kind: "ZKBIO_TIME",
            config: { baseUrl },
            secretToken: apiToken || undefined,
          },
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      toast("success", tc("operationSucceeded"));
      setApiToken("");
      await loadAll();
    } finally {
      setSubmittingSync(false);
    }
  }

  async function registerAgent(e: FormEvent) {
    e.preventDefault();
    if (!agentName.trim()) return;
    setSubmittingSync(true);
    try {
      const res = await fetch("/api/v1/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: "REGISTER_AGENT",
          organizationId: orgId || undefined,
          name: agentName.trim(),
          syncIntervalSeconds: 300,
        }),
      }).then((r) => r.json());
      if (!res.ok) {
        toast("error", res.error?.message ?? tc("operationFailed"));
        return;
      }
      setAgentCreds(res.data);
      setAgentName("");
      toast("success", tc("operationSucceeded"));
      await loadAll();
    } finally {
      setSubmittingSync(false);
    }
  }

  const selectedCount = Object.keys(selectedFiles).length;
  const devNameById = new Map(
    devices.map((d) => [d.id, `${d.code} — ${d.name}`]),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {isAr
                ? "الاستيراد اليدوي متاح دائماً"
                : "Manual File Import Always Ready"}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                autoSyncEnabled
                  ? "border-sky-200 bg-sky-50 text-sky-800"
                  : "border-slate-200 bg-slate-50 text-slate-600"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  autoSyncEnabled ? "bg-sky-500" : "bg-slate-400"
                }`}
              />
              {autoSyncEnabled
                ? isAr
                  ? "المزامنة التلقائية: مفعّلة"
                  : "Auto Sync: Enabled"
                : isAr
                  ? "المزامنة التلقائية: متوقفة"
                  : "Auto Sync: Paused"}
            </span>
            <span className="font-mono text-xs text-slate-400">
              v{configVersion}
            </span>
          </div>
        }
      />

      <Tabs
        value={activeTab}
        onChange={setTab}
        items={[
          {
            key: "fileImport",
            label: isAr
              ? "استيراد ملفات الأجهزة (USB)"
              : "Multi-Device File Import",
          },
          {
            key: "zkbioSync",
            label: isAr
              ? "المزامنة التلقائية (ZKBio Time)"
              : "Automatic Sync (ZKBio Time)",
            badge: agents.length,
          },
          {
            key: "dataCoverage",
            label: t("tabs.dataCoverage"),
          },
        ]}
      />

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : activeTab === "fileImport" ? (
        <div className="space-y-6">
          {/* Coexistence Info Banner */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              {isAr
                ? "يعمل الاستيراد اليدوي عبر الفلاشة (USB) جنباً إلى جنب مع المزامنة التلقائية دون الحاجة لتبديل الوضع التشغيلي. يتم منع ازدواج السجلات وحفظ بصمات الحدود الليلية تلقائياً."
                : "USB Manual File Import works seamlessly alongside Automatic ZKBio Time Sync with zero mode-switching. Overlapping records are automatically deduplicated and cross-midnight boundary punches are preserved."}
            </span>
            {!manualImportEnabled && (
              <StatusBadge value="INACTIVE" />
            )}
          </div>

          {/* Active Saved Import Review Drafts Banner */}
          {activeDrafts.length > 0 && (
            <DataCard
              title={isAr ? "مسودات مراجعة استيراد محفوظة (قيد المراجعة)" : "Saved Import Review Drafts"}
              subtitle={
                isAr
                  ? "مسودات معزولة لم يتم ترحيلها بعد إلى سجل الحضور الفعلي"
                  : "Isolated drafts pending employee-by-employee review before committing"
              }
            >
              <div className="space-y-2">
                {activeDrafts.map((d) => {
                  const decs = Object.values(d.employeeDecisions ?? {});
                  const doneCount = decs.filter((x) => x.status === "ACCEPTED" || x.status === "REJECTED").length;
                  return (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/40 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{d.title ?? d.id.slice(0, 8)}</span>
                        <span className="ms-2 text-slate-500">
                          ({doneCount}/{decs.length} {isAr ? "موظفين تمت مراجعتهم" : "employees reviewed"})
                        </span>
                      </div>
                      <Link href={`/sources/imports/${d.id}/review`}>
                        <Button size="sm">
                          <FolderOpen className="w-3.5 h-3.5 me-1" />
                          {isAr ? "متابعة المراجعة" : "Resume Review"}
                        </Button>
                      </Link>
                    </div>
                  );
                })}
              </div>
            </DataCard>
          )}

          {/* Step 1 & 2: Period + Configured Device Upload Slots */}
          <DataCard
            title={
              isAr
                ? "رفع وتحليل ملفات أجهزة البصمة"
                : "Upload & Analyze Biometric Device Files"
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={swapEntranceExitFiles}
                  disabled={selectedCount === 0}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 me-1" />
                  {isAr ? "تبديل ملف الحضور والانصراف" : "Swap Entrance / Exit Files"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowDeviceManager((v) => !v)}
                >
                  <Settings2 className="w-3.5 h-3.5 me-1" />
                  {isAr ? "إدارة أجهزة الاستيراد" : "Manage Import Devices"}
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              {/* Collapsible Device Import Manager (safely archive/disable unused devices like DEV-GATE-IN/OUT) */}
              {showDeviceManager && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {isAr
                      ? "تحديد الأجهزة المفعّلة للاستيراد اليدوي (يمكن تعطيل أو أرشفة الأجهزة غير المستخدمة دون حذف أي سجلات تاريخية)"
                      : "Configure active devices shown for manual import (archive or disable unused devices without deleting historical data)"}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {allDevices.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono font-bold text-slate-900">{d.code}</span>{" "}
                          <span className="text-slate-700">{d.name}</span>
                          {!d.isActive && (
                            <span className="ms-1.5 text-[10px] text-slate-400">
                              ({isAr ? "مؤرشف" : "Archived"})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {d.isActive && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                void handleToggleDeviceImport(d.id, {
                                  manualImportEnabled: !d.manualImportEnabled,
                                })
                              }
                            >
                              {d.manualImportEnabled
                                ? isAr ? "إخفاء من الاستيراد" : "Hide Slot"
                                : isAr ? "إظهار بالاستيراد" : "Show Slot"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant={d.isActive ? "ghost" : "secondary"}
                            onClick={() =>
                              void handleToggleDeviceImport(d.id, { archive: d.isActive })
                            }
                          >
                            {d.isActive
                              ? isAr ? "أرشفة" : "Archive"
                              : isAr ? "استعادة" : "Restore"}
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                <FormField
                  label={isAr ? "تاريخ بداية الفترة الافتراضي" : "Default Period Start Date"}
                  required
                >
                  <Input
                    type="date"
                    value={periodStartDate}
                    onChange={(e) => {
                      setPeriodStartDate(e.target.value);
                      setAnalysis(null);
                    }}
                  />
                </FormField>
                <FormField
                  label={isAr ? "تاريخ نهاية الفترة الافتراضي" : "Default Period End Date"}
                  required
                >
                  <Input
                    type="date"
                    value={periodEndDate}
                    onChange={(e) => {
                      setPeriodEndDate(e.target.value);
                      setAnalysis(null);
                    }}
                  />
                </FormField>
                <div className="flex flex-col gap-2 pb-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      copyDatesToAllDevices({ startDate: periodStartDate, endDate: periodEndDate })
                    }
                  >
                    <Copy className="w-3.5 h-3.5 me-1" />
                    {isAr ? "نسخ نطاق التاريخ لجميع الأجهزة" : "Copy Date Range to All Devices"}
                  </Button>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveDeviceProfiles}
                      onChange={(e) => setSaveDeviceProfiles(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>
                      {isAr
                        ? "حفظ إعدادات الأعمدة المخصصة لكل جهاز"
                        : "Remember custom column profiles per device"}
                    </span>
                  </label>
                </div>
              </div>

              {/* Dynamic Device Upload Slots (Green for Entrance, Amber for Exit) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {devices.map((dev) => {
                  const sel = selectedFiles[dev.id];
                  const devRange = getDeviceRange(dev.id);
                  const isEntry =
                    dev.mode === "CHECK_IN_ONLY" ||
                    dev.mode === "DEPARTMENT_ENTRY";
                  const isExit =
                    dev.mode === "CHECK_OUT_ONLY" ||
                    dev.mode === "DEPARTMENT_EXIT";

                  return (
                    <div
                      key={dev.id}
                      className={`rounded-xl border-2 p-4 transition-all ${
                        isEntry
                          ? sel
                            ? "border-emerald-600 bg-emerald-50/40"
                            : "border-emerald-200 bg-emerald-50/15"
                          : isExit
                            ? sel
                              ? "border-amber-500 bg-amber-50/40"
                              : "border-amber-200 bg-amber-50/15"
                            : sel
                              ? "border-emerald-500 bg-emerald-50/30"
                              : "border-slate-200 bg-white"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-3">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wide mb-0.5 text-slate-600">
                            {isEntry
                              ? isAr ? "ملف جهاز الحضور" : "Check-In Device File"
                              : isExit
                                ? isAr ? "ملف جهاز الانصراف" : "Check-Out Device File"
                                : isAr ? "ملف جهاز البصمة" : "Biometric Device File"}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900">
                              {dev.code}
                            </span>
                            <span className="text-sm font-semibold text-slate-800">
                              {dev.name}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2 text-[11px] text-slate-500 mt-0.5">
                            {dev.serialNumber && (
                              <span className="font-mono">SN: {dev.serialNumber}</span>
                            )}
                            {dev.location && <span>· {dev.location}</span>}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            isEntry
                              ? "bg-emerald-100 text-emerald-800"
                              : isExit
                                ? "bg-amber-100 text-amber-800"
                                : "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {translateStatus(dev.mode)}
                        </span>
                      </div>

                      {/* Independent Date Range per Device Card (§02) */}
                      <div className="grid grid-cols-2 gap-2 mb-3">
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-0.5">
                            {isAr ? "من تاريخ" : "Start Date"}
                          </label>
                          <Input
                            type="date"
                            value={devRange.startDate}
                            onChange={(e) =>
                              setDeviceRange(dev.id, { startDate: e.target.value })
                            }
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-0.5">
                            {isAr ? "إلى تاريخ" : "End Date"}
                          </label>
                          <Input
                            type="date"
                            value={devRange.endDate}
                            onChange={(e) =>
                              setDeviceRange(dev.id, { endDate: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                          <span>
                            {sel
                              ? isAr
                                ? "استبدال الملف"
                                : "Replace File"
                              : isAr
                                ? "اختيار ملف الجهاز (DAT / LOG / TXT / CSV / XLSX)"
                                : "Choose File (DAT / LOG / TXT / CSV / XLSX)"}
                          </span>
                          <input
                            type="file"
                            accept=".dat,.log,.txt,.csv,.xlsx"
                            className="sr-only"
                            onChange={(e) => void handleFileSelect(dev.id, e)}
                          />
                        </label>

                        {sel && (
                          <>
                            <span className="text-xs font-medium text-emerald-800 truncate max-w-[200px]">
                              {sel.fileName} (
                              {Math.max(1, Math.round(sel.fileSize / 1024))} KB)
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => clearDeviceFile(dev.id)}
                            >
                              {isAr ? "إزالة الملف" : "Remove"}
                            </Button>
                          </>
                        )}
                      </div>

                      {/* Optional Advanced Column Mapping (collapsed unless needed) */}
                      {sel && (
                        <div className="mt-3 border-t border-slate-100 pt-2">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedFiles((prev) => ({
                                ...prev,
                                [dev.id]: {
                                  ...prev[dev.id]!,
                                  showAdvanced: !prev[dev.id]!.showAdvanced,
                                },
                              }))
                            }
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline"
                          >
                            {sel.showAdvanced
                              ? isAr
                                ? "إخفاء تخصيص الأعمدة المتقدم"
                                : "Hide Advanced Column Mapping"
                              : isAr
                                ? "تخصيص أعمدة الملف يدوياً (اختياري)"
                                : "Customize Column Mapping (Optional)"}
                          </button>

                          {sel.showAdvanced && (
                            <div className="mt-2 grid grid-cols-3 gap-2">
                              <Input
                                placeholder={
                                  isAr ? "عمود البصمة (0 أو pin)" : "PIN col (0 or pin)"
                                }
                                value={sel.customPinCol}
                                onChange={(e) =>
                                  setSelectedFiles((prev) => ({
                                    ...prev,
                                    [dev.id]: {
                                      ...prev[dev.id]!,
                                      customPinCol: e.target.value,
                                    },
                                  }))
                                }
                              />
                              <Input
                                placeholder={
                                  isAr
                                    ? "عمود الوقت (1 أو time)"
                                    : "Time col (1 or time)"
                                }
                                value={sel.customTsCol}
                                onChange={(e) =>
                                  setSelectedFiles((prev) => ({
                                    ...prev,
                                    [dev.id]: {
                                      ...prev[dev.id]!,
                                      customTsCol: e.target.value,
                                    },
                                  }))
                                }
                              />
                              <Input
                                placeholder={
                                  isAr
                                    ? "الحالة (اختياري)"
                                    : "Status col (opt)"
                                }
                                value={sel.customStatusCol}
                                onChange={(e) =>
                                  setSelectedFiles((prev) => ({
                                    ...prev,
                                    [dev.id]: {
                                      ...prev[dev.id]!,
                                      customStatusCol: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Action Bar: Analyze & Confirm */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                <span className="text-xs text-slate-600">
                  {isAr
                    ? `الأجهزة المحددة للاستيراد: ${selectedCount} من ${devices.length}`
                    : `Selected device files: ${selectedCount} of ${devices.length}`}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    loading={creatingDraft}
                    disabled={selectedCount === 0 || analyzing || confirming}
                    onClick={() => void handleAnalyzeAndOpenReview()}
                  >
                    <FileCheck2 className="w-4 h-4 me-1" />
                    {isAr
                      ? "تحليل الملفات وفتح شاشة المراجعة"
                      : "Analyze Files & Open Review"}
                  </Button>
                  <Button
                    variant="secondary"
                    loading={analyzing}
                    disabled={selectedCount === 0 || confirming || creatingDraft}
                    onClick={() => void handleAnalyzeFiles()}
                  >
                    {isAr ? "تحليل سريع" : "Quick Analyze"}
                  </Button>
                  {analysis && (
                    <Button
                      variant="primary"
                      loading={confirming}
                      onClick={() => void handleConfirmImport()}
                    >
                      {isAr
                        ? "تأكيد الاستيراد وحساب الحضور"
                        : "Confirm Import & Calculate Attendance"}
                    </Button>
                  )}
                </div>
              </div>

              {(analyzing || confirming) && (
                <div className="space-y-1.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <div className="flex items-center justify-between text-xs font-medium text-emerald-900">
                    <span>
                      {confirming
                        ? isAr
                          ? "جاري حفظ الحركات وتحديث سجلات الحضور والورديات..."
                          : "Importing transactions and calculating employee attendance..."
                        : isAr
                          ? "جاري فحص صيغة الملفات وأرقام البصمة والفترات المقفلة..."
                          : "Analyzing file formats, PIN mappings, boundary punches, and locked periods..."}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-emerald-200">
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-emerald-600" />
                  </div>
                </div>
              )}

              {lastCompletedSummary && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950">
                  <strong>
                    {isAr
                      ? `اكتمل الاستيراد بنجاح (${lastCompletedSummary.batchesCompleted} ملف): `
                      : `Import completed (${lastCompletedSummary.batchesCompleted} file(s)): `}
                  </strong>
                  {isAr
                    ? `تم إدراج ${lastCompletedSummary.totalInsertedEvents} حركة بصمة جديدة وتحديث نتائج الحضور تلقائياً.`
                    : `${lastCompletedSummary.totalInsertedEvents} new punch transaction(s) recorded and attendance results updated automatically.`}
                </div>
              )}
            </div>
          </DataCard>

          {/* Analysis Results & Smart Warnings */}
          {analysis && (
            <DataCard
              title={
                isAr
                  ? "نتيجة فحص وتحليل الملفات قبل الاعتماد"
                  : "Pre-Import File Analysis & Safety Checks"
              }
            >
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <StatCard
                    label={isAr ? "إجمالي السجلات" : "Total Rows"}
                    value={analysis.summary.totalRows}
                  />
                  <StatCard
                    label={isAr ? "حركات جديدة صالحة" : "Valid New Events"}
                    value={analysis.summary.validRows}
                  />
                  <StatCard
                    label={
                      isAr ? "مكررة / متطابقة" : "Duplicates / Reconciled"
                    }
                    value={analysis.summary.duplicateRows}
                  />
                  <StatCard
                    label={
                      isAr
                        ? "بصمات حدود محفوظة"
                        : "Boundary Events Preserved"
                    }
                    value={analysis.summary.outOfPeriodBoundaryRows}
                  />
                  <StatCard
                    label={isAr ? "أرقام غير مربوطة" : "Unmapped PIN Rows"}
                    value={analysis.summary.unknownEmployeeRows}
                  />
                </div>

                {analysis.warnings.length > 0 && (
                  <div className="space-y-2">
                    {analysis.warnings.map((w, idx) => (
                      <div
                        key={`${w.code}-${idx}`}
                        className={`rounded-xl border px-4 py-3 text-xs ${
                          w.severity === "CRITICAL"
                            ? "border-rose-300 bg-rose-50 text-rose-950"
                            : w.severity === "WARNING"
                              ? "border-amber-300 bg-amber-50 text-amber-950"
                              : "border-sky-200 bg-sky-50 text-sky-950"
                        }`}
                      >
                        <p className="font-semibold">
                          {isAr ? w.messageAr : w.messageEn}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                <DataTable
                  data={analysis.files}
                  rowKey={(f) => f.batchId}
                  columns={[
                    {
                      key: "device",
                      header: isAr ? "الجهاز" : "Device",
                      render: (r) => (
                        <span className="font-semibold">
                          {r.deviceCode} — {r.deviceName}
                        </span>
                      ),
                    },
                    {
                      key: "mode",
                      header: isAr ? "اتجاه الجهاز" : "Direction Mode",
                      render: (r) => <StatusBadge value={r.deviceMode} />,
                    },
                    {
                      key: "fileName",
                      header: isAr ? "الملف والصيغة" : "File & Format",
                      render: (r) => (
                        <span className="font-mono text-xs">
                          {r.fileName} ({r.format})
                        </span>
                      ),
                    },
                    {
                      key: "valid",
                      header: isAr ? "صالحة / إجمالي" : "Valid / Total",
                      render: (r) => (
                        <span className="font-mono text-xs">
                          {String(r.stats.validRows ?? 0)} /{" "}
                          {String(r.stats.totalRows ?? 0)}
                        </span>
                      ),
                    },
                    {
                      key: "boundary",
                      header: isAr ? "خارج الفترة (محفوظة)" : "Boundary Rows",
                      render: (r) => (
                        <span className="font-mono text-xs">
                          {String(r.stats.outOfPeriodCount ?? 0)}
                        </span>
                      ),
                    },
                  ]}
                />
              </div>
            </DataCard>
          )}

          {/* Git-Style Reversible Import History (Server-Side Paginated & Filterable) */}
          <DataCard
            title={isAr ? "سجل عمليات الاستيراد القابل للتراجع وإعادة التطبيق" : "Git-Style Reversible Import History"}
            subtitle={`${historyTotal} ${isAr ? "عملية استيراد مسجلة" : "import operations recorded"}`}
            actions={
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowTimeline((v) => !v)}
              >
                <History className="w-3.5 h-3.5 me-1" />
                {isAr ? "الخط الزمني للعمليات" : "Operation Timeline"} ({operationLogs.length})
              </Button>
            }
          >
            {/* Search & Filter Bar */}
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2 mb-4">
              <Input
                value={historySearch}
                onChange={(e) => {
                  setHistorySearch(e.target.value);
                  setHistoryPage(1);
                }}
                placeholder={isAr ? "بحث باسم الملف أو الفترة..." : "Search file name or period..."}
              />
              <select
                className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                value={historyDeviceId}
                onChange={(e) => {
                  setHistoryDeviceId(e.target.value);
                  setHistoryPage(1);
                }}
              >
                <option value="">{isAr ? "كل الأجهزة" : "All Devices"}</option>
                {allDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
              <select
                className="h-9 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                value={historyStatus}
                onChange={(e) => {
                  setHistoryStatus(e.target.value);
                  setHistoryPage(1);
                }}
              >
                <option value="ALL">{isAr ? "كل الحالات" : "All States"}</option>
                <option value="APPLIED">{isAr ? "مطبّق (APPLIED)" : "APPLIED"}</option>
                <option value="REVERTED">{isAr ? "تم التراجع (REVERTED)" : "REVERTED"}</option>
                <option value="FAILED">{isAr ? "فشل (FAILED)" : "FAILED"}</option>
                <option value="PREVIEWED">{isAr ? "معاينة (PREVIEWED)" : "PREVIEWED"}</option>
              </select>
              <Input
                type="date"
                value={historyDateFrom}
                onChange={(e) => {
                  setHistoryDateFrom(e.target.value);
                  setHistoryPage(1);
                }}
              />
              <Input
                type="date"
                value={historyDateTo}
                onChange={(e) => {
                  setHistoryDateTo(e.target.value);
                  setHistoryPage(1);
                }}
              />
            </div>

            {showTimeline && operationLogs.length > 0 && (
              <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 max-h-56 overflow-y-auto text-xs">
                <div className="font-semibold text-slate-700 mb-1">
                  {isAr ? "الخط الزمني لعمليات الاستيراد والتراجع وإعادة التطبيق" : "Import, Revert & Reapply Timeline"}
                </div>
                {operationLogs.slice(0, 25).map((log) => (
                  <div
                    key={String(log.id)}
                    className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg border border-slate-100 px-2.5 py-1.5"
                  >
                    <div className="flex items-center gap-2">
                      <StatusBadge value={String(log.operation ?? "")} />
                      <span className="text-slate-700">{String(log.reason ?? "—")}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatDateTime(String(log.createdAt ?? ""))}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <DataTable<Record<string, unknown>>
              data={batches}
              rowKey={(b, i) => String(b.id ?? i)}
              emptyTitle={
                isAr ? "لا توجد عمليات استيراد بعد" : "No import batches yet"
              }
              columns={[
                {
                  key: "createdAt",
                  header: isAr ? "وقت الاستيراد" : "Imported At",
                  render: (r) => (
                    <span className="font-mono text-xs">
                      {formatDateTime(String(r.createdAt ?? ""))}
                    </span>
                  ),
                },
                {
                  key: "device",
                  header: isAr ? "الجهاز" : "Device",
                  render: (r) => {
                    const dev = r.device as { code?: string; name?: string } | null | undefined;
                    return (
                      <span className="text-xs font-medium">
                        {dev?.code
                          ? `${dev.code} — ${dev.name ?? ""}`
                          : r.defaultDeviceId
                            ? devNameById.get(String(r.defaultDeviceId)) ?? "—"
                            : "—"}
                      </span>
                    );
                  },
                },
                {
                  key: "fileName",
                  header: isAr ? "الملف" : "File",
                  render: (r) => (
                    <span className="font-mono text-xs">
                      {String(r.fileName ?? "")} ({String(r.detectedFormat ?? "")})
                    </span>
                  ),
                },
                {
                  key: "coverage",
                  header: isAr ? "الفترة المغطاة" : "Declared Period",
                  render: (r) => (
                    <span className="font-mono text-xs">
                      {r.declaredStartDate
                        ? String(r.declaredStartDate)
                        : r.coverageFrom
                          ? String(r.coverageFrom).slice(0, 10)
                          : "—"}{" "}
                      →{" "}
                      {r.declaredEndDate
                        ? String(r.declaredEndDate)
                        : r.coverageTo
                          ? String(r.coverageTo).slice(0, 10)
                          : "—"}
                    </span>
                  ),
                },
                {
                  key: "counts",
                  header: isAr ? "المقبولة / الإجمالي" : "Accepted / Total",
                  render: (r) => (
                    <span className="font-mono text-xs">
                      {String(r.insertedEvents ?? 0)} / {String(r.totalRows ?? 0)}
                    </span>
                  ),
                },
                {
                  key: "stage",
                  header: tc("status"),
                  render: (r) => {
                    const st = String(r.operationState ?? r.stage ?? "");
                    return <StatusBadge value={st} />;
                  },
                },
                {
                  key: "actions",
                  header: tc("actions"),
                  render: (r) => {
                    const st = String(r.operationState ?? r.stage ?? "");
                    const isApplied = st === "APPLIED" || st === "COMPLETED";
                    const isReverted = st === "REVERTED" || st === "REVERSED" || st === "FAILED";
                    return (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isApplied && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void openOperationModal("REVERT", {
                                batchId: String(r.id),
                                fileName: String(r.fileName ?? ""),
                              })
                            }
                          >
                            <Undo2 className="w-3.5 h-3.5 me-1" />
                            {isAr ? "التراجع عن الاستيراد" : "Revert"}
                          </Button>
                        )}
                        {isReverted && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() =>
                              void openOperationModal("REAPPLY", {
                                batchId: String(r.id),
                                fileName: String(r.fileName ?? ""),
                              })
                            }
                          >
                            <Redo2 className="w-3.5 h-3.5 me-1" />
                            {isAr ? "إعادة تطبيق الاستيراد" : "Reapply"}
                          </Button>
                        )}
                        {Boolean(r.importSessionGroupId) && isApplied && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void openOperationModal("REVERT", {
                                sessionId: String(r.importSessionGroupId),
                                fileName: isAr ? "كامل الجلسة" : "Entire Session",
                              })
                            }
                          >
                            {isAr ? "تراجع الجلسة" : "Revert Session"}
                          </Button>
                        )}
                        {Boolean(r.importSessionGroupId) && isReverted && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void openOperationModal("REAPPLY", {
                                sessionId: String(r.importSessionGroupId),
                                fileName: isAr ? "كامل الجلسة" : "Entire Session",
                              })
                            }
                          >
                            {isAr ? "إعادة الجلسة" : "Reapply Session"}
                          </Button>
                        )}
                      </div>
                    );
                  },
                },
              ]}
            />

            {/* Server-Side Pagination Controls */}
            {historyTotalPages > 1 && (
              <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-100 text-xs">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={historyPage <= 1}
                  onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                >
                  {isAr ? "السابق" : "Previous"}
                </Button>
                <span className="text-slate-600">
                  {isAr ? `صفحة ${historyPage} من ${historyTotalPages}` : `Page ${historyPage} of ${historyTotalPages}`}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={historyPage >= historyTotalPages}
                  onClick={() => setHistoryPage((p) => Math.min(historyTotalPages, p + 1))}
                >
                  {isAr ? "التالي" : "Next"}
                </Button>
              </div>
            )}
          </DataCard>

          {/* Git-Style Revert / Reapply Confirmation Modal with Live Impact Preview */}
          <Modal
            open={Boolean(opModal)}
            onClose={() => setOpModal(null)}
            title={
              opModal?.operation === "REVERT"
                ? isAr ? "تأكيد التراجع عن الاستيراد (Git Revert)" : "Confirm Import Revert (Impact Preview)"
                : isAr ? "تأكيد إعادة تطبيق الاستيراد (Reapply)" : "Confirm Import Reapply (Impact Preview)"
            }
          >
            <div className="space-y-3 text-xs">
              {opLoading && !opImpact ? (
                <Skeleton className="h-24 w-full" />
              ) : opImpact ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">{isAr ? "الموظفون المتأثرون" : "Affected Employees"}</div>
                      <div className="text-base font-bold text-slate-900">
                        {String(opImpact.affectedEmployees ?? 0)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-500">{isAr ? "الحركات المتأثرة" : "Affected Transactions"}</div>
                      <div className="text-base font-bold text-slate-900">
                        {String(opImpact.affectedTransactions ?? 0)}
                      </div>
                    </div>
                  </div>
                  {Number(opImpact.survivingCrossSourceEvents ?? 0) > 0 && (
                    <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-900">
                      {isAr
                        ? `ملاحظة: توجد ${String(opImpact.survivingCrossSourceEvents)} حركة متطابقة من مصدر آخر نشط وستبقى فعالة دون فقدان.`
                        : `Note: ${String(opImpact.survivingCrossSourceEvents)} overlapping transaction(s) are also present in another active batch or Auto Sync and will remain effective.`}
                    </div>
                  )}
                  {Boolean(opImpact.blockedByLockedPeriod) && (
                    <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-red-900 font-medium">
                      {isAr
                        ? "محظور: هذه العملية تتقاطع مع فترة حضور مقفلة مالياً ولا يمكن تعديلها."
                        : "Blocked: This operation overlaps a locked attendance period and cannot be modified."}
                    </div>
                  )}
                </>
              ) : null}

              <FormField label={isAr ? "السبب (إلزامي)" : "Reason (required)"} required>
                <Input
                  value={opReason}
                  onChange={(e) => setOpReason(e.target.value)}
                  placeholder={
                    opModal?.operation === "REVERT"
                      ? isAr ? "مثال: تم رفع ملف جهاز الخروج بالخطأ في خانة الدخول" : "e.g., Exit file uploaded into Entrance slot by mistake"
                      : isAr ? "مثال: إعادة تطبيق الدفعة المعتمدة بعد المراجعة" : "e.g., Reapplying verified import batch"
                  }
                />
              </FormField>

              <div className="flex justify-end gap-2 pt-2">
                <Button size="sm" variant="secondary" onClick={() => setOpModal(null)}>
                  {tc("cancel")}
                </Button>
                <Button
                  size="sm"
                  variant={opModal?.operation === "REVERT" ? "danger" : "primary"}
                  loading={opLoading}
                  disabled={opReason.trim().length < 3 || Boolean(opImpact?.blockedByLockedPeriod)}
                  onClick={() => void executeGitOperation()}
                >
                  {opModal?.operation === "REVERT"
                    ? isAr ? "تأكيد التراجع" : "Confirm Revert"
                    : isAr ? "تأكيد إعادة التطبيق" : "Confirm Reapply"}
                </Button>
              </div>
            </div>
          </Modal>
        </div>
      ) : activeTab === "zkbioSync" ? (
        <div className="space-y-6">
          <DataCard
            title={
              isAr
                ? "حالة المزامنة التلقائية عبر ZKBio Time المحلي"
                : "Local ZKBio Time Automatic Synchronization"
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <p className="text-sm font-medium text-slate-900">
                  {isAr
                    ? "تعمل المزامنة التلقائية كخيار مكمّل: أجهزة ZKTeco ← الشبكة الداخلية للمستشفى ← برنامج ZKBio Time المحلي ← وكيل المزامنة المحلي (Windows Service) ← خادم الحضور."
                    : "Automatic Sync runs as a complementary background channel: ZKTeco Devices → Hospital LAN → Local ZKBio Time → Windows Local Sync Agent → HTTPS Attendance API."}
                </p>
                <p className="text-xs text-slate-500">
                  {isAr
                    ? "ملاحظة هامة: حتى أثناء تفعيل المزامنة التلقائية، يظل استيراد ملفات USB متاحاً في أي وقت لمعالجة فترات انقطاع الإنترنت أو توقف جهاز الاستقبال."
                    : "Important: Manual USB File Import remains available at all times—even while Automatic Sync is enabled—for offline PC or internet outage recovery."}
                </p>
              </div>
              <Button
                variant={autoSyncEnabled ? "secondary" : "primary"}
                loading={submittingSync}
                onClick={() => void toggleAutoSync(!autoSyncEnabled)}
              >
                {autoSyncEnabled
                  ? isAr
                    ? "إيقاف المزامنة التلقائية مؤقتاً"
                    : "Pause Automatic Sync"
                  : isAr
                    ? "تفعيل المزامنة التلقائية"
                    : "Enable Automatic Sync"}
              </Button>
            </div>
          </DataCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DataCard title={t("tabs.zkbioTime")}>
              <form onSubmit={saveZkbioConfig} className="space-y-4">
                <FormField label={t("zkbioServerUrl")} required>
                  <Input
                    required
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://192.168.1.50:8090"
                  />
                </FormField>
                <FormField label={t("zkbioApiToken")}>
                  <Input
                    type="password"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                  />
                </FormField>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    loading={submittingSync}
                    onClick={() => void testZkbioConnection()}
                  >
                    {t("testCompatibility")}
                  </Button>
                  <Button type="submit" loading={submittingSync}>
                    {tc("save")}
                  </Button>
                </div>
              </form>

              {probeResult && (
                <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {String(probeResult.message ?? "")}
                    </span>
                    <StatusBadge
                      value={probeResult.reachable ? "HEALTHY" : "DEGRADED"}
                    />
                  </div>
                  <p className="text-amber-800">{t("hardwareUnverified")}</p>
                </div>
              )}
            </DataCard>

            <DataCard title={t("localAgents")}>
              <form onSubmit={registerAgent} className="mb-4 flex gap-2">
                <Input
                  required
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  placeholder={t("agentNamePlaceholder")}
                />
                <Button type="submit" loading={submittingSync}>
                  {t("registerAgent")}
                </Button>
              </form>

              {agentCreds && (
                <div className="mb-4 space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                  <div className="font-semibold">{t("oneTimeAgentSecret")}</div>
                  <div className="font-mono break-all">
                    API Key: {String(agentCreds.apiKey)}
                  </div>
                  <div className="font-mono break-all">
                    HMAC Secret: {String(agentCreds.hmacSecret)}
                  </div>
                </div>
              )}

              <DataTable<Record<string, unknown>>
                data={agents}
                rowKey={(a, idx) => String(a.id ?? idx)}
                emptyTitle={tc("noResultsTitle")}
                columns={[
                  {
                    key: "name",
                    header: tc("name"),
                    render: (r) => (
                      <span className="font-medium">{String(r.name)}</span>
                    ),
                  },
                  {
                    key: "status",
                    header: tc("status"),
                    render: (r) => <StatusBadge value={String(r.status)} />,
                  },
                  {
                    key: "buffered",
                    header: isAr ? "بالانتظار" : "Buffered",
                    render: (r) => (
                      <span className="font-mono text-xs">
                        {String(r.bufferedCount ?? 0)}
                      </span>
                    ),
                  },
                  {
                    key: "lastSeen",
                    header: t("lastHeartbeat"),
                    render: (r) => (
                      <span className="font-mono text-xs">
                        {formatDateTime(
                          r.lastSeenAt ? String(r.lastSeenAt) : null,
                        )}
                      </span>
                    ),
                  },
                ]}
              />
            </DataCard>
          </div>
        </div>
      ) : (
        <DataCoveragePanel />
      )}
    </div>
  );
}

export default function SourcesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <AttendanceImportAndSyncWorkspace />
    </Suspense>
  );
}
