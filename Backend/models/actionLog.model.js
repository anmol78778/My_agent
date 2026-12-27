import mongoose from "mongoose";

const actionLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Agent",
      default: null,
    },
    agentName: {
      type: String,
      trim: true,
      default: "",
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      default: null,
      index: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
    },
    actionId: {
      type: String,
      trim: true,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending_approval", "approved", "rejected", "completed", "failed"],
      default: "pending_approval",
      index: true,
    },
    // Human-readable summary without any secrets or tokens
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    originalDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
    finalDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: undefined,
    },
    edited: {
      type: Boolean,
      default: false,
    },
    editedFields: {
      type: [String],
      default: undefined,
    },
    agentReason: {
      type: String,
      trim: true,
      default: null,
    },
    sources: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined,
    },
    flags: {
      type: [mongoose.Schema.Types.Mixed],
      default: undefined,
    },
    reason: {
      type: String,
      trim: true,
      default: null,
    },
  },
  { timestamps: true }
);

actionLogSchema.index({ userId: 1, createdAt: -1 });
actionLogSchema.index({ conversationId: 1, action: 1, status: 1 });

const ActionLog = mongoose.model("ActionLog", actionLogSchema);

export default ActionLog;
