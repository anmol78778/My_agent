import api from "@/api";
import { delCached, getCached, setCached } from "@/lib/cache";

const INTEGRATIONS_KEY = "integrations:all";

export const getIntegrations = async ({ force = false } = {}) => {
  if (!force) {
    const cached = getCached(INTEGRATIONS_KEY);
    if (cached) return cached;
  }
  const { data } = await api.get("/api/integrations/all");
  return setCached(INTEGRATIONS_KEY, data, 60_000);
};

export const connectGoogle = async () => {
  delCached(INTEGRATIONS_KEY);
  const { data } = await api.get("/api/integrations/google/connect");
  return data;
};

export const connectInstagram = async () => {
  delCached(INTEGRATIONS_KEY);
  const { data } = await api.get("/api/integrations/instagram/connect");
  return data;
};

export const disconnectGoogle = async () => {
  const { data } = await api.delete("/api/integrations/google/disconnect");
  delCached(INTEGRATIONS_KEY);
  return data;
};

export const disconnectInstagram = async () => {
  const { data } = await api.delete("/api/integrations/instagram/disconnect");
  delCached(INTEGRATIONS_KEY);
  return data;
};
