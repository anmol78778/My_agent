import { google } from "googleapis";
import KnowledgeDocument from "../../models/knowledgeDocument.model.js";
import { SERVICES } from "../../config/constants.js";
import { defaultGoogleClientProvider } from "../approvalInspector.js";
import { getRagConfig } from "./config.js";
import {
  downloadAndParseDriveFile,
  getFileTypeLabel,
  GOOGLE_FOLDER_MIME,
  isSupportedDriveMime,
} from "./documentParser.js";
import { chunkDocumentPages, computeContentHash } from "./textSplitter.js";
import { defaultEmbeddingService } from "./embeddingService.js";
import { defaultVectorStore } from "./vectorStore.js";

// Track active in-process jobs so duplicate clicks never spawn parallel ingestions
const activeIngestionJobs = new Set();

const makeJobKey = (userId, driveFileId) => `${userId}:${driveFileId}`;

/**
 * Browse user's Google Drive files & folders for selection in the Knowledge Base UI.
 */
export const browseDriveItems = async ({
  userId,
  folderId = null,
  query = "",
  pageSize = 30,
  googleClientProvider = defaultGoogleClientProvider,
}) => {
  const { oauthClient } = await googleClientProvider(userId, SERVICES.GOOGLE_DRIVE);
  const drive = google.drive({ version: "v3", auth: oauthClient });

  const escapeQ = (v) => String(v || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const clauses = ["trashed = false"];
  if (folderId) {
    clauses.push(`'${escapeQ(folderId)}' in parents`);
  }
  if (query.trim()) {
    clauses.push(`name contains '${escapeQ(query.trim())}'`);
  }

  const resp = await drive.files.list({
    q: clauses.join(" and "),
    pageSize: Math.min(50, Math.max(1, Number(pageSize) || 30)),
    orderBy: "folder,modifiedTime desc",
    fields:
      "files(id, name, mimeType, size, modifiedTime, webViewLink, parents)",
  });

  const files = (resp.data.files || []).map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    isFolder: f.mimeType === GOOGLE_FOLDER_MIME,
    supported: f.mimeType === GOOGLE_FOLDER_MIME || isSupportedDriveMime(f.mimeType),
    fileTypeLabel: getFileTypeLabel(f.mimeType),
    sizeBytes: f.size ? Number(f.size) : null,
    lastModifiedTime: f.modifiedTime || null,
    sourceUrl: f.webViewLink || null,
  }));

  return files;
};

/**
 * Expand selected Drive file IDs / folder IDs into concrete supported file metadata list.
 */
export const resolveDriveSelections = async ({
  oauthClient,
  fileIds = [],
  folderIds = [],
  maxFiles = 30,
}) => {
  const drive = google.drive({ version: "v3", auth: oauthClient });
  const collected = new Map();

  const fetchMeta = async (id) => {
    const resp = await drive.files.get({
      fileId: id,
      fields: "id, name, mimeType, size, modifiedTime, webViewLink, trashed, parents",
    });
    return resp.data;
  };

  for (const id of fileIds) {
    if (collected.size >= maxFiles) break;
    try {
      const meta = await fetchMeta(id);
      if (meta && !meta.trashed) {
        if (meta.mimeType === GOOGLE_FOLDER_MIME) {
          folderIds = [...folderIds, meta.id];
        } else {
          collected.set(meta.id, { ...meta, folderId: meta.parents?.[0] || null });
        }
      }
    } catch {
      // Skip inaccessible IDs safely
    }
  }

  // BFS folder expansion (depth capped at 3)
  const visitedFolders = new Set();
  const queue = [...new Set(folderIds)].map((id) => ({ id, depth: 0 }));

  while (queue.length > 0 && collected.size < maxFiles) {
    const { id: currentFolderId, depth } = queue.shift();
    if (visitedFolders.has(currentFolderId) || depth > 3) continue;
    visitedFolders.add(currentFolderId);

    const escapeId = String(currentFolderId).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const resp = await drive.files.list({
      q: `'${escapeId}' in parents and trashed = false`,
      pageSize: maxFiles,
      fields: "files(id, name, mimeType, size, modifiedTime, webViewLink, parents)",
    });

    for (const child of resp.data.files || []) {
      if (collected.size >= maxFiles) break;
      if (child.mimeType === GOOGLE_FOLDER_MIME) {
        queue.push({ id: child.id, depth: depth + 1 });
      } else if (isSupportedDriveMime(child.mimeType)) {
        collected.set(child.id, { ...child, folderId: currentFolderId });
      }
    }
  }

  return [...collected.values()];
};

