import api, { notifyUnauthorized, refreshAuthSession } from "@/api";
import {
  delCached,
  delCachedByPrefix,
  getCached,
  setCached,
} from "@/lib/cache";

const API_BASE_URL = (import.meta.env.VITE_SERVER_URL || "http://localhost:8000").replace(
  /\/+$/,
  ""
);

const CONV_LIST_PREFIX = "convs:list:";
const CONV_MSG_PREFIX = "convs:msg:";

// Parse SSE stream frames safely across arbitrary TCP/ReadableStream chunk boundaries
const consumeSseStream = async (response, onEvent) => {
  if (!response.body) {
    throw new Error("Streaming response body is unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const dispatchFrame = (rawFrame) => {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];

    for (const line of lines) {
      if (!line || line.startsWith(":")) continue; // skip keepalive comments
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // Leave plain text payload as-is
    }
    onEvent?.(eventName, parsed);
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex;
    while ((sepIndex = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const match = buffer.match(/\r?\n\r?\n/);
      const sepLen = match ? match[0].length : 2;
      const frame = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + sepLen);
      if (frame.trim()) {
        dispatchFrame(frame);
      }
    }
  }

  // Flush remaining bytes if stream closed cleanly without trailing blank line
  buffer += decoder.decode();
  if (buffer.trim()) {
    dispatchFrame(buffer);
  }
};

const openSsePost = async ({ path, payload, onEvent, signal }) => {
  const url = `${API_BASE_URL}${path}`;

  const doFetch = () =>
    fetch(url, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(payload),
      signal,
    });

  let response = await doFetch();

  // Transparent single-flight 401 refresh & retry before stream begins
  if (response.status === 401) {
    try {
      await refreshAuthSession();
      response = await doFetch();
    } catch (refreshError) {
      notifyUnauthorized();
      throw refreshError;
    }
  }

  if (!response.ok) {
    let errMsg = `Request failed (${response.status})`;
    try {
      const errJson = await response.json();
      if (errJson?.message) errMsg = errJson.message;
    } catch {
      // Ignore JSON parse fallback
    }
    const err = new Error(errMsg);
    err.status = response.status;
    throw err;
  }

  const wrappedOnEvent = (event, data) => {
    if (event === "done" || event === "approval_required") {
      delCachedByPrefix(CONV_LIST_PREFIX);
      if (data?.conversationId) {
        delCached(`${CONV_MSG_PREFIX}${data.conversationId}`);
      }
      delCachedByPrefix("activity:");
      delCachedByPrefix("executions:");
    }
    onEvent?.(event, data);
  };

  await consumeSseStream(response, wrappedOnEvent);
};

export const streamChat = ({ payload, onEvent, signal }) =>
  openSsePost({
    path: "/api/chat/stream",
    payload,
    onEvent,
    signal,
  });

export const streamAgentChat = ({ payload, onEvent, signal }) =>
  openSsePost({
    path: "/api/chat/agent/stream",
    payload,
    onEvent,
    signal,
  });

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
