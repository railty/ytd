import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AddinInstallEvent,
  AppSettings,
  ChatMessage,
  Conversation,
  DepCheckSummary,
  DependenciesStatus,
  DepSyncEvent,
  DepSyncSummary,
  GpuInfo,
  StreamChunk,
  VoxCpmStatus,
  WhisperXStatus,
  WorkspaceEntry,
  WorkspaceListing,
} from "./types";

export const api = {
  getSettings(): Promise<AppSettings> {
    return invoke<AppSettings>("get_settings");
  },

  saveSettings(newSettings: AppSettings): Promise<void> {
    return invoke<void>("save_settings", { newSettings });
  },

  getDefaultWorkspace(): Promise<string> {
    return invoke<string>("get_default_workspace");
  },

  openWorkspace(customPath?: string): Promise<string> {
    return invoke<string>("open_workspace", {
      customPath: customPath ?? null,
    });
  },

  listWorkspaceEntries(relativePath?: string): Promise<WorkspaceListing> {
    return invoke<WorkspaceListing>("list_workspace_entries", {
      relativePath: relativePath ?? null,
    });
  },

  revealWorkspaceEntry(relativePath: string): Promise<void> {
    return invoke<void>("reveal_workspace_entry", { relativePath });
  },

  openWorkspaceEntry(relativePath: string): Promise<void> {
    return invoke<void>("open_workspace_entry", { relativePath });
  },

  resolveWorkspaceEntry(
    fileRef: string,
    conversationId?: string | null,
  ): Promise<WorkspaceEntry | null> {
    return invoke<WorkspaceEntry | null>("resolve_workspace_entry", {
      fileRef,
      conversationId: conversationId ?? null,
    });
  },

  testConnection(testSettings: AppSettings): Promise<string> {
    return invoke<string>("test_connection", { testSettings });
  },

  listModels(llmUrl: string, apiKey: string): Promise<string[]> {
    return invoke<string[]>("list_models", { llmUrl, apiKey });
  },

  getDependenciesStatus(): Promise<DependenciesStatus> {
    return invoke<DependenciesStatus>("get_dependencies_status");
  },

  checkDependencies(): Promise<DepCheckSummary> {
    return invoke<DepCheckSummary>("check_dependencies");
  },

  syncDependencies(
    onEvent: (evt: DepSyncEvent) => void,
  ): Promise<DepSyncSummary> {
    const channel = new Channel<DepSyncEvent>();
    channel.onmessage = onEvent;
    return invoke<DepSyncSummary>("sync_dependencies", { onEvent: channel });
  },

  checkGpuCapability(): Promise<GpuInfo> {
    return invoke<GpuInfo>("check_gpu_capability");
  },

  getVoxCpmStatus(): Promise<VoxCpmStatus> {
    return invoke<VoxCpmStatus>("get_voxcpm_status");
  },

  installVoxCpm(
    modelId: string | null,
    onEvent: (evt: AddinInstallEvent) => void,
  ): Promise<VoxCpmStatus> {
    const channel = new Channel<AddinInstallEvent>();
    channel.onmessage = onEvent;
    return invoke<VoxCpmStatus>("install_voxcpm", {
      modelId,
      onEvent: channel,
    });
  },

  uninstallVoxCpm(): Promise<VoxCpmStatus> {
    return invoke<VoxCpmStatus>("uninstall_voxcpm");
  },

  getWhisperXStatus(): Promise<WhisperXStatus> {
    return invoke<WhisperXStatus>("get_whisperx_status");
  },

  installWhisperX(
    modelId: string | null,
    hfToken: string | null,
    onEvent: (evt: AddinInstallEvent) => void,
  ): Promise<WhisperXStatus> {
    const channel = new Channel<AddinInstallEvent>();
    channel.onmessage = onEvent;
    return invoke<WhisperXStatus>("install_whisperx", {
      modelId,
      hfToken,
      onEvent: channel,
    });
  },

  uninstallWhisperX(): Promise<WhisperXStatus> {
    return invoke<WhisperXStatus>("uninstall_whisperx");
  },

  listConversations(): Promise<Conversation[]> {
    return invoke<Conversation[]>("list_conversations");
  },

  createConversation(title?: string): Promise<Conversation> {
    return invoke<Conversation>("create_conversation", {
      title: title ?? null,
    });
  },

  conversationHasFiles(conversationId: string): Promise<boolean> {
    return invoke<boolean>("conversation_has_files", { conversationId });
  },

  openConversationFolder(conversationId: string): Promise<string> {
    return invoke<string>("open_conversation_folder", { conversationId });
  },

  deleteConversation(
    conversationId: string,
    deleteFiles = false,
  ): Promise<void> {
    return invoke<void>("delete_conversation", {
      conversationId,
      deleteFiles,
    });
  },

  getMessages(conversationId: string): Promise<ChatMessage[]> {
    return invoke<ChatMessage[]>("get_messages", { conversationId });
  },

  undoToMessage(
    conversationId: string,
    messageId: string,
  ): Promise<ChatMessage[]> {
    return invoke<ChatMessage[]>("undo_to_message", {
      conversationId,
      messageId,
    });
  },

  sendMessage(
    conversationId: string,
    prompt: string,
    onChunk: (chunk: StreamChunk) => void,
  ): Promise<ChatMessage> {
    const channel = new Channel<StreamChunk>();
    channel.onmessage = onChunk;
    return invoke<ChatMessage>("send_message", {
      conversationId,
      prompt,
      onEvent: channel,
    });
  },

  respondToolApproval(
    id: string,
    approved: boolean,
    allowSession = false,
    alwaysAllowPrefixes?: string[],
  ): Promise<boolean> {
    return invoke<boolean>("respond_tool_approval", {
      id,
      approved,
      allowSession,
      alwaysAllowPrefixes:
        alwaysAllowPrefixes && alwaysAllowPrefixes.length > 0
          ? alwaysAllowPrefixes
          : null,
    });
  },

  getSessionPowershellApproved(): Promise<boolean> {
    return invoke<boolean>("get_session_powershell_approved");
  },

  setSessionPowershellApproved(allowed: boolean): Promise<void> {
    return invoke<void>("set_session_powershell_approved", { allowed });
  },

  stopGeneration(): Promise<boolean> {
    return invoke<boolean>("stop_generation");
  },
};
