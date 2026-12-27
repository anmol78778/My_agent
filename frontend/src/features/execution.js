import api from "@/api";
import { delCachedByPrefix, getCached, setCached } from "@/lib/cache";

const EXEC_CACHE_PREFIX = "executions:";

export const getExecutionSummary = async (days = 30, { force = false } = {}) => {
  const cacheKey = `${EXEC_CACHE_PREFIX}summary:${days}`;
  if (!force) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }
  const { data } = await api.get(`/api/executions/summary?days=${days}`);
  return setCached(cacheKey, data, 15_000);
};

export const getExecutions = async ({
  page = 1,
  limit = 20,
  status = "all",
  agentName = "all",
  search = "",
} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    ...(status && status !== "all" ? { status } : {}),
    ...(agentName && agentName !== "all" ? { agentName } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const { data } = await api.get(`/api/executions?${params.toString()}`);
  return data;
};

export const getExecutionDetail = async (executionId) => {
  const { data } = await api.get(`/api/executions/${encodeURIComponent(executionId)}`);
  return data;
};

export const retryExecution = async (executionId, note = "") => {
  const { data } = await api.post(
    `/api/executions/${encodeURIComponent(executionId)}/retry`,
    note ? { note } : {}
  );
  delCachedByPrefix(EXEC_CACHE_PREFIX);
  delCachedByPrefix("activity:");
  return data;
};

export const cancelExecution = async (executionId, reason = "Cancelled by user") => {
  const { data } = await api.post(
    `/api/executions/${encodeURIComponent(executionId)}/cancel`,
    { reason }
  );
  delCachedByPrefix(EXEC_CACHE_PREFIX);
  return data;
};
