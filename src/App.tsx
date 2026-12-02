import { useEffect } from "react";
import { Header } from "./components/Header";
import { UpdateBanner } from "./components/UpdateBanner";
import { Sidebar } from "./components/Sidebar";
import { ChatView } from "./components/ChatView";
import { SettingsView } from "./components/SettingsView";
import { useAppStore } from "./store/useAppStore";
import { useUpdaterStore } from "./store/useUpdaterStore";

function App() {
  const initialize = useAppStore((s) => s.initialize);
  const view = useAppStore((s) => s.view);
  const loadVersion = useUpdaterStore((s) => s.loadVersion);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);

  useEffect(() => {
    void initialize();
    void loadVersion();
    void checkForUpdates(true);
  }, [initialize, loadVersion, checkForUpdates]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Header />
      <UpdateBanner />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {view === "chat" ? (
          <>
            <Sidebar />
            <ChatView />
          </>
        ) : (
          <SettingsView />
        )}
      </div>
    </div>
  );
}

export default App;
