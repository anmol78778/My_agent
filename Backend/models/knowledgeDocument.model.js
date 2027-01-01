import mongoose from "mongoose";

export const INGESTION_STATUSES = [
  "pending",
  "processing",
  "completed",
  "failed",
];

const knowledgeDocumentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    driveFileId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    folderId: {
      type: String,
      trim: true,
      default: null,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    fileTypeLabel: {
      type: String,
      trim: true,
      default: "Document",
      maxlength: 60,
    },
    sourceUrl: {
      type: String,
      trim: true,
      default: null,
      maxlength: 1000,
    },
    sizeBytes: {
      type: Number,
      default: null,
      min: 0,
    },
    lastModifiedTime: {
      type: Date,
      default: null,
    },
    contentHash: {
      type: String,
      trim: true,
      default: null,
      maxlength: 64,
    },
    status: {
      type: String,
      enum: INGESTION_STATUSES,
      default: "pending",
      index: true,
    },
    chunkCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    pageCount: {
      type: Number,
      default: null,
      min: 0,
    },
    embeddingModel: {
      type: String,
      trim: true,
      default: null,
      maxlength: 120,
    },
    embeddingDimension: {
      type: Number,
      default: null,
      min: 0,
    },
    errorMessage: {
      type: String,
      trim: true,
      default: null,
      maxlength: 600,
    },
    lastIndexedAt: {
      type: Date,
      default: null,
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

knowledgeDocumentSchema.index({ userId: 1, driveFileId: 1 }, { unique: true });
knowledgeDocumentSchema.index({ userId: 1, status: 1, updatedAt: -1 });
knowledgeDocumentSchema.index({ userId: 1, updatedAt: -1 });

const KnowledgeDocument = mongoose.model(
  "KnowledgeDocument",
  knowledgeDocumentSchema
);

export default KnowledgeDocument;
