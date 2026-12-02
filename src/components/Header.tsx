import { useEffect, useRef, useState } from "react";
import {
  Film,
  FolderOpen,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";
import { useUpdaterStore } from "../store/useUpdaterStore";

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const createNewChat = useAppStore((s) => s.createNewChat);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const settings = useAppStore((s) => s.settings);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const updateStatus = useUpdaterStore((s) => s.status);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const isDark = settings.theme === "dark";

  return (
    <header className="relative z-30 flex h-14 shrink-0 items-center justify-between border-b border-zinc-200 bg-white/85 px-3 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/85">
      {/* Left: Hamburger pulldown menu + Brand */}
      <div className="flex items-center gap-2.5">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Menu className="h-5 w-5" />
          </button>

          {menuOpen && (
            <div className="absolute left-0 mt-2 w-56 origin-top-left rounded-xl border border-zinc-200 bg-white p-1.5 shadow-xl ring-1 ring-black/5 dark:border-zinc-800 dark:bg-zinc-900">
              <button
                type="button"
                disabled={isStreaming}
                onClick={() => {
                  setMenuOpen(false);
                  void createNewChat();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Plus className="h-4 w-4 text-indigo-500" />
                New Chat
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  if (view === "settings") setView("chat");
                  toggleSidebar();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <PanelLeft className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                {sidebarOpen ? "Hide Sidebar" : "Show Sidebar"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setView("media");
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                  view === "media"
                    ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                }`}
              >
                <Film className="h-4 w-4" />
                Media Explorer
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void api.openWorkspace(settings.workspacePath);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <FolderOpen className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
                Open Workspace
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setView("settings");
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                  view === "settings"
                    ? "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                }`}
              >
                <Settings className="h-4 w-4" />
                Settings
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  setView("settings");
                  void checkForUpdates(false);
                }}
                className="flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <span className="flex items-center gap-2.5">
                  <RefreshCw
                    className={`h-4 w-4 text-zinc-500 dark:text-zinc-400 ${
                      updateStatus === "checking" ? "animate-spin" : ""
                    }`}
                  />
                  Check for Updates
                </span>
                {updateStatus === "available" && (
                  <span className="h-2 w-2 rounded-full bg-indigo-500" />
                )}
              </button>

              <div className="my-1.5 border-t border-zinc-200 dark:border-zinc-800" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void toggleTheme();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                {isDark ? (
                  <Sun className="h-4 w-4 text-amber-400" />
                ) : (
                  <Moon className="h-4 w-4 text-indigo-500" />
                )}
                {isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setView("chat")}
          className="flex items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-opacity hover:opacity-85"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            YTD AI
          </span>
        </button>
      </div>

      {/* Right: Model badge + quick theme toggle */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setView("settings")}
          title="Configure LLM settings"
          className="hidden items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-600 transition-colors hover:border-indigo-400 hover:text-indigo-600 sm:flex dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-indigo-500/60 dark:hover:text-indigo-300"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              settings.llmUrl && settings.modelName
                ? "bg-emerald-500"
                : "bg-amber-500"
            }`}
          />
          <span className="max-w-[200px] truncate">
            {settings.modelName || "No model set"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => void toggleTheme()}
          title={isDark ? "Switch to light mode" : "Switch to dark mode"}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>
    </header>
  );
}
