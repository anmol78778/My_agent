import { getVectorStoreProvider } from "./config.js";
import { defaultMongoVectorService } from "./mongoVectorService.js";
import { defaultQdrantService } from "./qdrantService.js";

const getActiveStore = () =>
  getVectorStoreProvider() === "qdrant"
    ? defaultQdrantService
    : defaultMongoVectorService;

/**
 * Dynamic vector store facade:
 * Uses MongoDB by default (free, zero card, already connected) and seamlessly
 * switches to Qdrant if VECTOR_STORE=qdrant or QDRANT_URL is configured.
 */
export const defaultVectorStore = {
  ensureCollection: (...args) => getActiveStore().ensureCollection(...args),
  upsertChunks: (...args) => getActiveStore().upsertChunks(...args),
  deleteByDocument: (...args) => getActiveStore().deleteByDocument(...args),
  searchSimilar: (...args) => getActiveStore().searchSimilar(...args),
};
