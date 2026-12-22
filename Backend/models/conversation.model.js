import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema(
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
    sessionId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    // Matches LangGraph checkpointer thread_id so history can be resumed/cleaned
    threadId: {
      type: String,
      required: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
      default: "New Conversation",
    },
    lastMessagePreview: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },
    messageCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastMessageAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
    isArchived: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// Fast sidebar list query: user's non-archived chats ordered by recency
conversationSchema.index({ userId: 1, isArchived: 1, lastMessageAt: -1 });
// Guarantee one conversation doc per user + sessionId
conversationSchema.index({ userId: 1, sessionId: 1 }, { unique: true });
// Filter history by agent
conversationSchema.index({ userId: 1, agentId: 1, lastMessageAt: -1 });

const Conversation = mongoose.model("Conversation", conversationSchema);

export default Conversation;
