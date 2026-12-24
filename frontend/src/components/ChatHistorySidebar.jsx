import { useMemo, useState } from "react";
import {
  Bot,
  Check,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const hideScrollbar =
  "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

const USER_TIMEZONE =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";

// YYYY-MM-DD calendar day key in user's local timezone (avoids UTC/DST off-by-one bugs)
const getLocalDayKey = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: USER_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

const parseValidDate = (conv) => {
  const candidates = [conv?.lastMessageAt, conv?.updatedAt, conv?.createdAt];
  for (const raw of candidates) {
    if (!raw) continue;
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
};

const formatChatTime = (conv, todayKey, yesterdayKey) => {
  const dt = parseValidDate(conv);
  if (!dt) return "";
  const dayKey = getLocalDayKey(dt);
  if (dayKey === todayKey || dayKey === yesterdayKey) {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: USER_TIMEZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(dt);
  }
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: USER_TIMEZONE,
    day: "numeric",
    month: "short",
    ...(dt.getFullYear() !== new Date().getFullYear()
      ? { year: "numeric" }
      : {}),
  }).format(dt);
};

const groupConversationsByDate = (conversations) => {
  const now = new Date();
  const todayKey = getLocalDayKey(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayKey = getLocalDayKey(yesterdayDate);

  const sevenDaysAgoDate = new Date(now);
  sevenDaysAgoDate.setDate(sevenDaysAgoDate.getDate() - 7);
  const sevenDaysAgoKey = getLocalDayKey(sevenDaysAgoDate);

  const groups = {
    Today: [],
    Yesterday: [],
    "Previous 7 Days": [],
    Older: [],
  };

  // Sort newest first by real timestamp before grouping
  const sorted = [...conversations].sort((a, b) => {
    const ta = parseValidDate(a)?.getTime() || 0;
    const tb = parseValidDate(b)?.getTime() || 0;
    return tb - ta;
  });

  for (const conv of sorted) {
    const dt = parseValidDate(conv);
    if (!dt) {
      groups.Older.push(conv);
      continue;
    }

    const dayKey = getLocalDayKey(dt);
    if (dayKey === todayKey) {
      groups.Today.push(conv);
    } else if (dayKey === yesterdayKey) {
      groups.Yesterday.push(conv);
    } else if (dayKey > sevenDaysAgoKey && dayKey < yesterdayKey) {
      groups["Previous 7 Days"].push(conv);
    } else if (dayKey > todayKey) {
      // Guard against minor future clock skew
      groups.Today.push(conv);
    } else {
      groups.Older.push(conv);
    }
  }

  return {
    todayKey,
    yesterdayKey,
    entries: Object.entries(groups).filter(([, items]) => items.length > 0),
  };
};

export function ChatHistorySidebar({
  open,
  onClose,
  conversations,
  activeConversationId,
  loading,
  search,
  onSearchChange,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
}) {
  const [editingId, setEditingId] = useState(null);
  const [draftTitle, setDraftTitle] = useState("");

  const { entries: grouped, todayKey, yesterdayKey } = useMemo(
    () =>
      groupConversationsByDate(
        Array.isArray(conversations) ? conversations : []
      ),
    [conversations]
  );

  const startRename = (e, conv) => {
    e.stopPropagation();
    setEditingId(conv._id);
    setDraftTitle(conv.title || "");
  };

  const cancelRename = (e) => {
    e?.stopPropagation();
    setEditingId(null);
    setDraftTitle("");
  };

  const submitRename = async (e, id) => {
    e?.stopPropagation();
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      cancelRename();
      return;
    }
    await onRenameConversation(id, trimmed);
    setEditingId(null);
    setDraftTitle("");
  };

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    await onDeleteConversation(id);
  };

  if (!open) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        aria-hidden
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm md:hidden"
      />

      <aside className="fixed inset-y-0 left-0 z-50 flex w-72 shrink-0 flex-col border-r border-white/10 bg-[#15171d]/95 backdrop-blur-2xl md:relative md:z-20 md:bg-white/[0.025]">
        {/* Top bar */}
        <div className="flex h-16 shrink-0 items-center justify-between px-3.5">
          <span className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-400">
            Chat History
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history sidebar"
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

        {/* New chat + search */}
        <div className="space-y-2.5 px-3 pb-3">
          <Button
            type="button"
            onClick={onNewChat}
            className="h-9 w-full justify-start gap-2 rounded-xl bg-white text-xs font-medium text-zinc-900 hover:bg-zinc-200"
          >
            <Plus size={15} />
            New Chat
          </Button>

          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
            />
            <Input
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search history..."
              className="h-8 rounded-lg border-white/10 bg-white/[0.04] pl-8 text-xs text-white placeholder:text-zinc-500 focus-visible:border-white/25 focus-visible:ring-0"
            />
          </div>
        </div>

        {/* Conversation list */}
        <div
          className={`min-h-0 flex-1 overflow-y-auto px-2.5 pb-4 ${hideScrollbar}`}
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-zinc-500">
              <RefreshCcw size={14} className="animate-spin" />
              <span>Loading history...</span>
            </div>
          ) : grouped.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-3 py-12 text-center">
              <MessageSquare size={20} className="mb-2 text-zinc-600" />
              <p className="text-xs font-medium text-zinc-400">
                {search ? "No matching chats" : "No chat history yet"}
              </p>
              <p className="mt-1 text-[11px] text-zinc-600">
                {search
                  ? "Try another keyword."
                  : "Your conversations will be saved here automatically."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {grouped.map(([label, items]) => (
                <div key={label}>
                  <p className="mb-1.5 px-2 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                    {label}
                  </p>
                  <div className="space-y-0.5">
                    {items.map((conv) => {
                      const isActive = conv._id === activeConversationId;
                      const isEditing = editingId === conv._id;
                      const displayTime = formatChatTime(
                        conv,
                        todayKey,
                        yesterdayKey
                      );

                      return (
                        <div
                          key={conv._id}
                          role="button"
                          tabIndex={0}
                          onClick={() => !isEditing && onSelectConversation(conv)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !isEditing) {
                              onSelectConversation(conv);
                            }
                          }}
                          className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                            isActive
                              ? "bg-white/[0.11] text-white"
                              : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            {isEditing ? (
                              <div
                                className="flex items-center gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Input
                                  value={draftTitle}
                                  autoFocus
                                  onChange={(e) => setDraftTitle(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      submitRename(e, conv._id);
                                    } else if (e.key === "Escape") {
                                      cancelRename(e);
                                    }
                                  }}
                                  className="h-7 rounded-md border-white/20 bg-black/30 px-2 text-xs text-white focus-visible:ring-0"
                                />
                                <button
                                  type="button"
                                  onClick={(e) => submitRename(e, conv._id)}
                                  className="rounded p-1 text-emerald-300 hover:bg-white/10"
                                  aria-label="Save title"
                                >
                                  <Check size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelRename}
                                  className="rounded p-1 text-zinc-400 hover:bg-white/10"
                                  aria-label="Cancel rename"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            ) : (
                              <>
                                <p className="truncate text-xs font-medium">
                                  {conv.title || "Untitled Chat"}
                                </p>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500">
                                  {conv.agentName ? (
                                    <span className="inline-flex max-w-20 items-center gap-1 truncate text-violet-300/80">
                                      <Bot size={10} className="shrink-0" />
                                      <span className="truncate">
                                        {conv.agentName}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="shrink-0">Default</span>
                                  )}
                                  {displayTime && (
                                    <>
                                      <span>·</span>
                                      <span
                                        className="shrink-0"
                                        title={parseValidDate(conv)?.toLocaleString("en-IN")}
                                      >
                                        {displayTime}
                                      </span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span className="shrink-0">
                                    {conv.messageCount || 0} msgs
                                  </span>
                                </div>
                              </>
                            )}
                          </div>

                          {!isEditing && (
                            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                              <button
                                type="button"
                                onClick={(e) => startRename(e, conv)}
                                aria-label="Rename conversation"
                                title="Rename"
                                className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleDelete(e, conv._id)}
                                aria-label="Delete conversation"
                                title="Delete"
                                className="rounded-md p-1 text-zinc-400 hover:bg-red-500/15 hover:text-red-300"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
