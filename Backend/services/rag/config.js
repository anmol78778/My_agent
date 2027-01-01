const clampInt = (raw, fallback, min, max) => {
  const num = Number.parseInt(raw, 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
};

const clampFloat = (raw, fallback, min, max) => {
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
};

export const getRagConfig = () => ({
  chunkSize: clampInt(process.env.RAG_CHUNK_SIZE, 1000, 300, 4000),
  chunkOverlap: clampInt(process.env.RAG_CHUNK_OVERLAP, 200, 0, 800),
  topK: clampInt(process.env.RAG_TOP_K, 5, 1, 20),
  scoreThreshold: clampFloat(process.env.RAG_SCORE_THRESHOLD, 0.35, 0, 1),
  maxFileSizeBytes: clampInt(
    process.env.RAG_MAX_FILE_SIZE_MB,
    15,
    1,
    50
  ) * 1024 * 1024,
  maxChunksPerDoc: clampInt(process.env.RAG_MAX_CHUNKS_PER_DOC, 250, 10, 1000),
  maxFilesPerFolder: clampInt(process.env.RAG_MAX_FILES_PER_FOLDER, 30, 1, 100),
  embeddingModel: (
    process.env.EMBEDDING_MODEL || "gemini-embedding-001"
  ).trim(),
  embeddingDimension: clampInt(process.env.EMBEDDING_DIMENSION, 768, 64, 3072),
  embeddingBatchSize: clampInt(process.env.EMBEDDING_BATCH_SIZE, 32, 1, 100),
  embeddingApiKey: (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim(),
  qdrantUrl: (process.env.QDRANT_URL || "").trim().replace(/\/+$/, ""),
  qdrantApiKey: (process.env.QDRANT_API_KEY || "").trim(),
  qdrantCollection: (
    process.env.QDRANT_COLLECTION || "automateai_drive_knowledge"
  ).trim(),
});

export const getVectorStoreProvider = () => {
  const explicit = (process.env.VECTOR_STORE || "").trim().toLowerCase();
  if (explicit === "qdrant") return "qdrant";
  if (explicit === "mongodb" || explicit === "mongo") return "mongodb";
  // Auto-select Qdrant only when QDRANT_URL is set; otherwise default to MongoDB (free, no card)
  return (process.env.QDRANT_URL || "").trim() ? "qdrant" : "mongodb";
};

export const isEmbeddingConfigured = () => Boolean(getRagConfig().embeddingApiKey);
export const isQdrantConfigured = () => Boolean(getRagConfig().qdrantUrl);
export const isVectorStoreConfigured = () =>
  getVectorStoreProvider() === "qdrant" ? isQdrantConfigured() : true;
export const isRagConfigured = () =>
  isEmbeddingConfigured() && isVectorStoreConfigured();

export const getRagMissingEnvVars = () => {
  const missing = [];
  if (!isEmbeddingConfigured()) missing.push("GEMINI_API_KEY");
  if (getVectorStoreProvider() === "qdrant" && !isQdrantConfigured()) {
    missing.push("QDRANT_URL");
  }
  return missing;
};
