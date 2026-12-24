import mongoose from "mongoose";
import Agent from "../models/agent.model.js";
import { TOOL_IDS } from "../config/constants.js";
import { appCache, CACHE_KEYS } from "../config/cache.js";

const AGENTS_CACHE_TTL_MS = 60_000;

const ALLOWED_TOOL_IDS = new Set(Object.values(TOOL_IDS));

const sanitizeTools = (tools) => {
  if (!Array.isArray(tools)) return [];
  return [...new Set(tools.map((t) => String(t).trim()).filter((t) => ALLOWED_TOOL_IDS.has(t)))];
};

export const createAgent = async (req, res) => {
  try {
    const { name, knowledgeBase = "", instructions, tools = [] } = req.body;
    const trimmedName = typeof name === "string" ? name.trim() : "";
    const trimmedInstructions =
      typeof instructions === "string" ? instructions.trim() : "";

    if (!trimmedName || !trimmedInstructions) {
      return res.status(400).json({
        message: "Agent name and instructions are required",
      });
    }

    const userId = req.user._id;
    const existingAgent = await Agent.findOne({ userId, name: trimmedName });
    if (existingAgent) {
      return res.status(409).json({
        message: "You already have an agent with this name",
      });
    }

    const agent = await Agent.create({
      name: trimmedName,
      knowledgeBase: typeof knowledgeBase === "string" ? knowledgeBase.trim() : "",
      instructions: trimmedInstructions,
      tools: sanitizeTools(tools),
      userId,
    });

    appCache.del(CACHE_KEYS.agents(String(userId)));

    return res.status(201).json(agent);
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        message: "You already have an agent with this name",
      });
    }
    return res.status(500).json({
      message: `Create agent error: ${error.message}`,
    });
  }
};

export const getAllAgents = async (req, res) => {
  try {
    const userId = req.user._id;
    const agents = await appCache.getOrSet(
      CACHE_KEYS.agents(String(userId)),
      AGENTS_CACHE_TTL_MS,
      () =>
        Agent.find({ userId })
          .sort({ createdAt: -1 })
          .read("secondaryPreferred")
          .lean()
    );
    return res.status(200).json(agents);
  } catch (error) {
    return res.status(500).json({
      message: `Get all agents error: ${error.message}`,
    });
  }
};

export const getAgentById = async (req, res) => {
  try {
    const userId = req.user._id;
    const agentId = req.params.id;

    if (!mongoose.isValidObjectId(agentId)) {
      return res.status(400).json({ message: "Invalid agent ID" });
    }

    const agent = await Agent.findOne({ _id: agentId, userId }).lean();
    if (!agent) {
      return res.status(404).json({ message: "Agent not found" });
    }

    return res.status(200).json(agent);
  } catch (error) {
    return res.status(500).json({
      message: `Get agent error: ${error.message}`,
    });
  }
};

export const updateAgent = async (req, res) => {
  try {
    const userId = req.user._id;
    const agentId = req.params.id;

    if (!mongoose.isValidObjectId(agentId)) {
      return res.status(400).json({ message: "Invalid agent ID" });
    }

    const updates = {};
    if (typeof req.body.name === "string" && req.body.name.trim()) {
      updates.name = req.body.name.trim();
    }
    if (typeof req.body.instructions === "string" && req.body.instructions.trim()) {
      updates.instructions = req.body.instructions.trim();
    }
    if (typeof req.body.knowledgeBase === "string") {
      updates.knowledgeBase = req.body.knowledgeBase.trim();
    }
    if (Array.isArray(req.body.tools)) {
      updates.tools = sanitizeTools(req.body.tools);
    }
    if (typeof req.body.isActive === "boolean") {
      updates.isActive = req.body.isActive;
    }

    if (updates.name) {
      const duplicate = await Agent.findOne({
        userId,
        name: updates.name,
        _id: { $ne: agentId },
      });
      if (duplicate) {
        return res.status(409).json({
          message: "You already have another agent with this name",
        });
      }
    }

    const agent = await Agent.findOneAndUpdate(
      { _id: agentId, userId },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!agent) {
      return res.status(404).json({ message: "Agent not found" });
    }

    appCache.del(CACHE_KEYS.agents(String(userId)));

    return res.status(200).json(agent);
  } catch (error) {
    return res.status(500).json({
      message: `Update agent error: ${error.message}`,
    });
  }
};

export const deleteAgent = async (req, res) => {
  try {
    const userId = req.user._id;
    const agentId = req.params.id;

    if (!mongoose.isValidObjectId(agentId)) {
      return res.status(400).json({ message: "Invalid agent ID" });
    }

    const agent = await Agent.findOneAndDelete({ _id: agentId, userId });
    if (!agent) {
      return res.status(404).json({ message: "Agent not found" });
    }

    appCache.del(CACHE_KEYS.agents(String(userId)));

    return res.status(200).json({ success: true, agent });
  } catch (error) {
    return res.status(500).json({
      message: `Delete agent error: ${error.message}`,
    });
  }
};