/**
 * Core single-document ingestion pipeline (injectable deps for thorough unit testing):
 *   Drive download/export -> Parse & clean -> SHA-256 change check -> Chunk -> Embed -> Qdrant upsert
 */
export const ingestSingleDocument = async ({
  userId,
  fileMeta,
  oauthClient = null,
  forceReindex = false,
  documentStore = KnowledgeDocument,
  parserFn = downloadAndParseDriveFile,
  embeddingService = defaultEmbeddingService,
  qdrantService = defaultVectorStore,
  configProvider = getRagConfig,
}) => {
  const cfg = configProvider();
  const driveFileId = fileMeta.id;
  const { model: embeddingModel, dimension: embeddingDimension } =
    embeddingService.getModelInfo();

  const existing = await documentStore
    .findOne({ userId, driveFileId })
    .lean();

  const driveModified = fileMeta.modifiedTime ? new Date(fileMeta.modifiedTime) : null;

  // Fast skip if Drive modifiedTime & embedding model/dim are unchanged
  if (
    !forceReindex &&
    existing &&
    existing.status === "completed" &&
    existing.embeddingModel === embeddingModel &&
    existing.embeddingDimension === embeddingDimension &&
    driveModified &&
    existing.lastModifiedTime &&
    new Date(existing.lastModifiedTime).getTime() === driveModified.getTime()
  ) {
    await documentStore.updateOne(
      { _id: existing._id },
      { $set: { lastSyncedAt: new Date() } }
    );
    return { status: "skipped_unchanged", driveFileId, documentId: String(existing._id) };
  }

  const doc = await documentStore.findOneAndUpdate(
    { userId, driveFileId },
    {
      $set: {
        name: fileMeta.name || "Untitled",
        mimeType: fileMeta.mimeType || "text/plain",
        fileTypeLabel: getFileTypeLabel(fileMeta.mimeType),
        sourceUrl: fileMeta.webViewLink || null,
        folderId: fileMeta.folderId || null,
        sizeBytes: fileMeta.size ? Number(fileMeta.size) : null,
        lastModifiedTime: driveModified,
        status: "processing",
        errorMessage: null,
      },
    },
    { upsert: true, new: true }
  );

  const documentId = String(doc._id);

  try {
    const parsed = await parserFn({
      oauthClient,
      fileMeta,
      maxFileSizeBytes: cfg.maxFileSizeBytes,
    });

    if (!parsed?.fullText?.trim()) {
      throw new Error(
        `No readable text could be extracted from "${fileMeta.name}". Scanned image-only PDFs are not supported yet.`
      );
    }

    const contentHash = computeContentHash(parsed.fullText);

    // Content-hash reuse: avoid re-embedding if file metadata timestamp bumped with identical text
    if (
      !forceReindex &&
      existing &&
      existing.status === "completed" &&
      existing.contentHash === contentHash &&
      existing.embeddingModel === embeddingModel &&
      existing.embeddingDimension === embeddingDimension
    ) {
      await documentStore.updateOne(
        { _id: doc._id },
        {
          $set: {
            status: "completed",
            lastModifiedTime: driveModified,
            lastSyncedAt: new Date(),
            errorMessage: null,
          },
        }
      );
      return { status: "skipped_same_content", driveFileId, documentId };
    }

    const chunks = chunkDocumentPages({
      pages: parsed.pages,
      metadata: {
        userId,
        documentId,
        documentName: fileMeta.name || "Untitled",
        mimeType: fileMeta.mimeType || "text/plain",
        sourceUrl: fileMeta.webViewLink || null,
        lastModifiedTime: driveModified ? driveModified.toISOString() : null,
      },
      chunkSize: cfg.chunkSize,
      chunkOverlap: cfg.chunkOverlap,
      maxChunks: cfg.maxChunksPerDoc,
    });

    if (chunks.length === 0) {
      throw new Error(`Document "${fileMeta.name}" produced zero indexable chunks.`);
    }

    const vectors = await embeddingService.embedDocuments(
      chunks.map((c) => c.text)
    );

    // Replace previous vectors cleanly only when re-indexing an already-indexed doc
    if (existing && (existing.chunkCount || 0) > 0) {
      await qdrantService.deleteByDocument({ userId, documentId }).catch(() => {});
    }
    await qdrantService.upsertChunks({
      userId,
      documentId,
      chunks,
      vectors,
      embeddingModel,
    });

    await documentStore.updateOne(
      { _id: doc._id },
      {
        $set: {
          status: "completed",
          contentHash,
          chunkCount: chunks.length,
          pageCount: parsed.pageCount ?? null,
          embeddingModel,
          embeddingDimension,
          errorMessage: null,
          lastIndexedAt: new Date(),
          lastSyncedAt: new Date(),
        },
      }
    );

    return {
      status: "indexed",
      driveFileId,
      documentId,
      chunkCount: chunks.length,
      pageCount: parsed.pageCount ?? null,
    };
  } catch (error) {
    await documentStore.updateOne(
      { _id: doc._id },
      {
        $set: {
          status: "failed",
          errorMessage: String(error?.message || "Indexing failed").slice(0, 600),
          lastSyncedAt: new Date(),
        },
      }
    );
    throw error;
  }
};

