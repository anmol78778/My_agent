import mongoose from "mongoose";
import crypto from "node:crypto";
import KnowledgeDocument from "../models/knowledgeDocument.model.js";
import KnowledgeChat from "../models/knowledgeChat.model.js";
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

const sanitizeDocForClient = (doc, chatCountsMap = null) => ({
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
  chatMessageCount: chatCountsMap ? chatCountsMap.get(String(doc._id)) || 0 : 0,
  lastModifiedTime: doc.lastModifiedTime || null,
  lastIndexedAt: doc.lastIndexedAt || null,
  lastSyncedAt: doc.lastSyncedAt || null,
  updatedAt: doc.updatedAt || null,
});

const MAX_PERSISTED_CHAT_MESSAGES = 60;

const resolveChatScope = async ({ userId, rawScopeKey }) => {
  const cleaned = String(rawScopeKey || "all").trim();
  if (!cleaned || cleaned === "all") {
    return {
      ok: true,
      scopeKey: "all",
      documentId: null,
      documentName: "All Indexed Docs",
    };
  }
  if (!mongoose.isValidObjectId(cleaned)) {
    return { ok: false, status: 400, message: "Invalid document chat ID." };
  }
  const doc = await KnowledgeDocument.findOne({ _id: cleaned, userId })
    .select("_id name status")
    .lean();
  if (!doc) {
    return { ok: false, status: 404, message: "Document not found." };
  }
  return {
    ok: true,
    scopeKey: String(doc._id),
    documentId: doc._id,
    documentName: doc.name || "Untitled",
  };
};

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

    const [docs, total, chatAgg] = await Promise.all([
      KnowledgeDocument.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      KnowledgeDocument.countDocuments(filter),
      KnowledgeChat.find({ userId })
        .select("scopeKey messageCount -_id")
        .lean(),
    ]);

    const chatCountsMap = new Map(
      chatAgg.map((row) => [String(row.scopeKey), row.messageCount || 0])
    );

    res.status(200).json({
      success: true,
      documents: docs.map((d) => sanitizeDocForClient(d, chatCountsMap)),
      allChatMessageCount: chatCountsMap.get("all") || 0,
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

    await Promise.all([
      (existing.chunkCount || 0) > 0
        ? deleteIndexedDocument({
            userId: req.user._id,
            documentId: existing._id,
          })
        : KnowledgeDocument.deleteOne({
            _id: existing._id,
            userId: req.user._id,
          }),
      KnowledgeChat.deleteOne({
        userId: req.user._id,
        scopeKey: String(existing._id),
      }),
    ]);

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
 * GET /api/knowledge/chat/:scopeKey
 * Returns persisted chat history for a single document (scopeKey = documentId) or "all".
 */
export const getKnowledgeChatHistory = async (req, res) => {
  try {
    const scope = await resolveChatScope({
      userId: req.user._id,
      rawScopeKey: req.params.scopeKey,
    });
    if (!scope.ok) {
      return res.status(scope.status).json({
        success: false,
        message: scope.message,
      });
    }

    const thread = await KnowledgeChat.findOne({
      userId: req.user._id,
      scopeKey: scope.scopeKey,
    })
      .select("scopeKey documentName messages messageCount lastMessageAt -_id")
      .lean();

    res.status(200).json({
      success: true,
      scopeKey: scope.scopeKey,
      documentName: scope.documentName,
      messages: thread?.messages || [],
      messageCount: thread?.messageCount || 0,
      lastMessageAt: thread?.lastMessageAt || null,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to load document chat history.",
    });
  }
};

/**
 * DELETE /api/knowledge/chat/:scopeKey
 * Clears persisted chat history for a single document or "all".
 */
export const clearKnowledgeChatHistory = async (req, res) => {
  try {
    const scope = await resolveChatScope({
      userId: req.user._id,
      rawScopeKey: req.params.scopeKey,
    });
    if (!scope.ok) {
      return res.status(scope.status).json({
        success: false,
        message: scope.message,
      });
    }

    await KnowledgeChat.deleteOne({
      userId: req.user._id,
      scopeKey: scope.scopeKey,
    });

    res.status(200).json({
      success: true,
      scopeKey: scope.scopeKey,
      message: `Cleared chat history for "${scope.documentName}".`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to clear document chat history.",
    });
  }
};

/**
 * POST /api/knowledge/chat
 * Natural-language RAG Q&A grounded strictly in the target document (or all docs)
 * with isolated per-document persisted chat history.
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
    const validDocIds = rawDocIds.filter((id) => mongoose.isValidObjectId(id));

    // Resolve isolated chat scope (explicit scopeKey -> single docId -> "all")
    const inferredScope =
      typeof req.body?.scopeKey === "string" && req.body.scopeKey.trim()
        ? req.body.scopeKey.trim()
        : validDocIds.length === 1
          ? String(validDocIds[0])
          : "all";

    const scope = await resolveChatScope({
      userId: req.user._id,
      rawScopeKey: inferredScope,
    });
    if (!scope.ok) {
      return res.status(scope.status).json({
        success: false,
        message: scope.message,
      });
    }

    // When chatting inside a single document thread, strictly restrict retrieval to THAT document
    const effectiveDocIds =
      scope.scopeKey !== "all"
        ? [scope.scopeKey]
        : validDocIds.length > 0
          ? validDocIds
          : null;

    // Pull compact recent history from client OR persisted thread
    let history = Array.isArray(req.body?.history)
      ? req.body.history
          .slice(-4)
          .filter(
            (m) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string"
          )
          .map((m) => ({ role: m.role, content: m.content.slice(0, 500) }))
      : [];

    if (history.length === 0) {
      const existingThread = await KnowledgeChat.findOne({
        userId: req.user._id,
        scopeKey: scope.scopeKey,
      })
        .select("messages -_id")
        .lean();
      if (existingThread?.messages?.length) {
        history = existingThread.messages.slice(-4).map((m) => ({
          role: m.role,
          content: String(m.content || "").slice(0, 500),
        }));
      }
    }

    const topK = Number.isInteger(req.body?.topK)
      ? Math.max(1, Math.min(10, req.body.topK))
      : null;

    const result = await answerWithKnowledgeBase({
      userId: req.user._id,
      query,
      topK,
      documentIds: effectiveDocIds,
      history,
    });

    const now = new Date();
    const userMessage = {
      id: `u_${crypto.randomBytes(6).toString("hex")}`,
      role: "user",
      content: query,
      sources: [],
      retrievedChunks: 0,
      latencyMs: null,
      hasSufficientContext: true,
      createdAt: now,
    };
    const assistantMessage = {
      id: `a_${crypto.randomBytes(6).toString("hex")}`,
      role: "assistant",
      content: result.answer,
      sources: result.sources || [],
      retrievedChunks: result.retrievedChunks || 0,
      latencyMs: result.latencyMs ?? null,
      hasSufficientContext: Boolean(result.hasSufficientContext),
      createdAt: new Date(),
    };

    // Persist both turns in the document's isolated thread (capped to latest 60 messages)
    await KnowledgeChat.findOneAndUpdate(
      { userId: req.user._id, scopeKey: scope.scopeKey },
      {
        $set: {
          documentId: scope.documentId,
          documentName: scope.documentName,
          lastMessageAt: assistantMessage.createdAt,
        },
        $push: {
          messages: {
            $each: [userMessage, assistantMessage],
            $slice: -MAX_PERSISTED_CHAT_MESSAGES,
          },
        },
        $inc: { messageCount: 2 },
      },
      { upsert: true, new: false }
    ).catch((err) => {
      console.warn("[RAG] Failed to persist knowledge chat message:", err.message);
    });

    res.status(200).json({
      success: true,
      scopeKey: scope.scopeKey,
      userMessage,
      assistantMessage,
      ...result,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to answer question from Knowledge Base.",
    });
  }
};
