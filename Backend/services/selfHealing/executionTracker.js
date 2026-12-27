import crypto from "node:crypto";
import Execution from "../../models/execution.model.js";
import { invalidateUserExecutions } from "../../config/cache.js";
import { redactSensitiveText, sanitizeForLog } from "./errorClassifier.js";

export const generateExecutionId = () =>
  `exec_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

/**
 * MongoDB-backed execution tracker.
 * All writes are safe and non-fatal so telemetry hiccups never break agent execution.
 */
export const createMongoExecutionTracker = () => {
  const safeUpdate = async (executionId, update) => {
    if (!executionId) return null;
    try {
      const updated = await Execution.findOneAndUpdate({ executionId }, update, {
        new: true,
      }).lean();
      if (updated?.userId) {
        invalidateUserExecutions(updated.userId);
      }
      return updated;
    } catch (error) {
      console.warn("[ExecutionTracker] Update warning:", error.message);
      return null;
    }
  };

  return {
    async createExecution({
      executionId = generateExecutionId(),
      userId,
      conversationId = null,
      agentId = null,
      agentName = "Default Agent",
      workflowName = "agent_workflow",
      taskSummary = "",
      sessionId = "",
      threadId = "",
    }) {
      try {
        const now = new Date();
        const doc = await Execution.create({
          executionId,
          userId,
          conversationId,
          agentId,
          agentName,
          workflowName,
          taskSummary: redactSensitiveText(taskSummary, 240),
          sessionId,
          threadId,
          status: "RUNNING",
          totalAttempts: 1,
          retryCount: 0,
          recovered: false,
          startedAt: now,
          timeline: [
            {
              timestamp: now,
              type: "workflow_started",
              level: "info",
              message: `Workflow started with agent "${agentName}".`,
              toolName: null,
              metadata: { workflowName },
            },
          ],
        });
        invalidateUserExecutions(userId);
        return doc.toObject();
      } catch (error) {
        console.warn("[ExecutionTracker] Create warning:", error.message);
        return null;
      }
    },

    async addTimelineEvent(executionId, event) {
      return safeUpdate(executionId, {
        $push: {
          timeline: {
            timestamp: event.timestamp || new Date(),
            type: event.type,
            level: event.level || "info",
            message: redactSensitiveText(event.message, 500),
            toolName: event.toolName || null,
            metadata: sanitizeForLog(event.metadata || {}),
          },
        },
      });
    },

    async startStep(
      executionId,
      { stepId, type = "tool_call", name, args = {}, operationKey = null, isSideEffecting = false }
    ) {
      const now = new Date();
      return safeUpdate(executionId, {
        $push: {
          steps: {
            stepId,
            type,
            name,
            status: "RUNNING",
            operationKey,
            isSideEffecting,
            argsSummary: sanitizeForLog(args),
            startedAt: now,
            attempts: [],
            retryCount: 0,
          },
          timeline: {
            timestamp: now,
            type: "step_started",
            level: "info",
            message: `Started ${type === "tool_call" ? "tool" : "step"} "${name}".`,
            toolName: type === "tool_call" ? name : null,
            metadata: { stepId },
          },
        },
      });
    },

    async recordStepAttempt(executionId, stepId, attempt) {
      const doc = await Execution.findOne({ executionId });
      if (!doc) return null;
      const step = doc.steps.find((s) => s.stepId === stepId);
      if (!step) return null;

      step.attempts.push({
        attemptNumber: attempt.attemptNumber,
        startedAt: attempt.startedAt || new Date(),
        finishedAt: attempt.finishedAt || new Date(),
        durationMs: Math.max(0, Math.round(attempt.durationMs || 0)),
        status: attempt.status,
        errorCategory: attempt.errorCategory || null,
        httpStatus: attempt.httpStatus || null,
        errorMessage: attempt.errorMessage ? redactSensitiveText(attempt.errorMessage, 600) : null,
        backoffMs: Math.max(0, Math.round(attempt.backoffMs || 0)),
        recoveryAction: attempt.recoveryAction || null,
      });

      if (attempt.attemptNumber > 1) {
        step.retryCount = Math.max(step.retryCount, attempt.attemptNumber - 1);
        doc.retryCount = doc.steps.reduce((sum, s) => sum + (s.retryCount || 0), 0);
        doc.totalAttempts = Math.max(
          doc.totalAttempts,
          doc.steps.reduce((sum, s) => sum + Math.max(1, s.attempts.length), 0)
        );
      }

      try {
        await doc.save();
        invalidateUserExecutions(doc.userId);
        return doc.toObject();
      } catch (error) {
        console.warn("[ExecutionTracker] Attempt save warning:", error.message);
        return null;
      }
    },

    async finishStep(
      executionId,
      stepId,
      {
        status,
        resultSummary = null,
        recovered = false,
        idempotencyHit = false,
        lastError = null,
        event = null,
      }
    ) {
      const doc = await Execution.findOne({ executionId });
      if (!doc) return null;
      const step = doc.steps.find((s) => s.stepId === stepId);
      const now = new Date();

      if (step) {
        step.status = status;
        step.finishedAt = now;
        step.durationMs = Math.max(0, now.getTime() - new Date(step.startedAt).getTime());
        if (resultSummary !== null) {
          step.resultSummary = redactSensitiveText(resultSummary, 800);
        }
        if (recovered) {
          step.recovered = true;
          doc.recovered = true;
        }
        if (idempotencyHit) {
          step.idempotencyHit = true;
        }
        if (lastError) {
          step.lastError = {
            category: lastError.category || null,
            message: redactSensitiveText(lastError.message, 600),
            httpStatus: lastError.httpStatus || null,
            diagnosis: lastError.diagnosis ? redactSensitiveText(lastError.diagnosis, 600) : null,
            decision: lastError.decision || null,
            diagnosedBy: lastError.diagnosedBy || "deterministic",
          };
        }
      }

      if (event) {
        doc.timeline.push({
          timestamp: now,
          type: event.type,
          level: event.level || "info",
          message: redactSensitiveText(event.message, 500),
          toolName: event.toolName || step?.name || null,
          metadata: sanitizeForLog(event.metadata || {}),
        });
      }

      try {
        await doc.save();
        invalidateUserExecutions(doc.userId);
        return doc.toObject();
      } catch (error) {
        console.warn("[ExecutionTracker] Step finish warning:", error.message);
        return null;
      }
    },

    async setExecutionStatus(
      executionId,
      {
        status,
        finalResult = undefined,
        errorSummary = undefined,
        intervention = undefined,
        verified = undefined,
        event = null,
        incrementResume = false,
      }
    ) {
      const now = new Date();
      const setFields = { status };

      if (finalResult !== undefined) {
        setFields.finalResult = finalResult ? redactSensitiveText(finalResult, 1000) : null;
      }
      if (verified !== undefined) {
        setFields.verified = Boolean(verified);
      }
      if (errorSummary !== undefined) {
        setFields.errorSummary = errorSummary
          ? {
              category: errorSummary.category || null,
              failedTool: errorSummary.failedTool || null,
              message: redactSensitiveText(errorSummary.message, 600),
              diagnosis: errorSummary.diagnosis
                ? redactSensitiveText(errorSummary.diagnosis, 600)
                : null,
              decision: errorSummary.decision || null,
              timestamp: errorSummary.timestamp ? new Date(errorSummary.timestamp) : now,
            }
          : {
              category: null,
              failedTool: null,
              message: null,
              diagnosis: null,
              decision: null,
              timestamp: null,
            };
      }
      if (intervention !== undefined) {
        setFields.intervention = intervention
          ? {
              required: Boolean(intervention.required),
              type: intervention.type || null,
              whatFailed: intervention.whatFailed
                ? redactSensitiveText(intervention.whatFailed, 400)
                : null,
              whyFailed: intervention.whyFailed
                ? redactSensitiveText(intervention.whyFailed, 500)
                : null,
              completedSteps: Array.isArray(intervention.completedSteps)
                ? intervention.completedSteps.slice(0, 20)
                : [],
              requiredAction: intervention.requiredAction
                ? redactSensitiveText(intervention.requiredAction, 400)
                : null,
              canRetry: Boolean(intervention.canRetry),
              suggestedRoute: intervention.suggestedRoute || null,
              pendingActions: Array.isArray(intervention.pendingActions)
                ? sanitizeForLog(intervention.pendingActions)
                : [],
            }
          : {
              required: false,
              type: null,
              whatFailed: null,
              whyFailed: null,
              completedSteps: [],
              requiredAction: null,
              canRetry: false,
              suggestedRoute: null,
              pendingActions: [],
            };
      }

      if (["SUCCESS", "FAILED", "CANCELLED"].includes(status)) {
        const existing = await Execution.findOne({ executionId })
          .select("startedAt userId")
          .lean();
        if (existing) {
          setFields.finishedAt = now;
          setFields.durationMs = Math.max(
            0,
            now.getTime() - new Date(existing.startedAt).getTime()
          );
        }
      }

      const update = { $set: setFields };
      if (incrementResume) {
        update.$inc = { resumeCount: 1 };
      }
      if (event) {
        update.$push = {
          timeline: {
            timestamp: now,
            type: event.type,
            level: event.level || "info",
            message: redactSensitiveText(event.message, 500),
            toolName: event.toolName || null,
            metadata: sanitizeForLog(event.metadata || {}),
          },
        };
      }

      return safeUpdate(executionId, update);
    },

    async getExecution(executionId, userId = null) {
      const filter = userId ? { executionId, userId } : { executionId };
      return Execution.findOne(filter).read("secondaryPreferred").lean();
    },

    async getCompletedStepNames(executionId) {
      const doc = await Execution.findOne({ executionId })
        .select("steps.name steps.status steps.type -_id")
        .lean();
      if (!doc?.steps) return [];
      return doc.steps
        .filter((s) => s.status === "SUCCESS" && s.type === "tool_call")
        .map((s) => s.name);
    },
  };
};

/**
 * In-memory execution tracker used by automated tests (zero MongoDB required).
 */
export const createMemoryExecutionTracker = () => {
  const store = new Map();

  return {
    async createExecution({
      executionId = generateExecutionId(),
      userId,
      conversationId = null,
      agentId = null,
      agentName = "Test Agent",
      workflowName = "agent_workflow",
      taskSummary = "",
      sessionId = "",
      threadId = "",
    }) {
      const now = new Date();
      const doc = {
        executionId,
        userId,
        conversationId,
        agentId,
        agentName,
        workflowName,
        taskSummary,
        sessionId,
        threadId,
        status: "RUNNING",
        totalAttempts: 1,
        retryCount: 0,
        recovered: false,
        steps: [],
        timeline: [
          {
            timestamp: now,
            type: "workflow_started",
            level: "info",
            message: `Workflow started with agent "${agentName}".`,
            toolName: null,
            metadata: { workflowName },
          },
        ],
        errorSummary: null,
        intervention: { required: false, completedSteps: [], pendingActions: [] },
        finalResult: null,
        verified: false,
        startedAt: now,
        finishedAt: null,
        durationMs: 0,
        resumeCount: 0,
      };
      store.set(executionId, doc);
      return doc;
    },

    async addTimelineEvent(executionId, event) {
      const doc = store.get(executionId);
      if (!doc) return null;
      doc.timeline.push({
        timestamp: event.timestamp || new Date(),
        type: event.type,
        level: event.level || "info",
        message: redactSensitiveText(event.message, 500),
        toolName: event.toolName || null,
        metadata: sanitizeForLog(event.metadata || {}),
      });
      return doc;
    },

    async startStep(
      executionId,
      { stepId, type = "tool_call", name, args = {}, operationKey = null, isSideEffecting = false }
    ) {
      const doc = store.get(executionId);
      if (!doc) return null;
      const now = new Date();
      doc.steps.push({
        stepId,
        type,
        name,
        status: "RUNNING",
        operationKey,
        isSideEffecting,
        idempotencyHit: false,
        argsSummary: sanitizeForLog(args),
        resultSummary: null,
        attempts: [],
        retryCount: 0,
        recovered: false,
        startedAt: now,
        finishedAt: null,
        durationMs: 0,
        lastError: null,
      });
      doc.timeline.push({
        timestamp: now,
        type: "step_started",
        level: "info",
        message: `Started ${type === "tool_call" ? "tool" : "step"} "${name}".`,
        toolName: type === "tool_call" ? name : null,
        metadata: { stepId },
      });
      return doc;
    },

    async recordStepAttempt(executionId, stepId, attempt) {
      const doc = store.get(executionId);
      if (!doc) return null;
      const step = doc.steps.find((s) => s.stepId === stepId);
      if (!step) return null;
      step.attempts.push({
        ...attempt,
        startedAt: attempt.startedAt || new Date(),
        finishedAt: attempt.finishedAt || new Date(),
        errorMessage: attempt.errorMessage ? redactSensitiveText(attempt.errorMessage, 600) : null,
      });
      if (attempt.attemptNumber > 1) {
        step.retryCount = Math.max(step.retryCount, attempt.attemptNumber - 1);
        doc.retryCount = doc.steps.reduce((sum, s) => sum + (s.retryCount || 0), 0);
        doc.totalAttempts = Math.max(
          doc.totalAttempts,
          doc.steps.reduce((sum, s) => sum + Math.max(1, s.attempts.length), 0)
        );
      }
      return doc;
    },

    async finishStep(
      executionId,
      stepId,
      { status, resultSummary = null, recovered = false, idempotencyHit = false, lastError = null, event = null }
    ) {
      const doc = store.get(executionId);
      if (!doc) return null;
      const step = doc.steps.find((s) => s.stepId === stepId);
      const now = new Date();
      if (step) {
        step.status = status;
        step.finishedAt = now;
        step.durationMs = Math.max(0, now.getTime() - new Date(step.startedAt).getTime());
        if (resultSummary !== null) step.resultSummary = redactSensitiveText(resultSummary, 800);
        if (recovered) {
          step.recovered = true;
          doc.recovered = true;
        }
        if (idempotencyHit) step.idempotencyHit = true;
        if (lastError) step.lastError = lastError;
      }
      if (event) {
        doc.timeline.push({
          timestamp: now,
          type: event.type,
          level: event.level || "info",
          message: redactSensitiveText(event.message, 500),
          toolName: event.toolName || step?.name || null,
          metadata: sanitizeForLog(event.metadata || {}),
        });
      }
      return doc;
    },

    async setExecutionStatus(
      executionId,
      { status, finalResult, errorSummary, intervention, verified, event, incrementResume }
    ) {
      const doc = store.get(executionId);
      if (!doc) return null;
      const now = new Date();
      doc.status = status;
      if (finalResult !== undefined) doc.finalResult = finalResult;
      if (verified !== undefined) doc.verified = Boolean(verified);
      if (errorSummary !== undefined) doc.errorSummary = errorSummary;
      if (intervention !== undefined) doc.intervention = intervention;
      if (incrementResume) doc.resumeCount += 1;
      if (["SUCCESS", "FAILED", "CANCELLED"].includes(status)) {
        doc.finishedAt = now;
        doc.durationMs = Math.max(0, now.getTime() - new Date(doc.startedAt).getTime());
      }
      if (event) {
        doc.timeline.push({
          timestamp: now,
          type: event.type,
          level: event.level || "info",
          message: redactSensitiveText(event.message, 500),
          toolName: event.toolName || null,
          metadata: sanitizeForLog(event.metadata || {}),
        });
      }
      return doc;
    },

    async getExecution(executionId, userId = null) {
      const doc = store.get(executionId);
      if (!doc) return null;
      if (userId && String(doc.userId) !== String(userId)) return null;
      return doc;
    },

    async getCompletedStepNames(executionId) {
      const doc = store.get(executionId);
      if (!doc) return [];
      return doc.steps
        .filter((s) => s.status === "SUCCESS" && s.type === "tool_call")
        .map((s) => s.name);
    },
  };
};

export const defaultExecutionTracker = createMongoExecutionTracker();
