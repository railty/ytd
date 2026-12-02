import {
  Film,
  FolderOpen,
  MessageSquare,
  Settings,
} from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";

export function ActivityRail() {
  const view = useAppStore((s) => s.view);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const settings = useAppStore((s) => s.settings);
  const setView = useAppStore((s) => s.setView);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);

  const handlePrimaryNav = (target: "chat" | "media") => {
    if (view === target) {
      toggleSidebar();
    } else {
      setView(target);
      setSidebarOpen(true);
    }
  };

  const navButtonClass = (active: boolean) =>
    `group relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
      active
        ? "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-500/18 dark:text-indigo-400"
        : "text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
    }`;

  return (
    <nav
      aria-label="Primary navigation"
      className="flex w-13 shrink-0 flex-col items-center justify-between border-r border-zinc-200 bg-zinc-100/80 py-2.5 dark:border-zinc-800/80 dark:bg-zinc-950"
    >
      {/* Top primary modes */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => handlePrimaryNav("chat")}
          title={
            view === "chat"
              ? sidebarOpen
                ? "Chat — click to hide sidebar (Ctrl+1)"
                : "Chat — click to show sidebar (Ctrl+1)"
              : "Chat (Ctrl+1)"
          }
          aria-label="Chat"
          aria-pressed={view === "chat"}
          className={navButtonClass(view === "chat")}
        >
          {view === "chat" && (
            <span className="absolute -left-1.5 h-5 w-1 rounded-r-full bg-indigo-500" />
          )}
          <MessageSquare className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => handlePrimaryNav("media")}
          title={
            view === "media"
              ? sidebarOpen
                ? "Media Explorer — click to hide sidebar (Ctrl+2)"
                : "Media Explorer — click to show sidebar (Ctrl+2)"
              : "Media Explorer (Ctrl+2)"
          }
          aria-label="Media Explorer"
          aria-pressed={view === "media"}
          className={navButtonClass(view === "media")}
        >
          {view === "media" && (
            <span className="absolute -left-1.5 h-5 w-1 rounded-r-full bg-indigo-500" />
          )}
          <Film className="h-5 w-5" />
        </button>
      </div>

      {/* Bottom utilities */}
      <div className="flex flex-col items-center gap-1.5">
        <button
          type="button"
          onClick={() => void api.openWorkspace(settings.workspacePath)}
          title="Open Workspace Folder in Explorer"
          aria-label="Open Workspace Folder"
          className={navButtonClass(false)}
        >
          <FolderOpen className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => setView("settings")}
          title="Settings (Ctrl+,)"
          aria-label="Settings"
          aria-pressed={view === "settings"}
          className={navButtonClass(view === "settings")}
        >
          {view === "settings" && (
            <span className="absolute -left-1.5 h-5 w-1 rounded-r-full bg-indigo-500" />
          )}
          <Settings className="h-5 w-5" />
        </button>
      </div>
    </nav>
  );
}
