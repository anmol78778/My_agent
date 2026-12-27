import mongoose from "mongoose";

const idempotencySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    operationKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    executionId: {
      type: String,
      default: null,
      index: true,
    },
    toolName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    argsHash: {
      type: String,
      required: true,
      maxlength: 64,
    },
    status: {
      type: String,
      enum: ["in_progress", "succeeded", "uncertain", "failed"],
      default: "in_progress",
      index: true,
    },
    attempts: {
      type: Number,
      default: 1,
      min: 1,
    },
    // Sanitized cached outcome (never stores OAuth tokens or secrets)
    resultPayload: {
      type: String,
      default: null,
      maxlength: 8000,
    },
    externalResourceId: {
      type: String,
      default: null,
      maxlength: 200,
    },
    lastErrorMessage: {
      type: String,
      default: null,
      maxlength: 500,
    },
    // Optional TTL cleanup (default 7 days for non-in-progress records)
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

idempotencySchema.index({ userId: 1, operationKey: 1 }, { unique: true });
idempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const IdempotencyRecord = mongoose.model("IdempotencyRecord", idempotencySchema);

export default IdempotencyRecord;
