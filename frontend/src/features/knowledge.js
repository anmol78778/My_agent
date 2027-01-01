import api from "@/api";

export const getKnowledgeStatus = async () => {
  const { data } = await api.get("/api/knowledge/status");
  return data;
};

export const browseDriveForKnowledge = async ({
  folderId = null,
  q = "",
  pageSize = 30,
} = {}) => {
  const params = new URLSearchParams({ pageSize: String(pageSize) });
  if (folderId) params.set("folderId", folderId);
  if (q.trim()) params.set("q", q.trim());
  const { data } = await api.get(`/api/knowledge/drive-browser?${params.toString()}`);
  return data;
};

export const indexDriveSelection = async ({
  fileIds = [],
  folderIds = [],
  forceReindex = false,
}) => {
  const { data } = await api.post("/api/knowledge/index", {
    fileIds,
    folderIds,
    forceReindex,
  });
  return data;
};

export const getKnowledgeDocuments = async ({
  page = 1,
  limit = 12,
  status = "all",
  search = "",
} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (status && status !== "all") params.set("status", status);
  if (search.trim()) params.set("search", search.trim());
  const { data } = await api.get(`/api/knowledge/documents?${params.toString()}`);
  return data;
};

export const deleteKnowledgeDocument = async (documentId) => {
  const { data } = await api.delete(
    `/api/knowledge/documents/${encodeURIComponent(documentId)}`
  );
  return data;
};

export const syncKnowledgeDocuments = async (documentIds = []) => {
  const { data } = await api.post("/api/knowledge/sync", { documentIds });
  return data;
};

export const getKnowledgeChatHistory = async (scopeKey = "all") => {
  const { data } = await api.get(
    `/api/knowledge/chat/${encodeURIComponent(scopeKey)}`
  );
  return data;
};

export const clearKnowledgeChatHistory = async (scopeKey = "all") => {
  const { data } = await api.delete(
    `/api/knowledge/chat/${encodeURIComponent(scopeKey)}`
  );
  return data;
};

export const askKnowledgeBase = async ({
  query,
  scopeKey = "all",
  history = [],
  documentIds = [],
  topK = 5,
}) => {
  const { data } = await api.post("/api/knowledge/chat", {
    query,
    scopeKey,
    history,
    documentIds,
    topK,
  });
  return data;
};
