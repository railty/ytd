export type ThemeMode = "dark" | "light";
export type AppMode = "basic" | "advance";
export type PowerShellApprovalMode = "ask" | "allowlist" | "always_allow";

export interface DependencySpec {
  name: string;
  url: string;
  executables: string[];
}

export interface DependenciesStatus {
  binDir: string;
  total: number;
  installed: number;
  allInstalled: boolean;
  missing: string[];
}

export type DepSyncEvent =
  | { event: "checking"; data: { name: string; index: number; total: number } }
  | { event: "upToDate"; data: { name: string; index: number; total: number } }
  | {
      event: "downloading";
      data: { name: string; index: number; total: number; percent: number };
    }
  | {
      event: "extracting";
      data: { name: string; index: number; total: number };
    }
  | {
      event: "completedItem";
      data: { name: string; index: number; total: number };
    };

export interface DepSyncSummary {
  updated: number;
  skipped: number;
  total: number;
  status: DependenciesStatus;
}

export type DepItemCheckStatus =
  | "up_to_date"
  | "update_available"
  | "missing"
  | "unknown";

export interface DepCheckItem {
  name: string;
  installed: boolean;
  status: DepItemCheckStatus;
  installedLastModified: string | null;
  remoteLastModified: string | null;
  error: string | null;
}

export interface DepCheckSummary {
  items: DepCheckItem[];
  missingCount: number;
  updateCount: number;
  upToDateCount: number;
  unknownCount: number;
  total: number;
  status: DependenciesStatus;
}

export interface GpuInfo {
  hasNvidiaGpu: boolean;
  name: string | null;
  vramMb: number | null;
  driverVersion: string | null;
  cudaVersion: string | null;
  meetsMinimum: boolean;
  recommendedModel: string;
  reason: string;
}

export interface VoxCpmStatus {
  installed: boolean;
  uvInstalled: boolean;
  venvInstalled: boolean;
  modelId: string | null;
  cudaIndex: string | null;
  installedAt: string | null;
  venvDir: string;
  modelsDir: string;
}

export interface WhisperXStatus {
  installed: boolean;
  uvInstalled: boolean;
  venvInstalled: boolean;
  modelId: string | null;
  cudaIndex: string | null;
  installedAt: string | null;
  venvDir: string;
  modelsDir: string;
}

export type AddinInstallEvent =
  | {
      event: "stage";
      data: { stage: string; message: string; percent: number | null };
    }
  | {
      event: "log";
      data: { line: string };
    };

export interface AppSettings {
  llmUrl: string;
  apiKey: string;
  modelName: string;
  systemPrompt: string;
  theme: ThemeMode;
  mode: AppMode;
  workspacePath: string;
  powershellApprovalMode: PowerShellApprovalMode;
  powershellAllowlist: string[];
  powershellTimeoutSecs: number;
  maxToolRounds: number;
  dependencies: DependencySpec[];
  hfToken: string;
}

export interface WorkspaceEntry {
  name: string;
  relativePath: string;
  absolutePath: string;
  isDir: boolean;
  size: number;
  modifiedAt: string | null;
  mediaKind: "folder" | "video" | "audio" | "image" | "other";
}

export interface WorkspaceListing {
  workspaceRoot: string;
  relativePath: string;
  entries: WorkspaceEntry[];
}

export interface Conversation {
  id: string;
  title: string;
  folderName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | string;
  content: string;
  createdAt: string;
}

export interface ToolActivity {
  id: string;
  name: string;
  arguments: string;
  output?: string;
  isError?: boolean;
  status: "running" | "waiting_approval" | "done" | "error";
  startedAt?: number;
  progressPercent?: number | null;
  progressLabel?: string | null;
  progressEtaSecs?: number | null;
  progressUpdatedAt?: number;
}

export interface PendingApproval {
  id: string;
  tool: string;
  command: string;
  workspace: string;
}

export type StreamChunk =
  | { event: "delta"; data: { text: string } }
  | { event: "toolCall"; data: { id: string; name: string; arguments: string } }
  | {
      event: "toolProgress";
      data: {
        id: string;
        name: string;
        percent: number | null;
        label: string | null;
        etaSecs?: number | null;
      };
    }
  | {
      event: "toolResult";
      data: { id: string; name: string; output: string; isError: boolean };
    }
  | {
      event: "approvalRequest";
      data: { id: string; tool: string; command: string; workspace: string };
    }
  | { event: "done"; data: { fullText: string; cancelled: boolean } }
  | { event: "error"; data: { message: string } };
