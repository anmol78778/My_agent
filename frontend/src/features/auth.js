import { signOut } from "firebase/auth";
import api from "@/api";
import { auth } from "@/firebase";
import { clearClientCache } from "@/lib/cache";

export const login = async (token, name) => {
  clearClientCache();
  const { data } = await api.post("/api/auth/login", {
    token,
    ...(name ? { name } : {}),
  });
  return data;
};

export const refreshSession = async () => {
  const { data } = await api.post("/api/auth/refresh");
  return data;
};

export const logout = async () => {
  clearClientCache();
  try {
    const { data } = await api.post("/api/auth/logout");
    return data;
  } finally {
    signOut(auth).catch(() => {});
  }
};

export const logoutAllDevices = async () => {
  clearClientCache();
  try {
    const { data } = await api.post("/api/auth/logout-all");
    return data;
  } finally {
    signOut(auth).catch(() => {});
  }
};

export const updateProfile = async (name) => {
  const { data } = await api.patch("/api/auth/profile", { name });
  return data;
};

export const me = async () => {
  const { data } = await api.get("/api/auth/me");
  return data;
};
