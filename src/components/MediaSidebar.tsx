import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  File,
  Film,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
} from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";
import type { WorkspaceEntry } from "../types";
import { ResizableSidebar } from "./ResizableSidebar";

type FilterMode = "all" | "media";
type ScopeMode = "chat" | "workspace";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function EntryIcon({
  entry,
  expanded,
}: {
  entry: WorkspaceEntry;
  expanded?: boolean;
}) {
  if (entry.isDir) {
    return expanded ? (
      <FolderOpen className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
    ) : (
      <Folder className="h-4 w-4 shrink-0 text-amber-500/85 dark:text-amber-400/85" />
    );
  }
  switch (entry.mediaKind) {
    case "video":
      return (
        <Film className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
      );
    case "audio":
      return (
        <Music className="h-4 w-4 shrink-0 text-emerald-500 dark:text-emerald-400" />
      );
    case "image":
      return (
        <ImageIcon className="h-4 w-4 shrink-0 text-sky-500 dark:text-sky-400" />
      );
    default:
      return (
        <File className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
      );
  }
}

export function MediaSidebar() {
  const workspacePath = useAppStore((s) => s.settings.workspacePath);
  const conversations = useAppStore((s) => s.conversations);
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const selectedMediaFile = useAppStore((s) => s.selectedMediaFile);
  const setSelectedMediaFile = useAppStore((s) => s.setSelectedMediaFile);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );
  const convTitleByFolder = useMemo(() => {
    const map = new Map<string, string>();
    for (const conv of conversations) {
      if (conv.folderName) {
        map.set(conv.folderName, conv.title);
      }
    }
    return map;
  }, [conversations]);

  const [workspaceRoot, setWorkspaceRoot] = useState<string>("");
  const [childrenByPath, setChildrenByPath] = useState<
    Record<string, WorkspaceEntry[]>
  >({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [scopeMode, setScopeMode] = useState<ScopeMode>("chat");

  const effectiveScope: ScopeMode =
    scopeMode === "chat" && activeConv ? "chat" : "workspace";
  const rootRelPath =
    effectiveScope === "chat" && activeConv
      ? `chats/${activeConv.folderName}`
      : "";

  const loadDirectory = useCallback(async (relPath: string) => {
    setLoadingPaths((prev) => ({ ...prev, [relPath]: true }));
    setError(null);
    try {
      const listing = await api.listWorkspaceEntries(relPath);
      setWorkspaceRoot(listing.workspaceRoot);
      setChildrenByPath((prev) => ({
        ...prev,
        [relPath]: listing.entries,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPaths((prev) => {
        const next = { ...prev };
        delete next[relPath];
        return next;
      });
    }
  }, []);

  const refreshAll = useCallback(async () => {
    const openPaths = [
      rootRelPath,
      ...Object.keys(expandedDirs).filter((p) => expandedDirs[p]),
    ];
    await Promise.all(openPaths.map((p) => loadDirectory(p)));
  }, [expandedDirs, loadDirectory, rootRelPath]);

  useEffect(() => {
    setExpandedDirs({});
    setChildrenByPath({});
    void loadDirectory(rootRelPath);
  }, [workspacePath, rootRelPath, loadDirectory]);

  const wasStreamingRef = useRef(isStreaming);
  useEffect(() => {
    if (wasStreamingRef.current && !isStreaming) {
      void refreshAll();
    }
    wasStreamingRef.current = isStreaming;
  }, [isStreaming, refreshAll]);

  const toggleDirectory = async (entry: WorkspaceEntry) => {
    const rel = entry.relativePath;
    const isCurrentlyOpen = Boolean(expandedDirs[rel]);
    if (isCurrentlyOpen) {
      setExpandedDirs((prev) => ({ ...prev, [rel]: false }));
      return;
    }
    setExpandedDirs((prev) => ({ ...prev, [rel]: true }));
    await loadDirectory(rel);
  };

  const renderTree = (parentRelPath: string, depth: number) => {
    const rawEntries = childrenByPath[parentRelPath] ?? [];
    const entries =
      filterMode === "media"
        ? rawEntries.filter(
            (e) =>
              e.isDir ||
              e.mediaKind === "video" ||
              e.mediaKind === "audio" ||
              e.mediaKind === "image",
          )
        : rawEntries;

    if (entries.length === 0) {
      if (depth === 0) {
        return (
          <div className="px-3 py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
            {effectiveScope === "chat"
              ? filterMode === "media"
                ? "No media files in this chat yet."
                : "No files in this chat yet."
              : filterMode === "media"
                ? "No media files found in this workspace."
                : "Workspace folder is empty."}
          </div>
        );
      }
      return (
        <div
          style={{ paddingLeft: `${depth * 14 + 28}px` }}
          className="py-1 text-[11px] italic text-zinc-400 dark:text-zinc-500"
        >
          Empty folder
        </div>
      );
    }

    return (
      <ul className="space-y-0.5">
        {entries.map((entry) => {
          const isExpanded = Boolean(expandedDirs[entry.relativePath]);
          const isLoadingDir = Boolean(loadingPaths[entry.relativePath]);
          const isSelected =
            !entry.isDir &&
            selectedMediaFile?.absolutePath === entry.absolutePath;
          const chatTitle =
            entry.isDir && parentRelPath === "chats"
              ? convTitleByFolder.get(entry.name)
              : undefined;
          const displayName = chatTitle || entry.name;
          const tooltipText = chatTitle
            ? `${chatTitle} (${entry.relativePath})`
            : entry.relativePath;

          return (
            <li key={entry.relativePath}>
              <button
                type="button"
                onClick={() => {
                  if (entry.isDir) {
                    void toggleDirectory(entry);
                  } else {
                    setSelectedMediaFile(entry);
                  }
                }}
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                title={tooltipText}
                className={`group flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2 text-left text-sm transition-colors ${
                  isSelected
                    ? "bg-white text-zinc-900 shadow-xs ring-1 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700/80"
                    : "text-zinc-700 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-100"
                }`}
              >
                {entry.isDir ? (
                  isLoadingDir ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-zinc-400" />
                  ) : isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  )
                ) : (
                  <span className="w-3.5 shrink-0" />
                )}

                <EntryIcon entry={entry} expanded={isExpanded} />

                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {displayName}
                </span>

                {!entry.isDir && (
                  <span className="shrink-0 text-[10px] text-zinc-400 dark:text-zinc-500">
                    {formatFileSize(entry.size)}
                  </span>
                )}
              </button>

              {entry.isDir && isExpanded && !isLoadingDir && (
                <div>{renderTree(entry.relativePath, depth + 1)}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  };

  const isRootLoading = Boolean(loadingPaths[rootRelPath]);
  const headerSubpath =
    effectiveScope === "chat" && activeConv
      ? activeConv.title
      : workspaceRoot;

  return (
    <ResizableSidebar>
      {/* Top explorer header */}
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase dark:text-zinc-500">
            {effectiveScope === "chat" ? "Chat Files" : "Workspace Explorer"}
          </div>
          {headerSubpath && (
            <div
              title={
                effectiveScope === "chat" && activeConv
                  ? `${workspaceRoot}\\chats\\${activeConv.folderName}`
                  : workspaceRoot
              }
              className="mt-0.5 truncate font-mono text-[11px] text-zinc-500 dark:text-zinc-400"
            >
              {headerSubpath}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void refreshAll()}
            title="Refresh files"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRootLoading ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={() => {
              if (effectiveScope === "chat" && activeConv) {
                void api.openConversationFolder(activeConv.id);
              } else {
                void api.openWorkspace(workspacePath);
              }
            }}
            title={
              effectiveScope === "chat" && activeConv
                ? "Open this chat's folder in Explorer"
                : "Open workspace in Explorer"
            }
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Scope pills (This Chat / All Workspace) */}
      {activeConv && (
        <div className="px-3 pb-1.5">
          <div className="grid grid-cols-2 rounded-lg bg-zinc-200/70 p-0.5 text-xs dark:bg-zinc-800/80">
            <button
              type="button"
              onClick={() => setScopeMode("chat")}
              className={`rounded-md py-1 font-medium transition-colors ${
                effectiveScope === "chat"
                  ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              This Chat
            </button>
            <button
              type="button"
              onClick={() => setScopeMode("workspace")}
              className={`rounded-md py-1 font-medium transition-colors ${
                effectiveScope === "workspace"
                  ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              All Workspace
            </button>
          </div>
        </div>
      )}

      {/* Filter pills */}
      <div className="px-3 pb-2">
        <div className="grid grid-cols-2 rounded-lg bg-zinc-200/70 p-0.5 text-xs dark:bg-zinc-800/80">
          <button
            type="button"
            onClick={() => setFilterMode("all")}
            className={`rounded-md py-1 font-medium transition-colors ${
              filterMode === "all"
                ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-zinc-100"
                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            }`}
          >
            All Files
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("media")}
            className={`rounded-md py-1 font-medium transition-colors ${
              filterMode === "media"
                ? "bg-white text-zinc-900 shadow-xs dark:bg-zinc-700 dark:text-zinc-100"
                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            }`}
          >
            Media Only
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-3 mb-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          {error}
        </div>
      )}

      {/* File tree */}
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {isRootLoading && !childrenByPath[rootRelPath] ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading files…
          </div>
        ) : (
          renderTree(rootRelPath, 0)
        )}
      </div>
    </ResizableSidebar>
  );
}
