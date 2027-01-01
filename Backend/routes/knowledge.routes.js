import express from "express";
import protect from "../middleware/protect.js";
import { createRateLimiter } from "../middleware/security.js";
import {
  browseDrive,
  clearKnowledgeChatHistory,
  deleteDocument,
  getDocumentStatus,
  getKnowledgeChatHistory,
  getStatus,
  indexDocuments,
  knowledgeChat,
  listDocuments,
  syncDocuments,
} from "../controllers/knowledge.controller.js";

const knowledgeRouter = express.Router();

const indexLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: "Too many indexing or sync requests. Please wait a minute and try again.",
});

const ragChatLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 25,
  message: "Too many Knowledge Base questions. Please wait a moment and try again.",
});

knowledgeRouter.get("/status", protect, getStatus);
knowledgeRouter.get("/drive-browser", protect, browseDrive);
knowledgeRouter.post("/index", protect, indexLimiter, indexDocuments);
knowledgeRouter.get("/documents", protect, listDocuments);
knowledgeRouter.get("/documents/:documentId/status", protect, getDocumentStatus);
knowledgeRouter.delete("/documents/:documentId", protect, deleteDocument);
knowledgeRouter.post("/sync", protect, indexLimiter, syncDocuments);
knowledgeRouter.get("/chat/:scopeKey", protect, getKnowledgeChatHistory);
knowledgeRouter.delete("/chat/:scopeKey", protect, clearKnowledgeChatHistory);
knowledgeRouter.post("/chat", protect, ragChatLimiter, knowledgeChat);

export default knowledgeRouter;
