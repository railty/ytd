import { MessageSquare, Plus, Trash2 } from "lucide-react";
import { useAppStore } from "../store/useAppStore";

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
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const conversations = useAppStore((s) => s.conversations);
  const activeConversationId = useAppStore((s) => s.activeConversationId);
  const isStreaming = useAppStore((s) => s.isStreaming);
  const selectConversation = useAppStore((s) => s.selectConversation);
  const createNewChat = useAppStore((s) => s.createNewChat);
  const deleteConversation = useAppStore((s) => s.deleteConversation);

  if (!sidebarOpen) return null;

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50/90 dark:border-zinc-800/80 dark:bg-zinc-900/60">
      <div className="p-3">
        <button
          type="button"
          disabled={isStreaming}
          onClick={() => void createNewChat()}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          New Chat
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
              return (
                <li key={conv.id} className="group relative">
                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => void selectConversation(conv.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 pr-8 text-left transition-colors ${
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

                  <button
                    type="button"
                    title="Delete chat"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteConversation(conv.id);
                    }}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1 text-zinc-400 opacity-0 transition-all group-hover:opacity-100 hover:bg-red-500/15 hover:text-red-500 focus:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
