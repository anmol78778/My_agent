import crypto from "node:crypto";
import { getRagConfig } from "./config.js";

// Deterministic UUID v4-formatted ID derived from userId + documentId + chunkIndex
// so re-indexing or retries cleanly overwrite existing chunk points in Qdrant
export const buildPointId = (userId, documentId, chunkIndex) => {
  const hash = crypto
    .createHash("sha256")
    .update(`${userId}:${documentId}:${chunkIndex}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

const cosineSimilarity = (a, b) => {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
};

/**
 * Production Qdrant HTTPS REST client (works over port 443 without extra SDK bloat).
 * Enforces strict userId payload filtering on EVERY search and delete operation.
 */
export const createQdrantService = ({
  fetchFn = fetch,
  configProvider = getRagConfig,
} = {}) => {
  let ensuredKey = null;

  const request = async (path, { method = "GET", body = undefined } = {}) => {
    const cfg = configProvider();
    if (!cfg.qdrantUrl) {
      throw new Error("QDRANT_URL is not configured.");
    }
    const headers = { "Content-Type": "application/json" };
    if (cfg.qdrantApiKey) {
      headers["api-key"] = cfg.qdrantApiKey;
    }

    const resp = await fetchFn(`${cfg.qdrantUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(25_000),
    });

    if (resp.status === 404) {
      return { ok: false, status: 404, data: null };
    }

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const msg = data?.status?.error || data?.message || `Qdrant HTTP ${resp.status}`;
      const err = new Error(msg);
      err.status = resp.status;
      throw err;
    }
    return { ok: true, status: resp.status, data };
  };

  return {
    async ensureCollection(dimensionOverride = null) {
      const cfg = configProvider();
      const collection = cfg.qdrantCollection;
      const expectedDim = dimensionOverride || cfg.embeddingDimension;
      const key = `${cfg.qdrantUrl}:${collection}:${expectedDim}`;
      if (ensuredKey === key) return true;

      const existing = await request(`/collections/${encodeURIComponent(collection)}`);
      if (existing.ok) {
        const vecCfg = existing.data?.result?.config?.params?.vectors;
        const actualDim = typeof vecCfg?.size === "number" ? vecCfg.size : null;
        if (actualDim && actualDim !== expectedDim) {
          throw new Error(
            `Qdrant collection '${collection}' dimension mismatch: collection uses ${actualDim}, current EMBEDDING_DIMENSION is ${expectedDim}. Use a separate collection name or matching dimension.`
          );
        }
      } else {
        await request(`/collections/${encodeURIComponent(collection)}`, {
          method: "PUT",
          body: {
            vectors: {
              size: expectedDim,
              distance: "Cosine",
            },
          },
        });
      }

      // Ensure payload keyword indexes for fast & strict tenant/document filtering
      for (const field of ["userId", "documentId", "embeddingModel"]) {
        await request(`/collections/${encodeURIComponent(collection)}/index`, {
          method: "PUT",
          body: { field_name: field, field_schema: "keyword" },
        }).catch(() => {});
      }

      ensuredKey = key;
      return true;
    },

    async upsertChunks({ userId, documentId, chunks, vectors, embeddingModel }) {
      if (!chunks.length) return 0;
      const cfg = configProvider();
      await this.ensureCollection(vectors[0]?.length || cfg.embeddingDimension);

      const points = chunks.map((chunk, idx) => ({
        id: buildPointId(userId, documentId, chunk.metadata.chunkIndex),
        vector: vectors[idx],
        payload: {
          ...chunk.metadata,
          userId: String(userId),
          documentId: String(documentId),
          embeddingModel,
          text: chunk.text,
        },
      }));

      // Batch upserts in chunks of 64 points
      const batchSize = 64;
      for (let i = 0; i < points.length; i += batchSize) {
        await request(
          `/collections/${encodeURIComponent(cfg.qdrantCollection)}/points?wait=true`,
          {
            method: "PUT",
            body: { points: points.slice(i, i + batchSize) },
          }
        );
      }

      return points.length;
    },

    async deleteByDocument({ userId, documentId }) {
      const cfg = configProvider();
      if (!userId || !documentId) {
        throw new Error("Both userId and documentId are required to delete vectors.");
      }
      const res = await request(
        `/collections/${encodeURIComponent(cfg.qdrantCollection)}/points/delete?wait=true`,
        {
          method: "POST",
          body: {
            filter: {
              must: [
                { key: "userId", match: { value: String(userId) } },
                { key: "documentId", match: { value: String(documentId) } },
              ],
            },
          },
        }
      );
      return res.ok;
    },

    async searchSimilar({
      userId,
      queryVector,
      topK = 5,
      scoreThreshold = 0.35,
      documentIds = null,
      embeddingModel = null,
    }) {
      if (!userId) {
        throw new Error("userId is required for tenant-isolated RAG search.");
      }
      const cfg = configProvider();
      await this.ensureCollection(queryVector.length);

      // MANDATORY server-side tenant isolation filter
      const must = [{ key: "userId", match: { value: String(userId) } }];
      if (embeddingModel) {
        must.push({ key: "embeddingModel", match: { value: embeddingModel } });
      }
      if (Array.isArray(documentIds) && documentIds.length > 0) {
        must.push({
          key: "documentId",
          match: { any: documentIds.map(String) },
        });
      }

      const res = await request(
        `/collections/${encodeURIComponent(cfg.qdrantCollection)}/points/search`,
        {
          method: "POST",
          body: {
            vector: queryVector,
            limit: topK,
            with_payload: true,
            ...(scoreThreshold > 0 ? { score_threshold: scoreThreshold } : {}),
            filter: { must },
          },
        }
      );

      if (!res.ok) return [];
      const hits = Array.isArray(res.data?.result) ? res.data.result : [];
      return hits.map((hit) => ({
        id: hit.id,
        score: hit.score,
        text: hit.payload?.text || "",
        metadata: {
          userId: hit.payload?.userId,
          documentId: hit.payload?.documentId,
          documentName: hit.payload?.documentName || "Untitled",
          mimeType: hit.payload?.mimeType || "",
          pageNumber:
            typeof hit.payload?.pageNumber === "number"
              ? hit.payload.pageNumber
              : null,
          chunkIndex: hit.payload?.chunkIndex ?? 0,
          sourceUrl: hit.payload?.sourceUrl || null,
          lastModifiedTime: hit.payload?.lastModifiedTime || null,
        },
      }));
    },
  };
};

