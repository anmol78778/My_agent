import express from "express";
import protect from "../middleware/protect.js";
import {
  agentChat,
  approveAgentAction,
  chat,
  deleteConversation,
  getActionLogs,
  getConversationMessages,
  getConversations,
  renameConversation,
} from "../controllers/chat.controller.js";

const chatRouter = express.Router();

chatRouter.post("/", protect, chat);
chatRouter.post("/agent", protect, agentChat);
chatRouter.post("/agent/approve", protect, approveAgentAction);

chatRouter.get("/conversations", protect, getConversations);
chatRouter.get("/conversations/:id", protect, getConversationMessages);
chatRouter.patch("/conversations/:id", protect, renameConversation);
chatRouter.delete("/conversations/:id", protect, deleteConversation);

chatRouter.get("/logs", protect, getActionLogs);

export default chatRouter;
