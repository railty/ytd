export type ThemeMode = "dark" | "light";
export type PowerShellApprovalMode = "ask" | "allowlist" | "always_allow";

export interface AppSettings {
  llmUrl: string;
  apiKey: string;
  modelName: string;
  systemPrompt: string;
  theme: ThemeMode;
  workspacePath: string;
  powershellApprovalMode: PowerShellApprovalMode;
  powershellAllowlist: string[];
}

export interface Conversation {
  id: string;
  title: string;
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
      event: "toolResult";
      data: { id: string; name: string; output: string; isError: boolean };
    }
  | {
      event: "approvalRequest";
      data: { id: string; tool: string; command: string; workspace: string };
    }
  | { event: "done"; data: { fullText: string; cancelled: boolean } }
  | { event: "error"; data: { message: string } };
