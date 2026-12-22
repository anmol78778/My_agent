import express from "express";
import protect from "../middleware/protect.js";
import {
  agentChat,
  approveAgentAction,
  chat,
} from "../controllers/chat.controller.js";

const chatRouter = express.Router();

chatRouter.post("/", protect, chat);
chatRouter.post("/agent", protect, agentChat);
chatRouter.post("/agent/approve", protect, approveAgentAction);

export default chatRouter;
