import Redis from "ioredis";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

const KEY_PREFIX = "automateai:";

// Derive Upstash REST endpoint & token from explicit env vars OR automatically from REDIS_URL (*.upstash.io)
const resolveUpstashRestConfig = () => {
  const explicitUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const explicitToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (explicitUrl && explicitToken) {
    return {
      url: explicitUrl.replace(/\/+$/, ""),
      token: explicitToken,
    };
  }

  const redisUrl = process.env.REDIS_URL?.trim();
  if (!redisUrl) return null;

  try {
    const parsed = new URL(redisUrl);
    if (parsed.hostname.endsWith(".upstash.io") && parsed.password) {
      return {
        url: `https://${parsed.hostname}`,
        token: decodeURIComponent(parsed.password),
      };
    }
  } catch {
    return null;
  }
  return null;
};

// Lightweight zero-dependency Upstash Redis REST client (runs over HTTPS port 443)
class UpstashRestClient {
  constructor({ url, token }) {
    this.url = url;
    this.token = token;
  }

  async command(args) {
    const resp = await fetch(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10000),
    });

    if (!resp.ok) {
      throw new Error(`Upstash REST HTTP ${resp.status}`);
    }

    const data = await resp.json();
    if (data?.error) {
      throw new Error(data.error);
    }
    return data?.result;
  }

  ping() {
    return this.command(["PING"]);
  }

  get(key) {
    return this.command(["GET", key]);
  }

  set(key, value, ttlSeconds) {
    return this.command(["SET", key, value, "EX", ttlSeconds]);
  }

  del(...keys) {
    if (!keys.length) return Promise.resolve(0);
    return this.command(["DEL", ...keys]);
  }

  scan(cursor, pattern, count = 100) {
    return this.command(["SCAN", cursor, "MATCH", pattern, "COUNT", count]);
  }
}

// Fast bounded in-memory LRU+TTL L1 cache & fallback
class MemoryTTLCache {
  constructor({ maxEntries = 500 } = {}) {
    this.maxEntries = maxEntries;
    this.store = new Map();
    const timer = setInterval(() => this.pruneExpired(), 120_000);
    timer.unref?.();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = 60_000) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  del(key) {
    this.store.delete(key);
  }

  delByPrefix(prefix) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  pruneExpired() {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) this.store.delete(key);
    }
  }

  clear() {
    this.store.clear();
  }

  size() {
    return this.store.size;
  }
}

class HybridCache {
  constructor() {
    this.memory = new MemoryTTLCache({ maxEntries: 500 });
    this.redis = null;
    this.redisConnected = false;
    this.upstash = null;
    this.upstashConnected = false;
    this.redisUrl = process.env.REDIS_URL?.trim() || "";
    this.redisConfigured = Boolean(this.redisUrl);
    this.hits = 0;
    this.misses = 0;

    const restConfig = resolveUpstashRestConfig();
    if (restConfig) {
      // Use HTTPS REST (port 443) for Upstash so firewalls blocking port 6379 never break Redis
      this.redisConfigured = true;
      this.upstash = new UpstashRestClient(restConfig);
      this.verifyUpstash();
      // Periodically re-check if Upstash drops due to a transient network blip
      const retryTimer = setInterval(() => {
        if (!this.upstashConnected) this.verifyUpstash();
      }, 30_000);
      retryTimer.unref?.();
    } else if (this.redisUrl) {
      this.initRedisTcp(this.redisUrl);
    }
  }

  async verifyUpstash() {
    if (!this.upstash) return false;
    if (this._verifyingUpstash) return this._verifyingUpstash;
    this._verifyingUpstash = (async () => {
      try {
        const pong = await this.upstash.ping();
        if (pong === "PONG") {
          if (!this.upstashConnected) {
            console.log("[Cache] Upstash Redis (HTTPS REST) connected successfully");
          }
          this.upstashConnected = true;
          return true;
        }
      } catch (err) {
        this.upstashConnected = false;
        console.warn(
          "[Cache] Upstash Redis REST unavailable, using memory cache:",
          err.message
        );
      } finally {
        this._verifyingUpstash = null;
      }
      return false;
    })();
    return this._verifyingUpstash;
  }

  initRedisTcp(url) {
    try {
      this.redis = new Redis(url, {
        maxRetriesPerRequest: 1,
        connectTimeout: 5000,
        enableOfflineQueue: false,
        lazyConnect: false,
        retryStrategy: (times) => {
          if (times > 8) return null;
          return Math.min(times * 500, 5000);
        },
        ...(url.startsWith("rediss://") ? { tls: {} } : {}),
      });

      this.redis.on("ready", () => {
        this.redisConnected = true;
        console.log("[Cache] Redis TCP connected successfully");
      });

      this.redis.on("close", () => {
        this.redisConnected = false;
      });

      this.redis.on("error", (err) => {
        if (this.redisConnected) {
          console.warn("[Cache] Redis TCP error, falling back to memory:", err.message);
        }
        this.redisConnected = false;
      });
    } catch (err) {
      console.warn("[Cache] Could not initialize Redis TCP:", err.message);
      this.redis = null;
      this.redisConnected = false;
    }
  }

  fullKey(key) {
    return `${KEY_PREFIX}${key}`;
  }

