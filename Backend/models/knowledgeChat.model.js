import mongoose from "mongoose";

const knowledgeSourceSchema = new mongoose.Schema(
  {
    documentId: { type: String, default: null },
    documentName: { type: String, required: true },
    mimeType: { type: String, default: "" },
    pageNumber: { type: Number, default: null },
    sourceUrl: { type: String, default: null },
    score: { type: Number, default: null },
    excerpt: { type: String, default: "" },
  },
  { _id: false }
);

const knowledgeMessageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    sources: { type: [knowledgeSourceSchema], default: [] },
    retrievedChunks: { type: Number, default: 0 },
    latencyMs: { type: Number, default: null },
    hasSufficientContext: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const knowledgeChatSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // "all" for cross-document chat, or the KnowledgeDocument _id string for a single doc
    scopeKey: {
      type: String,
      required: true,
      trim: true,
    },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "KnowledgeDocument",
      default: null,
    },
    documentName: {
      type: String,
      default: "All Indexed Docs",
    },
    messages: {
      type: [knowledgeMessageSchema],
      default: [],
    },
    messageCount: {
      type: Number,
      default: 0,
    },
    lastMessageAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Strictly one isolated chat thread per (user, document) or (user, "all")
knowledgeChatSchema.index({ userId: 1, scopeKey: 1 }, { unique: true });
knowledgeChatSchema.index({ userId: 1, updatedAt: -1 });

const KnowledgeChat = mongoose.model("KnowledgeChat", knowledgeChatSchema);

export default KnowledgeChat;
