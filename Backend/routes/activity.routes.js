import express from "express";
import protect from "../middleware/protect.js";
import {
  getActivityLogs,
  getActivitySummary,
} from "../controllers/activity.controller.js";

const activityRouter = express.Router();

activityRouter.get("/summary", protect, getActivitySummary);
activityRouter.get("/logs", protect, getActivityLogs);

export default activityRouter;