  async get(key) {
    // 1. L1 fast in-memory check (0ms)
    const memVal = this.memory.get(key);
    if (memVal !== undefined) {
      this.hits += 1;
      return memVal;
    }

    // 2. L2 Redis TCP
    if (this.redis && this.redisConnected) {
      try {
        const raw = await this.redis.get(this.fullKey(key));
        if (raw !== null) {
          const parsed = JSON.parse(raw);
          this.memory.set(key, parsed, 30_000);
          this.hits += 1;
          return parsed;
        }
        this.misses += 1;
        return undefined;
      } catch {
        this.redisConnected = false;
      }
    }

    // 3. L2 Upstash Redis HTTPS REST (port 443)
    if (this.upstash && this.upstashConnected) {
      try {
        const raw = await this.upstash.get(this.fullKey(key));
        if (raw !== null && raw !== undefined) {
          const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
          this.memory.set(key, parsed, 30_000);
          this.hits += 1;
          return parsed;
        }
        this.misses += 1;
        return undefined;
      } catch (err) {
        console.warn("[Cache] Upstash GET failed:", err.message);
        this.upstashConnected = false;
      }
    }

    this.misses += 1;
    return undefined;
  }

  async set(key, value, ttlMs = 60_000) {
    const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
    this.memory.set(key, value, ttlMs);

    const serialized = JSON.stringify(value);

    if (this.redis && this.redisConnected) {
      try {
        await this.redis.set(this.fullKey(key), serialized, "EX", ttlSeconds);
        return value;
      } catch {
        this.redisConnected = false;
      }
    }

    if (this.upstash && this.upstashConnected) {
      try {
        await this.upstash.set(this.fullKey(key), serialized, ttlSeconds);
      } catch (err) {
        console.warn("[Cache] Upstash SET failed:", err.message);
        this.upstashConnected = false;
      }
    }

    return value;
  }

  async del(key) {
    this.memory.del(key);

    if (this.redis && this.redisConnected) {
      try {
        await this.redis.del(this.fullKey(key));
      } catch {
        this.redisConnected = false;
      }
    }

    if (this.upstash && this.upstashConnected) {
      try {
        await this.upstash.del(this.fullKey(key));
      } catch {
        this.upstashConnected = false;
      }
    }
  }

  // Non-blocking SCAN-based prefix invalidation (never uses KEYS *)
  async delByPrefix(prefix) {
    this.memory.delByPrefix(prefix);
    const matchPattern = `${KEY_PREFIX}${prefix}*`;

    if (this.redis && this.redisConnected) {
      try {
        let cursor = "0";
        do {
          const [nextCursor, keys] = await this.redis.scan(
            cursor,
            "MATCH",
            matchPattern,
            "COUNT",
            100
          );
          cursor = nextCursor;
          if (keys.length > 0) {
            await this.redis.del(...keys);
          }
        } while (cursor !== "0");
      } catch {
        this.redisConnected = false;
      }
    }

    if (this.upstash && this.upstashConnected) {
      try {
        let cursor = "0";
        do {
          const result = await this.upstash.scan(cursor, matchPattern, 100);
          const [nextCursor, keys] = Array.isArray(result) ? result : ["0", []];
          cursor = String(nextCursor);
          if (Array.isArray(keys) && keys.length > 0) {
            await this.upstash.del(...keys);
          }
        } while (cursor !== "0");
      } catch {
        this.upstashConnected = false;
      }
    }
  }

  async getOrSet(key, ttlMs, loader) {
    const cached = await this.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const value = await loader();
    if (value !== undefined && value !== null) {
      await this.set(key, value, ttlMs);
    }
    return value;
  }

  clear() {
    this.memory.clear();
  }

  async close() {
    if (this.redis) {
      try {
        await this.redis.quit();
      } catch {
        this.redis.disconnect();
      }
      this.redisConnected = false;
    }
  }

  stats() {
    const total = this.hits + this.misses;
    const mode = this.redisConnected
      ? "redis-tcp"
      : this.upstashConnected
        ? "upstash-rest"
        : "memory";

    return {
      mode,
      redisConfigured: this.redisConfigured,
      redisConnected: this.redisConnected || this.upstashConnected,
      memoryEntries: this.memory.size(),
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? `${Math.round((this.hits / total) * 100)}%` : "0%",
    };
  }
}

export const appCache = new HybridCache();

export const CACHE_KEYS = {
  user: (userId) => `user:${userId}`,
  agents: (userId) => `agents:${userId}`,
  integrations: (userId) => `integrations:${userId}`,
  liveConnections: (userId) => `live_conn:${userId}`,
  activityPrefix: (userId) => `activity:${userId}:`,
  conversationsPrefix: (userId) => `convs:${userId}:`,
  executionsPrefix: (userId) => `execs:${userId}:`,
};

export const invalidateUserIntegrations = (userId) => {
  const id = String(userId);
  appCache.del(CACHE_KEYS.integrations(id)).catch(() => { });
  appCache.del(CACHE_KEYS.liveConnections(id)).catch(() => { });
};

export const invalidateUserConversations = (userId) => {
  appCache
    .delByPrefix(CACHE_KEYS.conversationsPrefix(String(userId)))
    .catch(() => { });
};

export const invalidateUserActivity = (userId) => {
  appCache
    .delByPrefix(CACHE_KEYS.activityPrefix(String(userId)))
    .catch(() => { });
};

export const invalidateUserExecutions = (userId) => {
  appCache
    .delByPrefix(CACHE_KEYS.executionsPrefix(String(userId)))
    .catch(() => { });
};

export const closeCache = () => appCache.close();
