import api from "@/api";

export const chat = async (message, sessionId, conversationId) => {
  const { data } = await api.post("/api/chat", {
    message,
    ...(sessionId ? { sessionId } : {}),
    ...(conversationId ? { conversationId } : {}),
  });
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
  return data;
};

export const approveAgentAction = async ({
  agent,
  approved,
  reason,
  sessionId,
  conversationId,
  messageId,
}) => {
  const { data } = await api.post("/api/chat/agent/approve", {
    agent,
    approved,
    ...(reason ? { reason } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(conversationId ? { conversationId } : {}),
    ...(messageId ? { messageId } : {}),
  });
  return data;
};

export const getConversations = async ({
  page = 1,
  limit = 30,
  search = "",
} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const { data } = await api.get(`/api/chat/conversations?${params.toString()}`);
  return data;
};

export const getConversationMessages = async (conversationId) => {
  const { data } = await api.get(`/api/chat/conversations/${conversationId}`);
  return data;
};

export const renameConversation = async (conversationId, title) => {
  const { data } = await api.patch(`/api/chat/conversations/${conversationId}`, {
    title,
  });
  return data;
};

export const deleteConversation = async (conversationId) => {
  const { data } = await api.delete(`/api/chat/conversations/${conversationId}`);
  return data;
};
