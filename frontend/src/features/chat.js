import api from "@/api";

export const chat = async (message, sessionId) => {
  const { data } = await api.post("/api/chat", {
    message,
    ...(sessionId ? { sessionId } : {}),
  });
  return data;
};

export const agentChat = async (message, agent, imageUrl, sessionId) => {
  const { data } = await api.post("/api/chat/agent", {
    message,
    agent,
    ...(imageUrl ? { imageUrl } : {}),
    ...(sessionId ? { sessionId } : {}),
  });
  return data;
};

export const approveAgentAction = async ({
  agent,
  approved,
  reason,
  sessionId,
}) => {
  const { data } = await api.post("/api/chat/agent/approve", {
    agent,
    approved,
    ...(reason ? { reason } : {}),
    ...(sessionId ? { sessionId } : {}),
  });
  return data;
};
