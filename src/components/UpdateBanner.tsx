import { Download, Loader2, RefreshCw, X } from "lucide-react";
import { useUpdaterStore } from "../store/useUpdaterStore";

export function UpdateBanner() {
  const status = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const progress = useUpdaterStore((s) => s.progress);
  const bannerDismissed = useUpdaterStore((s) => s.bannerDismissed);
  const installUpdate = useUpdaterStore((s) => s.installUpdate);
  const dismissBanner = useUpdaterStore((s) => s.dismissBanner);

  if (
    bannerDismissed ||
    (status !== "available" &&
      status !== "downloading" &&
      status !== "installed")
  ) {
    return null;
  }

  return (
    <div className="flex items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-50 px-4 py-2 text-xs text-indigo-900 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-200">
      <div className="flex min-w-0 items-center gap-2">
        {status === "downloading" ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
        ) : (
          <RefreshCw className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
        )}
        <span className="truncate font-medium">
          {status === "downloading"
            ? `Downloading YTD AI v${availableVersion}… ${progress}%`
            : status === "installed"
              ? `YTD AI v${availableVersion} installed. Restarting…`
              : `YTD AI v${availableVersion} is available!`}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {status === "available" && (
          <button
            type="button"
            onClick={() => void installUpdate()}
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white transition-colors hover:bg-indigo-500"
          >
            <Download className="h-3 w-3" />
            Update & Restart
          </button>
        )}
        {status !== "downloading" && (
          <button
            type="button"
            onClick={dismissBanner}
            aria-label="Dismiss update banner"
            className="rounded-md p-0.5 text-indigo-700/70 hover:bg-indigo-200/60 dark:text-indigo-300/70 dark:hover:bg-indigo-500/20"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
