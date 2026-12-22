import api from "@/api";

export const getActivitySummary = async (days = 30) => {
  const { data } = await api.get(`/api/activity/summary?days=${days}`);
  return data;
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
