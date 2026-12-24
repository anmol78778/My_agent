// Lightweight in-memory client SWR cache (strictly cleared on login/logout)

const store = new Map();
const MAX_ENTRIES = 120;

export const getCached = (key) => {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    store.delete(key);
    return undefined;
  }
  return entry.value;
};

export const setCached = (key, value, ttlMs = 30_000) => {
  if (store.has(key)) {
    store.delete(key);
  } else if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
  return value;
};

export const delCached = (key) => {
  store.delete(key);
};

export const delCachedByPrefix = (prefix) => {
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
};

export const clearClientCache = () => {
  store.clear();
};
