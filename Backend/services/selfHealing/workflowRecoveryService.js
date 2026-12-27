import { HumanMessage } from "@langchain/core/messages";
import Agent from "../../models/agent.model.js";
import { createAgentGraph } from "../../utils/agentGraph.js";
import { defaultExecutionTracker } from "./executionTracker.js";
import { runWithExecutionContext } from "./executionContext.js";
import { extractLastAiContent, buildGraphResponse } from "./workflowResponseUtils.js";

/**
 * Safely resume a FAILED or WAITING_FOR_APPROVAL execution using the existing
 * LangGraph MongoDBSaver checkpoint (threadId) + idempotency ledger so completed
 * steps are NEVER re-executed unnecessarily.
 */
export const resumeExecutionWorkflow = async ({
  executionId,
  userId,
  tracker = defaultExecutionTracker,
  agentLoader = (agentId, ownerId) => Agent.findOne({ _id: agentId, userId: ownerId }).lean(),
  graphFactory = createAgentGraph,
  note = "",
}) => {
  const execution = await tracker.getExecution(executionId, userId);
  if (!execution) {
    const err = new Error("Execution not found");
    err.status = 404;
    throw err;
  }

  if (execution.status === "SUCCESS") {
    const err = new Error("This execution has already completed successfully.");
    err.status = 400;
    throw err;
  }

  if (execution.status === "CANCELLED") {
    const err = new Error("Cancelled executions cannot be resumed.");
    err.status = 400;
    throw err;
  }

  if (!execution.agentId || !execution.threadId) {
    const err = new Error("Execution is missing checkpoint context for automatic recovery.");
    err.status = 400;
    throw err;
  }

  if (execution.intervention?.type === "tool_approval") {
    const err = new Error(
      "This execution is awaiting explicit tool approval in the chat conversation."
    );
    err.status = 409;
    throw err;
  }

  const agent = await agentLoader(execution.agentId, userId);
  if (!agent) {
    const err = new Error(`Agent "${execution.agentName}" no longer exists.`);
    err.status = 404;
    throw err;
  }

  const completedTools = (execution.steps || [])
    .filter((s) => s.type === "tool_call" && s.status === "SUCCESS")
    .map((s) => s.name);

  await tracker.setExecutionStatus(executionId, {
    status: "RECOVERING",
    incrementResume: true,
    intervention: { required: false, completedSteps: completedTools, pendingActions: [] },
    event: {
      type: "workflow_resumed",
      level: "info",
      message: `Resuming workflow from checkpoint (preserving ${completedTools.length} completed step(s): ${completedTools.join(", ") || "none"}).`,
      metadata: { completedTools },
    },
  });

  const graph = await graphFactory(agent, userId);
  const resumeInstruction =
    note?.trim() ||
    `Resume the previous task safely from the failed step ('${execution.errorSummary?.failedTool || "previous step"}'). Do NOT repeat already completed steps (${completedTools.join(", ") || "none"}).`;

  try {
    const result = await runWithExecutionContext(
      { executionId, userId: String(userId) },
      () =>
        graph.invoke(
          { messages: [new HumanMessage(resumeInstruction)] },
          {
            configurable: {
              thread_id: execution.threadId,
              executionId,
              userId: String(userId),
            },
            recursionLimit: 15,
          }
        )
    );

    const payload = buildGraphResponse(result);
    const refreshed = await tracker.getExecution(executionId, userId);

    if (payload.requiresApproval) {
      await tracker.setExecutionStatus(executionId, {
        status: "WAITING_FOR_APPROVAL",
        finalResult: payload.aiResponse,
        intervention: {
          required: true,
          type: "tool_approval",
          whatFailed: null,
          whyFailed: "Human approval required before executing sensitive action.",
          completedSteps: completedTools,
          requiredAction: "Approve or reject the pending action in the conversation.",
          canRetry: false,
          pendingActions: payload.pendingActions,
        },
        event: {
          type: "approval_requested",
          level: "warning",
          message: `Waiting for user approval on ${payload.pendingActions.map((a) => a.name).join(", ")}.`,
        },
      });
    } else if (refreshed?.status !== "WAITING_FOR_APPROVAL" && refreshed?.status !== "FAILED") {
      await tracker.setExecutionStatus(executionId, {
        status: "SUCCESS",
        finalResult: extractLastAiContent(result) || payload.aiResponse,
        verified: true,
        errorSummary: null,
        event: {
          type: "workflow_completed",
          level: "success",
          message: "Workflow recovered and completed successfully.",
        },
      });
    }

    const latest = await tracker.getExecution(executionId, userId);
    return {
      success: true,
      execution: latest,
      response: payload,
    };
  } catch (error) {
    await tracker.setExecutionStatus(executionId, {
      status: "FAILED",
      errorSummary: {
        category: "UNKNOWN_ERROR",
        failedTool: execution.errorSummary?.failedTool || null,
        message: error?.message || "Resume failed",
        diagnosis: "Workflow could not be resumed from checkpoint.",
        decision: "TERMINATE",
        timestamp: new Date().toISOString(),
      },
      event: {
        type: "workflow_failed",
        level: "error",
        message: `Workflow resume failed: ${error?.message || "Unknown error"}`,
      },
    });
    throw error;
  }
};

/**
 * Safely cancel an active or waiting execution (prevents further retries).
 */
export const cancelExecutionWorkflow = async ({
  executionId,
  userId,
  reason = "Cancelled by user",
  tracker = defaultExecutionTracker,
}) => {
  const execution = await tracker.getExecution(executionId, userId);
  if (!execution) {
    const err = new Error("Execution not found");
    err.status = 404;
    throw err;
  }
  if (["SUCCESS", "CANCELLED"].includes(execution.status)) {
    return { success: true, execution };
  }

  const updated = await tracker.setExecutionStatus(executionId, {
    status: "CANCELLED",
    intervention: { required: false, completedSteps: [], pendingActions: [] },
    event: {
      type: "workflow_cancelled",
      level: "warning",
      message: reason || "Execution cancelled by user.",
    },
  });

  return { success: true, execution: updated };
};
