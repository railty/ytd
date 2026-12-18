import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Film,
  HelpCircle,
  Languages,
  Loader2,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Undo2,
  User,
  Volume2,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { useAppStore } from "../store/useAppStore";
import {
  STARTER_PROMPT_GROUPS,
  type StarterPromptGroupId,
} from "../starterPrompts";
import type { ToolActivity } from "../types";
import { MarkdownRenderer } from "./MarkdownRenderer";

function formatDuration(totalSecs: number): string {
  const secs = Math.max(0, Math.round(totalSecs));
  if (secs < 60) return `${secs}s`;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function parseTimestampMs(iso?: string): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

function formatMessageTimestamp(iso: string): string {
  const ms = parseTimestampMs(iso);
  if (ms === null) return "";
  const date = new Date(ms);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  if (sameYear) {
    return date.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatFullTimestamp(iso: string): string {
  const ms = parseTimestampMs(iso);
  if (ms === null) return "";
  return new Date(ms).toLocaleString();
}

function computeElapsedSecs(startIso?: string, endIso?: string): number | null {
  const startMs = parseTimestampMs(startIso);
  const endMs = parseTimestampMs(endIso);
  if (startMs === null || endMs === null || endMs < startMs) return null;
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

function StreamingElapsedTimer({ startedAtIso }: { startedAtIso?: string }) {
  const nowMs = useNowTick(true);
  const startMs = parseTimestampMs(startedAtIso);
  if (startMs === null) return null;
  const elapsedSecs = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  return (
    <div className="flex items-center gap-1.5 pt-1 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
      <Clock className="h-3 w-3 shrink-0" />
      <span>Elapsed {formatDuration(elapsedSecs)}</span>
    </div>
  );
}

function useNowTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function computeProgressTiming(item: ToolActivity | undefined, nowMs: number) {
  if (!item) {
    return { pct: null as number | null, etaSecs: null as number | null, elapsedSecs: null as number | null };
  }
  const pct =
    typeof item.progressPercent === "number" && Number.isFinite(item.progressPercent)
      ? Math.max(0, Math.min(100, Math.round(item.progressPercent)))
      : null;
  const elapsedSecs =
    typeof item.startedAt === "number"
      ? Math.max(0, Math.floor((nowMs - item.startedAt) / 1000))
      : null;

  let etaSecs: number | null = null;
  if (typeof item.progressEtaSecs === "number" && Number.isFinite(item.progressEtaSecs)) {
    const sinceUpdate =
      typeof item.progressUpdatedAt === "number"
        ? Math.max(0, Math.floor((nowMs - item.progressUpdatedAt) / 1000))
        : 0;
    etaSecs = Math.max(0, Math.round(item.progressEtaSecs) - sinceUpdate);
  } else if (
    typeof item.progressPercent === "number" &&
    item.progressPercent >= 2 &&
    item.progressPercent < 100 &&
    elapsedSecs !== null &&
    elapsedSecs >= 3
  ) {
    etaSecs = Math.max(
      1,
      Math.round((elapsedSecs * (100 - item.progressPercent)) / item.progressPercent),
    );
  }

  return { pct, etaSecs, elapsedSecs };
}

function ToolActivityCard({ item }: { item: ToolActivity }) {
  const [expanded, setExpanded] = useState(false);
  const isRunning = item.status === "running";
  const nowMs = useNowTick(isRunning);
  const { pct, etaSecs, elapsedSecs } = computeProgressTiming(item, nowMs);

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white/80 text-xs dark:border-zinc-800 dark:bg-zinc-950/70">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-zinc-100/70 dark:hover:bg-zinc-800/60"
      >
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
        )}
        {item.name === "run_powershell" ? (
          <Terminal className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
        ) : (
          <Wrench className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
        )}
        <span className="font-mono font-medium text-zinc-800 dark:text-zinc-200">
          {item.name}
        </span>
        <span className="ml-auto flex items-center gap-1.5 tabular-nums">
          {isRunning && (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
              <span className="text-zinc-500 dark:text-zinc-400">
                {pct !== null
                  ? etaSecs !== null && etaSecs > 0 && pct < 100
                    ? `${pct}% · ~${formatDuration(etaSecs)} left`
                    : `${pct}%`
                  : elapsedSecs !== null && elapsedSecs >= 2
                    ? `Running… (${formatDuration(elapsedSecs)})`
                    : "Running…"}
              </span>
            </>
          )}
          {item.status === "waiting_approval" && (
            <>
              <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              <span className="text-amber-600 dark:text-amber-400">
                Awaiting approval
              </span>
            </>
          )}
          {item.status === "done" && (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          )}
          {item.status === "error" && (
            <XCircle className="h-3.5 w-3.5 text-red-500" />
          )}
        </span>
      </button>

      {isRunning && (pct !== null || item.progressLabel) && (
        <div className="border-t border-zinc-200/70 px-3 py-1.5 dark:border-zinc-800/70">
          {item.progressLabel && (
            <div className="mb-1 truncate text-[11px] text-zinc-600 dark:text-zinc-300">
              {item.progressLabel}
            </div>
          )}
          <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
            {pct !== null ? (
              <div
                className="h-full rounded-full bg-indigo-500 transition-[width] duration-200 ease-out"
                style={{ width: `${pct}%` }}
              />
            ) : (
              <div className="animate-indeterminate-progress h-full rounded-full bg-indigo-500/85" />
            )}
          </div>
        </div>
      )}

      {expanded && (
        <div className="space-y-2 border-t border-zinc-200 bg-zinc-50/80 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div>
            <div className="mb-1 text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
              Arguments
            </div>
            <pre className="max-h-36 overflow-auto rounded-lg bg-zinc-900 p-2 font-mono text-[11px] text-zinc-200">
              {item.arguments}
            </pre>
          </div>
          {item.output !== undefined && (
            <div>
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                Output
              </div>
              <pre
                className={`max-h-48 overflow-auto rounded-lg p-2 font-mono text-[11px] whitespace-pre-wrap ${
                  item.isError
                    ? "bg-red-950/60 text-red-200"
                    : "bg-zinc-900 text-zinc-200"
                }`}
              >
                {item.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function inferToolLabel(item?: ToolActivity): string {
  if (!item) return "Working…";
  if (item.progressLabel) return item.progressLabel;

  switch (item.name) {
    case "load_skill":
      return "Preparing tools…";
    case "list_directory":
      return "Scanning workspace…";
    case "read_file":
      return "Reading file…";
    case "write_file":
      return "Saving file…";
    case "delete_file":
      return "Removing file…";
    case "download_file":
      return "Downloading file…";
    case "generate_speech":
      return "Generating speech…";
    case "run_powershell": {
      let cmd = item.arguments;
      try {
        const parsed = JSON.parse(item.arguments) as { command?: string };
        if (typeof parsed.command === "string") {
          cmd = parsed.command;
        }
      } catch {
        // Use raw arguments fallback
      }
      const lower = cmd.toLowerCase();
      if (lower.includes("dub_srt.py")) return "Dubbing audio…";
      if (lower.includes("diarize_srt.py")) return "Transcribing & diarizing…";
      if (lower.includes("demucs")) return "Separating vocals & music…";
      if (lower.includes("clean_srt.py")) return "Preparing subtitles…";
      if (lower.includes("verify_and_build_srt.py")) return "Building translated subtitles…";
      if (lower.includes("test-path")) return "Checking tools…";
      if (lower.includes("ffprobe")) return "Inspecting media metadata…";
      if (lower.includes("ffmpeg")) return "Processing media…";
      if (lower.includes("yt-dlp")) {
        if (
          lower.includes("--skip-download") &&
          (lower.includes("--print") ||
            lower.includes(" -f ") ||
            lower.includes("--list-subs"))
        ) {
          return "Fetching video info…";
        }
        if (
          lower.includes("--write-subs") ||
          lower.includes("--write-auto-subs")
        ) {
          return "Downloading subtitles…";
        }
        if (lower.includes(" -x ") || lower.includes("--audio-format")) {
          return "Extracting audio…";
        }
        return "Downloading video…";
      }
      return "Running task…";
    }
    default:
      return "Working…";
  }
}

function BasicProgressBar({
  activities,
  hasPendingApproval,
}: {
  activities: ToolActivity[];
  hasPendingApproval: boolean;
}) {
  const active =
    [...activities]
      .reverse()
      .find(
        (t) => t.status === "running" || t.status === "waiting_approval",
      ) ?? activities[activities.length - 1];

  const isRunning = active?.status === "running" && !hasPendingApproval;
  const nowMs = useNowTick(isRunning);
  const { pct, etaSecs, elapsedSecs } = computeProgressTiming(active, nowMs);

  const label = hasPendingApproval
    ? "Awaiting command approval…"
    : inferToolLabel(active);

  const rightText =
    pct !== null
      ? etaSecs !== null && etaSecs > 0 && pct < 100
        ? `${pct}% · ~${formatDuration(etaSecs)} left`
        : `${pct}%`
      : isRunning && elapsedSecs !== null && elapsedSecs >= 2
        ? formatDuration(elapsedSecs)
        : null;

  return (
    <div className="rounded-xl border border-zinc-200/80 bg-white/80 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="flex min-w-0 items-center gap-2 font-medium text-zinc-700 dark:text-zinc-200">
          {hasPendingApproval ? (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-500" />
          )}
          <span className="truncate">{label}</span>
        </span>
        {rightText !== null && (
          <span className="shrink-0 font-mono text-[11px] font-semibold text-indigo-600 tabular-nums dark:text-indigo-400">
            {rightText}
          </span>
        )}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        {pct !== null ? (
          <div
            className="h-full rounded-full bg-indigo-500 transition-[width] duration-200 ease-out"
            style={{ width: `${pct}%` }}
          />
        ) : (
          <div className="animate-indeterminate-progress h-full rounded-full bg-indigo-500/85" />
        )}
      </div>
    </div>
  );
}

function CopyMessageButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title="Copy message"
      className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-emerald-500" />
          <span className="text-emerald-500">Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3.5 w-3.5" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function splitPipelineStages(command: string): string[] | null {
  const stages: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let start = 0;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === "|" && !inSingle && !inDouble) {
      const seg = command.slice(start, i).trim();
      if (!seg) return null;
      stages.push(seg);
      start = i + 1;
    }
  }

  if (inSingle || inDouble) return null;
  const last = command.slice(start).trim();
  if (!last) return null;
  stages.push(last);
  return stages;
}

function isStageInAllowlist(stage: string, allowlist: string[]): boolean {
  const lower = stage.trim().toLowerCase();
  return allowlist.some((entry) => {
    const prefix = entry.trim().toLowerCase();
    if (!prefix) return false;
    return (
      lower === prefix ||
      (lower.startsWith(prefix) && /^\s/.test(lower.slice(prefix.length)))
    );
  });
}

function extractAllowlistPrefixes(
  command: string,
  allowlist: string[],
  approvalMode: string,
): string[] {
  const trimmed = command.trim();
  if (!trimmed) return [];
  const disallowed = [";", "||", "&", ">", "<", "`", "$(", "\n", "\r", "%{"];
  if (disallowed.some((tok) => trimmed.includes(tok))) {
    return [];
  }
  const stages = splitPipelineStages(trimmed);
  if (!stages) return [];

  const missing: string[] = [];
  const all: string[] = [];
  for (const stage of stages) {
    const firstToken = stage.split(/\s+/)[0];
    if (!firstToken) continue;
    if (!all.some((p) => p.toLowerCase() === firstToken.toLowerCase())) {
      all.push(firstToken);
    }
    if (
      !isStageInAllowlist(stage, allowlist) &&
      !missing.some((p) => p.toLowerCase() === firstToken.toLowerCase())
    ) {
      missing.push(firstToken);
    }
  }

  if (missing.length > 0) return missing;
  // If every stage is already in allowlist (only prompted because mode is "ask"), offer switching to allowlist
  return approvalMode === "ask" ? all : [];
}

export function ChatView() {
  const input = useAppStore((s) => s.chatDraft);
  const setInput = useAppStore((s) => s.setChatDraft);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const messages = useAppStore((s) => s.messages);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const streamingText = useAppStore((s) => s.streamingText);
  const toolActivities = useAppStore((s) => s.toolActivities);
  const pendingApproval = useAppStore((s) => s.pendingApproval);
  const error = useAppStore((s) => s.error);
  const settings = useAppStore((s) => s.settings);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const undoToMessage = useAppStore((s) => s.undoToMessage);
  const respondToApproval = useAppStore((s) => s.respondToApproval);
  const stopGeneration = useAppStore((s) => s.stopGeneration);
  const clearError = useAppStore((s) => s.clearError);
  const setView = useAppStore((s) => s.setView);

  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const composerContainerRef = useRef<HTMLDivElement>(null);

  const [openPromptGroups, setOpenPromptGroups] = useState<
    Record<StarterPromptGroupId, boolean>
  >(() => {
    const initial = {} as Record<StarterPromptGroupId, boolean>;
    for (const g of STARTER_PROMPT_GROUPS) {
      initial[g.id] = g.defaultOpen;
    }
    return initial;
  });

  useEffect(() => {
    if (!cheatsheetOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (
        composerContainerRef.current &&
        !composerContainerRef.current.contains(e.target as Node)
      ) {
        setCheatsheetOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCheatsheetOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [cheatsheetOpen]);

  const handlePickCheatsheetPrompt = (promptText: string) => {
    setInput(promptText);
    setCheatsheetOpen(false);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el && !el.disabled) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const togglePromptGroup = (id: StarterPromptGroupId) => {
    setOpenPromptGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderGroupIcon = (id: StarterPromptGroupId) => {
    switch (id) {
      case "ytdlp":
        return <Download className="h-4 w-4" />;
      case "ffmpeg":
        return <Film className="h-4 w-4" />;
      case "voxcpm":
        return <Volume2 className="h-4 w-4" />;
      case "dubbing":
        return <Languages className="h-4 w-4" />;
    }
  };

  const focusInput = () => {
    const el = textareaRef.current;
    if (!el || el.disabled) return;
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
    }
  };

  useEffect(() => {
    if (!isStreaming) {
      requestAnimationFrame(focusInput);
    }
  }, [activeConversationId, isStreaming]);

  useEffect(() => {
    const handleWindowFocus = () => {
      focusInput();
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const el = textareaRef.current;
      if (!el || el.disabled || document.activeElement === el) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const isPaste = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v";
      const isPlainTyping =
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key.length === 1 || e.key === "Backspace");

      if (isPlainTyping || isPaste) {
        el.focus({ preventScroll: true });
      }
    };

    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, toolActivities, pendingApproval]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [input]);

  useEffect(() => {
    if (input.startsWith("Regarding `")) {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [input]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) return;
    setInput("");
    await sendMessage(trimmed);
  };

  const handleUndoToMessage = async (messageId: string, content: string) => {
    await undoToMessage(messageId, content);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const needsConfig = !settings.llmUrl.trim() || !settings.modelName.trim();

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-white dark:bg-zinc-950">
      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          {messages.length === 0 && !isStreaming ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/20">
                <Sparkles className="h-7 w-7" />
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                Welcome to YTD AI
              </h1>
              <p className="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
                Paste a video link or ask to download, convert, edit, or
                summarize media in your workspace.
              </p>

              {needsConfig && (
                <button
                  type="button"
                  onClick={() => setView("settings")}
                  className="mt-5 inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800 transition-colors hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20"
                >
                  <Settings className="h-4 w-4" />
                  Configure LLM URL, API Key & Model in Settings
                </button>
              )}

              <div className="mt-7 flex w-full max-w-2xl flex-col gap-2.5 text-left">
                {STARTER_PROMPT_GROUPS.map((group) => {
                  const isOpen = openPromptGroups[group.id];
                  return (
                    <div
                      key={group.id}
                      className="overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-900/50"
                    >
                      <button
                        type="button"
                        onClick={() => togglePromptGroup(group.id)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60"
                      >
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                          {renderGroupIcon(group.id)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {group.title}
                          </div>
                          <div className="truncate text-xs text-zinc-500 dark:text-zinc-400">
                            {group.subtitle}
                          </div>
                        </div>
                        <span className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                          {group.prompts.length}
                        </span>
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="grid grid-cols-1 gap-2 border-t border-zinc-200/80 p-3 sm:grid-cols-2 dark:border-zinc-800/80">
                          {group.prompts.map((item) => {
                            const isFill = "fill" in item;
                            return (
                              <button
                                key={item.label}
                                type="button"
                                onClick={() => {
                                  if ("fill" in item) {
                                    setInput(item.fill);
                                    requestAnimationFrame(() => {
                                      const el = textareaRef.current;
                                      if (el) {
                                        el.focus();
                                        el.setSelectionRange(
                                          el.value.length,
                                          el.value.length,
                                        );
                                      }
                                    });
                                  } else {
                                    void sendMessage(item.prompt);
                                  }
                                }}
                                className="flex flex-col items-start justify-between gap-1 rounded-xl border border-zinc-200 bg-white/90 p-3 text-left transition-all hover:border-indigo-400 hover:bg-white hover:shadow-xs dark:border-zinc-800 dark:bg-zinc-950/70 dark:hover:border-indigo-500/60 dark:hover:bg-zinc-900"
                              >
                                <div className="flex w-full items-start justify-between gap-2">
                                  <span className="text-xs font-medium leading-snug text-zinc-800 dark:text-zinc-200">
                                    {item.label}
                                  </span>
                                  {isFill && (
                                    <span className="shrink-0 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                                      Edit
                                    </span>
                                  )}
                                </div>
                                {item.hint && (
                                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                    {item.hint}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <>
              {messages.map((msg, idx) => {
                const isUser = msg.role === "user";
                const prevMsg = idx > 0 ? messages[idx - 1] : undefined;
                const formattedTime = formatMessageTimestamp(msg.createdAt);
                const fullTime = formatFullTimestamp(msg.createdAt);
                const durationSecs =
                  !isUser && prevMsg?.role === "user"
                    ? computeElapsedSecs(prevMsg.createdAt, msg.createdAt)
                    : null;
                return (
                  <div
                    key={msg.id}
                    className={`group/msg flex gap-3.5 ${isUser ? "justify-end" : "justify-start"}`}
                  >
                    {!isUser && (
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}

                    {isUser ? (
                      <div className="flex max-w-[85%] flex-col items-end">
                        <div className="rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-2.5 text-white shadow-xs">
                          <div className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">
                            {msg.content}
                          </div>
                        </div>
                        <div className="mt-1 flex items-center justify-end gap-2">
                          {!isStreaming && (
                            <div className="opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUndoToMessage(msg.id, msg.content)
                                }
                                title="Undo to this point"
                                className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                              >
                                <Undo2 className="h-3.5 w-3.5" />
                                <span>Undo to this point</span>
                              </button>
                            </div>
                          )}
                          {formattedTime && (
                            <time
                              dateTime={msg.createdAt}
                              title={fullTime}
                              className="text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500"
                            >
                              {formattedTime}
                            </time>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="group min-w-0 max-w-[85%] flex-1 rounded-2xl rounded-tl-sm border border-zinc-200/80 bg-zinc-50/80 px-4 py-3 text-zinc-900 dark:border-zinc-800/80 dark:bg-zinc-900/70 dark:text-zinc-100">
                        <MarkdownRenderer content={msg.content} />
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums dark:text-zinc-500">
                            {formattedTime && (
                              <time dateTime={msg.createdAt} title={fullTime}>
                                {formattedTime}
                              </time>
                            )}
                            {durationSecs !== null && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  title={`Task duration: ${formatDuration(durationSecs)}`}
                                >
                                  {formatDuration(durationSecs)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <CopyMessageButton text={msg.content} />
                          </div>
                        </div>
                      </div>
                    )}

                    {isUser && (
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                        <User className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                );
              })}

              {isStreaming && (
                <div className="flex justify-start gap-3.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
                    <Bot className="h-4 w-4 animate-pulse" />
                  </div>
                  <div className="min-w-0 max-w-[85%] flex-1 space-y-3 rounded-2xl rounded-tl-sm border border-indigo-200/80 bg-zinc-50/90 px-4 py-3 text-zinc-900 dark:border-indigo-500/30 dark:bg-zinc-900/80 dark:text-zinc-100">
                    {toolActivities.length > 0 &&
                      (settings.mode === "advance" ? (
                        <div className="space-y-1.5">
                          {toolActivities.map((item) => (
                            <ToolActivityCard key={item.id} item={item} />
                          ))}
                        </div>
                      ) : (
                        (toolActivities.some(
                          (t) =>
                            t.status === "running" ||
                            t.status === "waiting_approval",
                        ) ||
                          !streamingText) && (
                          <BasicProgressBar
                            activities={toolActivities}
                            hasPendingApproval={Boolean(pendingApproval)}
                          />
                        )
                      ))}

                    {pendingApproval && (() => {
                      const allowPrefixes = extractAllowlistPrefixes(
                        pendingApproval.command,
                        settings.powershellAllowlist,
                        settings.powershellApprovalMode,
                      );
                      const allowLabel =
                        allowPrefixes.length === 1
                          ? `Always Allow "${allowPrefixes[0]}"`
                          : allowPrefixes.length === 2
                            ? `Always Allow "${allowPrefixes[0]}", "${allowPrefixes[1]}"`
                            : `Always Allow (${allowPrefixes.length} commands)`;
                      return (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm dark:border-amber-500/40 dark:bg-amber-500/10">
                        <div className="flex items-center gap-2 font-medium text-amber-800 dark:text-amber-300">
                          <ShieldAlert className="h-4 w-4 shrink-0" />
                          <span>Approve PowerShell Command?</span>
                        </div>
                        <p className="mt-1 text-xs text-amber-700/90 dark:text-amber-300/80">
                          Working directory:{" "}
                          <span className="font-mono">
                            {pendingApproval.workspace}
                          </span>
                        </p>
                        <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-zinc-900 p-2.5 font-mono text-xs text-zinc-100 whitespace-pre-wrap">
                          {pendingApproval.command}
                        </pre>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void respondToApproval(true, false)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-500"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Allow Once
                          </button>
                          {allowPrefixes.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                void respondToApproval(
                                  true,
                                  false,
                                  allowPrefixes,
                                )
                              }
                              title={`Add ${allowPrefixes.map((p) => `"${p}"`).join(", ")} to the PowerShell safe allowlist`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-500"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {allowLabel}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void respondToApproval(true, true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Allow for This Session
                          </button>
                          <button
                            type="button"
                            onClick={() => void respondToApproval(false, false)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                          >
                            <X className="h-3.5 w-3.5" />
                            Deny
                          </button>
                        </div>
                      </div>
                      );
                    })()}

                    {streamingText ? (
                      <MarkdownRenderer content={streamingText} />
                    ) : !pendingApproval && toolActivities.length === 0 ? (
                      <div className="flex items-center gap-1.5 py-1 text-sm text-zinc-500 dark:text-zinc-400">
                        <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-500 [animation-delay:-0.3s]" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-500 [animation-delay:-0.15s]" />
                        <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-500" />
                        <span className="ml-1.5">Thinking…</span>
                      </div>
                    ) : null}

                    <StreamingElapsedTimer
                      startedAtIso={
                        messages[messages.length - 1]?.role === "user"
                          ? messages[messages.length - 1].createdAt
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">Request failed</p>
                <p className="mt-0.5 break-words opacity-90">{error}</p>
              </div>
              <button
                type="button"
                onClick={clearError}
                className="rounded-md p-1 transition-colors hover:bg-red-200/50 dark:hover:bg-red-500/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom composer */}
      <div className="border-t border-zinc-200 bg-white/90 px-4 py-3 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/90">
        <div ref={composerContainerRef} className="relative mx-auto max-w-3xl">
          {cheatsheetOpen && (
            <div
              role="dialog"
              aria-label="Prompt shortcuts cheatsheet"
              className="absolute right-0 bottom-full left-0 z-30 mb-2.5 flex max-h-[65vh] flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-700/80 dark:bg-zinc-900"
            >
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 px-4 py-2.5 dark:border-zinc-800">
                <div className="flex min-w-0 items-center gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-indigo-500" />
                  <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Prompt Shortcuts
                  </span>
                  <span className="hidden truncate text-xs text-zinc-500 sm:inline dark:text-zinc-400">
                    — click any shortcut to fill the input box
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCheatsheetOpen(false)}
                  title="Close shortcuts"
                  className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-3.5 overflow-y-auto p-3.5">
                {STARTER_PROMPT_GROUPS.map((group) => (
                  <div key={group.id} className="space-y-1.5">
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-indigo-600 dark:text-indigo-400">
                        {renderGroupIcon(group.id)}
                      </span>
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        {group.title}
                      </span>
                      <span className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                        {group.subtitle}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {group.prompts.map((item) => {
                        const promptText =
                          "fill" in item ? item.fill : item.prompt;
                        return (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() =>
                              handlePickCheatsheetPrompt(promptText)
                            }
                            title={promptText}
                            className="flex flex-col items-start gap-0.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 px-3 py-2 text-left transition-all hover:border-indigo-400 hover:bg-white hover:shadow-xs dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-indigo-500/60 dark:hover:bg-zinc-800/80"
                          >
                            <span className="text-xs font-medium leading-snug text-zinc-800 dark:text-zinc-200">
                              {item.label}
                            </span>
                            {item.hint && (
                              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                {item.hint}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex items-end gap-2 rounded-2xl border border-zinc-300 bg-zinc-50 px-3 py-2 shadow-xs transition-colors focus-within:border-indigo-500 focus-within:bg-white dark:border-zinc-700 dark:bg-zinc-900 dark:focus-within:border-indigo-500 dark:focus-within:bg-zinc-900"
          >
            <textarea
              ref={textareaRef}
              autoFocus
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isStreaming}
              placeholder="Ask a question… (Enter to send, Shift+Enter for new line)"
              className="max-h-44 flex-1 resize-none bg-transparent py-1.5 text-sm text-zinc-900 placeholder-zinc-400 focus:outline-none disabled:opacity-60 dark:text-zinc-100 dark:placeholder-zinc-500"
            />

            <button
              type="button"
              onClick={() => setCheatsheetOpen((open) => !open)}
              aria-expanded={cheatsheetOpen}
              aria-haspopup="dialog"
              title="Prompt shortcuts cheatsheet"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                cheatsheetOpen
                  ? "bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300"
                  : "text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              }`}
            >
              <HelpCircle className="h-4 w-4" />
            </button>

            {isStreaming ? (
              <button
                type="button"
                onClick={() => void stopGeneration()}
                title="Stop generating"
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-red-500"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                title="Send message"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