/**
 * In-memory vector store implementing the exact same QdrantService interface
 * (strict userId filtering, cosine similarity, upsert/delete) for automated tests.
 */
export const createMemoryQdrantService = () => {
  const points = new Map();

  return {
    async ensureCollection() {
      return true;
    },
    async upsertChunks({ userId, documentId, chunks, vectors, embeddingModel }) {
      for (let i = 0; i < chunks.length; i += 1) {
        const id = buildPointId(userId, documentId, chunks[i].metadata.chunkIndex);
        points.set(id, {
          id,
          vector: vectors[i],
          payload: {
            ...chunks[i].metadata,
            userId: String(userId),
            documentId: String(documentId),
            embeddingModel,
            text: chunks[i].text,
          },
        });
      }
      return chunks.length;
    },
    async deleteByDocument({ userId, documentId }) {
      for (const [id, pt] of points.entries()) {
        if (
          pt.payload.userId === String(userId) &&
          pt.payload.documentId === String(documentId)
        ) {
          points.delete(id);
        }
      }
      return true;
    },
    async searchSimilar({
      userId,
      queryVector,
      topK = 5,
      scoreThreshold = 0.35,
      documentIds = null,
      embeddingModel = null,
    }) {
      if (!userId) throw new Error("userId is required");
      const docSet =
        Array.isArray(documentIds) && documentIds.length > 0
          ? new Set(documentIds.map(String))
          : null;

      const results = [];
      for (const pt of points.values()) {
        if (pt.payload.userId !== String(userId)) continue;
        if (embeddingModel && pt.payload.embeddingModel !== embeddingModel) continue;
        if (docSet && !docSet.has(pt.payload.documentId)) continue;

        const score = cosineSimilarity(queryVector, pt.vector);
        if (score >= scoreThreshold) {
          results.push({
            id: pt.id,
            score,
            text: pt.payload.text,
            metadata: { ...pt.payload },
          });
        }
      }

      results.sort((a, b) => b.score - a.score);
      return results.slice(0, topK);
    },
    countPoints() {
      return points.size;
    },
  };
};

export const defaultQdrantService = createQdrantService();