/**
 * Queue selected Drive files/folders for non-blocking background ingestion.
 * Prevents duplicate concurrent indexing jobs per { userId, driveFileId }.
 */
export const queueDriveIndexing = async ({
  userId,
  fileIds = [],
  folderIds = [],
  forceReindex = false,
  googleClientProvider = defaultGoogleClientProvider,
}) => {
  const cfg = getRagConfig();
  const { oauthClient } = await googleClientProvider(userId, SERVICES.GOOGLE_DRIVE);
  const resolved = await resolveDriveSelections({
    oauthClient,
    fileIds,
    folderIds,
    maxFiles: cfg.maxFilesPerFolder,
  });

  if (resolved.length === 0) {
    return { queued: [], skipped: [] };
  }

  const queued = [];
  const skipped = [];

  for (const fileMeta of resolved) {
    const jobKey = makeJobKey(userId, fileMeta.id);
    if (activeIngestionJobs.has(jobKey)) {
      skipped.push({ driveFileId: fileMeta.id, name: fileMeta.name, reason: "already_processing" });
      continue;
    }

    const doc = await KnowledgeDocument.findOneAndUpdate(
      { userId, driveFileId: fileMeta.id },
      {
        $set: {
          name: fileMeta.name || "Untitled",
          mimeType: fileMeta.mimeType || "text/plain",
          fileTypeLabel: getFileTypeLabel(fileMeta.mimeType),
          sourceUrl: fileMeta.webViewLink || null,
          folderId: fileMeta.folderId || null,
          sizeBytes: fileMeta.size ? Number(fileMeta.size) : null,
          lastModifiedTime: fileMeta.modifiedTime ? new Date(fileMeta.modifiedTime) : null,
          status: "pending",
          errorMessage: null,
        },
      },
      { upsert: true, new: true }
    ).lean();

    queued.push({
      documentId: String(doc._id),
      driveFileId: fileMeta.id,
      name: fileMeta.name,
      status: "pending",
    });

    activeIngestionJobs.add(jobKey);

    // Run asynchronously off the Express request lifecycle
    setImmediate(async () => {
      try {
        await ingestSingleDocument({
          userId,
          fileMeta,
          oauthClient,
          forceReindex,
        });
      } catch (err) {
        console.warn(`[RAG] Background ingestion failed for ${fileMeta.name}:`, err.message);
      } finally {
        activeIngestionJobs.delete(jobKey);
      }
    });
  }

  return { queued, skipped };
};

