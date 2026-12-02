import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  AlertCircle,
  ExternalLink,
  File,
  Film,
  FolderOpen,
  Image as ImageIcon,
  MessageSquare,
  Music,
  Sparkles,
} from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";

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

function formatModifiedDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MediaPlayerView() {
  const selectedFile = useAppStore((s) => s.selectedMediaFile);
  const workspacePath = useAppStore((s) => s.settings.workspacePath);
  const setView = useAppStore((s) => s.setView);
  const askAiAboutFile = useAppStore((s) => s.askAiAboutFile);

  const [playbackError, setPlaybackError] = useState<string | null>(null);

  useEffect(() => {
    setPlaybackError(null);
  }, [selectedFile?.absolutePath]);

  if (!selectedFile) {
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center bg-white px-6 text-center dark:bg-zinc-950">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500/15 to-violet-500/15 text-indigo-600 ring-1 ring-indigo-500/20 dark:text-indigo-400">
          <Film className="h-8 w-8" />
        </div>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
          Media Explorer &amp; Player
        </h2>
        <p className="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400">
          Select a video, audio, or image file from the workspace explorer on
          the left to preview and play it right here.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => void api.openWorkspace(workspacePath)}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <FolderOpen className="h-4 w-4" />
            Open Workspace Folder
          </button>
          <button
            type="button"
            onClick={() => setView("chat")}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-500"
          >
            <MessageSquare className="h-4 w-4" />
            Go to Chat
          </button>
        </div>
      </div>
    );
  }

  const assetUrl = convertFileSrc(selectedFile.absolutePath);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-zinc-950">
      {/* Top file metadata & action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50/70 px-5 py-3 dark:border-zinc-800/80 dark:bg-zinc-900/50">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/12 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
            {selectedFile.mediaKind === "video" ? (
              <Film className="h-4 w-4" />
            ) : selectedFile.mediaKind === "audio" ? (
              <Music className="h-4 w-4" />
            ) : selectedFile.mediaKind === "image" ? (
              <ImageIcon className="h-4 w-4" />
            ) : (
              <File className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <h2
              title={selectedFile.name}
              className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100"
            >
              {selectedFile.name}
            </h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="truncate font-mono">
                {selectedFile.relativePath}
              </span>
              <span>·</span>
              <span>{formatFileSize(selectedFile.size)}</span>
              {selectedFile.modifiedAt && (
                <>
                  <span>·</span>
                  <span>{formatModifiedDate(selectedFile.modifiedAt)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => askAiAboutFile(selectedFile)}
            title="Switch to Chat with this file path pre-filled"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-500"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask AI
          </button>

          <button
            type="button"
            onClick={() =>
              void api.openWorkspaceEntry(selectedFile.relativePath)
            }
            title="Open with default system app"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open
          </button>

          <button
            type="button"
            onClick={() =>
              void api.revealWorkspaceEntry(selectedFile.relativePath)
            }
            title="Show in Explorer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Reveal
          </button>
        </div>
      </div>

      {/* Main media stage */}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-6">
        {selectedFile.mediaKind === "video" ? (
          <div className="flex h-full w-full max-w-5xl flex-col items-center justify-center gap-4">
            <div className="relative flex max-h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-zinc-200 bg-black shadow-lg dark:border-zinc-800">
              <video
                key={selectedFile.absolutePath}
                src={assetUrl}
                controls
                playsInline
                preload="metadata"
                onError={() =>
                  setPlaybackError(
                    "This video format or codec could not be decoded in the built-in player. You can open it in your system media player or ask AI to convert it to MP4 (H.264/AAC).",
                  )
                }
                className="max-h-[calc(100vh-14rem)] w-full object-contain"
              />
            </div>

            {playbackError && (
              <div className="flex w-full max-w-2xl items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">Playback issue</p>
                  <p className="mt-0.5 opacity-90">{playbackError}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void api.openWorkspaceEntry(selectedFile.relativePath)
                  }
                  className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 font-medium text-white transition-colors hover:bg-amber-500"
                >
                  Open Externally
                </button>
              </div>
            )}
          </div>
        ) : selectedFile.mediaKind === "audio" ? (
          <div className="flex w-full max-w-lg flex-col items-center rounded-2xl border border-zinc-200 bg-zinc-50/80 p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/70">
            <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Music className="h-8 w-8" />
            </div>
            <div className="mb-5 max-w-full truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {selectedFile.name}
            </div>
            <audio
              key={selectedFile.absolutePath}
              src={assetUrl}
              controls
              preload="metadata"
              className="w-full"
            />
          </div>
        ) : selectedFile.mediaKind === "image" ? (
          <div className="flex max-h-full max-w-5xl items-center justify-center overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 p-2 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <img
              key={selectedFile.absolutePath}
              src={assetUrl}
              alt={selectedFile.name}
              className="max-h-[calc(100vh-14rem)] max-w-full rounded-xl object-contain"
            />
          </div>
        ) : (
          <div className="flex max-w-md flex-col items-center rounded-2xl border border-zinc-200 bg-zinc-50/80 p-8 text-center dark:border-zinc-800 dark:bg-zinc-900/70">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-200/80 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              <File className="h-7 w-7" />
            </div>
            <div className="max-w-full truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {selectedFile.name}
            </div>
            <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              Preview is available for video, audio, and image files. You can
              open this file externally or ask the AI assistant to inspect or
              process it.
            </p>
            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => askAiAboutFile(selectedFile)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-500"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask AI
              </button>
              <button
                type="button"
                onClick={() =>
                  void api.openWorkspaceEntry(selectedFile.relativePath)
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Externally
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
