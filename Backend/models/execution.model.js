import mongoose from "mongoose";

export const EXECUTION_STATUSES = [
  "RUNNING",
  "SUCCESS",
  "FAILED",
  "RECOVERING",
  "WAITING_FOR_APPROVAL",
  "CANCELLED",
];

export const ERROR_CATEGORIES = [
  "RETRYABLE",
  "AUTHENTICATION_ERROR",
  "RATE_LIMIT_ERROR",
  "VALIDATION_ERROR",
  "PERMANENT_ERROR",
  "UNKNOWN_ERROR",
];

const attemptSchema = new mongoose.Schema(
  {
    attemptNumber: { type: Number, required: true, min: 1 },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["running", "succeeded", "failed", "skipped_idempotent"],
      default: "running",
    },
    errorCategory: {
      type: String,
      enum: [...ERROR_CATEGORIES, null],
      default: null,
    },
    httpStatus: { type: Number, default: null },
    errorMessage: { type: String, default: null, maxlength: 600 },
    backoffMs: { type: Number, default: 0, min: 0 },
    recoveryAction: { type: String, default: null, maxlength: 120 },
  },
  { _id: false }
);

const stepSchema = new mongoose.Schema(
  {
    stepId: { type: String, required: true },
    type: {
      type: String,
      enum: ["workflow_node", "tool_call", "approval", "verification"],
      default: "tool_call",
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    status: {
      type: String,
      enum: [
        "RUNNING",
        "SUCCESS",
        "FAILED",
        "RECOVERING",
        "WAITING_FOR_APPROVAL",
        "CANCELLED",
        "SKIPPED",
      ],
      default: "RUNNING",
    },
    operationKey: { type: String, default: null, maxlength: 160 },
    isSideEffecting: { type: Boolean, default: false },
    idempotencyHit: { type: Boolean, default: false },
    argsSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    resultSummary: { type: String, default: null, maxlength: 800 },
    attempts: { type: [attemptSchema], default: [] },
    retryCount: { type: Number, default: 0, min: 0 },
    recovered: { type: Boolean, default: false },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0, min: 0 },
    lastError: {
      category: {
        type: String,
        enum: [...ERROR_CATEGORIES, null],
        default: null,
      },
      message: { type: String, default: null, maxlength: 600 },
      httpStatus: { type: Number, default: null },
      diagnosis: { type: String, default: null, maxlength: 600 },
      decision: { type: String, default: null, maxlength: 80 },
      diagnosedBy: {
        type: String,
        enum: ["deterministic", "llm_assisted", null],
        default: null,
      },
    },
  },
  { _id: false }
);

const timelineEventSchema = new mongoose.Schema(
  {
    timestamp: { type: Date, default: Date.now },
    type: {
      type: String,
      enum: [
        "workflow_started",
        "step_started",
        "step_succeeded",
        "step_skipped",
        "step_failed",
        "error_classified",
        "diagnosis_generated",
        "recovery_scheduled",
        "recovery_attempt",
        "recovery_succeeded",
        "idempotency_hit",
        "idempotency_verified",
        "intervention_required",
        "approval_requested",
        "approval_granted",
        "approval_rejected",
        "workflow_resumed",
        "workflow_cancelled",
        "workflow_completed",
        "workflow_failed",
      ],
      required: true,
    },
    level: {
      type: String,
      enum: ["info", "success", "warning", "error"],
      default: "info",
    },
    message: { type: String, required: true, maxlength: 500 },
    toolName: { type: String, default: null, maxlength: 100 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { _id: false }
);

const executionSchema = new mongoose.Schema(
  {
    executionId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      default: null,
      index: true,
    },
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Agent",
      default: null,
    },
    agentName: { type: String, trim: true, default: "Default Agent", maxlength: 120 },
    workflowName: { type: String, trim: true, default: "agent_workflow", maxlength: 120 },
    taskSummary: { type: String, trim: true, default: "", maxlength: 240 },
    sessionId: { type: String, trim: true, default: "", maxlength: 80 },
    threadId: { type: String, trim: true, default: "", maxlength: 200 },
    status: {
      type: String,
      enum: EXECUTION_STATUSES,
      default: "RUNNING",
      index: true,
    },
    totalAttempts: { type: Number, default: 1, min: 0 },
    retryCount: { type: Number, default: 0, min: 0 },
    recovered: { type: Boolean, default: false },
    steps: { type: [stepSchema], default: [] },
    timeline: { type: [timelineEventSchema], default: [] },
    errorSummary: {
      category: {
        type: String,
        enum: [...ERROR_CATEGORIES, null],
        default: null,
      },
      failedTool: { type: String, default: null, maxlength: 120 },
      message: { type: String, default: null, maxlength: 600 },
      diagnosis: { type: String, default: null, maxlength: 600 },
      decision: { type: String, default: null, maxlength: 80 },
      timestamp: { type: Date, default: null },
    },
    intervention: {
      required: { type: Boolean, default: false },
      type: {
        type: String,
        enum: [
          "tool_approval",
          "auth_reconnect",
          "fix_input",
          "manual_review",
          "permission_denied",
          null,
        ],
        default: null,
      },
      whatFailed: { type: String, default: null, maxlength: 400 },
      whyFailed: { type: String, default: null, maxlength: 500 },
      completedSteps: { type: [String], default: [] },
      requiredAction: { type: String, default: null, maxlength: 400 },
      canRetry: { type: Boolean, default: false },
      suggestedRoute: { type: String, default: null, maxlength: 120 },
      pendingActions: { type: mongoose.Schema.Types.Mixed, default: [] },
    },
    finalResult: { type: String, default: null, maxlength: 1000 },
    verified: { type: Boolean, default: false },
    startedAt: { type: Date, default: Date.now, index: true },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0, min: 0 },
    resumeCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

executionSchema.index({ userId: 1, startedAt: -1 });
executionSchema.index({ userId: 1, status: 1, startedAt: -1 });
executionSchema.index({ userId: 1, agentName: 1, startedAt: -1 });
executionSchema.index({ userId: 1, conversationId: 1 });

const Execution = mongoose.model("Execution", executionSchema);

export default Execution;