/**
 * Remove an indexed document and its Qdrant vectors (strictly scoped by userId).
 */
export const deleteIndexedDocument = async ({
  userId,
  documentId,
  documentStore = KnowledgeDocument,
  qdrantService = defaultVectorStore,
}) => {
  const doc = await documentStore.findOne({ _id: documentId, userId }).lean();
  if (!doc) return null;

  await qdrantService.deleteByDocument({ userId, documentId: String(doc._id) });
  await documentStore.deleteOne({ _id: doc._id, userId });
  return doc;
};

/**
 * Sync selected (or all) indexed documents:
 *   - Deletes vectors for files deleted/trashed or whose access was revoked in Drive.
 *   - Re-indexes only documents whose Drive modifiedTime/content changed.
 */
export const syncIndexedDocuments = async ({
  userId,
  documentIds = null,
  googleClientProvider = defaultGoogleClientProvider,
  documentStore = KnowledgeDocument,
  qdrantService = defaultVectorStore,
  embeddingService = defaultEmbeddingService,
  parserFn = downloadAndParseDriveFile,
}) => {
  const filter = { userId };
  if (Array.isArray(documentIds) && documentIds.length > 0) {
    filter._id = { $in: documentIds };
  }

  const docs = await documentStore.find(filter).lean();
  if (docs.length === 0) {
    return { checked: 0, reindexed: 0, unchanged: 0, removed: 0, failed: 0 };
  }

  const { oauthClient } = await googleClientProvider(userId, SERVICES.GOOGLE_DRIVE);
  const drive = google.drive({ version: "v3", auth: oauthClient });

  const summary = { checked: docs.length, reindexed: 0, unchanged: 0, removed: 0, failed: 0 };

  for (const doc of docs) {
    const docIdStr = String(doc._id);
    try {
      const resp = await drive.files.get({
        fileId: doc.driveFileId,
        fields: "id, name, mimeType, size, modifiedTime, webViewLink, trashed",
      });
      const meta = resp.data;
      if (!meta || meta.trashed) {
        await qdrantService.deleteByDocument({ userId, documentId: docIdStr }).catch(() => {});
        await documentStore.deleteOne({ _id: doc._id, userId });
        summary.removed += 1;
        continue;
      }

      const result = await ingestSingleDocument({
        userId,
        fileMeta: meta,
        oauthClient,
        forceReindex: false,
        documentStore,
        parserFn,
        embeddingService,
        qdrantService,
      });

      if (result.status === "indexed") summary.reindexed += 1;
      else summary.unchanged += 1;
    } catch (error) {
      const status = error?.status || error?.code || error?.response?.status;
      // 404 (deleted) or 403 (access revoked) -> clean up vectors & doc record
      if (status === 404 || status === 403) {
        await qdrantService.deleteByDocument({ userId, documentId: docIdStr }).catch(() => {});
        await documentStore.deleteOne({ _id: doc._id, userId });
        summary.removed += 1;
      } else {
        summary.failed += 1;
        await documentStore.updateOne(
          { _id: doc._id },
          {
            $set: {
              status: "failed",
              errorMessage: String(error?.message || "Sync failed").slice(0, 600),
              lastSyncedAt: new Date(),
            },
          }
        );
      }
    }
  }

  return summary;
};
