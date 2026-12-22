import { HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import chatGraph from "../utils/chatGraph.js";
import Agent from "../models/agent.model.js";
import { createAgentGraph } from "../utils/agentGraph.js";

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

export const chat = async (req, res) => {
  try {
    const { message, sessionId } = req.body;
    const threadId = sessionId
      ? `${req.user._id.toString()}:${String(sessionId).slice(0, 64)}`
      : req.user._id.toString();

    if (!message || !String(message).trim()) {
      return res.status(400).json({ message: "Message is required" });
    }

    const data = await chatGraph.invoke(
      {
        messages: [new HumanMessage(String(message).trim())],
      },
      {
        configurable: { thread_id: threadId },
      }
    );

    const lastMessage = extractLastAiContent(data);
    return res.status(200).json({ aiResponse: lastMessage });
  } catch (error) {
    console.error("Chat controller error:", error);
    return res
      .status(500)
      .json({ message: `Chat error: ${error.message}` });
  }
};

export const agentChat = async (req, res) => {
  try {
    const { message, agent, imageUrl, sessionId } = req.body;

    if (!message || !String(message).trim()) {
      return res.status(400).json({ message: "Message is required" });
    }
    if (!agent) {
      return res.status(400).json({ message: "Agent name is required" });
    }

    // Scope lookup to authenticated user to prevent cross-tenant access
    const existingAgent = await Agent.findOne({
      name: agent,
      userId: req.user._id,
    });

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const threadId = sessionId
      ? `${req.user._id.toString()}:${existingAgent._id.toString()}:${String(sessionId).slice(0, 64)}`
      : `${req.user._id.toString()}:${existingAgent._id.toString()}`;
    const graph = await createAgentGraph(existingAgent, req.user._id);
    const config = {
      configurable: { thread_id: threadId },
      recursionLimit: 15,
    };

    const userContent = imageUrl
      ? `${String(message).trim()}\n\n[Attached Image URL: ${String(imageUrl).trim()}]`
      : String(message).trim();

    const result = await graph.invoke(
      {
        messages: [new HumanMessage(userContent)],
      },
      config
    );

    return res.status(200).json(buildGraphResponse(result));
  } catch (error) {
    console.error("Agent chat controller error:", error);
    return res.status(500).json({
      message: `Agent chat error: ${error.message}`,
    });
  }
};

export const approveAgentAction = async (req, res) => {
  try {
    const { agent, approved, reason, sessionId } = req.body;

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
    });

    if (!existingAgent) {
      return res.status(404).json({ message: `Agent "${agent}" not found` });
    }

    const threadId = sessionId
      ? `${req.user._id.toString()}:${existingAgent._id.toString()}:${String(sessionId).slice(0, 64)}`
      : `${req.user._id.toString()}:${existingAgent._id.toString()}`;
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

    return res.status(200).json(buildGraphResponse(result));
  } catch (error) {
    console.error("Approve agent action error:", error);
    return res.status(500).json({
      message: `Approval error: ${error.message}`,
    });
  }
};
