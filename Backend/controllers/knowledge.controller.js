import mongoose from "mongoose";
import KnowledgeDocument from "../models/knowledgeDocument.model.js";
import Integration from "../models/integration.model.js";
import { SERVICES } from "../config/constants.js";
import {
  getRagConfig,
  getRagMissingEnvVars,
  getVectorStoreProvider,
  isQdrantConfigured,
  isRagConfigured,
} from "../services/rag/config.js";
import {
  browseDriveItems,
  deleteIndexedDocument,
  queueDriveIndexing,
  syncIndexedDocuments,
} from "../services/rag/ingestionService.js";
import { answerWithKnowledgeBase } from "../services/rag/ragService.js";

const sanitizeDocForClient = (doc) => ({
  id: String(doc._id),
  driveFileId: doc.driveFileId,
  folderId: doc.folderId || null,
  name: doc.name,
  mimeType: doc.mimeType,
  fileTypeLabel: doc.fileTypeLabel,
  sourceUrl: doc.sourceUrl || null,
  sizeBytes: doc.sizeBytes ?? null,
  status: doc.status,
  chunkCount: doc.chunkCount || 0,
  pageCount: doc.pageCount ?? null,
  embeddingModel: doc.embeddingModel || null,
  errorMessage: doc.errorMessage || null,
  lastModifiedTime: doc.lastModifiedTime || null,
  lastIndexedAt: doc.lastIndexedAt || null,
  lastSyncedAt: doc.lastSyncedAt || null,
  updatedAt: doc.updatedAt || null,
});

const getDriveConnectionInfo = async (userId) => {
  const conn = await Integration.findOne({
    userId,
    provider: "google",
    services: SERVICES.GOOGLE_DRIVE,
    status: "connected",
  })
    .select("account.email lastUsedAt -_id")
    .lean();

  return {
    connected: Boolean(conn),
    email: conn?.account?.email || null,
  };
};

const ensureRagReadyOrRespond = (res) => {
  if (!isRagConfigured()) {
    const missing = getRagMissingEnvVars();
    res.status(503).json({
      success: false,
      message: `Knowledge Base RAG is not configured on the server. Missing environment variable(s): ${missing.join(", ")}.`,
      missingEnvVars: missing,
    });
    return false;
  }
  return true;
};

/**
 * GET /api/knowledge/status
 * Returns Drive connection status, RAG setup status, and indexed document metrics.
 */
export const getStatus = async (req, res) => {
  try {
    const userId = req.user._id;
    const cfg = getRagConfig();
    const [drive, agg] = await Promise.all([
      getDriveConnectionInfo(userId),
      KnowledgeDocument.aggregate([
        { $match: { userId: new mongoose.Types.ObjectId(userId) } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
            chunks: { $sum: "$chunkCount" },
          },
        },
      ]),
    ]);

    const counts = {
      total: 0,
      completed: 0,
      processing: 0,
      pending: 0,
      failed: 0,
      totalChunks: 0,
    };

    for (const row of agg) {
      counts.total += row.count;
      counts.totalChunks += row.chunks || 0;
      if (row._id in counts) {
        counts[row._id] = row.count;
      }
    }

    res.status(200).json({
      success: true,
      drive,
      rag: {
        configured: isRagConfigured(),
        missingEnvVars: getRagMissingEnvVars(),
        vectorStore: getVectorStoreProvider(),
        embeddingModel: cfg.embeddingModel,
        embeddingDimension: cfg.embeddingDimension,
        chunkSize: cfg.chunkSize,
        chunkOverlap: cfg.chunkOverlap,
        topK: cfg.topK,
      },
      stats: counts,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to load Knowledge Base status.",
    });
  }
};

/**
 * GET /api/knowledge/drive-browser
 * Lists files & folders in the user's connected Google Drive for selection.
 */
export const browseDrive = async (req, res) => {
  try {
    const folderId =
      typeof req.query.folderId === "string" && req.query.folderId.trim()
        ? req.query.folderId.trim()
        : null;
    const query = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 30));

    const items = await browseDriveItems({
      userId: req.user._id,
      folderId,
      query,
      pageSize,
    });

    res.status(200).json({
      success: true,
      items,
    });
  } catch (error) {
    const msg = error?.message || "Failed to browse Google Drive.";
    const status = msg.toLowerCase().includes("not connected") ? 400 : 500;
    res.status(status).json({
      success: false,
      message: msg,
    });
  }
};

/**
 * POST /api/knowledge/index
 * Queues selected Google Drive files and/or folders for background ingestion.
 */
export const indexDocuments = async (req, res) => {
  try {
    if (!ensureRagReadyOrRespond(res)) return;

    const rawFileIds = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
    const rawFolderIds = Array.isArray(req.body?.folderIds) ? req.body.folderIds : [];
    const forceReindex = Boolean(req.body?.forceReindex);

    const fileIds = [
      ...new Set(
        rawFileIds
          .filter((id) => typeof id === "string" && id.trim().length > 0 && id.trim().length <= 150)
          .map((id) => id.trim())
      ),
    ].slice(0, 30);

    const folderIds = [
      ...new Set(
        rawFolderIds
          .filter((id) => typeof id === "string" && id.trim().length > 0 && id.trim().length <= 150)
          .map((id) => id.trim())
      ),
    ].slice(0, 10);

    if (fileIds.length === 0 && folderIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Select at least one Google Drive file or folder to index.",
      });
    }

    const result = await queueDriveIndexing({
      userId: req.user._id,
      fileIds,
      folderIds,
      forceReindex,
    });

    res.status(202).json({
      success: true,
      message:
        result.queued.length > 0
          ? `Queued ${result.queued.length} document(s) for indexing.`
          : "No new supported documents were queued.",
      queued: result.queued,
      skipped: result.skipped,
    });
  } catch (error) {
    const msg = error?.message || "Failed to queue documents for indexing.";
    const status = msg.toLowerCase().includes("not connected") ? 400 : 500;
    res.status(status).json({
      success: false,
      message: msg,
    });
  }
};

