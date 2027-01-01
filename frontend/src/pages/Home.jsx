import {
  Activity,
  ArrowUpIcon,
  BadgeCheck,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  HeartPulse,
  History,
  ImagePlus,
  LogOut,
  Plus,
  RefreshCcw,
  Settings2,
  ShieldOff,
  Snowflake,
  Square,
  SquarePen,
  UserRound,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useDispatch, useSelector } from "react-redux";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { logout, logoutAllDevices } from "@/features/auth";
import { setUserData } from "@/redux/userSlice";
import { setSelectedAgent } from "@/redux/agentSlice";
import {
  approveAgentAction,
  deleteConversation,
  getConversationMessages,
  getConversations,
  renameConversation,
  streamAgentChat,
  streamChat,
} from "@/features/chat";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { ChatHistorySidebar } from "@/components/ChatHistorySidebar";
import { ComposerSnowCap, SnowfallOverlay } from "@/components/SnowEffect";
import { ApprovalCard } from "@/components/ApprovalCard";
import { ToolTimeline } from "@/components/ToolTimeline";

const hideScrollbar =
  "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const menuContent =
  "rounded-2xl border border-white/10 bg-[#1d2026]/95 p-1.5 text-zinc-100 shadow-2xl shadow-black/50 backdrop-blur-xl";

const menuItem = "rounded-xl text-zinc-300 focus:bg-white/10 focus:text-white";

const menuSeparator = "bg-white/10";

const iconBtn =
  "size-9 rounded-xl border border-white/10 bg-white/[0.05] p-0 text-zinc-300 hover:bg-white/10 hover:text-white";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

