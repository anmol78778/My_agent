import {
  getExecutionDetail,
  getExecutionSummary,
  listExecutions,
} from "../services/selfHealing/executionHistoryService.js";
import {
  cancelExecutionWorkflow,
  resumeExecutionWorkflow,
} from "../services/selfHealing/workflowRecoveryService.js";

export const getSummary = async (req, res) => {
  try {
    const days = Number.parseInt(req.query.days, 10) || 30;
    const payload = await getExecutionSummary({ userId: req.user._id, days });
    return res.status(200).json(payload);
  } catch (error) {
    console.error("Execution summary error:", error);
    return res.status(500).json({
      success: false,
      message: `Failed to load execution summary: ${error.message}`,
    });
  }
};

export const getExecutions = async (req, res) => {
  try {
    const payload = await listExecutions({
      userId: req.user._id,
      page: req.query.page,
      limit: req.query.limit,
      status: req.query.status,
      agentName: req.query.agentName,
      search: req.query.search,
    });
    return res.status(200).json(payload);
  } catch (error) {
    console.error("Execution list error:", error);
    return res.status(500).json({
      success: false,
      message: `Failed to load executions: ${error.message}`,
    });
  }
};

export const getExecutionById = async (req, res) => {
  try {
    const executionId = String(req.params.executionId || "").trim();
    if (!executionId || executionId.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Invalid execution ID",
      });
    }

    const payload = await getExecutionDetail({
      userId: req.user._id,
      executionId,
    });

    if (!payload) {
      return res.status(404).json({
        success: false,
        message: "Execution not found",
      });
    }

    return res.status(200).json(payload);
  } catch (error) {
    console.error("Execution detail error:", error);
    return res.status(500).json({
      success: false,
      message: `Failed to load execution details: ${error.message}`,
    });
  }
};

export const retryExecution = async (req, res) => {
  try {
    const executionId = String(req.params.executionId || "").trim();
    const note = typeof req.body?.note === "string" ? req.body.note.slice(0, 500) : "";

    if (!executionId) {
      return res.status(400).json({
        success: false,
        message: "Execution ID is required",
      });
    }

    const result = await resumeExecutionWorkflow({
      executionId,
      userId: req.user._id,
      note,
    });

    return res.status(200).json(result);
  } catch (error) {
    return res.status(error?.status || 500).json({
      success: false,
      message: error?.message || "Failed to retry execution",
    });
  }
};

export const cancelExecution = async (req, res) => {
  try {
    const executionId = String(req.params.executionId || "").trim();
    const reason =
      typeof req.body?.reason === "string"
        ? req.body.reason.trim().slice(0, 300)
        : "Cancelled by user";

    if (!executionId) {
      return res.status(400).json({
        success: false,
        message: "Execution ID is required",
      });
    }

    const result = await cancelExecutionWorkflow({
      executionId,
      userId: req.user._id,
      reason,
    });

    return res.status(200).json(result);
  } catch (error) {
    return res.status(error?.status || 500).json({
      success: false,
      message: error?.message || "Failed to cancel execution",
    });
  }
};
