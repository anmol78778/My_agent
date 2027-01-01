import KnowledgeChunk from "../../models/knowledgeChunk.model.js";

const cosineSimilarity = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

/**
 * MongoDB-backed vector store implementing the exact same interface as qdrantService.
 * Requires zero extra accounts, API keys, or credit cards — reuses AutomateAI's existing MongoDB.
 */
export const createMongoVectorService = ({ chunkModel = KnowledgeChunk } = {}) => ({
  async ensureCollection() {
    return true;
  },

  async upsertChunks({ userId, documentId, chunks, vectors, embeddingModel }) {
    if (!Array.isArray(chunks) || chunks.length === 0) return 0;
    if (chunks.length !== vectors.length) {
      throw new Error("Chunk count does not match embedding vector count.");
    }

    const ops = chunks.map((chunk, i) => {
      const vec = vectors[i];
      const meta = chunk.metadata || {};
      return {
        updateOne: {
          filter: {
            userId,
            documentId,
            chunkIndex: meta.chunkIndex ?? i,
          },
          update: {
            $set: {
              text: chunk.text,
              vector: vec,
              embeddingModel,
              embeddingDimension: Array.isArray(vec) ? vec.length : 0,
              documentName: meta.documentName || "Untitled",
              mimeType: meta.mimeType || "",
              pageNumber:
                typeof meta.pageNumber === "number" ? meta.pageNumber : null,
              sourceUrl: meta.sourceUrl || null,
              lastModifiedTime: meta.lastModifiedTime || null,
            },
          },
          upsert: true,
        },
      };
    });

    await chunkModel.bulkWrite(ops, { ordered: false });
    return chunks.length;
  },

  async deleteByDocument({ userId, documentId }) {
    if (!userId || !documentId) {
      throw new Error("userId and documentId are required for vector deletion.");
    }
    await chunkModel.deleteMany({ userId, documentId });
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
    // Mandatory tenant isolation at the database query layer
    if (!userId) {
      throw new Error("userId is required for vector search.");
    }
    if (!Array.isArray(queryVector) || queryVector.length === 0) {
      return [];
    }

    const filter = { userId };
    if (embeddingModel) {
      filter.embeddingModel = embeddingModel;
    }
    if (Array.isArray(documentIds) && documentIds.length > 0) {
      filter.documentId = { $in: documentIds };
    }

    const rows = await chunkModel
      .find(filter)
      .select(
        "userId documentId chunkIndex text vector documentName mimeType pageNumber sourceUrl lastModifiedTime"
      )
      .lean();

    const scored = [];
    for (const row of rows) {
      if (!Array.isArray(row.vector) || row.vector.length !== queryVector.length) {
        continue;
      }
      const score = cosineSimilarity(queryVector, row.vector);
      if (score >= scoreThreshold) {
        scored.push({
          id: String(row._id),
          score,
          text: row.text || "",
          metadata: {
            userId: String(row.userId),
            documentId: String(row.documentId),
            documentName: row.documentName || "Untitled",
            mimeType: row.mimeType || "",
            pageNumber:
              typeof row.pageNumber === "number" ? row.pageNumber : null,
            chunkIndex: row.chunkIndex ?? 0,
            sourceUrl: row.sourceUrl || null,
            lastModifiedTime: row.lastModifiedTime || null,
          },
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  },
});

export const defaultMongoVectorService = createMongoVectorService();
