import api from "@/api";
import { getCached, setCached } from "@/lib/cache";

export const getActivitySummary = async (days = 30, { force = false } = {}) => {
  const cacheKey = `activity:summary:${days}`;
  if (!force) {
    const cached = getCached(cacheKey);
    if (cached) return cached;
  }
  const { data } = await api.get(`/api/activity/summary?days=${days}`);
  return setCached(cacheKey, data, 30_000);
};

export const getActivityLogs = async ({
  page = 1,
  limit = 20,
  status = "",
  action = "",
  search = "",
} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    ...(status && status !== "all" ? { status } : {}),
    ...(action && action !== "all" ? { action } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const { data } = await api.get(`/api/activity/logs?${params.toString()}`);
  return data;
};
