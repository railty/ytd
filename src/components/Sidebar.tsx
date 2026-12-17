import { useEffect, useRef, useState } from "react";
import { Check, Copy, Hash, MessageSquare, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { useAppStore } from "../store/useAppStore";
import { ResizableSidebar } from "./ResizableSidebar";

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function Sidebar() {
  const conversations = useAppStore((s) => s.conversations);
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const selectConversation = useAppStore((s) => s.selectConversation);
  const createNewChat = useAppStore((s) => s.createNewChat);
  const deleteConversation = useAppStore((s) => s.deleteConversation);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1500);
  };

  const handleCopyChatContent = async (convId: string) => {
    try {
      const msgs = await api.getMessages(convId);
      const formatted = msgs
        .map((m) => {
          const roleLabel =
            m.role === "user"
              ? "User"
              : m.role === "assistant"
                ? "Assistant"
                : m.role;
          return `### ${roleLabel}\n\n${m.content}`;
        })
        .join("\n\n---\n\n");
      await navigator.clipboard.writeText(formatted);
      markCopied(`${convId}:content`);
    } catch {
      // Ignore clipboard / fetch errors
    }
  };

  const handleCopyChatId = async (convId: string) => {
    try {
      await navigator.clipboard.writeText(convId);
      markCopied(`${convId}:id`);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleRequestDelete = async (convId: string) => {
    try {
      const hasFiles = await api.conversationHasFiles(convId);
      if (hasFiles) {
        setConfirmDeleteId(convId);
        return;
      }
    } catch {
      // Fall through to safe chat-only delete
    }
    setConfirmDeleteId(null);
    await deleteConversation(convId, false);
  };

  return (
    <ResizableSidebar>
      <div className="p-3">
        <button
          type="button"
          disabled={isStreaming}
          onClick={() => void createNewChat()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
        >
          <Plus className="h-4 w-4 shrink-0" />
          <span className="truncate">New Chat</span>
        </button>
      </div>

      <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase dark:text-zinc-500">
        Conversations
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {conversations.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-zinc-400 dark:text-zinc-500">
            No saved chats yet.
            <br />
            Send a message to start one.
          </div>
        ) : (
          <ul className="space-y-1">
            {conversations.map((conv) => {
              const active = conv.id === activeConversationId;
              const contentCopied = copiedKey === `${conv.id}:content`;
              const idCopied = copiedKey === `${conv.id}:id`;
              const hasCopied = contentCopied || idCopied;
              return (
                <li key={conv.id} className="group relative">
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => void selectConversation(conv.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                      hasCopied ? "pr-20" : "group-hover:pr-20 focus-within:pr-20"
                    } ${
                      active
                        ? "bg-white text-zinc-900 shadow-xs ring-1 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700/80"
                        : "text-zinc-600 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200"
                    }`}
                  >
                    <MessageSquare className="h-4 w-4 shrink-0 opacity-65" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {conv.title}
                      </div>
                      <div className="text-[11px] text-zinc-400 dark:text-zinc-500">
                        {formatShortDate(conv.updatedAt)}
                      </div>
                    </div>
                  </button>

                  <div
                    className={`absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5 transition-opacity ${
                      hasCopied
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                    }`}
                  >
                    <button
                      type="button"
                      title={contentCopied ? "Copied chat content" : "Copy chat content"}
                      aria-label="Copy chat content"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyChatContent(conv.id);
                      }}
                      className={`rounded-md p-1 transition-colors ${
                        contentCopied
                          ? "text-emerald-500"
                          : "text-zinc-400 hover:bg-zinc-300/60 hover:text-zinc-700 dark:hover:bg-zinc-700/70 dark:hover:text-zinc-200"
                      }`}
                    >
                      {contentCopied ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      title={idCopied ? "Copied chat ID" : "Copy chat ID"}
                      aria-label="Copy chat ID"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyChatId(conv.id);
                      }}
                      className={`rounded-md p-1 transition-colors ${
                        idCopied
                          ? "text-emerald-500"
                          : "text-zinc-400 hover:bg-zinc-300/60 hover:text-zinc-700 dark:hover:bg-zinc-700/70 dark:hover:text-zinc-200"
                      }`}
                    >
                      {idCopied ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Hash className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      title="Delete chat"
                      aria-label="Delete chat"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRequestDelete(conv.id);
                      }}
                      className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-red-500/15 hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {confirmDeleteId === conv.id && (
                    <div className="mt-1 rounded-lg border border-zinc-200 bg-white p-2 text-[11px] shadow-xs dark:border-zinc-700 dark:bg-zinc-900">
                      <div className="mb-1.5 text-zinc-600 dark:text-zinc-300">
                        This chat has saved files. Delete files too?
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void deleteConversation(conv.id, false);
                          }}
                          className="rounded-md bg-zinc-100 px-2 py-1 font-medium text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
                        >
                          Chat only
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void deleteConversation(conv.id, true);
                          }}
                          className="rounded-md bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-500"
                        >
                          Chat + files
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="ml-auto rounded-md px-1.5 py-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ResizableSidebar>
  );
}
