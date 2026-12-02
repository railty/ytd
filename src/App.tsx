import { useEffect } from "react";
import { Header } from "./components/Header";
import { UpdateBanner } from "./components/UpdateBanner";
import { ActivityRail } from "./components/ActivityRail";
import { Sidebar } from "./components/Sidebar";
import { ChatView } from "./components/ChatView";
import { MediaSidebar } from "./components/MediaSidebar";
import { MediaPlayerView } from "./components/MediaPlayerView";
import { SettingsView } from "./components/SettingsView";
import { useAppStore } from "./store/useAppStore";
import { useUpdaterStore } from "./store/useUpdaterStore";

function App() {
  const initialize = useAppStore((s) => s.initialize);
  const view = useAppStore((s) => s.view);
  const setView = useAppStore((s) => s.setView);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const loadVersion = useUpdaterStore((s) => s.loadVersion);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);

  useEffect(() => {
    void initialize();
    void loadVersion();
    void checkForUpdates(true);
  }, [initialize, loadVersion, checkForUpdates]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key === "1") {
        e.preventDefault();
        setView("chat");
        setSidebarOpen(true);
      } else if (e.key === "2") {
        e.preventDefault();
        setView("media");
        setSidebarOpen(true);
      } else if (e.key === ",") {
        e.preventDefault();
        setView("settings");
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setView, setSidebarOpen, toggleSidebar]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Header />
      <UpdateBanner />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <ActivityRail />
        {view === "chat" ? (
          <>
            <Sidebar />
            <ChatView />
          </>
        ) : view === "media" ? (
          <>
            <MediaSidebar />
            <MediaPlayerView />
          </>
        ) : (
          <SettingsView />
        )}
      </div>
    </div>
  );
}

export default App;
