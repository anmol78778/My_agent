import api from "@/api";
import {
  delCached,
  delCachedByPrefix,
  getCached,
  setCached,
} from "@/lib/cache";

const CONV_LIST_PREFIX = "convs:list:";
const CONV_MSG_PREFIX = "convs:msg:";

export const chat = async (message, sessionId, conversationId) => {
  const { data } = await api.post("/api/chat", {
    message,
    ...(sessionId ? { sessionId } : {}),
    ...(conversationId ? { conversationId } : {}),
  });
  delCachedByPrefix(CONV_LIST_PREFIX);
  if (data?.conversationId) delCached(`${CONV_MSG_PREFIX}${data.conversationId}`);
  delCachedByPrefix("activity:");
  delCachedByPrefix("executions:");
  return data;
};

export const agentChat = async (
  message,
  agent,
  imageUrl,
  sessionId,
  conversationId
) => {
  const { data } = await api.post("/api/chat/agent", {
    message,
    agent,
    ...(imageUrl ? { imageUrl } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(conversationId ? { conversationId } : {}),
  });
  delCachedByPrefix(CONV_LIST_PREFIX);
  if (data?.conversationId) delCached(`${CONV_MSG_PREFIX}${data.conversationId}`);
  delCachedByPrefix("activity:");
  delCachedByPrefix("executions:");
  return data;
};

export const approveAgentAction = async ({
  agent,
  approved,
  reason,
  sessionId,
  conversationId,
  messageId,
  executionId,
  actionId,
  editedFields,
  confirmedFlagKeys,
  actions,
}) => {
  const { data } = await api.post("/api/chat/agent/approve", {
    agent,
    ...(typeof approved === "boolean" ? { approved } : {}),
    ...(reason ? { reason } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(messageId ? { messageId } : {}),
    ...(executionId ? { executionId } : {}),
    ...(actionId ? { actionId } : {}),
    ...(editedFields ? { editedFields } : {}),
    ...(Array.isArray(confirmedFlagKeys) && confirmedFlagKeys.length > 0
      ? { confirmedFlagKeys }
      : {}),
    ...(Array.isArray(actions) ? { actions } : {}),
  });
  delCachedByPrefix(CONV_LIST_PREFIX);
  if (conversationId) delCached(`${CONV_MSG_PREFIX}${conversationId}`);
  delCachedByPrefix("activity:");
  delCachedByPrefix("executions:");
  return data;
};

export const getConversations = async ({
  page = 1,
  limit = 30,
  search = "",
  force = false,
} = {}) => {
  const trimmedSearch = search.trim();
  const cacheKey = `${CONV_LIST_PREFIX}${page}:${limit}`;
  if (!force && !trimmedSearch && page === 1) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }

  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    ...(trimmedSearch ? { search: trimmedSearch } : {}),
  });
  const { data } = await api.get(`/api/chat/conversations?${params.toString()}`);
  if (!trimmedSearch && page === 1) {
    setCached(cacheKey, data, 20_000);
  }
  return data;
};

export const getConversationMessages = async (
  conversationId,
  { force = false } = {}
) => {
  const cacheKey = `${CONV_MSG_PREFIX}${conversationId}`;
  if (!force) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }
  const { data } = await api.get(`/api/chat/conversations/${conversationId}`);
  return setCached(cacheKey, data, 30_000);
};

export const renameConversation = async (conversationId, title) => {
  const { data } = await api.patch(`/api/chat/conversations/${conversationId}`, {
    title,
  });
  delCachedByPrefix(CONV_LIST_PREFIX);
  delCached(`${CONV_MSG_PREFIX}${conversationId}`);
  return data;
};

export const deleteConversation = async (conversationId) => {
  const { data } = await api.delete(`/api/chat/conversations/${conversationId}`);
  delCachedByPrefix(CONV_LIST_PREFIX);
  delCached(`${CONV_MSG_PREFIX}${conversationId}`);
  delCachedByPrefix("activity:");
  return data;
};
