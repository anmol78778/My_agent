import express from "express";
import protect from "../middleware/protect.js";
import { createRateLimiter } from "../middleware/security.js";
import {
  cancelExecution,
  getExecutionById,
  getExecutions,
  getSummary,
  retryExecution,
} from "../controllers/execution.controller.js";

const executionRouter = express.Router();

const retryLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  message: "Too many retry attempts. Please wait a minute before retrying again.",
});

executionRouter.get("/summary", protect, getSummary);
executionRouter.get("/", protect, getExecutions);
executionRouter.get("/:executionId", protect, getExecutionById);
executionRouter.post("/:executionId/retry", protect, retryLimiter, retryExecution);
executionRouter.post("/:executionId/cancel", protect, cancelExecution);

export default executionRouter;
