import { getRagConfig } from "./config.js";

const sleep = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

const assertVectorDimension = (vector, expectedDim, modelName) => {
  if (!Array.isArray(vector) || vector.length === 0) {
    throw new Error(`Embedding model '${modelName}' returned an empty vector.`);
  }
  if (expectedDim && vector.length !== expectedDim) {
    throw new Error(
      `Embedding dimension mismatch for '${modelName}': expected ${expectedDim}, got ${vector.length}. Never mix incompatible embedding dimensions in one collection.`
    );
  }
};

/**
 * Call Google Gemini Embedding API with batching, taskType separation,
 * retry with exponential backoff on 429/5xx, and strict dimension verification.
 */
const fetchGeminiBatch = async ({
  texts,
  taskType,
  config,
  fetchFn = fetch,
  maxRetries = 2,
}) => {
  if (!config.embeddingApiKey) {
    throw new Error(
      "GEMINI_API_KEY (or GOOGLE_API_KEY) is not configured for embeddings."
    );
  }

  const model = config.embeddingModel;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:batchEmbedContents`;

  const body = {
    requests: texts.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: config.embeddingDimension,
    })),
  };

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const resp = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": config.embeddingApiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        const isRetryable = resp.status === 429 || resp.status >= 500;
        const err = new Error(
          `Embedding API HTTP ${resp.status}: ${errText.slice(0, 240)}`
        );
        err.status = resp.status;
        if (isRetryable && attempt < maxRetries) {
          lastError = err;
          const retryAfter = Number(resp.headers?.get?.("retry-after"));
          const waitMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(10_000, retryAfter * 1000)
              : 700 * Math.pow(2, attempt);
          await sleep(waitMs);
          continue;
        }
        throw err;
      }

      const data = await resp.json();
      const embeddings = data?.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new Error(
          `Embedding API returned ${embeddings?.length || 0} vectors for ${texts.length} inputs.`
        );
      }

      return embeddings.map((item) => {
        const values = item?.values;
        assertVectorDimension(values, config.embeddingDimension, model);
        return values;
      });
    } catch (error) {
      lastError = error;
      const isNetworkErr =
        error?.name === "AbortError" ||
        error?.name === "TimeoutError" ||
        /fetch failed|ECONNRESET|ETIMEDOUT/i.test(error?.message || "");
      if (isNetworkErr && attempt < maxRetries) {
        await sleep(700 * Math.pow(2, attempt));
        continue;
      }
      throw error;
    }
  }

  throw lastError;
};

/**
 * Create an embedding service instance (injectable fetchFn for tests).
 * Includes a bounded in-memory LRU cache for query embeddings so repeated
 * questions skip the Gemini network round-trip.
 */
export const createEmbeddingService = ({
  fetchFn = fetch,
  configProvider = getRagConfig,
  queryCacheTtlMs = 10 * 60_000,
  queryCacheMax = 100,
} = {}) => {
  const queryCache = new Map();

  return {
    getModelInfo() {
      const cfg = configProvider();
      return {
        model: cfg.embeddingModel,
        dimension: cfg.embeddingDimension,
      };
    },

    async embedDocuments(texts = []) {
      if (!texts.length) return [];
      const cfg = configProvider();
      const batchSize = Math.max(1, cfg.embeddingBatchSize);
      const allVectors = [];

      for (let i = 0; i < texts.length; i += batchSize) {
        const slice = texts.slice(i, i + batchSize);
        const vectors = await fetchGeminiBatch({
          texts: slice,
          taskType: "RETRIEVAL_DOCUMENT",
          config: cfg,
          fetchFn,
        });
        allVectors.push(...vectors);
      }

      return allVectors;
    },

    async embedQuery(queryText) {
      const cfg = configProvider();
      const clean = String(queryText || "").trim();
      if (!clean) {
        throw new Error("Search query cannot be empty.");
      }

      const cacheKey = `${cfg.embeddingModel}:${cfg.embeddingDimension}:${clean.toLowerCase()}`;
      const cached = queryCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        // Refresh LRU order
        queryCache.delete(cacheKey);
        queryCache.set(cacheKey, cached);
        return cached.vector;
      }

      const [vector] = await fetchGeminiBatch({
        texts: [clean],
        taskType: "RETRIEVAL_QUERY",
        config: cfg,
        fetchFn,
      });

      if (queryCache.size >= queryCacheMax) {
        const oldestKey = queryCache.keys().next().value;
        if (oldestKey !== undefined) queryCache.delete(oldestKey);
      }
      queryCache.set(cacheKey, {
        vector,
        expiresAt: Date.now() + queryCacheTtlMs,
      });

      return vector;
    },
  };
};

export const defaultEmbeddingService = createEmbeddingService();
