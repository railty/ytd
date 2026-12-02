import { create } from "zustand";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "installed"
  | "error";

interface UpdaterState {
  currentVersion: string;
  status: UpdateStatus;
  availableVersion: string | null;
  releaseNotes: string | null;
  progress: number;
  error: string | null;
  bannerDismissed: boolean;
  pendingUpdate: Update | null;

  loadVersion: () => Promise<void>;
  checkForUpdates: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  currentVersion: "",
  status: "idle",
  availableVersion: null,
  releaseNotes: null,
  progress: 0,
  error: null,
  bannerDismissed: false,
  pendingUpdate: null,

  loadVersion: async () => {
    try {
      const version = await getVersion();
      set({ currentVersion: version });
    } catch {
      // Ignore outside Tauri runtime
    }
  },

  checkForUpdates: async (silent = false) => {
    if (get().status === "checking" || get().status === "downloading") return;
    if (!silent) {
      set({ status: "checking", error: null });
    }

    try {
      const update = await check();
      if (update) {
        set({
          status: "available",
          availableVersion: update.version,
          releaseNotes: update.body ?? null,
          pendingUpdate: update,
          bannerDismissed: false,
          error: null,
        });
      } else {
        set({
          status: silent ? "idle" : "up_to_date",
          availableVersion: null,
          releaseNotes: null,
          pendingUpdate: null,
          error: null,
        });
      }
    } catch (err) {
      if (silent) {
        // Silently ignore on startup (e.g. offline or no GitHub release published yet)
        return;
      }
      set({
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  installUpdate: async () => {
    const update = get().pendingUpdate;
    if (!update || get().status === "downloading") return;

    set({ status: "downloading", progress: 0, error: null });

    let contentLength = 0;
    let downloaded = 0;

    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          contentLength = event.data.contentLength ?? 0;
          downloaded = 0;
          set({ progress: 0 });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (contentLength > 0) {
            const pct = Math.min(
              100,
              Math.round((downloaded / contentLength) * 100),
            );
            set({ progress: pct });
          }
        } else if (event.event === "Finished") {
          set({ progress: 100, status: "installed" });
        }
      });

      set({ status: "installed", progress: 100 });
      await relaunch();
    } catch (err) {
      set({
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  dismissBanner: () => set({ bannerDismissed: true }),
}));
