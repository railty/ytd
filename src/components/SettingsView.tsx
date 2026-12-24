import { type ReactNode, useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  FolderSearch,
  HelpCircle,
  Loader2,
  Mic,
  Moon,
  Package,
  Puzzle,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  Wrench,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";
import { useUpdaterStore } from "../store/useUpdaterStore";
import type {
  AppMode,
  AppSettings,
  DepCheckSummary,
  DependenciesStatus,
  GpuInfo,
  PowerShellApprovalMode,
  VoxCpmStatus,
  WhisperXStatus,
} from "../types";

const ENDPOINT_PRESETS = [
  {
    label: "OpenAI",
    url: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    label: "Google Gemini",
    url: "https://generativelanguage.googleapis.com",
    model: "gemini-2.5-flash",
  },
  {
    label: "DeepSeek",
    url: "https://api.deepseek.com",
    model: "deepseek-chat",
  },
  {
    label: "Ollama (Local)",
    url: "http://localhost:11434/v1",
    model: "llama3.2",
  },
  {
    label: "LM Studio (Local)",
    url: "http://localhost:1234/v1",
    model: "local-model",
  },
  {
    label: "OpenRouter",
    url: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
];

type SectionKey = "llm" | "chat" | "workspace" | "dependencies" | "addins" | "updates";

function SettingsSection({
  title,
  subtitle,
  badge,
  icon,
  open,
  onToggle,
  children,
}: {
  title: string;
  subtitle: string;
  badge?: string;
  icon: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50/70 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/60">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {title}
            </h2>
            {badge && (
              <span className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {badge}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
            {subtitle}
          </p>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
        ) : (
          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-zinc-200/80 px-5 py-5 dark:border-zinc-800/80">
          {children}
        </div>
      )}
    </div>
  );
}

export function SettingsView() {
  const settings = useAppStore((s) => s.settings);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const setView = useAppStore((s) => s.setView);
  const sessionPowershellApproved = useAppStore(
    (s) => s.sessionPowershellApproved,
  );
  const revokeSessionPowershellApproval = useAppStore(
    (s) => s.revokeSessionPowershellApproval,
  );
  const currentVersion = useUpdaterStore((s) => s.currentVersion);
  const updateStatus = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const releaseNotes = useUpdaterStore((s) => s.releaseNotes);
  const updateProgress = useUpdaterStore((s) => s.progress);
  const updateError = useUpdaterStore((s) => s.error);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);

  const [form, setForm] = useState<AppSettings>(settings);
  const [allowlistText, setAllowlistText] = useState(
    settings.powershellAllowlist.join("\n"),
  );
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>(
    {
      llm: true,
      chat: true,
      workspace: false,
      dependencies: false,
      addins: false,
      updates: false,
    },
  );
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [depsStatus, setDepsStatus] = useState<DependenciesStatus | null>(null);
  const [depsChecking, setDepsChecking] = useState(false);
  const [depsCheckResult, setDepsCheckResult] =
    useState<DepCheckSummary | null>(null);
  const [depsSyncing, setDepsSyncing] = useState(false);
  const [depsProgressText, setDepsProgressText] = useState<string | null>(null);
  const [depsProgressPct, setDepsProgressPct] = useState<number | null>(null);
  const [depsNotice, setDepsNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [gpuInfo, setGpuInfo] = useState<GpuInfo | null>(null);
  const [checkingGpu, setCheckingGpu] = useState(false);
  const [voxcpmStatus, setVoxcpmStatus] = useState<VoxCpmStatus | null>(null);
  const [selectedVoxcpmModel, setSelectedVoxcpmModel] =
    useState<string>("openbmb/VoxCPM2");
  const [voxcpmInstalling, setVoxcpmInstalling] = useState(false);
  const [voxcpmUninstalling, setVoxcpmUninstalling] = useState(false);
  const [voxcpmProgressText, setVoxcpmProgressText] = useState<string | null>(
    null,
  );
  const [voxcpmProgressPct, setVoxcpmProgressPct] = useState<number | null>(
    null,
  );
  const [voxcpmLogLine, setVoxcpmLogLine] = useState<string | null>(null);
  const [voxcpmNotice, setVoxcpmNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [whisperxStatus, setWhisperxStatus] = useState<WhisperXStatus | null>(
    null,
  );
  const [selectedWhisperxModel, setSelectedWhisperxModel] =
    useState<string>("large-v3");
  const [showHfToken, setShowHfToken] = useState(false);
  const [hfHelpOpen, setHfHelpOpen] = useState(false);
  const [whisperxInstalling, setWhisperxInstalling] = useState(false);
  const [whisperxUninstalling, setWhisperxUninstalling] = useState(false);
  const [whisperxProgressText, setWhisperxProgressText] = useState<
    string | null
  >(null);
  const [whisperxProgressPct, setWhisperxProgressPct] = useState<number | null>(
    null,
  );
  const [whisperxLogLine, setWhisperxLogLine] = useState<string | null>(null);
  const [whisperxNotice, setWhisperxNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [queryingModels, setQueryingModels] = useState(false);
  const [modelQueryNotice, setModelQueryNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [modelFilterActive, setModelFilterActive] = useState(false);
  const modelComboRef = useRef<HTMLDivElement>(null);

  const toggleSection = (key: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const allExpanded = Object.values(openSections).every(Boolean);
  const toggleAllSections = () => {
    const next = !allExpanded;
    setOpenSections({
      llm: next,
      chat: next,
      workspace: next,
      dependencies: next,
      addins: next,
      updates: next,
    });
  };

  useEffect(() => {
    setForm(settings);
    setAllowlistText(settings.powershellAllowlist.join("\n"));
  }, [settings]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        modelComboRef.current &&
        !modelComboRef.current.contains(e.target as Node)
      ) {
        setModelDropdownOpen(false);
        setModelFilterActive(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setModelDropdownOpen(false);
        setModelFilterActive(false);
        setHfHelpOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const refreshGpuAndAddins = async () => {
    setCheckingGpu(true);
    try {
      const [gpu, vox, wx] = await Promise.all([
        api.checkGpuCapability(),
        api.getVoxCpmStatus(),
        api.getWhisperXStatus(),
      ]);
      setGpuInfo(gpu);
      setVoxcpmStatus(vox);
      setSelectedVoxcpmModel(vox.modelId || gpu.recommendedModel);
      setWhisperxStatus(wx);
      if (wx.modelId) {
        setSelectedWhisperxModel(wx.modelId);
      }
    } catch {
      // ignore initial probe error
    } finally {
      setCheckingGpu(false);
    }
  };

  useEffect(() => {
    void api
      .getDependenciesStatus()
      .then(setDepsStatus)
      .catch(() => {});
    void refreshGpuAndAddins();
  }, []);

  const handleInstallVoxCpm = async () => {
    setVoxcpmInstalling(true);
    setVoxcpmNotice(null);
    setVoxcpmProgressText("Preparing VoxCPM installation…");
    setVoxcpmProgressPct(5);
    setVoxcpmLogLine(null);
    try {
      const status = await api.installVoxCpm(selectedVoxcpmModel, (evt) => {
        if (evt.event === "stage") {
          setVoxcpmProgressText(evt.data.message);
          if (evt.data.percent !== null) {
            setVoxcpmProgressPct(evt.data.percent);
          }
        } else if (evt.event === "log") {
          setVoxcpmLogLine(evt.data.line);
        }
      });
      setVoxcpmStatus(status);
      setVoxcpmNotice({
        ok: true,
        message: `VoxCPM (${status.modelId || selectedVoxcpmModel}) is installed and ready!`,
      });
    } catch (err) {
      setVoxcpmNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setVoxcpmInstalling(false);
      setVoxcpmProgressText(null);
      setVoxcpmProgressPct(null);
      setVoxcpmLogLine(null);
    }
  };

  const handleUninstallVoxCpm = async () => {
    setVoxcpmUninstalling(true);
    setVoxcpmNotice(null);
    try {
      const status = await api.uninstallVoxCpm();
      setVoxcpmStatus(status);
      setVoxcpmNotice({
        ok: true,
        message: "VoxCPM add-in and cached models were removed.",
      });
    } catch (err) {
      setVoxcpmNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setVoxcpmUninstalling(false);
    }
  };

  const handleInstallWhisperX = async () => {
    setWhisperxInstalling(true);
    setWhisperxNotice(null);
    setWhisperxProgressText("Preparing WhisperX installation…");
    setWhisperxProgressPct(5);
    setWhisperxLogLine(null);
    try {
      const trimmedToken = (form.hfToken || "").trim();
      if (trimmedToken !== (settings.hfToken || "").trim()) {
        const nextSettings = { ...form, hfToken: trimmedToken };
        await saveSettings(nextSettings);
      }
      const status = await api.installWhisperX(
        selectedWhisperxModel,
        trimmedToken || null,
        (evt) => {
          if (evt.event === "stage") {
            setWhisperxProgressText(evt.data.message);
            if (evt.data.percent !== null) {
              setWhisperxProgressPct(evt.data.percent);
            }
          } else if (evt.event === "log") {
            setWhisperxLogLine(evt.data.line);
          }
        },
      );
      setWhisperxStatus(status);
      setWhisperxNotice({
        ok: true,
        message: trimmedToken
          ? `WhisperX (${status.modelId || selectedWhisperxModel}) & PyAnnote diarization are installed and ready!`
          : `WhisperX (${status.modelId || selectedWhisperxModel}) is installed! Add a Hugging Face token above to enable PyAnnote speaker diarization.`,
      });
    } catch (err) {
      setWhisperxNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setWhisperxInstalling(false);
      setWhisperxProgressText(null);
      setWhisperxProgressPct(null);
      setWhisperxLogLine(null);
    }
  };

  const handleUninstallWhisperX = async () => {
    setWhisperxUninstalling(true);
    setWhisperxNotice(null);
    try {
      const status = await api.uninstallWhisperX();
      setWhisperxStatus(status);
      setWhisperxNotice({
        ok: true,
        message: "WhisperX add-in and cached models were removed.",
      });
    } catch (err) {
      setWhisperxNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setWhisperxUninstalling(false);
    }
  };

  const handleCheckDependencies = async () => {
    setDepsChecking(true);
    setDepsNotice(null);
    try {
      const result = await api.checkDependencies();
      setDepsCheckResult(result);
      setDepsStatus(result.status);
      if (result.updateCount > 0 || result.missingCount > 0) {
        const parts: string[] = [];
        if (result.updateCount > 0) {
          parts.push(
            `${result.updateCount} update${result.updateCount > 1 ? "s" : ""} available`,
          );
        }
        if (result.missingCount > 0) {
          parts.push(`${result.missingCount} missing`);
        }
        setDepsNotice({
          ok: true,
          message: `${parts.join(", ")}. Click Download / Update Dependencies to install.`,
        });
      } else if (result.unknownCount > 0) {
        setDepsNotice({
          ok: true,
          message: `Could not verify ${result.unknownCount} dependenc${result.unknownCount > 1 ? "ies" : "y"}; ${result.upToDateCount} up to date.`,
        });
      } else {
        setDepsNotice({
          ok: true,
          message: "All dependencies are up to date.",
        });
      }
    } catch (err) {
      setDepsNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDepsChecking(false);
    }
  };

  const handleSyncDependencies = async () => {
    setDepsSyncing(true);
    setDepsNotice(null);
    setDepsProgressText("Checking dependencies…");
    setDepsProgressPct(null);
    try {
      const summary = await api.syncDependencies((evt) => {
        if (evt.event === "checking") {
          setDepsProgressText(
            `Checking ${evt.data.name} (${evt.data.index}/${evt.data.total})…`,
          );
          setDepsProgressPct(null);
        } else if (evt.event === "upToDate") {
          setDepsProgressText(
            `${evt.data.name} is up to date (${evt.data.index}/${evt.data.total})`,
          );
          setDepsProgressPct(null);
        } else if (evt.event === "downloading") {
          setDepsProgressText(
            `Downloading ${evt.data.name} (${evt.data.index}/${evt.data.total})…`,
          );
          setDepsProgressPct(evt.data.percent);
        } else if (evt.event === "extracting") {
          setDepsProgressText(
            `Extracting ${evt.data.name} (${evt.data.index}/${evt.data.total})…`,
          );
          setDepsProgressPct(null);
        }
      });
      setDepsStatus(summary.status);
      setDepsCheckResult(null);
      const msg =
        summary.updated === 0
          ? "All dependencies are already up to date."
          : summary.skipped > 0
            ? `Updated ${summary.updated}, ${summary.skipped} already up to date.`
            : `Downloaded and updated ${summary.updated} dependencies.`;
      setDepsNotice({ ok: true, message: msg });
    } catch (err) {
      setDepsNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDepsSyncing(false);
      setDepsProgressText(null);
      setDepsProgressPct(null);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      const parsedAllowlist = allowlistText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const clampedRounds = Math.max(
        1,
        Math.min(250, Math.round(Number(form.maxToolRounds) || 20)),
      );
      await saveSettings({
        ...form,
        llmUrl: form.llmUrl.trim(),
        apiKey: form.apiKey.trim(),
        modelName: form.modelName.trim(),
        workspacePath: form.workspacePath.trim(),
        maxToolRounds: clampedRounds,
        powershellAllowlist: parsedAllowlist,
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleBrowseWorkspace = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: form.workspacePath || undefined,
        title: "Choose YTD AI Workspace Folder",
      });
      if (typeof selected === "string" && selected.trim()) {
        setForm((prev) => ({ ...prev, workspacePath: selected }));
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleOpenWorkspace = async () => {
    try {
      const opened = await api.openWorkspace(form.workspacePath);
      if (!form.workspacePath.trim()) {
        setForm((prev) => ({ ...prev, workspacePath: opened }));
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await api.testConnection({
        ...form,
        llmUrl: form.llmUrl.trim(),
        apiKey: form.apiKey.trim(),
        modelName: form.modelName.trim(),
      });
      setTestResult({ ok: true, message: msg });
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleQueryModels = async () => {
    setQueryingModels(true);
    setModelQueryNotice(null);
    try {
      const models = await api.listModels(
        form.llmUrl.trim(),
        form.apiKey.trim(),
      );
      setAvailableModels(models);
      setModelQueryNotice({
        ok: true,
        message: `Found ${models.length} model${models.length === 1 ? "" : "s"}.`,
      });
      if (!form.modelName.trim() && models.length > 0) {
        setForm((prev) => ({ ...prev, modelName: models[0] }));
      }
      setModelFilterActive(false);
      setModelDropdownOpen(true);
    } catch (err) {
      setModelQueryNotice({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setQueryingModels(false);
    }
  };

  const filteredModels =
    modelFilterActive && form.modelName.trim()
      ? availableModels.filter((m) =>
          m.toLowerCase().includes(form.modelName.trim().toLowerCase()),
        )
      : availableModels;

  const depsBadge =
    depsCheckResult && depsCheckResult.updateCount > 0
      ? `${depsCheckResult.updateCount} update${depsCheckResult.updateCount > 1 ? "s" : ""} available`
      : depsStatus
        ? depsStatus.allInstalled
          ? `All ${depsStatus.total} ready`
          : `${depsStatus.installed}/${depsStatus.total} installed`
        : undefined;

  const installedAddins = [
    voxcpmStatus?.installed ? "VoxCPM" : null,
    whisperxStatus?.installed ? "WhisperX" : null,
  ].filter(Boolean) as string[];

  const addinsBadge =
    installedAddins.length > 0
      ? `${installedAddins.join(" + ")} ready`
      : gpuInfo
        ? gpuInfo.meetsMinimum
          ? "GPU ready"
          : "GPU unsupported"
        : undefined;

  const updatesBadge =
    updateStatus === "available" && availableVersion
      ? `v${availableVersion} available`
      : `v${currentVersion || "0.1.1"}`;

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-white dark:bg-zinc-950">
      {/* Prominent sticky top bar */}
      <div className="shrink-0 border-b border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setView("chat")}
              className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-700 shadow-xs transition-colors hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Chat
            </button>
            <h1 className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Settings
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {savedNotice && (
              <span className="flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                Saved
              </span>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Settings
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto max-w-2xl space-y-4">
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={toggleAllSections}
              className="text-xs font-medium text-zinc-500 transition-colors hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-400"
            >
              {allExpanded ? "Collapse all" : "Expand all"}
            </button>
          </div>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            {/* 1. LLM Connection */}
            <SettingsSection
              title="LLM Connection"
              subtitle="API endpoint, key, and model selection"
              badge={form.modelName.trim() || undefined}
              icon={<Bot className="h-4 w-4" />}
              open={openSections.llm}
              onToggle={() => toggleSection("llm")}
            >
              <div className="space-y-5">
                {/* Quick presets */}
                <div>
                  <div className="mb-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    Quick Presets
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ENDPOINT_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setForm((prev) => ({
                            ...prev,
                            llmUrl: preset.url,
                            modelName: preset.model,
                          }));
                          setTestResult(null);
                          setAvailableModels([]);
                          setModelQueryNotice(null);
                          setModelDropdownOpen(false);
                        }}
                        className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:border-indigo-500 dark:hover:text-indigo-300"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* LLM URL */}
                <div>
                  <label
                    htmlFor="llm-url"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    LLM Base URL
                  </label>
                  <input
                    id="llm-url"
                    type="url"
                    required
                    value={form.llmUrl}
                    onChange={(e) =>
                      setForm({ ...form, llmUrl: e.target.value })
                    }
                    placeholder="https://api.openai.com/v1"
                    className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
                  />
                </div>

                {/* API Key */}
                <div>
                  <label
                    htmlFor="api-key"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    API Key
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="api-key"
                      type={showKey ? "text" : "password"}
                      value={form.apiKey}
                      onChange={(e) =>
                        setForm({ ...form, apiKey: e.target.value })
                      }
                      placeholder="sk-... (optional for local Ollama / LM Studio)"
                      className="w-full rounded-xl border border-zinc-300 bg-white py-2.5 pr-10 pl-3.5 text-sm text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    >
                      {showKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Model Name */}
                <div>
                  <label
                    htmlFor="model-name"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Model Name
                  </label>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div
                      className="relative min-w-0 flex-1"
                      ref={modelComboRef}
                    >
                      <input
                        id="model-name"
                        type="text"
                        required
                        role="combobox"
                        aria-expanded={modelDropdownOpen}
                        aria-autocomplete="list"
                        autoComplete="off"
                        value={form.modelName}
                        onFocus={() => {
                          if (availableModels.length > 0) {
                            setModelDropdownOpen(true);
                          }
                        }}
                        onChange={(e) => {
                          setForm({ ...form, modelName: e.target.value });
                          if (availableModels.length > 0) {
                            setModelFilterActive(true);
                            setModelDropdownOpen(true);
                          }
                        }}
                        placeholder="gpt-4o-mini"
                        className="w-full rounded-xl border border-zinc-300 bg-white py-2.5 pr-9 pl-3.5 text-sm text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
                      />
                      <button
                        type="button"
                        disabled={availableModels.length === 0}
                        onClick={() => {
                          setModelFilterActive(false);
                          setModelDropdownOpen((open) => !open);
                        }}
                        aria-label="Toggle available models list"
                        title={
                          availableModels.length > 0
                            ? "Show available models"
                            : "Click Query to load available models"
                        }
                        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-zinc-400 transition-colors hover:text-zinc-700 disabled:opacity-35 dark:hover:text-zinc-200"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform ${
                            modelDropdownOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>

                      {modelDropdownOpen && availableModels.length > 0 && (
                        <div
                          role="listbox"
                          className="absolute right-0 left-0 z-20 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-1 shadow-xl ring-1 ring-black/5 dark:border-zinc-700 dark:bg-zinc-900"
                        >
                          {filteredModels.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-zinc-400 dark:text-zinc-500">
                              No matching models (custom value will be used)
                            </div>
                          ) : (
                            filteredModels.map((modelId) => {
                              const selected = form.modelName === modelId;
                              return (
                                <button
                                  key={modelId}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  onClick={() => {
                                    setForm((prev) => ({
                                      ...prev,
                                      modelName: modelId,
                                    }));
                                    setModelDropdownOpen(false);
                                    setModelFilterActive(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition-colors ${
                                    selected
                                      ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                                      : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                  }`}
                                >
                                  <span className="truncate font-mono text-xs">
                                    {modelId}
                                  </span>
                                  {selected && (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={queryingModels || !form.llmUrl.trim()}
                      onClick={() => void handleQueryModels()}
                      title="Query available models from the LLM API"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      {queryingModels ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                      {queryingModels ? "Querying…" : "Query"}
                    </button>
                  </div>

                  {modelQueryNotice && (
                    <p
                      className={`mt-1.5 text-xs ${
                        modelQueryNotice.ok
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {modelQueryNotice.message}
                    </p>
                  )}
                </div>

                {/* Test connection */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    disabled={
                      testing || !form.llmUrl.trim() || !form.modelName.trim()
                    }
                    onClick={() => void handleTest()}
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    {testing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Zap className="h-4 w-4 text-amber-500" />
                    )}
                    Test Connection
                  </button>
                </div>

                {testResult && (
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm ${
                      testResult.ok
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                        : "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                    }`}
                  >
                    {testResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span className="break-words">{testResult.message}</span>
                  </div>
                )}
              </div>
            </SettingsSection>

            {/* 2. Chat & Appearance */}
            <SettingsSection
              title="Chat & Appearance"
              subtitle="Display mode, theme, and custom instructions"
              badge={`${form.mode === "basic" ? "Basic" : "Advance"} · ${form.theme === "dark" ? "Dark" : "Light"}`}
              icon={<SlidersHorizontal className="h-4 w-4" />}
              open={openSections.chat}
              onToggle={() => toggleSection("chat")}
            >
              <div className="space-y-5">
                {/* Chat Display Mode */}
                <div>
                  <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-200">
                    Display Mode
                  </span>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Choose between a clean progress bar (Basic) or detailed tool
                    call cards (Advance).
                  </p>
                  <div className="mt-1.5 grid grid-cols-2 gap-2.5">
                    {(
                      [
                        {
                          id: "basic",
                          label: "Basic",
                          desc: "Show a clean progress bar",
                        },
                        {
                          id: "advance",
                          label: "Advance",
                          desc: "Show tool calls & outputs",
                        },
                      ] as { id: AppMode; label: string; desc: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setForm({ ...form, mode: opt.id })}
                        className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                          form.mode === opt.id
                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                        }`}
                      >
                        <div className="text-sm font-medium">{opt.label}</div>
                        <div className="mt-0.5 text-xs opacity-75">
                          {opt.desc}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Theme */}
                <div>
                  <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-200">
                    Theme
                  </span>
                  <div className="mt-1.5 grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, theme: "dark" })}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
                        form.theme === "dark"
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                          : "border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400"
                      }`}
                    >
                      <Moon className="h-4 w-4" />
                      Dark
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, theme: "light" })}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
                        form.theme === "light"
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                          : "border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-400"
                      }`}
                    >
                      <Sun className="h-4 w-4" />
                      Light
                    </button>
                  </div>
                </div>

                {/* Optional Custom Instructions */}
                <div>
                  <label
                    htmlFor="system-prompt"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Custom Instructions{" "}
                    <span className="font-normal text-zinc-400">
                      (optional)
                    </span>
                  </label>
                  <textarea
                    id="system-prompt"
                    rows={3}
                    value={form.systemPrompt}
                    onChange={(e) =>
                      setForm({ ...form, systemPrompt: e.target.value })
                    }
                    placeholder="e.g. Default to 720p MP4, or reply in Chinese."
                    className="mt-1.5 w-full resize-y rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
                  />
                </div>
              </div>
            </SettingsSection>

            {/* 3. Workspace & Agent */}
            <SettingsSection
              title="Workspace & Agent"
              subtitle="Workspace folder, max tool rounds, and PowerShell approvals"
              badge={`Max ${form.maxToolRounds} rounds`}
              icon={<Wrench className="h-4 w-4" />}
              open={openSections.workspace}
              onToggle={() => toggleSection("workspace")}
            >
              <div className="space-y-5">
                {/* Workspace Folder */}
                <div>
                  <label
                    htmlFor="workspace-path"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Workspace Folder
                  </label>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Where the agent downloads and works on files (defaults to
                    Documents\YTD AI).
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <input
                      id="workspace-path"
                      type="text"
                      value={form.workspacePath}
                      onChange={(e) =>
                        setForm({ ...form, workspacePath: e.target.value })
                      }
                      placeholder="Documents\YTD AI"
                      className="min-w-0 flex-1 rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleBrowseWorkspace()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      <FolderSearch className="h-4 w-4" />
                      Browse…
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenWorkspace()}
                      title="Open workspace folder in File Explorer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                    >
                      <FolderOpen className="h-4 w-4" />
                      Open
                    </button>
                  </div>
                </div>

                {/* Max Tool Rounds */}
                <div>
                  <label
                    htmlFor="max-tool-rounds"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    Max Tool Rounds
                  </label>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                    Maximum tool-calling steps per message (1–250, default 20).
                    Increase for complex multi-file workflows.
                  </p>
                  <input
                    id="max-tool-rounds"
                    type="number"
                    min={1}
                    max={250}
                    step={1}
                    value={form.maxToolRounds}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      setForm({
                        ...form,
                        maxToolRounds: Number.isNaN(val) ? 20 : val,
                      });
                    }}
                    className="mt-1.5 w-32 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-sm text-zinc-900 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>

                {/* PowerShell Approval Policy */}
                <div className="rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="flex items-center gap-1.5 text-sm font-medium text-zinc-700 dark:text-zinc-200">
                        <ShieldCheck className="h-4 w-4 text-indigo-500" />
                        PowerShell Command Approval
                      </span>
                      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                        Saved in settings.json. Session approvals reset when YTD
                        AI closes.
                      </p>
                    </div>
                  </div>

                  {sessionPowershellApproved && (
                    <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                      <span>
                        &ldquo;Allow for This Session&rdquo; is currently
                        active.
                      </span>
                      <button
                        type="button"
                        onClick={() => void revokeSessionPowershellApproval()}
                        className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-500"
                      >
                        Revoke
                      </button>
                    </div>
                  )}

                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(
                      [
                        {
                          id: "ask",
                          label: "Always Ask",
                          desc: "Prompt on every command",
                        },
                        {
                          id: "allowlist",
                          label: "Safe Allowlist",
                          desc: "Auto-run listed commands",
                        },
                        {
                          id: "always_allow",
                          label: "Always Allow",
                          desc: "Never prompt in workspace",
                        },
                      ] as {
                        id: PowerShellApprovalMode;
                        label: string;
                        desc: string;
                      }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setForm({ ...form, powershellApprovalMode: opt.id })
                        }
                        className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                          form.powershellApprovalMode === opt.id
                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="mt-0.5 text-[11px] opacity-75">
                          {opt.desc}
                        </div>
                      </button>
                    ))}
                  </div>

                  {form.powershellApprovalMode === "allowlist" && (
                    <div className="mt-3">
                      <label
                        htmlFor="ps-allowlist"
                        className="block text-xs font-medium text-zinc-600 dark:text-zinc-300"
                      >
                        Safe Command Prefixes (one per line)
                      </label>
                      <textarea
                        id="ps-allowlist"
                        rows={4}
                        value={allowlistText}
                        onChange={(e) => setAllowlistText(e.target.value)}
                        placeholder={"Get-ChildItem\ndir\ngit status"}
                        className="mt-1 w-full resize-y rounded-xl border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-zinc-900 placeholder-zinc-400 focus:border-indigo-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                      />
                      <p className="mt-1 text-[11px] text-zinc-400 dark:text-zinc-500">
                        Piped commands (<code>|</code>) auto-run only when every
                        stage is allowlisted. Chaining or redirection (
                        <code>;</code>, <code>&amp;</code>, <code>&gt;</code>,{" "}
                        <code>$(</code>) always prompt for approval.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </SettingsSection>
          </form>

          {/* 4. Dependencies */}
          <SettingsSection
            title="Dependencies"
            subtitle="Managed yt-dlp, ffmpeg, ffprobe, and deno binaries"
            badge={depsBadge}
            icon={<Package className="h-4 w-4" />}
            open={openSections.dependencies}
            onToggle={() => toggleSection("dependencies")}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {depsStatus
                  ? depsStatus.allInstalled
                    ? `All ${depsStatus.total} dependencies are installed and ready.`
                    : `${depsStatus.installed} of ${depsStatus.total} dependencies installed.`
                  : "Download or update managed skill executables."}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={depsChecking || depsSyncing}
                  onClick={() => void handleCheckDependencies()}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${depsChecking ? "animate-spin" : ""}`}
                  />
                  {depsChecking ? "Checking…" : "Check for Updates"}
                </button>
                <button
                  type="button"
                  disabled={depsSyncing || depsChecking}
                  onClick={() => void handleSyncDependencies()}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                    depsCheckResult &&
                    (depsCheckResult.updateCount > 0 ||
                      depsCheckResult.missingCount > 0)
                      ? "bg-indigo-600 text-white shadow-xs hover:bg-indigo-500"
                      : "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  }`}
                >
                  {depsSyncing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {depsSyncing ? "Updating…" : "Download / Update Dependencies"}
                </button>
              </div>
            </div>

            {depsCheckResult && !depsSyncing && (
              <div className="mt-3 divide-y divide-zinc-200/80 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
                {depsCheckResult.items.map((item) => {
                  const statusLabel =
                    item.status === "up_to_date"
                      ? "Up to date"
                      : item.status === "update_available"
                        ? "Update available"
                        : item.status === "missing"
                          ? "Missing"
                          : "Unable to verify";
                  const statusClass =
                    item.status === "up_to_date"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                      : item.status === "update_available"
                        ? "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                        : item.status === "missing"
                          ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                          : "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
                  const fmtDate = (raw: string | null) => {
                    if (!raw) return null;
                    const parsed = Date.parse(raw);
                    return Number.isNaN(parsed)
                      ? raw
                      : new Date(parsed).toLocaleDateString();
                  };
                  const installedDate = fmtDate(item.installedLastModified);
                  const latestDate = fmtDate(item.remoteLastModified);
                  return (
                    <div
                      key={item.name}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
                          {item.name}
                        </span>
                        {(installedDate || latestDate) && (
                          <span className="ml-2 text-zinc-500 dark:text-zinc-400">
                            {item.status === "update_available" &&
                            installedDate &&
                            latestDate
                              ? `${installedDate} → ${latestDate}`
                              : installedDate
                                ? `Installed ${installedDate}`
                                : latestDate
                                  ? `Latest ${latestDate}`
                                  : null}
                          </span>
                        )}
                        {item.error && (
                          <span className="ml-2 text-zinc-500 dark:text-zinc-400">
                            ({item.error})
                          </span>
                        )}
                      </div>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusClass}`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {depsSyncing && depsProgressText && (
              <div className="mt-3 space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-600 dark:text-zinc-300">
                  <span>{depsProgressText}</span>
                  {depsProgressPct !== null && (
                    <span className="font-mono">{depsProgressPct}%</span>
                  )}
                </div>
                {depsProgressPct !== null && (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{ width: `${depsProgressPct}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {depsNotice && !depsSyncing && (
              <div
                className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                  depsNotice.ok
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                    : "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                }`}
              >
                {depsNotice.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span className="break-words">{depsNotice.message}</span>
              </div>
            )}
          </SettingsSection>

          {/* 5. Add-ins */}
          <SettingsSection
            title="Add-ins"
            subtitle="Optional local AI add-ins (VoxCPM TTS & WhisperX speaker diarization)"
            badge={addinsBadge}
            icon={<Puzzle className="h-4 w-4" />}
            open={openSections.addins}
            onToggle={() => toggleSection("addins")}
          >
            <div className="space-y-4">
              {/* Local GPU Capability Card */}
              <div className="rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-indigo-500" />
                    <span className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                      Local GPU Check
                    </span>
                    {gpuInfo && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          gpuInfo.meetsMinimum
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {gpuInfo.meetsMinimum ? "Compatible" : "Incompatible"}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={checkingGpu}
                    onClick={() => void refreshGpuAndAddins()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${checkingGpu ? "animate-spin" : ""}`}
                    />
                    {checkingGpu ? "Checking…" : "Re-check GPU"}
                  </button>
                </div>

                {gpuInfo ? (
                  <div className="mt-2.5 space-y-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <strong className="text-zinc-700 dark:text-zinc-200">
                          GPU:
                        </strong>{" "}
                        {gpuInfo.name || "Not detected"}
                      </span>
                      {gpuInfo.vramMb !== null && (
                        <span>
                          <strong className="text-zinc-700 dark:text-zinc-200">
                            VRAM:
                          </strong>{" "}
                          {(gpuInfo.vramMb / 1024).toFixed(1)} GB
                        </span>
                      )}
                      {gpuInfo.cudaVersion && (
                        <span>
                          <strong className="text-zinc-700 dark:text-zinc-200">
                            Driver CUDA:
                          </strong>{" "}
                          {gpuInfo.cudaVersion}
                        </span>
                      )}
                      {gpuInfo.driverVersion && (
                        <span>
                          <strong className="text-zinc-700 dark:text-zinc-200">
                            Driver:
                          </strong>{" "}
                          {gpuInfo.driverVersion}
                        </span>
                      )}
                    </div>
                    <p
                      className={
                        gpuInfo.meetsMinimum
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-amber-700 dark:text-amber-400"
                      }
                    >
                      {gpuInfo.reason}
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                    Detecting local NVIDIA GPU and VRAM…
                  </p>
                )}
              </div>

              {/* VoxCPM Local TTS Card */}
              <div className="rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Volume2 className="h-4 w-4 text-indigo-500" />
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        VoxCPM Local Text-to-Speech
                      </h3>
                      {voxcpmStatus?.installed && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          Installed ({voxcpmStatus.modelId})
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Generate natural speech, voice designs, and voice clones
                      locally in your workspace. Installs an isolated Python
                      environment with PyTorch CUDA (~2.5 GB) and model weights
                      (~3–6 GB) inside AppData.
                    </p>
                  </div>
                </div>

                {/* Model Selector */}
                <div className="mt-3">
                  <label
                    htmlFor="voxcpm-model"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Model Variant
                  </label>
                  <select
                    id="voxcpm-model"
                    disabled={voxcpmInstalling || voxcpmUninstalling}
                    value={selectedVoxcpmModel}
                    onChange={(e) => setSelectedVoxcpmModel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    <option value="openbmb/VoxCPM2">
                      openbmb/VoxCPM2 (2B flagship, ~6 GB — recommended for 12
                      GB+ VRAM)
                    </option>
                    <option value="openbmb/VoxCPM-0.5B">
                      openbmb/VoxCPM-0.5B (lightweight, ~3 GB — 8 GB+ VRAM)
                    </option>
                  </select>
                </div>

                {/* Actions */}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      !gpuInfo?.meetsMinimum ||
                      voxcpmInstalling ||
                      voxcpmUninstalling
                    }
                    onClick={() => void handleInstallVoxCpm()}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {voxcpmInstalling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {voxcpmInstalling
                      ? "Installing VoxCPM…"
                      : voxcpmStatus?.installed
                        ? "Update / Switch Model"
                        : "Install VoxCPM"}
                  </button>

                  {voxcpmStatus?.installed && (
                    <button
                      type="button"
                      disabled={voxcpmInstalling || voxcpmUninstalling}
                      onClick={() => void handleUninstallVoxCpm()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
                    >
                      {voxcpmUninstalling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      {voxcpmUninstalling ? "Removing…" : "Remove Add-in"}
                    </button>
                  )}

                  {gpuInfo && !gpuInfo.meetsMinimum && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Requires NVIDIA GPU with 8 GB+ VRAM &amp; CUDA 12.x driver
                    </span>
                  )}
                </div>

                {/* Live Install Progress */}
                {voxcpmInstalling && voxcpmProgressText && (
                  <div className="mt-3 space-y-1.5">
                    <div className="flex justify-between text-xs text-zinc-600 dark:text-zinc-300">
                      <span>{voxcpmProgressText}</span>
                      {voxcpmProgressPct !== null && (
                        <span className="font-mono">{voxcpmProgressPct}%</span>
                      )}
                    </div>
                    {voxcpmProgressPct !== null && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className="h-full bg-indigo-600 transition-all"
                          style={{ width: `${voxcpmProgressPct}%` }}
                        />
                      </div>
                    )}
                    {voxcpmLogLine && (
                      <p className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        {voxcpmLogLine}
                      </p>
                    )}
                  </div>
                )}

                {/* Result Notice */}
                {voxcpmNotice && !voxcpmInstalling && !voxcpmUninstalling && (
                  <div
                    className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                      voxcpmNotice.ok
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                        : "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                    }`}
                  >
                    {voxcpmNotice.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <span className="whitespace-pre-wrap break-words">
                      {voxcpmNotice.message}
                    </span>
                  </div>
                )}
              </div>

              {/* WhisperX + PyAnnote Transcription & Diarization Card */}
              <div className="rounded-xl border border-zinc-200 bg-white/70 p-4 dark:border-zinc-800 dark:bg-zinc-950/50">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Mic className="h-4 w-4 text-indigo-500" />
                      <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        WhisperX Transcription &amp; Speaker Diarization
                      </h3>
                      {whisperxStatus?.installed && (
                        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          Installed ({whisperxStatus.modelId})
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Generate word-accurate SRT transcripts with speaker labels
                      ([SPEAKER_00], [SPEAKER_01], …) for multi-person video
                      dubbing using faster-whisper + PyAnnote 3.1 locally on
                      GPU.
                    </p>
                  </div>
                </div>

                {/* Whisper Model Selector */}
                <div className="mt-3">
                  <label
                    htmlFor="whisperx-model"
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                  >
                    Whisper Model
                  </label>
                  <select
                    id="whisperx-model"
                    disabled={whisperxInstalling || whisperxUninstalling}
                    value={selectedWhisperxModel}
                    onChange={(e) => setSelectedWhisperxModel(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    <option value="large-v3">
                      large-v3 (~3 GB — highest accuracy, recommended for best
                      quality)
                    </option>
                    <option value="large-v3-turbo">
                      large-v3-turbo (~1.6 GB — faster, high accuracy)
                    </option>
                    <option value="medium">
                      medium (~1.5 GB — balanced speed &amp; accuracy)
                    </option>
                  </select>
                </div>

                {/* Hugging Face Token (for PyAnnote 3.1 diarization) */}
                <div className="mt-3">
                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor="hf-token"
                      className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Hugging Face Access Token (required for PyAnnote 3.1
                      speaker diarization)
                    </label>
                    <button
                      type="button"
                      onClick={() => setHfHelpOpen(true)}
                      className="inline-flex items-center justify-center rounded-full p-0.5 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-indigo-600 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-indigo-400"
                      title="How to get a free Hugging Face token"
                      aria-label="How to get a free Hugging Face token"
                    >
                      <HelpCircle className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="relative mt-1">
                    <input
                      id="hf-token"
                      type={showHfToken ? "text" : "password"}
                      disabled={whisperxInstalling || whisperxUninstalling}
                      value={form.hfToken || ""}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          hfToken: e.target.value,
                        }))
                      }
                      placeholder="hf_..."
                      className="w-full rounded-xl border border-zinc-300 bg-white py-2 pr-10 pl-3 font-mono text-xs text-zinc-900 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowHfToken((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                      title={showHfToken ? "Hide token" : "Show token"}
                    >
                      {showHfToken ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                    Free Hugging Face account required. Accept the license terms
                    on{" "}
                    <span className="font-mono text-zinc-700 dark:text-zinc-300">
                      pyannote/speaker-diarization-3.1
                    </span>{" "}
                    and{" "}
                    <span className="font-mono text-zinc-700 dark:text-zinc-300">
                      pyannote/segmentation-3.0
                    </span>
                    , then paste a Read token here.
                  </p>
                </div>

                {/* Actions */}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      !gpuInfo?.meetsMinimum ||
                      whisperxInstalling ||
                      whisperxUninstalling
                    }
                    onClick={() => void handleInstallWhisperX()}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {whisperxInstalling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    {whisperxInstalling
                      ? "Installing WhisperX…"
                      : whisperxStatus?.installed
                        ? "Update / Switch Model"
                        : "Install WhisperX"}
                  </button>

                  {whisperxStatus?.installed && (
                    <button
                      type="button"
                      disabled={whisperxInstalling || whisperxUninstalling}
                      onClick={() => void handleUninstallWhisperX()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300 dark:hover:bg-red-500/20"
                    >
                      {whisperxUninstalling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      {whisperxUninstalling ? "Removing…" : "Remove Add-in"}
                    </button>
                  )}

                  {gpuInfo && !gpuInfo.meetsMinimum && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Requires NVIDIA GPU with 8 GB+ VRAM &amp; CUDA 12.x driver
                    </span>
                  )}
                </div>

                {/* Live Install Progress */}
                {whisperxInstalling && whisperxProgressText && (
                  <div className="mt-3 space-y-1.5">
                    <div className="flex justify-between text-xs text-zinc-600 dark:text-zinc-300">
                      <span>{whisperxProgressText}</span>
                      {whisperxProgressPct !== null && (
                        <span className="font-mono">
                          {whisperxProgressPct}%
                        </span>
                      )}
                    </div>
                    {whisperxProgressPct !== null && (
                      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                        <div
                          className="h-full bg-indigo-600 transition-all"
                          style={{ width: `${whisperxProgressPct}%` }}
                        />
                      </div>
                    )}
                    {whisperxLogLine && (
                      <p className="truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                        {whisperxLogLine}
                      </p>
                    )}
                  </div>
                )}

                {/* Result Notice */}
                {whisperxNotice &&
                  !whisperxInstalling &&
                  !whisperxUninstalling && (
                    <div
                      className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                        whisperxNotice.ok
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                          : "border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300"
                      }`}
                    >
                      {whisperxNotice.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      )}
                      <span className="whitespace-pre-wrap break-words">
                        {whisperxNotice.message}
                      </span>
                    </div>
                  )}
              </div>
            </div>
          </SettingsSection>

          {/* 6. App Updates */}
          <SettingsSection
            title="App Updates"
            subtitle="Check for new YTD AI releases"
            badge={updatesBadge}
            icon={<Sparkles className="h-4 w-4" />}
            open={openSections.updates}
            onToggle={() => toggleSection("updates")}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Current version:{" "}
                <span className="font-mono text-zinc-700 dark:text-zinc-300">
                  v{currentVersion || "0.1.1"}
                </span>
              </p>

              <div className="flex items-center gap-2">
                {updateStatus === "available" && (
                  <button
                    type="button"
                    onClick={() => void installUpdate()}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-indigo-500"
                  >
                    <Download className="h-4 w-4" />
                    Install v{availableVersion}
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    updateStatus === "checking" ||
                    updateStatus === "downloading"
                  }
                  onClick={() => void checkForUpdates(false)}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${
                      updateStatus === "checking" ? "animate-spin" : ""
                    }`}
                  />
                  {updateStatus === "checking"
                    ? "Checking…"
                    : "Check for Updates"}
                </button>
              </div>
            </div>

            {updateStatus === "up_to_date" && (
              <div className="mt-3 flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                You&apos;re up to date!
              </div>
            )}

            {updateStatus === "available" && (
              <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
                <div className="font-semibold">
                  Version v{availableVersion} is ready to install.
                </div>
                {releaseNotes && (
                  <p className="mt-1 whitespace-pre-wrap opacity-90">
                    {releaseNotes}
                  </p>
                )}
              </div>
            )}

            {updateStatus === "downloading" && (
              <div className="mt-3 space-y-1.5">
                <div className="flex justify-between text-xs text-zinc-600 dark:text-zinc-300">
                  <span>Downloading v{availableVersion}…</span>
                  <span className="font-mono">{updateProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className="h-full bg-indigo-600 transition-all"
                    style={{ width: `${updateProgress}%` }}
                  />
                </div>
              </div>
            )}

            {updateStatus === "error" && updateError && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{updateError}</span>
              </div>
            )}
          </SettingsSection>
        </div>
      </div>

      {/* Hugging Face Token Setup Help Modal */}
      {hfHelpOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setHfHelpOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <HelpCircle className="h-4 w-4 shrink-0 text-indigo-500" />
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  How to Set Up a Hugging Face Token
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHfHelpOpen(false)}
                className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-300">
              PyAnnote 3.1 speaker diarization uses gated models on Hugging
              Face. A free Hugging Face account is all you need — follow these 3
              quick steps once:
            </p>

            <ol className="mt-3 space-y-2.5 text-xs text-zinc-700 dark:text-zinc-300">
              <li className="flex gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  1
                </span>
                <div>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    Sign in or create a free Hugging Face account:
                  </span>
                  <div className="mt-1">
                    <button
                      type="button"
                      onClick={() =>
                        void openUrl("https://huggingface.co/join").catch(() =>
                          window.open("https://huggingface.co/join", "_blank"),
                        )
                      }
                      className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      huggingface.co/join
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </li>

              <li className="flex gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  2
                </span>
                <div>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    Accept the license terms on BOTH PyAnnote model pages:
                  </span>
                  <div className="mt-1 flex flex-col items-start gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        void openUrl(
                          "https://huggingface.co/pyannote/speaker-diarization-3.1",
                        ).catch(() =>
                          window.open(
                            "https://huggingface.co/pyannote/speaker-diarization-3.1",
                            "_blank",
                          ),
                        )
                      }
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      pyannote/speaker-diarization-3.1
                      <ExternalLink className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void openUrl(
                          "https://huggingface.co/pyannote/segmentation-3.0",
                        ).catch(() =>
                          window.open(
                            "https://huggingface.co/pyannote/segmentation-3.0",
                            "_blank",
                          ),
                        )
                      }
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      pyannote/segmentation-3.0
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </li>

              <li className="flex gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  3
                </span>
                <div>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">
                    Create a <span className="font-mono">Read</span> access
                    token
                  </span>{" "}
                  and paste it (<span className="font-mono">hf_…</span>) into
                  the token field:
                  <div className="mt-1">
                    <button
                      type="button"
                      onClick={() =>
                        void openUrl(
                          "https://huggingface.co/settings/tokens",
                        ).catch(() =>
                          window.open(
                            "https://huggingface.co/settings/tokens",
                            "_blank",
                          ),
                        )
                      }
                      className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open Hugging Face Access Tokens
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </li>
            </ol>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setHfHelpOpen(false)}
                className="rounded-xl bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
