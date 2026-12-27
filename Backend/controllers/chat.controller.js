import crypto from "node:crypto";
import mongoose from "mongoose";
import { HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";

import { getChatGraph } from "../utils/chatGraph.js";
import Agent from "../models/agent.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import ActionLog from "../models/actionLog.model.js";
import { createAgentGraph } from "../utils/agentGraph.js";
import { deleteThreadCheckpoints } from "../config/mongoClient.js";
import { formatChatError } from "../config/llm.js";
import {
  appCache,
  CACHE_KEYS,
  invalidateUserActivity,
  invalidateUserConversations,
} from "../config/cache.js";
import Execution from "../models/execution.model.js";
import {
  defaultExecutionTracker,
  generateExecutionId,
} from "../services/selfHealing/executionTracker.js";
import { runWithExecutionContext } from "../services/selfHealing/executionContext.js";
import {
  buildGraphResponse,
  extractLastAiContent,
} from "../services/selfHealing/workflowResponseUtils.js";
import { claimAndValidateApproval } from "../services/approvalService.js";

const mongoApprovalMessageStore = {
  async findByIdAndUser(messageId, userId) {
    if (!messageId || !mongoose.isValidObjectId(messageId)) return null;
    return Message.findOne({ _id: messageId, userId }).lean();
  },
  async atomicClaimPending(messageId, userId) {
    if (!messageId || !mongoose.isValidObjectId(messageId)) return null;
    return Message.findOneAndUpdate(
      { _id: messageId, userId, approvalStatus: "pending" },
      { $set: { approvalStatus: "processing" } },
      { new: true }
    ).lean();
  },
};

const CONVS_CACHE_TTL_MS = 20_000;

// Look up user's agent from cached list before hitting MongoDB
const findUserAgentCached = async (userId, agentName) => {
  const idStr = String(userId);
  const cachedAgents = await appCache.get(CACHE_KEYS.agents(idStr));
  if (Array.isArray(cachedAgents)) {
    const hit = cachedAgents.find((a) => a.name === agentName);
    if (hit) return hit;
  }
  return Agent.findOne({ name: agentName, userId })
    .read("secondaryPreferred")
    .lean();
};

const escapeRegex = (str) =>
  String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const makeTitle = (text) => {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Conversation";
  return cleaned.length > 60 ? `${cleaned.slice(0, 57)}...` : cleaned;
};

const makePreview = (text) => {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
};

const generateSessionId = () =>
  `s_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

// Extract real completion/failure status from resumed LangGraph ToolMessages
const extractToolExecutionOutcome = (result) => {
  const messages = result?.messages || [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?._getType?.() === "tool") {
      if (msg.status === "error") {
        return {
          status: "failed",
          reason: String(msg.content || "Tool execution failed").slice(0, 500),
        };
      }

      // Unwrap MCP content block array if present
      let rawText = "";
      if (typeof msg.content === "string") {
        rawText = msg.content;
      } else if (Array.isArray(msg.content)) {
        rawText = msg.content
          .map((item) => (typeof item === "string" ? item : item?.text || ""))
          .join("\n");
      } else {
        rawText = JSON.stringify(msg.content || "");
      }

      try {
        const parsed = JSON.parse(rawText);
        if (parsed && typeof parsed === "object") {
          if (parsed.success === false || parsed.error) {
            return {
              status: "failed",
              reason: String(
                parsed.error || parsed.message || "Tool execution failed"
              ).slice(0, 500),
            };
          }
          if (parsed.success === true) {
            return { status: "completed", reason: null };
          }
        }
      } catch {
        // Non-JSON text: detect common failure phrasing from MCP error strings
        if (/not connected|failed|unauthorized|invalid_grant|expired/i.test(rawText)) {
          return {
            status: "failed",
            reason: rawText.trim().slice(0, 500),
          };
        }
      }
      return { status: "completed", reason: null };
    }
  }
  return { status: "approved", reason: null };
};

// Atomic single-round-trip upsert of Conversation + ordered insert of turn Messages
const persistChatTurn = async ({
  conversationId,
  userId,
  sessionId,
  threadId,
  agent = null,
  userMessageId,
  userCreatedAt,
  userContent,
  imageUrl = null,
  assistantMessageId,
  assistantCreatedAt,
  assistantContent,
  pendingActions = null,
  approvalStatus = null,
  latencyMs = null,
}) => {
  const now = assistantCreatedAt || new Date();
  const userTime = userCreatedAt || new Date(now.getTime() - 1);
  const title = makeTitle(userContent);
  const preview = makePreview(assistantContent || userContent);

  // Filter by unique index { userId, sessionId } to prevent E11000 races
  const setFields = {
    lastMessagePreview: preview,
    lastMessageAt: now,
    ...(agent
      ? {
          agentId: agent._id,
          agentName: agent.name,
          threadId,
        }
      : {}),
  };

  const setOnInsertFields = {
    _id: conversationId,
    userId,
    sessionId,
    title,
    isArchived: false,
    ...(agent ? {} : { agentId: null, agentName: "", threadId }),
  };

  const ops = [
    Conversation.updateOne(
      { userId, sessionId },
      {
        $setOnInsert: setOnInsertFields,
        $set: setFields,
        $inc: { messageCount: 2 },
      },
      { upsert: true }
    ),
    Message.insertMany(
      [
        {
          _id: userMessageId,
          conversationId,
          userId,
          role: "user",
          content: userContent,
          imageUrl: imageUrl || null,
          agentName: agent?.name || null,
          createdAt: userTime,
          updatedAt: userTime,
        },
        {
          _id: assistantMessageId,
          conversationId,
          userId,
          role: "assistant",
          content: assistantContent,
          agentName: agent?.name || null,
          pendingActions: pendingActions?.length ? pendingActions : undefined,
          approvalStatus,
          latencyMs,
          createdAt: now,
          updatedAt: now,
        },
      ],
      { ordered: true }
    ),
  ];

  if (Array.isArray(pendingActions) && pendingActions.length > 0) {
    ops.push(
      ActionLog.insertMany(
        pendingActions.map((action) => ({
          userId,
          agentId: agent?._id || null,
          agentName: agent?.name || "",
          conversationId,
          action: action.name,
          actionId: action.id || null,
          status: "pending_approval",
          details: action.originalArgs || action.args || {},
          originalDetails: action.originalArgs || action.args || {},
          agentReason: action.reason || null,
          sources: Array.isArray(action.sources) ? action.sources : undefined,
          flags: Array.isArray(action.flags) ? action.flags : undefined,
          edited: false,
          editedFields: [],
        }))
      )
    );
  }

  await Promise.all(ops);
};

// ---------------------------------------------------------------------------
// CHAT ENDPOINTS (Fast path: no blocking DB reads/writes around LLM call)
// ---------------------------------------------------------------------------

export const chat = async (req, res) => {
  const startedAt = Date.now();
  try {
    const trimmed = String(req.body.message || "").trim();
    if (!trimmed) {
      return res.status(400).json({ message: "Message is required" });
    }

    const sessionId = req.body.sessionId
      ? String(req.body.sessionId).trim().slice(0, 64)
      : generateSessionId();
    const threadId = `${req.user._id.toString()}:${sessionId}`;

    const conversationId =
      req.body.conversationId && mongoose.isValidObjectId(req.body.conversationId)
        ? new mongoose.Types.ObjectId(req.body.conversationId)
        : new mongoose.Types.ObjectId();
    // Generate userMessageId BEFORE LLM call so _id and createdAt are strictly chronological
    const userMessageId = new mongoose.Types.ObjectId();
    const userCreatedAt = new Date();

    const data = await getChatGraph().invoke(
      { messages: [new HumanMessage(trimmed)] },
      { configurable: { thread_id: threadId } }
    );

    const assistantMessageId = new mongoose.Types.ObjectId();
    const assistantCreatedAt = new Date(
      Math.max(Date.now(), userCreatedAt.getTime() + 1)
    );
    const lastMessage = extractLastAiContent(data) || "Done.";
    const latencyMs = Date.now() - startedAt;

    // Return answer immediately; persist readable DB records in parallel in background
    invalidateUserConversations(req.user._id);
    invalidateUserActivity(req.user._id);
    res.status(200).json({
      aiResponse: lastMessage,
      conversationId,
      conversationTitle: makeTitle(trimmed),
      sessionId,
      messageId: assistantMessageId,
      latencyMs,
    });

    persistChatTurn({
      conversationId,
      userId: req.user._id,
      sessionId,
      threadId,
      userMessageId,
      userCreatedAt,
      userContent: trimmed,
      assistantMessageId,
      assistantCreatedAt,
      assistantContent: lastMessage,
      latencyMs,
    }).catch((err) => {
      console.error("Background chat persistence error:", err.message);
    });
  } catch (error) {
    console.error("Chat controller error:", error.message || error);
    const formatted = formatChatError(error);
    return res.status(formatted.status).json({ message: formatted.message });
  }
};

export const agentChat = async (req, res) => {
  const startedAt = Date.now();
  let executionId = null;
  try {
    const { agent, imageUrl } = req.body;
    const trimmed = String(req.body.message || "").trim();
    const cleanImageUrl = imageUrl ? String(imageUrl).trim() : null;

    if (!trimmed) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (!agent) {
      return res.status(400).json({ message: "Agent name is required" });
    }

    const existingAgent = await findUserAgentCached(req.user._id, agent);

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const sessionId = req.body.sessionId
      ? String(req.body.sessionId).trim().slice(0, 64)
      : generateSessionId();
    const threadId = `${req.user._id.toString()}:${existingAgent._id.toString()}:${sessionId}`;

    const conversationId =
      req.body.conversationId && mongoose.isValidObjectId(req.body.conversationId)
        ? new mongoose.Types.ObjectId(req.body.conversationId)
        : new mongoose.Types.ObjectId();
    // Generate userMessageId BEFORE LLM call so _id and createdAt are strictly chronological
    const userMessageId = new mongoose.Types.ObjectId();
    const userCreatedAt = new Date();
    executionId = generateExecutionId();

    await defaultExecutionTracker.createExecution({
      executionId,
      userId: req.user._id,
      conversationId,
      agentId: existingAgent._id,
      agentName: existingAgent.name,
      workflowName: "agent_chat_workflow",
      taskSummary: makeTitle(trimmed),
      sessionId,
      threadId,
    });

    const graph = await createAgentGraph(existingAgent, req.user._id);
    const config = {
      configurable: {
        thread_id: threadId,
        executionId,
        userId: req.user._id.toString(),
      },
      recursionLimit: 15,
    };

    const userContent = cleanImageUrl
      ? `${trimmed}\n\n[Attached Image URL: ${cleanImageUrl}]`
      : trimmed;

    const result = await runWithExecutionContext(
      {
        executionId,
        userId: req.user._id.toString(),
        userEmail: req.user.email || "",
        threadId,
      },
      () => graph.invoke({ messages: [new HumanMessage(userContent)] }, config)
    );

    const assistantMessageId = new mongoose.Types.ObjectId();
    const assistantCreatedAt = new Date(
      Math.max(Date.now(), userCreatedAt.getTime() + 1)
    );
    const payload = buildGraphResponse(result);
    const latencyMs = Date.now() - startedAt;

    // Finalize or pause execution record based on real verified outcome
    const completedTools = await defaultExecutionTracker.getCompletedStepNames(executionId);
    const currentExec = await defaultExecutionTracker.getExecution(executionId);

    const execStatusUpdate = payload.requiresApproval
      ? defaultExecutionTracker.setExecutionStatus(executionId, {
          status: "WAITING_FOR_APPROVAL",
          finalResult: payload.aiResponse,
          intervention: {
            required: true,
            type: "tool_approval",
            whatFailed: null,
            whyFailed: "Approval required before executing sensitive write action.",
            completedSteps: completedTools,
            requiredAction: "Approve or reject the pending action card in chat.",
            canRetry: false,
            pendingActions: payload.pendingActions,
          },
          event: {
            type: "approval_requested",
            level: "warning",
            message: `Paused for user approval: ${payload.pendingActions.map((a) => a.name).join(", ")}.`,
          },
        })
      : currentExec?.status === "WAITING_FOR_APPROVAL" || currentExec?.status === "FAILED"
        ? defaultExecutionTracker.setExecutionStatus(executionId, {
            status: currentExec.status,
            finalResult: payload.aiResponse,
          })
        : defaultExecutionTracker.setExecutionStatus(executionId, {
            status: "SUCCESS",
            finalResult: payload.aiResponse,
            verified: true,
            event: {
              type: "workflow_completed",
              level: "success",
              message: `Workflow completed successfully in ${latencyMs}ms.`,
            },
          });

    const persistencePromise = Promise.all([
      execStatusUpdate,
      persistChatTurn({
        conversationId,
        userId: req.user._id,
        sessionId,
        threadId,
        agent: existingAgent,
        userMessageId,
        userCreatedAt,
        userContent: trimmed,
        imageUrl: cleanImageUrl,
        assistantMessageId,
        assistantCreatedAt,
        assistantContent: payload.aiResponse,
        pendingActions: payload.requiresApproval ? payload.pendingActions : null,
        approvalStatus: payload.requiresApproval ? "pending" : null,
        latencyMs,
      }),
    ]);

    if (payload.requiresApproval) {
      // Ensure pending approval message & action log exist before user clicks Approve
      await persistencePromise;
    } else {
      persistencePromise.catch((err) => {
        console.error("Background agent chat persistence error:", err.message);
      });
    }

    invalidateUserConversations(req.user._id);
    invalidateUserActivity(req.user._id);
    return res.status(200).json({
      ...payload,
      executionId,
      conversationId,
      conversationTitle: makeTitle(trimmed),
      sessionId,
      messageId: assistantMessageId,
      latencyMs,
    });
  } catch (error) {
    console.error("Agent chat controller error:", error.message || error);
    if (executionId) {
      defaultExecutionTracker
        .setExecutionStatus(executionId, {
          status: "FAILED",
          errorSummary: {
            category: "UNKNOWN_ERROR",
            failedTool: null,
            message: error?.message || "Agent execution failed",
            diagnosis: "Unhandled error interrupted workflow execution.",
            decision: "TERMINATE",
            timestamp: new Date().toISOString(),
          },
          event: {
            type: "workflow_failed",
            level: "error",
            message: `Workflow failed: ${error?.message || "Unknown error"}`,
          },
        })
        .catch(() => {});
    }
    const formatted = formatChatError(error);
    return res.status(formatted.status).json({ message: formatted.message });
  }
};

export const approveAgentAction = async (req, res) => {
  const startedAt = Date.now();
  let activeExecutionId = null;
  let claimedMessageId = null;
  try {
    const {
      agent,
      approved,
      reason,
      sessionId,
      messageId,
      conversationId,
      executionId,
      actionId,
      editedFields,
      confirmedFlagKeys,
      actions,
    } = req.body;

    if (!agent) {
      return res.status(400).json({ message: "Agent name is required" });
    }
    if (!Array.isArray(actions) && typeof approved !== "boolean") {
      return res
        .status(400)
        .json({ message: "Approval decision (boolean or actions array) is required" });
    }

    const existingAgent = await findUserAgentCached(req.user._id, agent);

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const cleanSessionId = sessionId ? String(sessionId).trim().slice(0, 64) : "";
    const threadId = cleanSessionId
      ? `${req.user._id.toString()}:${existingAgent._id.toString()}:${cleanSessionId}`
      : `${req.user._id.toString()}:${existingAgent._id.toString()}`;

    const validConvId =
      conversationId && mongoose.isValidObjectId(conversationId)
        ? new mongoose.Types.ObjectId(conversationId)
        : null;

    // Validate ownership, edited fields (Zod + date + SSRF), recompute warning flags,
    // and atomically claim pending -> processing so double approvals can NEVER execute twice
    const claim = await claimAndValidateApproval({
      messageId,
      userId: req.user._id,
      userEmail: req.user.email || "",
      body: { approved, reason, actionId, editedFields, confirmedFlagKeys, actions },
      messageStore: mongoApprovalMessageStore,
    });

    if (!claim.ok) {
      return res.status(claim.status).json({
        success: false,
        code: claim.code,
        message: claim.message,
        ...(claim.actionId ? { actionId: claim.actionId } : {}),
        ...(claim.fieldErrors ? { fieldErrors: claim.fieldErrors } : {}),
        ...(claim.flags ? { flags: claim.flags } : {}),
        ...(claim.newFlags ? { newFlags: claim.newFlags } : {}),
        ...(claim.flagsByAction ? { flagsByAction: claim.flagsByAction } : {}),
        ...(claim.editedArgs ? { editedArgs: claim.editedArgs } : {}),
      });
    }

    claimedMessageId = messageId;
    const anyApproved = claim.approvedCount > 0;
    const now = new Date();

    // Resolve the paused Execution record so recovery timeline stays unified
    if (executionId) {
      activeExecutionId = String(executionId).trim();
    } else if (validConvId) {
      const pendingExec = await Execution.findOne({
        conversationId: validConvId,
        userId: req.user._id,
        status: "WAITING_FOR_APPROVAL",
      })
        .sort({ startedAt: -1 })
        .select("executionId -_id")
        .lean();
      activeExecutionId = pendingExec?.executionId || null;
    }

    const editedSummary = claim.resolvedActions
      .filter((a) => a.edited)
      .map((a) => `${a.name} (edited: ${a.editedFields.join(", ")})`);

    if (activeExecutionId) {
      await defaultExecutionTracker.setExecutionStatus(activeExecutionId, {
        status: anyApproved ? "RUNNING" : "CANCELLED",
        intervention: { required: false, completedSteps: [], pendingActions: [] },
        event: {
          type: anyApproved ? "approval_granted" : "approval_rejected",
          level: anyApproved ? "success" : "warning",
          message: anyApproved
            ? `User approved ${claim.approvedCount} action(s)${
                claim.rejectedCount > 0 ? `, rejected ${claim.rejectedCount}` : ""
              }${editedSummary.length ? ` — ${editedSummary.join("; ")}` : ""}. Resuming workflow.`
            : `User rejected pending action(s).${reason ? ` Reason: ${reason}` : ""}`,
        },
      });
    }

    // Persist resolved per-action args/flags/edit audit info right as we resume
    const updatedPendingActions = claim.resolvedActions.map((a) => ({
      id: a.id,
      name: a.name,
      args: a.finalArgs,
      originalArgs: a.originalArgs,
      finalArgs: a.finalArgs,
      reason: a.reason || null,
      sources: a.sources || [],
      flags: a.flags || [],
      displayMeta: a.displayMeta,
      edited: Boolean(a.edited),
      editedFields: a.editedFields || [],
      status: a.status,
      resolvedAt: now,
    }));

    const statusUpdates = [];
    if (messageId && mongoose.isValidObjectId(messageId)) {
      statusUpdates.push(
        Message.updateOne(
          { _id: messageId, userId: req.user._id },
          {
            $set: {
              approvalStatus: claim.aggregateStatus,
              pendingActions: updatedPendingActions,
            },
          }
        )
      );
    }

    if (validConvId) {
      for (const a of claim.resolvedActions) {
        const logFilter = {
          conversationId: validConvId,
          userId: req.user._id,
          status: "pending_approval",
          action: a.name,
          ...(a.id ? { $or: [{ actionId: a.id }, { actionId: null }] } : {}),
        };
        statusUpdates.push(
          ActionLog.updateOne(logFilter, {
            $set: {
              status: a.status === "approved" ? "approved" : "rejected",
              details: a.finalArgs,
              originalDetails: a.originalArgs,
              finalDetails: a.finalArgs,
              edited: Boolean(a.edited),
              editedFields: a.editedFields || [],
              flags: a.flags || [],
              ...(a.rejectReason ? { reason: a.rejectReason } : reason ? { reason: String(reason).trim() } : {}),
            },
          })
        );
      }
    }

    const graphPromise = createAgentGraph(existingAgent, req.user._id).then(
      (graph) =>
        runWithExecutionContext(
          {
            executionId: activeExecutionId,
            userId: req.user._id.toString(),
            userEmail: req.user.email || "",
            threadId,
          },
          () =>
            graph.invoke(
              new Command({
                resume: {
                  approved: anyApproved,
                  decisions: claim.decisionsForGraph,
                  ...(reason ? { reason: String(reason).trim() } : {}),
                },
              }),
              {
                configurable: {
                  thread_id: threadId,
                  executionId: activeExecutionId,
                  userId: req.user._id.toString(),
                },
                recursionLimit: 15,
              }
            )
        )
    );

    const [result] = await Promise.all([graphPromise, ...statusUpdates]);
    const payload = buildGraphResponse(result);
    const latencyMs = Date.now() - startedAt;
    const assistantMsgId = new mongoose.Types.ObjectId();

    res.status(200).json({
      ...payload,
      approvalStatus: claim.aggregateStatus,
      resolvedActions: updatedPendingActions,
      executionId: activeExecutionId,
      conversationId: validConvId,
      sessionId: cleanSessionId || null,
      messageId: assistantMsgId,
      latencyMs,
    });

    if (activeExecutionId) {
      const outcome = anyApproved
        ? extractToolExecutionOutcome(result)
        : { status: "rejected", reason: reason ? String(reason).trim() : null };

      const completedTools = await defaultExecutionTracker.getCompletedStepNames(
        activeExecutionId
      );
      const latestExec = await defaultExecutionTracker.getExecution(activeExecutionId);

      const finalStatus = payload.requiresApproval
        ? "WAITING_FOR_APPROVAL"
        : !anyApproved
          ? "CANCELLED"
          : latestExec?.status === "WAITING_FOR_APPROVAL"
            ? "WAITING_FOR_APPROVAL"
            : outcome.status === "failed" || latestExec?.status === "FAILED"
              ? "FAILED"
              : "SUCCESS";

      defaultExecutionTracker
        .setExecutionStatus(activeExecutionId, {
          status: finalStatus,
          finalResult: payload.aiResponse,
          verified: finalStatus === "SUCCESS",
          ...(payload.requiresApproval
            ? {
                intervention: {
                  required: true,
                  type: "tool_approval",
                  whatFailed: null,
                  whyFailed: "Next workflow step requires user approval.",
                  completedSteps: completedTools,
                  requiredAction: "Approve or reject the pending action card in chat.",
                  canRetry: false,
                  pendingActions: payload.pendingActions,
                },
              }
            : {}),
          event: {
            type:
              finalStatus === "SUCCESS"
                ? "workflow_completed"
                : finalStatus === "CANCELLED"
                  ? "workflow_cancelled"
                  : finalStatus === "WAITING_FOR_APPROVAL"
                    ? "approval_requested"
                    : "workflow_failed",
            level:
              finalStatus === "SUCCESS"
                ? "success"
                : finalStatus === "FAILED"
                  ? "error"
                  : "warning",
            message:
              finalStatus === "SUCCESS"
                ? "Approved action executed and workflow completed successfully."
                : finalStatus === "CANCELLED"
                  ? "Workflow cancelled by user decision."
                  : finalStatus === "WAITING_FOR_APPROVAL"
                    ? "Paused for next step approval or intervention."
                    : `Action execution failed: ${outcome.reason || "See tool details"}`,
          },
        })
        .catch(() => {});
    }

    if (validConvId) {
      const outcome = anyApproved
        ? extractToolExecutionOutcome(result)
        : { status: "rejected", reason: reason ? String(reason).trim() : null };

      const followUpOps = [
        ActionLog.updateMany(
          {
            conversationId: validConvId,
            userId: req.user._id,
            status: "approved",
          },
          {
            $set: {
              status: outcome.status,
              ...(outcome.reason ? { reason: outcome.reason } : {}),
            },
          }
        ),
        Message.create({
          _id: assistantMsgId,
          conversationId: validConvId,
          userId: req.user._id,
          role: "assistant",
          content: payload.aiResponse,
          agentName: existingAgent.name,
          pendingActions: payload.requiresApproval
            ? payload.pendingActions
            : undefined,
          approvalStatus: payload.requiresApproval ? "pending" : null,
          latencyMs,
        }),
        Conversation.updateOne(
          { _id: validConvId },
          {
            $set: {
              lastMessagePreview: makePreview(payload.aiResponse),
              lastMessageAt: new Date(),
              agentId: existingAgent._id,
              agentName: existingAgent.name,
            },
            $inc: { messageCount: 1 },
          }
        ),
      ];
      if (payload.requiresApproval) {
        followUpOps.push(
          ActionLog.insertMany(
            payload.pendingActions.map((action) => ({
              userId: req.user._id,
              agentId: existingAgent._id,
              agentName: existingAgent.name,
              conversationId: validConvId,
              action: action.name,
              actionId: action.id || null,
              status: "pending_approval",
              details: action.originalArgs || action.args || {},
              originalDetails: action.originalArgs || action.args || {},
              agentReason: action.reason || null,
              sources: Array.isArray(action.sources) ? action.sources : undefined,
              flags: Array.isArray(action.flags) ? action.flags : undefined,
              edited: false,
              editedFields: [],
            }))
          )
        );
      }
      Promise.all(followUpOps).catch((err) => {
        console.error("Background approval persistence error:", err.message);
      });
    }
  } catch (error) {
    console.error("Approve agent action error:", error.message || error);
    // Roll back processing lock if resume crashed before completing
    if (claimedMessageId && mongoose.isValidObjectId(claimedMessageId)) {
      Message.updateOne(
        { _id: claimedMessageId, userId: req.user._id, approvalStatus: "processing" },
        { $set: { approvalStatus: "pending" } }
      ).catch(() => {});
    }
    if (activeExecutionId) {
      defaultExecutionTracker
        .setExecutionStatus(activeExecutionId, {
          status: "FAILED",
          errorSummary: {
            category: "UNKNOWN_ERROR",
            failedTool: null,
            message: error?.message || "Approval resume failed",
            diagnosis: "Unexpected error during resumed execution.",
            decision: "TERMINATE",
            timestamp: new Date().toISOString(),
          },
          event: {
            type: "workflow_failed",
            level: "error",
            message: `Resumed workflow failed: ${error?.message || "Unknown error"}`,
          },
        })
        .catch(() => {});
    }
    const formatted = formatChatError(error);
    return res.status(formatted.status).json({ message: formatted.message });
  }
};

// ---------------------------------------------------------------------------
// CHAT HISTORY ENDPOINTS (Fast single-query reads via secondaryPreferred)
// ---------------------------------------------------------------------------

export const getConversations = async (req, res) => {
  try {
    const userId = req.user._id;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 30)
    );
    const search = String(req.query.search || "").trim();
    const agentId = req.query.agentId;

    const filter = { userId, isArchived: false };
    if (agentId && mongoose.isValidObjectId(agentId)) {
      filter.agentId = agentId;
    }
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { title: regex },
        { lastMessagePreview: regex },
        { agentName: regex },
      ];
    }

    const canCache = !search && !agentId && page === 1;
    const convCacheKey = `${CACHE_KEYS.conversationsPrefix(String(userId))}${page}:${limit}`;
    if (canCache) {
      const cached = await appCache.get(convCacheKey);
      if (cached) {
        return res.status(200).json(cached);
      }
    }

    // Fetch limit + 1 to detect hasMore WITHOUT running a second countDocuments query
    const rows = await Conversation.find(filter)
      .select(
        "_id title agentId agentName sessionId lastMessagePreview messageCount lastMessageAt createdAt"
      )
      .sort({ lastMessageAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .read("secondaryPreferred")
      .lean();

    const hasMore = rows.length > limit;
    const conversations = hasMore ? rows.slice(0, limit) : rows;
    const responsePayload = {
      success: true,
      conversations,
      pagination: {
        page,
        limit,
        hasMore,
      },
    };

    if (canCache) {
      await appCache.set(convCacheKey, responsePayload, CONVS_CACHE_TTL_MS);
    }

    return res.status(200).json(responsePayload);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to fetch conversations: ${error.message}`,
    });
  }
};

