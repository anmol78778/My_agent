import mongoose from "mongoose";

const sourceItemSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["email", "file", "event", "web", "instagram"],
      required: true,
    },
    toolName: { type: String, trim: true, default: "" },
    label: { type: String, trim: true, default: "" },
    detail: { type: String, trim: true, default: "" },
    url: { type: String, trim: true, default: null },
  },
  { _id: false }
);

const warningFlagSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    severity: {
      type: String,
      enum: ["warning", "info", "unverified"],
      default: "warning",
    },
    title: { type: String, required: true, trim: true },
    message: { type: String, trim: true, default: "" },
    unverified: { type: Boolean, default: false },
  },
  { _id: false }
);

const pendingActionSchema = new mongoose.Schema(
  {
    id: { type: String, trim: true },
    name: { type: String, required: true, trim: true },
    // Backward-compatible args (reflects original args before approval, final args after)
    args: { type: mongoose.Schema.Types.Mixed, default: {} },
    originalArgs: { type: mongoose.Schema.Types.Mixed, default: undefined },
    finalArgs: { type: mongoose.Schema.Types.Mixed, default: undefined },
    reason: { type: String, trim: true, default: null },
    sources: { type: [sourceItemSchema], default: undefined },
    flags: { type: [warningFlagSchema], default: undefined },
    displayMeta: { type: mongoose.Schema.Types.Mixed, default: undefined },
    edited: { type: Boolean, default: false },
    editedFields: { type: [String], default: undefined },
    status: {
      type: String,
      enum: ["pending", "processing", "approved", "rejected", null],
      default: "pending",
    },
    resolvedAt: { type: Date, default: null },
  },
  { _id: false }
);

const toolStepSchema = new mongoose.Schema(
  {
    callId: { type: String, trim: true, default: "" },
    name: { type: String, trim: true, required: true },
    label: { type: String, trim: true, default: "" },
    ok: { type: Boolean, default: true },
    durationMs: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    role: {
      type: String,
      enum: ["user", "assistant", "system"],
      required: true,
    },
    content: {
      type: String,
      required: true,
      default: "",
    },
    imageUrl: {
      type: String,
      trim: true,
      default: null,
    },
    agentName: {
      type: String,
      trim: true,
      default: null,
    },
    pendingActions: {
      type: [pendingActionSchema],
      default: undefined,
    },
    approvalStatus: {
      type: String,
      enum: ["pending", "processing", "approved", "rejected", "partial", null],
      default: null,
    },
    isError: {
      type: Boolean,
      default: false,
    },
    latencyMs: {
      type: Number,
      default: null,
    },
    ttftMs: {
      type: Number,
      default: null,
    },
    toolSteps: {
      type: [toolStepSchema],
      default: undefined,
    },
  },
  { timestamps: true }
);

// Fast chronological load for any conversation
messageSchema.index({ conversationId: 1, createdAt: 1 });
// Fast user analytics/audit queries
messageSchema.index({ userId: 1, createdAt: -1 });

const Message = mongoose.model("Message", messageSchema);

export default Message;
