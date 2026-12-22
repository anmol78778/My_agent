import api from "@/api";

export const createAgent = async ({
  name,
  knowledgeBase,
  instructions,
  tools,
}) => {
  const { data } = await api.post("/api/agent/create", {
    name,
    knowledgeBase,
    instructions,
    tools,
  });
  return data;
};

export const getAllAgents = async () => {
  const { data } = await api.get("/api/agent/all");
  return data;
};

export const getAgentById = async (id) => {
  const { data } = await api.get(`/api/agent/${id}`);
  return data;
};

export const updateAgent = async (id, payload) => {
  const { data } = await api.put(`/api/agent/${id}`, payload);
  return data;
};

export const deleteAgent = async (id) => {
  const { data } = await api.delete(`/api/agent/${id}`);
  return data;
};
