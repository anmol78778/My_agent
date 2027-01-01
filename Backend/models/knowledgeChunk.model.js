import mongoose from "mongoose";

const knowledgeChunkSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "KnowledgeDocument",
      required: true,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
    },
    text: {
      type: String,
      required: true,
    },
    vector: {
      type: [Number],
      required: true,
    },
    embeddingModel: {
      type: String,
      required: true,
    },
    embeddingDimension: {
      type: Number,
      required: true,
    },
    documentName: {
      type: String,
      required: true,
      default: "Untitled",
    },
    mimeType: {
      type: String,
      default: "",
    },
    pageNumber: {
      type: Number,
      default: null,
    },
    sourceUrl: {
      type: String,
      default: null,
    },
    lastModifiedTime: {
      type: String,
      default: null,
    },
  },
  { timestamps: true }
);

// Idempotent upsert key so re-running a chunk never duplicates vectors
knowledgeChunkSchema.index(
  { userId: 1, documentId: 1, chunkIndex: 1 },
  { unique: true }
);

// Fast tenant + model scoped retrieval & document deletion
knowledgeChunkSchema.index({ userId: 1, embeddingModel: 1, documentId: 1 });

const KnowledgeChunk = mongoose.model("KnowledgeChunk", knowledgeChunkSchema);

export default KnowledgeChunk;
