import { create } from "zustand";
import { api } from "../api";
import type {
  AppSettings,
  ChatMessage,
  Conversation,
  PendingApproval,
  ThemeMode,
  ToolActivity,
  WorkspaceEntry,
} from "../types";

export type ActiveView = "chat" | "media" | "settings";

export const DEFAULT_SIDEBAR_WIDTH = 256;
export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 520;
const MIN_MAIN_PANE_WIDTH = 320;
const SIDEBAR_WIDTH_STORAGE_KEY = "ytd-sidebar-width";

export function clampSidebarWidth(width: number): number {
  const viewportMax =
    typeof window !== "undefined"
      ? Math.max(MIN_SIDEBAR_WIDTH, window.innerWidth - MIN_MAIN_PANE_WIDTH)
      : MAX_SIDEBAR_WIDTH;
  const maxWidth = Math.min(MAX_SIDEBAR_WIDTH, viewportMax);
  return Math.round(Math.min(maxWidth, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

function loadInitialSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return clampSidebarWidth(parsed);
      }
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function persistSidebarWidth(width: number) {
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Ignore storage errors
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  llmUrl: "https://api.openai.com/v1",
  apiKey: "",
  modelName: "gpt-4o-mini",
  systemPrompt: "",
  theme: "dark",
  mode: "basic",
  workspacePath: "",
  powershellApprovalMode: "allowlist",
  powershellAllowlist: [
    "Get-ChildItem",
    "dir",
    "ls",
    "Get-Content",
    "Get-Location",
    "pwd",
    "Select-String",
    "Select-Object",
    "Format-Table",
    "Format-List",
    "Sort-Object",
    "Measure-Object",
    "Test-Path",
    "git status",
    "git log",
    "git diff",
    "git branch",
  ],
  powershellTimeoutSecs: 300,
  maxToolRounds: 20,
  dependencies: [],
  hfToken: "",
};

function applyThemeClass(theme: ThemeMode) {
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
}

interface AppState {
  initialized: boolean;
  view: ActiveView;
  sidebarOpen: boolean;
  sidebarWidth: number;
  selectedMediaFile: WorkspaceEntry | null;
  chatDraft: string;
  settings: AppSettings;
  conversations: Conversation[];
  activeConversationId: string | null;
  messages: ChatMessage[];
  isStreaming: boolean;
  streamingText: string;
  toolActivities: ToolActivity[];
  pendingApproval: PendingApproval | null;
  sessionPowershellApproved: boolean;
  error: string | null;

  initialize: () => Promise<void>;
  setView: (view: ActiveView) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  resetSidebarWidth: () => void;
  setSelectedMediaFile: (file: WorkspaceEntry | null) => void;
  openFileFromChat: (
    fileRef: string,
    options?: { openExternal?: boolean },
  ) => Promise<boolean>;
  setChatDraft: (draft: string) => void;
  askAiAboutFile: (file: WorkspaceEntry) => void;
  saveSettings: (next: AppSettings) => Promise<void>;
  toggleTheme: () => Promise<void>;
  selectConversation: (id: string) => Promise<void>;
  createNewChat: () => Promise<void>;
  deleteConversation: (id: string, deleteFiles?: boolean) => Promise<void>;
  undoToMessage: (messageId: string, restoreText: string) => Promise<void>;
  sendMessage: (prompt: string) => Promise<void>;
  respondToApproval: (
    approved: boolean,
    allowSession?: boolean,
    alwaysAllowPrefixes?: string[],
  ) => Promise<void>;
  revokeSessionPowershellApproval: () => Promise<void>;
  stopGeneration: () => Promise<void>;
  clearError: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  view: "chat",
  sidebarOpen: true,
  sidebarWidth: loadInitialSidebarWidth(),
  selectedMediaFile: null,
  chatDraft: "",
  settings: DEFAULT_SETTINGS,
  conversations: [],
  activeConversationId: null,
  messages: [],
  isStreaming: false,
  streamingText: "",
  toolActivities: [],
  pendingApproval: null,
  sessionPowershellApproved: false,
  error: null,

  initialize: async () => {
    try {
      const [loadedSettings, conversations] = await Promise.all([
        api.getSettings(),
        api.listConversations(),
      ]);

      const normalizedTheme: ThemeMode =
        loadedSettings.theme === "light" ? "light" : "dark";
      const settings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...loadedSettings,
        theme: normalizedTheme,
      };
      applyThemeClass(settings.theme);

      let activeConversationId: string | null = null;
      let messages: ChatMessage[] = [];

      if (conversations.length > 0) {
        activeConversationId = conversations[0].id;
        messages = await api.getMessages(activeConversationId);
      }

      set({
        initialized: true,
        settings,
        conversations,
        activeConversationId,
        messages,
        error: null,
      });
    } catch (err) {
      applyThemeClass("dark");
      set({
        initialized: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  setView: (view) => set({ view, error: null }),

  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),

  setSidebarWidth: (width) => {
    const clamped = clampSidebarWidth(width);
    persistSidebarWidth(clamped);
    set({ sidebarWidth: clamped });
  },

  resetSidebarWidth: () => {
    const clamped = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    persistSidebarWidth(clamped);
    set({ sidebarWidth: clamped });
  },

  setSelectedMediaFile: (file) => set({ selectedMediaFile: file }),

  openFileFromChat: async (fileRef, options) => {
    const conversationId = get().activeConversationId;
    try {
      const entry = await api.resolveWorkspaceEntry(fileRef, conversationId);
      if (!entry) return false;
      const isPlayableMedia =
        entry.mediaKind === "video" ||
        entry.mediaKind === "audio" ||
        entry.mediaKind === "image";
      if (isPlayableMedia && !options?.openExternal) {
        set({
          selectedMediaFile: entry,
          view: "media",
          error: null,
        });
      } else {
        await api.openWorkspaceEntry(entry.relativePath);
      }
      return true;
    } catch {
      return false;
    }
  },

  setChatDraft: (draft) => set({ chatDraft: draft }),

  askAiAboutFile: (file) => {
    const state = get();
    const activeConv = state.conversations.find(
      (c) => c.id === state.activeConversationId,
    );
    const activePrefix = activeConv ? `chats/${activeConv.folderName}/` : null;
    const refPath =
      activePrefix && file.relativePath.startsWith(activePrefix)
        ? file.relativePath.slice(activePrefix.length)
        : `workspace:/${file.relativePath}`;
    set({
      view: "chat",
      chatDraft: `Regarding \`${refPath}\`: `,
      error: null,
    });
  },

  saveSettings: async (next) => {
    const normalized: AppSettings = {
      ...next,
      theme: next.theme === "light" ? "light" : "dark",
    };
    await api.saveSettings(normalized);
    applyThemeClass(normalized.theme);
    set({ settings: normalized });
  },

  toggleTheme: async () => {
    const current = get().settings;
    const nextTheme: ThemeMode = current.theme === "dark" ? "light" : "dark";
    const nextSettings: AppSettings = { ...current, theme: nextTheme };
    applyThemeClass(nextTheme);
    set({ settings: nextSettings });
    try {
      await api.saveSettings(nextSettings);
    } catch {
      // Theme still updates visually even if disk write fails
    }
  },

  selectConversation: async (id) => {
    if (get().isStreaming) return;
    try {
      const messages = await api.getMessages(id);
      set({
        activeConversationId: id,
        messages,
        view: "chat",
        error: null,
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  createNewChat: async () => {
    if (get().isStreaming) return;
    try {
      const conv = await api.createConversation();
      set((s) => ({
        conversations: [conv, ...s.conversations],
        activeConversationId: conv.id,
        messages: [],
        view: "chat",
        error: null,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  deleteConversation: async (id, deleteFiles = false) => {
    if (get().isStreaming && get().activeConversationId === id) {
      await api.stopGeneration().catch(() => {});
    }
    try {
      await api.deleteConversation(id, deleteFiles);
      const remaining = get().conversations.filter((c) => c.id !== id);
      const wasActive = get().activeConversationId === id;

      if (wasActive) {
        if (remaining.length > 0) {
          const nextId = remaining[0].id;
          const nextMessages = await api.getMessages(nextId);
          set({
            conversations: remaining,
            activeConversationId: nextId,
            messages: nextMessages,
            isStreaming: false,
            streamingText: "",
          });
        } else {
          set({
            conversations: [],
            activeConversationId: null,
            messages: [],
            isStreaming: false,
            streamingText: "",
          });
        }
      } else {
        set({ conversations: remaining });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  undoToMessage: async (messageId, restoreText) => {
    const conversationId = get().activeConversationId;
    if (!conversationId || get().isStreaming) return;
    try {
      const [remainingMessages, refreshedConversations] = await Promise.all([
        api.undoToMessage(conversationId, messageId),
        api.listConversations(),
      ]);
      set({
        messages: remainingMessages,
        conversations: refreshedConversations,
        chatDraft: restoreText,
        error: null,
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  sendMessage: async (rawPrompt) => {
    const prompt = rawPrompt.trim();
    if (!prompt || get().isStreaming) return;

    set({ error: null });

    let conversationId = get().activeConversationId;
    try {
      if (!conversationId) {
        const conv = await api.createConversation();
        conversationId = conv.id;
        set((s) => ({
          conversations: [conv, ...s.conversations],
          activeConversationId: conv.id,
          messages: [],
        }));
      }

      const optimisticUserMsg: ChatMessage = {
        id: `temp-user-${Date.now()}`,
        conversationId,
        role: "user",
        content: prompt,
        createdAt: new Date().toISOString(),
      };

      set((s) => ({
        messages: [...s.messages, optimisticUserMsg],
        isStreaming: true,
        streamingText: "",
        toolActivities: [],
        pendingApproval: null,
        error: null,
      }));

      await api.sendMessage(conversationId, prompt, (chunk) => {
        if (chunk.event === "delta") {
          set((s) => ({ streamingText: s.streamingText + chunk.data.text }));
        } else if (chunk.event === "toolCall") {
          set((s) => ({
            toolActivities: [
              ...s.toolActivities,
              {
                id: chunk.data.id,
                name: chunk.data.name,
                arguments: chunk.data.arguments,
                status: "running",
                startedAt: Date.now(),
              },
            ],
          }));
        } else if (chunk.event === "toolProgress") {
          const now = Date.now();
          set((s) => ({
            toolActivities: s.toolActivities.map((t) =>
              t.id === chunk.data.id
                ? {
                    ...t,
                    progressPercent:
                      chunk.data.percent !== null
                        ? chunk.data.percent
                        : t.progressPercent,
                    progressLabel:
                      chunk.data.label !== null
                        ? chunk.data.label
                        : t.progressLabel,
                    progressEtaSecs:
                      chunk.data.etaSecs !== undefined
                        ? chunk.data.etaSecs
                        : t.progressEtaSecs,
                    progressUpdatedAt: now,
                  }
                : t,
            ),
          }));
        } else if (chunk.event === "approvalRequest") {
          set((s) => ({
            pendingApproval: chunk.data,
            toolActivities: s.toolActivities.map((t) =>
              t.id === chunk.data.id
                ? { ...t, status: "waiting_approval" }
                : t,
            ),
          }));
        } else if (chunk.event === "toolResult") {
          set((s) => ({
            pendingApproval:
              s.pendingApproval?.id === chunk.data.id
                ? null
                : s.pendingApproval,
            toolActivities: s.toolActivities.map((t) =>
              t.id === chunk.data.id
                ? {
                    ...t,
                    output: chunk.data.output,
                    isError: chunk.data.isError,
                    status: chunk.data.isError ? "error" : "done",
                  }
                : t,
            ),
          }));
        } else if (chunk.event === "error") {
          set({ error: chunk.data.message });
        }
      });

      const [refreshedMessages, refreshedConversations] = await Promise.all([
        api.getMessages(conversationId),
        api.listConversations(),
      ]);

      set({
        messages: refreshedMessages,
        conversations: refreshedConversations,
        isStreaming: false,
        streamingText: "",
        toolActivities: [],
        pendingApproval: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (conversationId) {
        const [refreshedMessages, refreshedConversations] = await Promise.all([
          api.getMessages(conversationId).catch(() => get().messages),
          api.listConversations().catch(() => get().conversations),
        ]);
        set({
          messages: refreshedMessages,
          conversations: refreshedConversations,
          isStreaming: false,
          streamingText: "",
          toolActivities: [],
          pendingApproval: null,
          error: msg,
        });
      } else {
        set({
          isStreaming: false,
          streamingText: "",
          toolActivities: [],
          pendingApproval: null,
          error: msg,
        });
      }
    }
  },

  respondToApproval: async (
    approved,
    allowSession = false,
    alwaysAllowPrefixes,
  ) => {
    const pending = get().pendingApproval;
    if (!pending) return;

    const cleanPrefixes = (alwaysAllowPrefixes ?? [])
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    if (approved && cleanPrefixes.length > 0) {
      const current = get().settings;
      const nextAllowlist = [...current.powershellAllowlist];
      for (const prefix of cleanPrefixes) {
        const alreadyPresent = nextAllowlist.some(
          (entry) => entry.trim().toLowerCase() === prefix.toLowerCase(),
        );
        if (!alreadyPresent) {
          nextAllowlist.push(prefix);
        }
      }
      const nextMode =
        current.powershellApprovalMode === "ask"
          ? "allowlist"
          : current.powershellApprovalMode;
      const updatedSettings: AppSettings = {
        ...current,
        powershellApprovalMode: nextMode,
        powershellAllowlist: nextAllowlist,
      };
      try {
        await get().saveSettings(updatedSettings);
      } catch {
        // Still allow this command even if saving settings failed
      }
    }

    set((s) => ({
      pendingApproval: null,
      sessionPowershellApproved:
        approved && allowSession ? true : s.sessionPowershellApproved,
      toolActivities: s.toolActivities.map((t) =>
        t.id === pending.id
          ? {
              ...t,
              status: approved ? "running" : "error",
              startedAt: approved ? Date.now() : t.startedAt,
            }
          : t,
      ),
    }));
    try {
      await api.respondToolApproval(
        pending.id,
        approved,
        allowSession,
        cleanPrefixes.length > 0 ? cleanPrefixes : undefined,
      );
    } catch {
      // Ignore if already cancelled
    }
  },

  revokeSessionPowershellApproval: async () => {
    set({ sessionPowershellApproved: false });
    try {
      await api.setSessionPowershellApproved(false);
    } catch {
      // Ignore
    }
  },

  stopGeneration: async () => {
    set({ pendingApproval: null });
    try {
      await api.stopGeneration();
    } catch {
      // Ignore if already finished
    }
  },

  clearError: () => set({ error: null }),
}));