export const getConversationMessages = async (req, res) => {
  try {
    const userId = req.user._id;
    const conversationId = req.params.id;

    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ message: "Invalid conversation ID" });
    }

    // Fetch conversation metadata and messages in parallel from nearest healthy shard
    const [conversation, messages] = await Promise.all([
      Conversation.findOne({ _id: conversationId, userId })
        .select(
          "_id title agentId agentName sessionId messageCount lastMessageAt createdAt"
        )
        .read("secondaryPreferred")
        .lean(),
      Message.find({ conversationId, userId })
        .select(
          "_id role content imageUrl agentName pendingActions approvalStatus isError latencyMs createdAt"
        )
        .sort({ createdAt: 1, _id: 1 })
        .limit(200)
        .read("secondaryPreferred")
        .lean(),
    ]);

    if (!conversation) {
      return res.status(404).json({ message: "Conversation not found" });
    }

    return res.status(200).json({
      success: true,
      conversation,
      messages,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to load conversation: ${error.message}`,
    });
  }
};

export const renameConversation = async (req, res) => {
  try {
    const userId = req.user._id;
    const conversationId = req.params.id;
    const title = String(req.body.title || "").trim().slice(0, 120);

    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ message: "Invalid conversation ID" });
    }
    if (!title) {
      return res.status(400).json({ message: "Title is required" });
    }

    const conversation = await Conversation.findOneAndUpdate(
      { _id: conversationId, userId },
      { $set: { title } },
      { new: true }
    )
      .select(
        "_id title agentName sessionId lastMessagePreview messageCount lastMessageAt"
      )
      .lean();

    if (!conversation) {
      return res.status(404).json({ message: "Conversation not found" });
    }

    invalidateUserConversations(userId);
    return res.status(200).json({ success: true, conversation });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to rename conversation: ${error.message}`,
    });
  }
};