/**
 * GET /api/knowledge/documents
 * Returns paginated indexed documents owned by the authenticated user.
 */
export const listDocuments = async (req, res) => {
  try {
    const userId = req.user._id;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 12));
    const statusFilter =
      typeof req.query.status === "string" &&
      ["pending", "processing", "completed", "failed"].includes(req.query.status)
        ? req.query.status
        : null;
    const search =
      typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";

    const filter = { userId };
    if (statusFilter) filter.status = statusFilter;
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.name = { $regex: escaped, $options: "i" };
    }

    const [docs, total] = await Promise.all([
      KnowledgeDocument.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      KnowledgeDocument.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      documents: docs.map(sanitizeDocForClient),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to list indexed documents.",
    });
  }
};

/**
 * GET /api/knowledge/documents/:documentId/status
 * Returns indexing status for a specific document owned by the user.
 */
export const getDocumentStatus = async (req, res) => {
  try {
    const { documentId } = req.params;
    if (!mongoose.isValidObjectId(documentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid document ID.",
      });
    }

    const doc = await KnowledgeDocument.findOne({
      _id: documentId,
      userId: req.user._id,
    }).lean();

    if (!doc) {
      return res.status(404).json({
        success: false,
        message: "Document not found.",
      });
    }

    res.status(200).json({
      success: true,
      document: sanitizeDocForClient(doc),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to fetch document status.",
    });
  }
};

/**
 * DELETE /api/knowledge/documents/:documentId
 * Removes a document record and its corresponding Qdrant vectors.
 */
export const deleteDocument = async (req, res) => {
  try {
    const { documentId } = req.params;
    if (!mongoose.isValidObjectId(documentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid document ID.",
      });
    }

    const existing = await KnowledgeDocument.findOne({
      _id: documentId,
      userId: req.user._id,
    }).lean();

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Document not found.",
      });
    }

    if (
      (existing.chunkCount || 0) > 0 &&
      getVectorStoreProvider() === "qdrant" &&
      !isQdrantConfigured()
    ) {
      return res.status(503).json({
        success: false,
        message:
          "Cannot remove vector data while QDRANT_URL is not configured on the server.",
        missingEnvVars: ["QDRANT_URL"],
      });
    }

    if ((existing.chunkCount || 0) > 0) {
      await deleteIndexedDocument({
        userId: req.user._id,
        documentId: existing._id,
      });
    } else {
      await KnowledgeDocument.deleteOne({
        _id: existing._id,
        userId: req.user._id,
      });
    }

    res.status(200).json({
      success: true,
      message: `Removed "${existing.name}" from your Knowledge Base.`,
      documentId: String(existing._id),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to remove document.",
    });
  }
};

/**
 * POST /api/knowledge/sync
 * Synchronizes selected (or all) indexed documents against Google Drive.
 */
export const syncDocuments = async (req, res) => {
  try {
    if (!ensureRagReadyOrRespond(res)) return;

    const rawIds = Array.isArray(req.body?.documentIds) ? req.body.documentIds : [];
    const documentIds = rawIds.filter((id) => mongoose.isValidObjectId(id));

    const summary = await syncIndexedDocuments({
      userId: req.user._id,
      documentIds: documentIds.length > 0 ? documentIds : null,
    });

    res.status(200).json({
      success: true,
      message: `Synced ${summary.checked} document(s): ${summary.reindexed} updated, ${summary.unchanged} unchanged, ${summary.removed} removed.`,
      summary,
    });
  } catch (error) {
    const msg = error?.message || "Failed to synchronize documents.";
    const status = msg.toLowerCase().includes("not connected") ? 400 : 500;
    res.status(status).json({
      success: false,
      message: msg,
    });
  }
};

/**
 * POST /api/knowledge/chat
 * Natural-language RAG Q&A grounded strictly in the user's indexed Drive documents.
 */
export const knowledgeChat = async (req, res) => {
  try {
    if (!ensureRagReadyOrRespond(res)) return;

    const query =
      typeof req.body?.query === "string" ? req.body.query.trim() : "";
    if (!query) {
      return res.status(400).json({
        success: false,
        message: "Please enter a question to ask your documents.",
      });
    }
    if (query.length > 1000) {
      return res.status(400).json({
        success: false,
        message: "Question must be 1000 characters or fewer.",
      });
    }

    const rawDocIds = Array.isArray(req.body?.documentIds) ? req.body.documentIds : [];
    const documentIds = rawDocIds.filter((id) => mongoose.isValidObjectId(id));
    const history = Array.isArray(req.body?.history)
      ? req.body.history
          .slice(-6)
          .filter(
            (m) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string"
          )
          .map((m) => ({ role: m.role, content: m.content.slice(0, 800) }))
      : [];

    const topK = Number.isInteger(req.body?.topK)
      ? Math.max(1, Math.min(10, req.body.topK))
      : null;

    const result = await answerWithKnowledgeBase({
      userId: req.user._id,
      query,
      topK,
      documentIds: documentIds.length > 0 ? documentIds : null,
      history,
    });

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to answer question from Knowledge Base.",
    });
  }
};
