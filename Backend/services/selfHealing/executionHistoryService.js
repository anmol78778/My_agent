import mongoose from "mongoose";
import Execution, { EXECUTION_STATUSES } from "../../models/execution.model.js";
import { appCache, CACHE_KEYS } from "../../config/cache.js";

const SUMMARY_CACHE_TTL_MS = 15_000;
const ALLOWED_STATUS_SET = new Set(EXECUTION_STATUSES);

const escapeRegex = (str) =>
  String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Compute real-time execution monitoring KPIs strictly scoped to the authenticated user.
 */
export const getExecutionSummary = async ({ userId, days = 30 }) => {
  const safeDays = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const cacheKey = `${CACHE_KEYS.executionsPrefix(String(userId))}summary:${safeDays}`;
  const cached = await appCache.get(cacheKey);
  if (cached) return cached;

  const ownerId = new mongoose.Types.ObjectId(userId);
  const since = new Date(Date.now() - safeDays * 86_400_000);

  const [statusRows, recoveryAgg, durationRows, errorCategoryRows] =
    await Promise.all([
      Execution.aggregate([
        { $match: { userId: ownerId, startedAt: { $gte: since } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]).read("secondaryPreferred"),

      Execution.aggregate([
        {
          $match: {
            userId: ownerId,
            startedAt: { $gte: since },
            $or: [{ retryCount: { $gt: 0 } }, { recovered: true }],
          },
        },
        {
          $group: {
            _id: null,
            attemptedRecoveries: { $sum: 1 },
            successfulRecoveries: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$recovered", true] },
                      { $eq: ["$status", "SUCCESS"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            recoveredTotal: {
              $sum: { $cond: [{ $eq: ["$recovered", true] }, 1, 0] },
            },
          },
        },
      ]).read("secondaryPreferred"),

      Execution.find({
        userId: ownerId,
        startedAt: { $gte: since },
        durationMs: { $gt: 0 },
      })
        .select("durationMs -_id")
        .sort({ startedAt: -1 })
        .limit(500)
        .read("secondaryPreferred")
        .lean(),

      Execution.aggregate([
        {
          $match: {
            userId: ownerId,
            startedAt: { $gte: since },
            "errorSummary.category": { $ne: null },
          },
        },
        {
          $group: {
            _id: "$errorSummary.category",
            count: { $sum: 1 },
          },
        },
        { $sort: { count: -1 } },
      ]).read("secondaryPreferred"),
    ]);

  const statusCounts = {
    RUNNING: 0,
    SUCCESS: 0,
    FAILED: 0,
    RECOVERING: 0,
    WAITING_FOR_APPROVAL: 0,
    CANCELLED: 0,
  };
  let totalExecutions = 0;
  for (const row of statusRows) {
    if (row._id in statusCounts) {
      statusCounts[row._id] = row.count;
      totalExecutions += row.count;
    }
  }

  const recoveryData = recoveryAgg[0] || {
    attemptedRecoveries: 0,
    successfulRecoveries: 0,
    recoveredTotal: 0,
  };

  const recoverySuccessRate =
    recoveryData.attemptedRecoveries > 0
      ? Math.round(
          (recoveryData.successfulRecoveries / recoveryData.attemptedRecoveries) * 100
        )
      : null;

  const durations = durationRows
    .map((r) => Number(r.durationMs))
    .filter((v) => Number.isFinite(v) && v > 0);
  const avgDurationMs = durations.length
    ? Math.round(durations.reduce((sum, v) => sum + v, 0) / durations.length)
    : 0;

  const payload = {
    success: true,
    rangeDays: safeDays,
    kpis: {
      totalExecutions,
      successfulExecutions: statusCounts.SUCCESS,
      failedExecutions: statusCounts.FAILED,
      recoveredExecutions: recoveryData.recoveredTotal,
      waitingExecutions: statusCounts.WAITING_FOR_APPROVAL,
      recoveringExecutions: statusCounts.RECOVERING,
      cancelledExecutions: statusCounts.CANCELLED,
      recoveryAttempts: recoveryData.attemptedRecoveries,
      recoverySuccessRate,
      avgDurationMs,
      statusCounts,
    },
    errorBreakdown: errorCategoryRows.map((row) => ({
      category: row._id,
      count: row.count,
    })),
  };

  await appCache.set(cacheKey, payload, SUMMARY_CACHE_TTL_MS);
  return payload;
};

/**
 * List paginated executions for the authenticated user with status/agent/search filters.
 */
export const listExecutions = async ({
  userId,
  page = 1,
  limit = 20,
  status = "",
  agentName = "",
  search = "",
}) => {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 20));
  const filter = { userId };

  if (status && status !== "all" && ALLOWED_STATUS_SET.has(status)) {
    filter.status = status;
  }
  if (agentName && agentName !== "all") {
    filter.agentName = String(agentName).trim();
  }
  if (search && String(search).trim()) {
    const regex = new RegExp(escapeRegex(String(search).trim()), "i");
    filter.$or = [
      { executionId: regex },
      { agentName: regex },
      { taskSummary: regex },
      { "errorSummary.failedTool": regex },
      { "errorSummary.category": regex },
    ];
  }

  const rows = await Execution.find(filter)
    .select(
      "_id executionId conversationId agentName workflowName taskSummary status totalAttempts retryCount recovered durationMs startedAt finishedAt errorSummary intervention.required intervention.type intervention.canRetry verified resumeCount"
    )
    .sort({ startedAt: -1 })
    .skip((safePage - 1) * safeLimit)
    .limit(safeLimit + 1)
    .read("secondaryPreferred")
    .lean();

  const hasMore = rows.length > safeLimit;
  const executions = hasMore ? rows.slice(0, safeLimit) : rows;

  return {
    success: true,
    executions,
    pagination: {
      page: safePage,
      limit: safeLimit,
      hasMore,
    },
  };
};

/**
 * Fetch complete execution details (steps, attempts, timeline, error diagnosis, intervention).
 * Strictly enforces per-user isolation.
 */
export const getExecutionDetail = async ({ userId, executionId }) => {
  const execution = await Execution.findOne({ executionId, userId })
    .read("secondaryPreferred")
    .lean();

  if (!execution) {
    return null;
  }

  return {
    success: true,
    execution,
  };
};
