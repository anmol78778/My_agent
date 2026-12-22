import mongoose from "mongoose";

const pendingActionSchema = new mongoose.Schema(
  {
    id: { type: String, trim: true },
    name: { type: String, required: true, trim: true },
    args: { type: mongoose.Schema.Types.Mixed, default: {} },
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
      enum: ["pending", "approved", "rejected", null],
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
  },
  { timestamps: true }
);

// Fast chronological load for any conversation
messageSchema.index({ conversationId: 1, createdAt: 1 });
// Fast user analytics/audit queries
messageSchema.index({ userId: 1, createdAt: -1 });

const Message = mongoose.model("Message", messageSchema);

export default Message;