const createSessionId = () =>
  `s_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function Home() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialConvId = searchParams.get("c");

  const [logoutLoading, setLogoutLoading] = useState(false);
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [showImageInput, setShowImageInput] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [sessionId, setSessionId] = useState(createSessionId);
  const [activeConversationId, setActiveConversationId] = useState(
    initialConvId || null
  );

  // History sidebar state
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [loadingThread, setLoadingThread] = useState(Boolean(initialConvId));

  // Winter ice/snow ambient animation toggle (persisted, enabled by default)
  const [snowEnabled, setSnowEnabled] = useState(() => {
    try {
      const saved = window.localStorage.getItem("automateai_snow_enabled");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  const toggleSnow = () => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("automateai_snow_enabled", String(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const endRef = useRef(null);
  const restoredConvRef = useRef(null);
  const abortControllerRef = useRef(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const { userData } = useSelector((state) => state.user);
  const { agents, selectedAgent } = useSelector((state) => state.agent);
  const dispatch = useDispatch();

  const safeAgents = Array.isArray(agents) ? agents : [];

  const fetchConversations = useCallback(async (searchQuery = "", showSpinner = false) => {
    if (showSpinner) setHistoryLoading(true);
    try {
      const data = await getConversations({ limit: 40, search: searchQuery });
      setConversations(Array.isArray(data?.conversations) ? data.conversations : []);
    } catch (error) {
      console.error("Failed to fetch chat history:", error);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // Prefetch history immediately on mount so opening the sidebar is instant (0ms)
  useEffect(() => {
    fetchConversations("", true);
  }, [fetchConversations]);

  // Debounce only when the user actually types a search filter
  useEffect(() => {
    if (!historyOpen) return;
    if (!historySearch.trim()) return;
    const timer = setTimeout(() => {
      fetchConversations(historySearch, false);
    }, 200);
    return () => clearTimeout(timer);
  }, [historyOpen, historySearch, fetchConversations]);

  const handleHistorySearchChange = (value) => {
    setHistorySearch(value);
    if (!value.trim()) {
      fetchConversations("", false);
    }
  };

  // Upsert a conversation optimistically in the sidebar without extra GET round-trip
  const upsertConversationInList = useCallback((entry) => {
    if (!entry?._id) return;
    setConversations((prev) => {
      const existing = prev.find((c) => c._id === entry._id);
      const updated = existing
        ? {
            ...existing,
            agentName:
              entry.agentName !== undefined
                ? entry.agentName
                : existing.agentName,
            lastMessagePreview:
              entry.lastMessagePreview || existing.lastMessagePreview,
            lastMessageAt: entry.lastMessageAt || new Date().toISOString(),
            messageCount: (existing.messageCount || 0) + (entry.deltaCount || 2),
          }
        : {
            _id: entry._id,
            title: entry.title || "New Conversation",
            agentName: entry.agentName || "",
            sessionId: entry.sessionId,
            lastMessagePreview: entry.lastMessagePreview || "",
            messageCount: entry.deltaCount || 2,
            lastMessageAt: entry.lastMessageAt || new Date().toISOString(),
            createdAt: new Date().toISOString(),
          };
      return [updated, ...prev.filter((c) => c._id !== entry._id)];
    });
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  const handleNewChat = () => {
    restoredConvRef.current = null;
    setMessages([]);
    setMessage("");
    setImageUrl("");
    setShowImageInput(false);
    setActiveConversationId(null);
    setSessionId(createSessionId());
    setSearchParams({}, { replace: true });
  };

  const loadConversationById = useCallback(
    async (convId, { updateUrl = true, closeOnMobile = false } = {}) => {
      if (!convId) return;
      setLoadingThread(true);
      restoredConvRef.current = convId;
      try {
        const data = await getConversationMessages(convId);
        const loaded = (data?.messages || []).map((m) => ({
          id: m._id,
          role: m.role,
          content: m.content,
          imageUrl: m.imageUrl || undefined,
          agentName: m.agentName || data?.conversation?.agentName || null,
          pendingActions:
            Array.isArray(m.pendingActions) && m.pendingActions.length > 0
              ? m.pendingActions
              : null,
          approvalResolved:
            m.approvalStatus === "approved" ||
            m.approvalStatus === "rejected" ||
            m.approvalStatus === "partial",
          approvalDecision:
            m.approvalStatus === "approved" ||
            m.approvalStatus === "rejected" ||
            m.approvalStatus === "partial"
              ? m.approvalStatus
              : null,
          isError: Boolean(m.isError),
          ttftMs: m.ttftMs || null,
          toolSteps: Array.isArray(m.toolSteps) ? m.toolSteps : [],
        }));

        const resolvedId = data?.conversation?._id || convId;
        setMessages(loaded);
        setActiveConversationId(resolvedId);
        if (data?.conversation?.sessionId) {
          setSessionId(data.conversation.sessionId);
        }

        if (updateUrl) {
          setSearchParams({ c: resolvedId }, { replace: false });
        }

        const targetAgent = data?.conversation?.agentName || "";
        dispatch(setSelectedAgent(targetAgent));

        if (closeOnMobile && window.innerWidth < 768) {
          setHistoryOpen(false);
        }
      } catch (error) {
        console.error("Failed to open conversation:", error);
        // If the conversation was deleted or invalid, clear ?c cleanly
        restoredConvRef.current = null;
        setActiveConversationId(null);
        setMessages([]);
        setSearchParams({}, { replace: true });
      } finally {
        setLoadingThread(false);
      }
    },
    [dispatch, setSearchParams]
  );

  // Restore active conversation from ?c=<id> on reload or browser back/forward
  useEffect(() => {
    const urlConvId = searchParams.get("c");
    if (!urlConvId) {
      if (restoredConvRef.current) {
        restoredConvRef.current = null;
        setActiveConversationId(null);
        setMessages([]);
        setSessionId(createSessionId());
      }
      setLoadingThread(false);
      return;
    }

    if (restoredConvRef.current === urlConvId) return;
    loadConversationById(urlConvId, { updateUrl: false });
  }, [searchParams, loadConversationById]);

  const handleSelectConversation = async (conv) => {
    if (!conv?._id || loadingThread) return;
    await loadConversationById(conv._id, {
      updateUrl: true,
      closeOnMobile: true,
    });
  };

  const handleRenameConversation = async (id, title) => {
    try {
      const data = await renameConversation(id, title);
      if (data?.conversation) {
        setConversations((prev) =>
          prev.map((c) => (c._id === id ? { ...c, title: data.conversation.title } : c))
        );
      }
    } catch (error) {
      console.error("Failed to rename conversation:", error);
    }
  };

  const handleDeleteConversation = async (id) => {
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c._id !== id));
      if (activeConversationId === id) {
        handleNewChat();
      }
    } catch (error) {
      console.error("Failed to delete conversation:", error);
    }
  };

  const handleLogOut = async () => {
    setLogoutLoading(true);
    try {
      await logout();
    } finally {
      dispatch(setUserData(null));
      setLogoutLoading(false);
    }
  };

  const handleLogOutAll = async () => {
    setLogoutLoading(true);
    try {
      await logoutAllDevices();
    } finally {
      dispatch(setUserData(null));
      setLogoutLoading(false);
    }
  };

  const handleStopGenerating = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const sendMessage = async () => {
    const trimmed = message.trim();
    const attachedUrl = imageUrl.trim();
    if (!trimmed || sending) return;

    const tempAssistantId = `stream_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setMessages((prev) => [
      ...prev,
      {
        role: "user",
        content: trimmed,
        ...(attachedUrl ? { imageUrl: attachedUrl } : {}),
      },
      {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        agentName: selectedAgent || null,
        pendingActions: null,
        approvalResolved: false,
        streaming: true,
        toolSteps: [],
        ttftMs: null,
        fallbackInfo: null,
      },
    ]);
    setMessage("");
    setImageUrl("");
    setShowImageInput(false);
    setSending(true);

    let activeConvId = activeConversationId;
    let activeTitle = trimmed.slice(0, 60);
    let activeSessId = sessionId;
    let streamedText = "";

    const patchAssistant = (updater) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempAssistantId ? updater(m) : m))
      );
    };

    const handleSseEvent = (event, data) => {
      if (event === "meta") {
        if (data?.conversationId) {
          activeConvId = data.conversationId;
          restoredConvRef.current = data.conversationId;
          setActiveConversationId(data.conversationId);
          if (searchParams.get("c") !== data.conversationId) {
            setSearchParams({ c: data.conversationId }, { replace: true });
          }
        }
        if (data?.conversationTitle) activeTitle = data.conversationTitle;
        if (data?.sessionId) {
          activeSessId = data.sessionId;
          setSessionId(data.sessionId);
        }
        patchAssistant((m) => ({
          ...m,
          serverId: data?.messageId || m.serverId,
          executionId: data?.executionId || m.executionId,
        }));
      } else if (event === "token") {
        const chunk = data?.text || "";
        if (chunk) {
          streamedText += chunk;
          patchAssistant((m) => ({
            ...m,
            content: `${m.content}${chunk}`,
          }));
        }
      } else if (event === "tool_start") {
        patchAssistant((m) => ({
          ...m,
          toolSteps: [
            ...(m.toolSteps || []),
            {
              callId: data?.callId,
              name: data?.name,
              label: data?.label || data?.name,
              status: "running",
              ok: true,
              durationMs: 0,
            },
          ],
        }));
      } else if (event === "tool_end") {
        patchAssistant((m) => ({
          ...m,
          toolSteps: (m.toolSteps || []).map((step) =>
            step.callId === data?.callId
              ? {
                  ...step,
                  status: "done",
                  ok: Boolean(data?.ok),
                  durationMs: Number(data?.durationMs) || 0,
                }
              : step
          ),
        }));
      } else if (event === "fallback") {
        patchAssistant((m) => ({
          ...m,
          fallbackInfo: { from: data?.from, to: data?.to },
        }));
      } else if (event === "approval_required") {
        const promptText =
          "I need your approval before executing the following action(s).";
        patchAssistant((m) => ({
          ...m,
          id: data?.messageId || m.id,
          executionId: data?.executionId || m.executionId,
          content: promptText,
          pendingActions: Array.isArray(data?.pendingActions)
            ? data.pendingActions
            : null,
          approvalResolved: false,
          streaming: false,
          ttftMs: data?.ttftMs ?? m.ttftMs,
          toolSteps: Array.isArray(data?.toolSteps) ? data.toolSteps : m.toolSteps,
        }));
        if (data?.conversationId || activeConvId) {
          upsertConversationInList({
            _id: data?.conversationId || activeConvId,
            title: data?.conversationTitle || activeTitle,
            agentName: selectedAgent || "",
            sessionId: data?.sessionId || activeSessId,
            lastMessagePreview: promptText,
            deltaCount: 2,
          });
        }
      } else if (event === "done") {
        patchAssistant((m) => ({
          ...m,
          id: data?.messageId || m.id,
          executionId: data?.executionId || m.executionId,
          content: m.content || "Done.",
          streaming: false,
          ttftMs: data?.ttftMs ?? m.ttftMs,
          toolSteps: Array.isArray(data?.toolSteps) ? data.toolSteps : m.toolSteps,
        }));
        if (data?.conversationId || activeConvId) {
          upsertConversationInList({
            _id: data?.conversationId || activeConvId,
            title: data?.conversationTitle || activeTitle,
            agentName: selectedAgent || "",
            sessionId: data?.sessionId || activeSessId,
            lastMessagePreview: (streamedText || trimmed).slice(0, 140),
            deltaCount: 2,
          });
        }
      } else if (event === "error") {
        patchAssistant((m) => ({
          ...m,
          content: data?.message || "Something went wrong. Please try again.",
          isError: true,
          streaming: false,
        }));
      }
    };

    try {
      const payload = selectedAgent
        ? {
            message: trimmed,
            agent: selectedAgent,
            ...(attachedUrl ? { imageUrl: attachedUrl } : {}),
            sessionId,
            ...(activeConversationId ? { conversationId: activeConversationId } : {}),
          }
        : {
            message: trimmed,
            sessionId,
            ...(activeConversationId ? { conversationId: activeConversationId } : {}),
          };

      if (selectedAgent) {
        await streamAgentChat({
          payload,
          onEvent: handleSseEvent,
          signal: controller.signal,
        });
      } else {
        await streamChat({
          payload,
          onEvent: handleSseEvent,
          signal: controller.signal,
        });
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        patchAssistant((m) => ({
          ...m,
          content: m.content ? `${m.content}\n\n_(Stopped)_` : "_(Generation stopped)_",
          streaming: false,
        }));
      } else {
        patchAssistant((m) => ({
          ...m,
          content:
            error?.message || "Something went wrong. Please try again.",
          isError: true,
          streaming: false,
        }));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setSending(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendMessage();
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleApprovalDecision = async (msgIndex, msg, decisionPayload) => {
    if (approvalBusy) return { error: true, message: "Approval already in progress." };
    setApprovalBusy(true);

    try {
      const res = await approveAgentAction({
        agent: msg.agentName || selectedAgent,
        approved: decisionPayload.approved,
        actions: decisionPayload.actions,
        actionId: decisionPayload.actionId,
        editedFields: decisionPayload.editedFields,
        confirmedFlagKeys: decisionPayload.confirmedFlagKeys,
        sessionId,
        conversationId: activeConversationId || undefined,
        messageId: msg.id,
        executionId: msg.executionId || undefined,
      });

      const resolvedStatus =
        res?.approvalStatus || (decisionPayload.approved ? "approved" : "rejected");

      setMessages((prev) => [
        ...prev.map((m, i) =>
          i === msgIndex
            ? {
                ...m,
                approvalResolved: true,
                approvalDecision: resolvedStatus,
                pendingActions: Array.isArray(res?.resolvedActions)
                  ? res.resolvedActions
                  : m.pendingActions,
              }
            : m
        ),
        {
          id: res?.messageId || undefined,
          executionId: res?.executionId || msg.executionId || undefined,
          role: "assistant",
          content:
            res?.aiResponse ||
            (decisionPayload.approved ? "Action completed." : "Action cancelled."),
          pendingActions: res?.requiresApproval ? res.pendingActions : null,
          agentName: msg.agentName || selectedAgent,
          approvalResolved: false,
        },
      ]);

      if (activeConversationId) {
        upsertConversationInList({
          _id: activeConversationId,
          agentName: msg.agentName || selectedAgent || "",
          sessionId,
          lastMessagePreview: (res?.aiResponse || "").slice(0, 140),
          deltaCount: 1,
        });
      }

      return { ok: true };
    } catch (error) {
      const errData = error?.response?.data;
      if (errData?.code === "NEW_WARNING_FLAGS" || errData?.code === "VALIDATION_ERROR") {
        // Keep card open & editable so user can fix fields or re-confirm new warnings
        return {
          error: true,
          code: errData.code,
          message: errData.message,
          actionId: errData.actionId,
          fieldErrors: errData.fieldErrors,
          flags: errData.flags,
          newFlags: errData.newFlags,
          flagsByAction: errData.flagsByAction,
        };
      }
      return {
        error: true,
        code: errData?.code,
        message:
          errData?.message ||
          error?.message ||
          "Failed to process approval.",
      };
    } finally {
      setApprovalBusy(false);
    }
  };

  return (
    <div className="relative flex h-dvh overflow-hidden bg-[radial-gradient(ellipse_80%_60%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      <SnowfallOverlay active={snowEnabled} />

      <ChatHistorySidebar
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        conversations={conversations}
        activeConversationId={activeConversationId}
        loading={historyLoading && conversations.length === 0}
        search={historySearch}
        onSearchChange={handleHistorySearchChange}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
      />

      <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="z-30 flex h-16 shrink-0 items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-label="Toggle chat history"
              title="Chat history"
              className={iconBtn}
            >
              <History size={16} />
            </Button>

            <Link to="/" className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
                <Workflow size={17} />
              </span>
              <span className="text-sm font-medium tracking-tight">
                Automate AI
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/knowledge"
              title="Knowledge Base — Chat with Google Drive"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 hover:text-white"
            >
              <BookOpen size={15} />
              <span className="hidden sm:inline">Knowledge Base</span>
            </Link>

            <Button
              type="button"
              variant="outline"
              onClick={toggleSnow}
              aria-label={snowEnabled ? "Disable snow effect" : "Enable snow effect"}
              title={snowEnabled ? "Disable winter snow" : "Enable winter snow"}
              className={`${iconBtn} ${
                snowEnabled
                  ? "border-sky-300/35 bg-sky-400/10 text-sky-200 hover:bg-sky-400/20 hover:text-sky-100"
                  : ""
              }`}
            >
              <Snowflake size={16} />
            </Button>

            {messages.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={handleNewChat}
                aria-label="New chat"
                title="Start a new chat"
                className={iconBtn}
              >
                <SquarePen size={16} />
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" className={iconBtn} />}
              >
                <Workflow size={17} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={`w-56 ${menuContent}`}
              >
                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/agents"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <Bot size={16} /> My Agents
                </DropdownMenuItem>

                <DropdownMenuSeparator className={menuSeparator} />

                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/agents/new"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <Plus size={16} /> Create New Agent
                </DropdownMenuItem>

                <DropdownMenuSeparator className={menuSeparator} />

                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/integrations"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <Settings2 size={16} /> Integrations
                </DropdownMenuItem>

                <DropdownMenuSeparator className={menuSeparator} />

                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/activity"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <Activity size={16} /> Activity & Logs
                </DropdownMenuItem>

                <DropdownMenuSeparator className={menuSeparator} />

                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/executions"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <HeartPulse size={16} /> Executions & Healing
                </DropdownMenuItem>

                <DropdownMenuSeparator className={menuSeparator} />

                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/knowledge"
                      className="flex items-center gap-2.5 py-2.5"
                    />
                  }
                >
                  <BookOpen size={16} /> Knowledge Base
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Open profile menu"
                    className="flex size-9 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-white/[0.05] p-0 hover:bg-white/10"
                  />
                }
              >
                {userData?.profilePicture ? (
                  <img
                    src={userData.profilePicture}
                    alt="Profile"
                    referrerPolicy="no-referrer"
                    className="size-full object-cover"
                  />
                ) : (
                  <UserRound size={17} className="text-zinc-300" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={`w-64 ${menuContent}`}
              >
                <div className="flex items-center gap-3 px-3 py-3">
                  <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border border-white/10 bg-white/[0.06]">
                    {userData?.profilePicture ? (
                      <img
                        src={userData.profilePicture}
                        alt={userData?.name || "Profile"}
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                      />
                    ) : (
                      <UserRound size={18} className="text-zinc-300" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                      <span className="truncate">
                        {userData?.name || "User"}
                      </span>
                      {userData?.emailVerified && (
                        <BadgeCheck
                          size={14}
                          className="shrink-0 text-sky-400"
                          title="Verified email"
                        />
                      )}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {userData?.username
                        ? `@${userData.username}`
                        : userData?.email || ""}
                    </p>
                    {userData?.statusText ? (
                      <p className="mt-1 truncate text-[10px] text-emerald-400/90">
                        {userData.statusText}
                      </p>
                    ) : userData?.about ? (
                      <p className="mt-1 truncate text-[10px] text-zinc-400">
                        {userData.about}
                      </p>
                    ) : (
                      <p className="mt-1 text-[10px] capitalize text-zinc-600">
                        Signed in via {userData?.authProvider || "google"}
                        {userData?.role === "admin" ? " · Admin" : ""}
                      </p>
                    )}
                  </div>
                </div>
                <DropdownMenuSeparator className={menuSeparator} />
                <DropdownMenuItem
                  className={menuItem}
                  render={
                    <Link
                      to="/profile"
                      className="flex cursor-pointer items-center gap-2.5 py-2"
                    />
                  }
                >
                  <UserRound size={15} /> Edit Profile
                </DropdownMenuItem>
                <DropdownMenuSeparator className={menuSeparator} />
                <DropdownMenuItem
                  onClick={handleLogOut}
                  className="cursor-pointer gap-2.5 rounded-xl py-2 text-red-400 focus:bg-red-500/10 focus:text-red-400"
                >
                  {logoutLoading ? (
                    "Logging out..."
                  ) : (
                    <>
                      <LogOut size={15} /> Logout
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={handleLogOutAll}
                  className="cursor-pointer gap-2.5 rounded-xl py-2 text-xs text-zinc-400 focus:bg-red-500/10 focus:text-red-300"
                >
                  <ShieldOff size={14} /> Logout all devices
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col">
          <section className="flex min-h-0 flex-1 flex-col">
            <div className={`min-h-0 flex-1 overflow-y-auto ${hideScrollbar}`}>
              <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-5 px-4 py-8 sm:px-6">
                {loadingThread ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 text-zinc-400">
                    <RefreshCcw size={20} className="animate-spin" />
                    <p className="text-xs">Loading conversation...</p>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center pb-8 text-center">
                    <div className="mb-7 grid size-14 place-items-center rounded-2xl bg-white text-zinc-900">
                      <Workflow size={26} />
                    </div>
                    <p className="text-base text-violet-300/80">
                      Hi, {userData?.name || "User"}
                    </p>
                    <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
                      Can I help you with anything?
                    </h1>
                    <p className="mt-4 max-w-sm text-xs leading-5 text-zinc-400">
                      Select an agent to search the web, manage Gmail & Google
                      Calendar, or read and publish to Instagram.
                    </p>
                  </div>
                ) : null}

                {!loadingThread &&
                  messages.map((msg, index) => (
                    <div
                      key={msg.id || index}
                      className={`flex ${
                        msg.role === "user" ? "justify-end" : "justify-start"
                      }`}
                    >
                      {msg.role === "assistant" && (
                        <div className="mr-3 mt-1 grid size-8 shrink-0 place-items-center rounded-lg bg-white text-zinc-900">
                          <Workflow size={15} />
                        </div>
                      )}

                      <div
                        className={`max-w-[90%] break-words px-4 py-3 text-sm leading-7 sm:max-w-[80%] ${
                          msg.role === "user"
                            ? `rounded-2xl rounded-br-md text-white ${darkPanel}`
                            : msg.isError
                              ? "rounded-2xl border border-red-400/20 bg-red-500/10 text-red-200"
                              : "w-full text-zinc-200"
                        }`}
                      >
                        {msg.imageUrl && (
                          <img
                            src={msg.imageUrl}
                            alt="Attached"
                            className="mb-2 max-h-48 rounded-xl border border-white/10 object-cover"
                          />
                        )}
                        {msg.role === "assistant" && !msg.isError ? (
                          <>
                            <ToolTimeline
                              steps={msg.toolSteps}
                              streaming={Boolean(msg.streaming)}
                              ttftMs={msg.ttftMs}
                              fallbackInfo={msg.fallbackInfo}
                            />
                            {msg.content ? (
                              <ChatMarkdown content={msg.content} />
                            ) : msg.streaming ? (
                              <span className="inline-flex items-center gap-2 text-xs text-zinc-400">
                                <RefreshCcw size={13} className="animate-spin" />
                                Thinking...
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <p className="whitespace-pre-wrap">{msg.content}</p>
                        )}

                        {Array.isArray(msg.pendingActions) &&
                          msg.pendingActions.length > 0 && (
                            <ApprovalCard
                              pendingActions={msg.pendingActions}
                              approvalResolved={Boolean(msg.approvalResolved)}
                              approvalDecision={msg.approvalDecision}
                              busy={approvalBusy}
                              onSubmitDecision={(decisionPayload) =>
                                handleApprovalDecision(index, msg, decisionPayload)
                              }
                            />
                          )}
                      </div>
                    </div>
                  ))}

                {approvalBusy && (
                  <div className="flex items-center gap-3 text-xs text-zinc-400">
                    <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-white text-zinc-900">
                      <RefreshCcw size={14} className="animate-spin" />
                    </div>
                    <span>Executing action...</span>
                  </div>
                )}

                <div ref={endRef} />
              </div>
            </div>

            <div className="z-20 w-full shrink-0 px-3 pb-3 pt-4 sm:px-5 sm:pb-4">
              <form
                onSubmit={handleSubmit}
                className={`relative mx-auto w-full max-w-2xl rounded-2xl p-3 transition-colors focus-within:border-white/25 ${darkPanel}`}
              >
                <ComposerSnowCap active={snowEnabled} />
                {showImageInput && (
                  <div className="mb-2 flex items-center gap-2 rounded-xl border border-white/10 bg-black/25 px-2.5 py-1.5">
                    <Input
                      value={imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="Paste public HTTPS image URL (for Instagram post)..."
                      className="h-8 border-0 bg-transparent px-1 text-xs text-white shadow-none placeholder:text-zinc-500 focus-visible:ring-0"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setImageUrl("");
                        setShowImageInput(false);
                      }}
                      className="rounded-lg p-1 text-zinc-500 hover:text-white"
                      aria-label="Remove image URL"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <Textarea
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    selectedAgent
                      ? `Message ${selectedAgent}...`
                      : "Ask me anything..."
                  }
                  className={`min-h-20 resize-none border-0 !bg-transparent px-2 py-1.5 text-sm text-white shadow-none placeholder:text-zinc-500 focus-visible:ring-0 ${hideScrollbar}`}
                />

                <div className="flex items-center justify-between gap-3 pt-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label="Attach image URL"
                      title="Attach public HTTPS image URL"
                      onClick={() => setShowImageInput((prev) => !prev)}
                      className={`size-8 rounded-lg hover:bg-white/10 hover:text-white ${
                        imageUrl
                          ? "bg-pink-500/15 text-pink-300"
                          : "text-zinc-300"
                      }`}
                    >
                      <ImagePlus size={17} />
                    </Button>

                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-8 max-w-52 gap-2 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
                          />
                        }
                      >
                        <Bot size={14} className="shrink-0" />
                        <span className="truncate">
                          {selectedAgent || "Default Chat"}
                        </span>
                        <ChevronDown size={14} />
                      </DropdownMenuTrigger>

                      <DropdownMenuContent
                        align="start"
                        side="top"
                        className={`mb-2 w-60 ${menuContent}`}
                      >
                        <DropdownMenuItem
                          onClick={() => dispatch(setSelectedAgent(""))}
                          className={`cursor-pointer gap-2 ${menuItem}`}
                        >
                          <Workflow
                            size={15}
                            className="shrink-0 text-zinc-400"
                          />
                          <span className="truncate">Default Chat</span>
                          {selectedAgent === "" && (
                            <Check
                              size={14}
                              className="ml-auto text-violet-300"
                            />
                          )}
                        </DropdownMenuItem>

                        {safeAgents.length > 0 && (
                          <DropdownMenuSeparator className={menuSeparator} />
                        )}

                        {safeAgents.length === 0 && (
                          <div className="px-2.5 py-2 text-xs text-zinc-500">
                            No custom agents yet
                          </div>
                        )}

                        {safeAgents.map((agent) => (
                          <DropdownMenuItem
                            key={agent._id}
                            onClick={() =>
                              dispatch(setSelectedAgent(agent.name))
                            }
                            className={`cursor-pointer gap-2 ${menuItem}`}
                          >
                            <Bot
                              size={15}
                              className="shrink-0 text-violet-300"
                            />
                            <span className="truncate">{agent.name}</span>
                            {selectedAgent === agent.name && (
                              <Check
                                size={14}
                                className="ml-auto text-violet-300"
                              />
                            )}
                          </DropdownMenuItem>
                        ))}

                        <DropdownMenuSeparator className={menuSeparator} />

                        <DropdownMenuItem
                          className={menuItem}
                          render={
                            <Link
                              to="/agents/new"
                              className="flex items-center gap-2"
                            />
                          }
                        >
                          <Plus size={15} /> Create New Agent
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div className="flex items-center gap-2">
                    {sending ? (
                      <Button
                        type="button"
                        size="icon"
                        onClick={handleStopGenerating}
                        aria-label="Stop generating"
                        title="Stop generating"
                        className="size-8 shrink-0 rounded-xl border border-red-400/30 bg-red-500/20 text-red-200 hover:bg-red-500/30 hover:text-white"
                      >
                        <Square size={12} className="fill-current" />
                      </Button>
                    ) : (
                      <Button
                        type="submit"
                        size="icon"
                        disabled={!message.trim()}
                        aria-label="Send message"
                        className={`size-8 shrink-0 ${whiteBtn} disabled:bg-white/10 disabled:text-zinc-500`}
                      >
                        <ArrowUpIcon size={16} />
                      </Button>
                    )}
                  </div>
                </div>
              </form>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default Home;
