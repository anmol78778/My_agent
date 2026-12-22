import crypto from "node:crypto";
import mongoose from "mongoose";
import { HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";

import chatGraph from "../utils/chatGraph.js";
import Agent from "../models/agent.model.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import ActionLog from "../models/actionLog.model.js";
import { createAgentGraph } from "../utils/agentGraph.js";
import { deleteThreadCheckpoints } from "../config/mongoClient.js";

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

const generateSessionId = () => `s_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

const extractInterruptPayload = (result) => {
  const interrupts = result?.__interrupt__;
  if (!Array.isArray(interrupts) || interrupts.length === 0) {
    return null;
  }
  const first = interrupts[0];
  return first?.value || first;
};

const extractLastAiContent = (result) => {
  const messages = result?.messages || [];
  const last = messages[messages.length - 1];
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  if (Array.isArray(last.content)) {
    return last.content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return String(last.content || "");
};

const buildGraphResponse = (result) => {
  const interruptPayload = extractInterruptPayload(result);
  if (interruptPayload?.pendingActions?.length) {
    return {
      requiresApproval: true,
      pendingActions: interruptPayload.pendingActions,
      aiResponse:
        "I need your approval before executing the following action(s).",
    };
  }
  return {
    requiresApproval: false,
    pendingActions: [],
    aiResponse: extractLastAiContent(result) || "Done.",
  };
};

// Find or create a readable Conversation document mapped to the LangGraph threadId
const getOrCreateConversation = async ({
  userId,
  sessionId,
  threadId,
  agent = null,
  firstMessage = "",
}) => {
  let conversation = await Conversation.findOne({ userId, sessionId });
  if (!conversation) {
    conversation = await Conversation.create({
      userId,
      sessionId,
      threadId,
      agentId: agent?._id || null,
      agentName: agent?.name || "",
      title: makeTitle(firstMessage),
      lastMessagePreview: makePreview(firstMessage),
      messageCount: 0,
      lastMessageAt: new Date(),
    });
  }
  return conversation;
};

const recordTurnMessages = async ({
  conversation,
  userId,
  userContent,
  imageUrl = null,
  assistantContent,
  agentName = null,
  pendingActions = null,
  approvalStatus = null,
  latencyMs = null,
}) => {
  const [userMsg, assistantMsg] = await Message.insertMany([
    {
      conversationId: conversation._id,
      userId,
      role: "user",
      content: userContent,
      imageUrl: imageUrl || null,
      agentName,
    },
    {
      conversationId: conversation._id,
      userId,
      role: "assistant",
      content: assistantContent,
      agentName,
      pendingActions: pendingActions?.length ? pendingActions : undefined,
      approvalStatus,
      latencyMs,
    },
  ]);

  await Conversation.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastMessagePreview: makePreview(assistantContent || userContent),
        lastMessageAt: new Date(),
      },
      $inc: { messageCount: 2 },
    }
  );

  return { userMsg, assistantMsg };
};

const logPendingActions = async ({
  userId,
  agent,
  conversationId,
  pendingActions,
}) => {
  if (!Array.isArray(pendingActions) || pendingActions.length === 0) return;
  try {
    await ActionLog.insertMany(
      pendingActions.map((action) => ({
        userId,
        agentId: agent?._id || null,
        agentName: agent?.name || "",
        conversationId,
        action: action.name,
        status: "pending_approval",
        details: action.args || {},
      }))
    );
  } catch (err) {
    console.warn("Failed to log pending actions:", err.message);
  }
};

// ---------------------------------------------------------------------------
// CHAT ENDPOINTS
// ---------------------------------------------------------------------------

export const chat = async (req, res) => {
  const startedAt = Date.now();
  try {
    const { message } = req.body;
    const trimmed = String(message || "").trim();
    if (!trimmed) {
      return res.status(400).json({ message: "Message is required" });
    }

    const sessionId = req.body.sessionId
      ? String(req.body.sessionId).trim().slice(0, 64)
      : generateSessionId();
    const threadId = `${req.user._id.toString()}:${sessionId}`;

    const conversation = await getOrCreateConversation({
      userId: req.user._id,
      sessionId,
      threadId,
      firstMessage: trimmed,
    });

    const data = await chatGraph.invoke(
      { messages: [new HumanMessage(trimmed)] },
      { configurable: { thread_id: threadId } }
    );

    const lastMessage = extractLastAiContent(data) || "Done.";
    const latencyMs = Date.now() - startedAt;

    const { assistantMsg } = await recordTurnMessages({
      conversation,
      userId: req.user._id,
      userContent: trimmed,
      assistantContent: lastMessage,
      latencyMs,
    });

    return res.status(200).json({
      aiResponse: lastMessage,
      conversationId: conversation._id,
      conversationTitle: conversation.title,
      sessionId,
      messageId: assistantMsg._id,
      latencyMs,
    });
  } catch (error) {
    console.error("Chat controller error:", error);
    return res.status(500).json({ message: `Chat error: ${error.message}` });
  }
};

export const agentChat = async (req, res) => {
  const startedAt = Date.now();
  try {
    const { message, agent, imageUrl } = req.body;
    const trimmed = String(message || "").trim();
    const cleanImageUrl = imageUrl ? String(imageUrl).trim() : null;

    if (!trimmed) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (!agent) {
      return res.status(400).json({ message: "Agent name is required" });
    }

    const existingAgent = await Agent.findOne({
      name: agent,
      userId: req.user._id,
    }).lean();

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const sessionId = req.body.sessionId
      ? String(req.body.sessionId).trim().slice(0, 64)
      : generateSessionId();
    const threadId = `${req.user._id.toString()}:${existingAgent._id.toString()}:${sessionId}`;

    const conversation = await getOrCreateConversation({
      userId: req.user._id,
      sessionId,
      threadId,
      agent: existingAgent,
      firstMessage: trimmed,
    });

    const graph = await createAgentGraph(existingAgent, req.user._id);
    const config = {
      configurable: { thread_id: threadId },
      recursionLimit: 15,
    };

    const userContent = cleanImageUrl
      ? `${trimmed}\n\n[Attached Image URL: ${cleanImageUrl}]`
      : trimmed;

    const result = await graph.invoke(
      { messages: [new HumanMessage(userContent)] },
      config
    );

    const payload = buildGraphResponse(result);
    const latencyMs = Date.now() - startedAt;

    const { assistantMsg } = await recordTurnMessages({
      conversation,
      userId: req.user._id,
      userContent: trimmed,
      imageUrl: cleanImageUrl,
      assistantContent: payload.aiResponse,
      agentName: existingAgent.name,
      pendingActions: payload.requiresApproval ? payload.pendingActions : null,
      approvalStatus: payload.requiresApproval ? "pending" : null,
      latencyMs,
    });

    if (payload.requiresApproval) {
      await logPendingActions({
        userId: req.user._id,
        agent: existingAgent,
        conversationId: conversation._id,
        pendingActions: payload.pendingActions,
      });
    }

    return res.status(200).json({
      ...payload,
      conversationId: conversation._id,
      conversationTitle: conversation.title,
      sessionId,
      messageId: assistantMsg._id,
      latencyMs,
    });
  } catch (error) {
    console.error("Agent chat controller error:", error);
    return res.status(500).json({
      message: `Agent chat error: ${error.message}`,
    });
  }
};

export const approveAgentAction = async (req, res) => {
  const startedAt = Date.now();
  try {
    const { agent, approved, reason, sessionId, messageId } = req.body;

    if (!agent) {
      return res.status(400).json({ message: "Agent name is required" });
    }
    if (typeof approved !== "boolean") {
      return res
        .status(400)
        .json({ message: "Approval decision (boolean) is required" });
    }

    const existingAgent = await Agent.findOne({
      name: agent,
      userId: req.user._id,
    }).lean();

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const cleanSessionId = sessionId ? String(sessionId).trim().slice(0, 64) : "";
    const threadId = cleanSessionId
      ? `${req.user._id.toString()}:${existingAgent._id.toString()}:${cleanSessionId}`
      : `${req.user._id.toString()}:${existingAgent._id.toString()}`;

    const conversation = cleanSessionId
      ? await Conversation.findOne({
          userId: req.user._id,
          sessionId: cleanSessionId,
        })
      : null;

    // Update pending message & ActionLog status in DB
    const decisionStatus = approved ? "approved" : "rejected";
    if (messageId && mongoose.isValidObjectId(messageId)) {
      await Message.updateOne(
        { _id: messageId, userId: req.user._id },
        { $set: { approvalStatus: decisionStatus } }
      );
    } else if (conversation) {
      await Message.updateMany(
        {
          conversationId: conversation._id,
          userId: req.user._id,
          approvalStatus: "pending",
        },
        { $set: { approvalStatus: decisionStatus } }
      );
    }

    if (conversation) {
      await ActionLog.updateMany(
        {
          conversationId: conversation._id,
          userId: req.user._id,
          status: "pending_approval",
        },
        {
          $set: {
            status: approved ? "approved" : "rejected",
            ...(reason ? { reason: String(reason).trim() } : {}),
          },
        }
      );
    }

    const graph = await createAgentGraph(existingAgent, req.user._id);
    const config = {
      configurable: { thread_id: threadId },
      recursionLimit: 15,
    };

    const result = await graph.invoke(
      new Command({
        resume: {
          approved,
          ...(reason ? { reason: String(reason).trim() } : {}),
        },
      }),
      config
    );

    const payload = buildGraphResponse(result);
    const latencyMs = Date.now() - startedAt;

    let assistantMsgId = null;
    if (conversation) {
      const assistantMsg = await Message.create({
        conversationId: conversation._id,
        userId: req.user._id,
        role: "assistant",
        content: payload.aiResponse,
        agentName: existingAgent.name,
        pendingActions: payload.requiresApproval
          ? payload.pendingActions
          : undefined,
        approvalStatus: payload.requiresApproval ? "pending" : null,
        latencyMs,
      });
      assistantMsgId = assistantMsg._id;

      await Conversation.updateOne(
        { _id: conversation._id },
        {
          $set: {
            lastMessagePreview: makePreview(payload.aiResponse),
            lastMessageAt: new Date(),
          },
          $inc: { messageCount: 1 },
        }
      );

      if (payload.requiresApproval) {
        await logPendingActions({
          userId: req.user._id,
          agent: existingAgent,
          conversationId: conversation._id,
          pendingActions: payload.pendingActions,
        });
      }
    }

    return res.status(200).json({
      ...payload,
      conversationId: conversation?._id || null,
      sessionId: cleanSessionId || null,
      messageId: assistantMsgId,
      latencyMs,
    });
  } catch (error) {
    console.error("Approve agent action error:", error);
    return res.status(500).json({
      message: `Approval error: ${error.message}`,
    });
  }
};

// ---------------------------------------------------------------------------
// CHAT HISTORY ENDPOINTS (Readable MongoDB collections)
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

    const [conversations, total] = await Promise.all([
      Conversation.find(filter)
        .select(
          "_id title agentId agentName sessionId lastMessagePreview messageCount lastMessageAt createdAt"
        )
        .sort({ lastMessageAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Conversation.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      conversations,
      pagination: {
        page,
        limit,
        total,
        hasMore: page * limit < total,
      },
    });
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

    const conversation = await Conversation.findOne({
      _id: conversationId,
      userId,
    })
      .select(
        "_id title agentId agentName sessionId messageCount lastMessageAt createdAt"
      )
      .lean();

    if (!conversation) {
      return res.status(404).json({ message: "Conversation not found" });
    }

    const messages = await Message.find({ conversationId, userId })
      .select(
        "_id role content imageUrl agentName pendingActions approvalStatus isError latencyMs createdAt"
      )
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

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
      .select("_id title agentName sessionId lastMessagePreview messageCount lastMessageAt")
      .lean();

    if (!conversation) {
      return res.status(404).json({ message: "Conversation not found" });
    }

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

    await Promise.all([
      Message.deleteMany({ conversationId, userId }),
      ActionLog.deleteMany({ conversationId, userId }),
      deleteThreadCheckpoints(conversation.threadId),
    ]);

    return res.status(200).json({
      success: true,
      message: "Conversation deleted successfully",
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
      .lean();

    return res.status(200).json({ success: true, logs });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to fetch action logs: ${error.message}`,
    });
  }
};