export const deleteConversation = async (req, res) => {
  try {
    const userId = req.user._id;
    const conversationId = req.params.id;

    if (!mongoose.isValidObjectId(conversationId)) {
      return res.status(400).json({ message: "Invalid conversation ID" });
    }

    const conversation = await Conversation.findOneAndDelete({
      _id: conversationId,
      userId,
    }).lean();

    if (!conversation) {
      return res.status(404).json({ message: "Conversation not found" });
    }

    invalidateUserConversations(userId);
    invalidateUserActivity(userId);
    res.status(200).json({
      success: true,
      message: "Conversation deleted successfully",
    });

    // Clean related records & LangGraph checkpoints in the background
    Promise.all([
      Message.deleteMany({ conversationId, userId }),
      ActionLog.deleteMany({ conversationId, userId }),
      deleteThreadCheckpoints(conversation.threadId),
    ]).catch((err) => {
      console.warn("Background conversation cleanup warning:", err.message);
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to delete conversation: ${error.message}`,
    });
  }
};

export const getActionLogs = async (req, res) => {
  try {
    const userId = req.user._id;
    const limit = Math.min(
      50,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const logs = await ActionLog.find({ userId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .read("secondaryPreferred")
      .lean();

    return res.status(200).json({ success: true, logs });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to fetch action logs: ${error.message}`,
    });
  }
};
