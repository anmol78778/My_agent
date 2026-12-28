import mongoose from "mongoose";
import Message from "../models/message.model.js";
import Conversation from "../models/conversation.model.js";
import ActionLog from "../models/actionLog.model.js";
import { DEFAULT_TIMEZONE } from "../config/constants.js";
import { appCache, CACHE_KEYS } from "../config/cache.js";

const ACTIVITY_CACHE_TTL_MS = 30_000;

const escapeRegex = (str) =>
  String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ALLOWED_RANGES = new Set([7, 30, 90]);
const ALLOWED_STATUSES = new Set([
  "pending_approval",
  "approved",
  "completed",
  "rejected",
  "failed",
]);

const computePercentile = (sortedValues, p) => {
  if (!sortedValues.length) return 0;
  const idx = Math.ceil((p / 100) * sortedValues.length) - 1;
  return Math.round(sortedValues[Math.max(0, Math.min(idx, sortedValues.length - 1))]);
};

// Format YYYY-MM-DD in IST for filling empty chart buckets
const toDayKey = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: DEFAULT_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

const buildEmptyDailySeries = (days) => {
  const map = new Map();
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const key = toDayKey(d);
    map.set(key, {
      date: key,
      messages: 0,
      avgLatencyMs: 0,
      actions: 0,
    });
  }
  return map;
};

export const getActivitySummary = async (req, res) => {
  try {
    const rawDays = Number.parseInt(req.query.days, 10) || 30;
    const days = ALLOWED_RANGES.has(rawDays) ? rawDays : 30;
    const cacheKey = `${CACHE_KEYS.activityPrefix(String(req.user._id))}${days}`;

    const cached = await appCache.get(cacheKey);
    if (cached) {
      return res.status(200).json(cached);
    }

    const userId = new mongoose.Types.ObjectId(req.user._id);
    const since = new Date(Date.now() - days * 86_400_000);

    const [
      conversationCount,
      messageCount,
      latencyRows,
      ttftRows,
      dailyMessageRows,
      dailyActionRows,
      actionStatusRows,
      actionBreakdownRows,
      agentBreakdownRows,
    ] = await Promise.all([
      Conversation.countDocuments({
        userId,
        createdAt: { $gte: since },
      }).read("secondaryPreferred"),

      Message.countDocuments({
        userId,
        createdAt: { $gte: since },
      }).read("secondaryPreferred"),

      // Fetch recent latency samples (fast projection) for exact p50/p95/avg
      Message.find({
        userId,
        role: "assistant",
        latencyMs: { $gt: 0 },
        createdAt: { $gte: since },
      })
        .select("latencyMs -_id")
        .sort({ createdAt: -1 })
        .limit(500)
        .read("secondaryPreferred")
        .lean(),

      // Fetch recent Time To First Token (TTFT) samples from streamed responses
      Message.find({
        userId,
        role: "assistant",
        ttftMs: { $gt: 0 },
        createdAt: { $gte: since },
      })
        .select("ttftMs -_id")
        .sort({ createdAt: -1 })
        .limit(500)
        .read("secondaryPreferred")
        .lean(),

      Message.aggregate([
        {
          $match: {
            userId,
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: DEFAULT_TIMEZONE,
              },
            },
            messages: { $sum: 1 },
            avgLatencyMs: {
              $avg: {
                $cond: [{ $gt: ["$latencyMs", 0] }, "$latencyMs", null],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ]).read("secondaryPreferred"),

      ActionLog.aggregate([
        {
          $match: {
            userId,
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m-%d",
                date: "$createdAt",
                timezone: DEFAULT_TIMEZONE,
              },
            },
            actions: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]).read("secondaryPreferred"),

      ActionLog.aggregate([
        {
          $match: {
            userId,
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ]).read("secondaryPreferred"),

      ActionLog.aggregate([
        {
          $match: {
            userId,
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: { action: "$action", status: "$status" },
            count: { $sum: 1 },
          },
        },
      ]).read("secondaryPreferred"),

      Message.aggregate([
        {
          $match: {
            userId,
            role: "assistant",
            createdAt: { $gte: since },
          },
        },
        {
          $group: {
            _id: {
              $cond: [
                { $and: [{ $ne: ["$agentName", null] }, { $ne: ["$agentName", ""] }] },
                "$agentName",
                "Default Chat",
              ],
            },
            responses: { $sum: 1 },
            avgLatencyMs: {
              $avg: {
                $cond: [{ $gt: ["$latencyMs", 0] }, "$latencyMs", null],
              },
            },
            errorCount: {
              $sum: { $cond: [{ $eq: ["$isError", true] }, 1, 0] },
            },
          },
        },
        { $sort: { responses: -1 } },
        { $limit: 10 },
      ]).read("secondaryPreferred"),
    ]);

    // Latency KPIs
    const latencies = latencyRows
      .map((r) => Number(r.latencyMs))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);

    const avgLatencyMs = latencies.length
      ? Math.round(latencies.reduce((sum, v) => sum + v, 0) / latencies.length)
      : 0;
    const p50LatencyMs = computePercentile(latencies, 50);
    const p95LatencyMs = computePercentile(latencies, 95);

    const ttftValues = ttftRows
      .map((r) => Number(r.ttftMs))
      .filter((v) => Number.isFinite(v) && v > 0);
    const avgTtftMs = ttftValues.length
      ? Math.round(ttftValues.reduce((sum, v) => sum + v, 0) / ttftValues.length)
      : 0;

    // Status counts & rates
    const statusCounts = {
      pending_approval: 0,
      approved: 0,
      completed: 0,
      rejected: 0,
      failed: 0,
    };
    for (const row of actionStatusRows) {
      if (row._id in statusCounts) {
        statusCounts[row._id] = row.count;
      }
    }
    const totalActions = Object.values(statusCounts).reduce((s, v) => s + v, 0);
    const executedTotal = statusCounts.completed + statusCounts.failed;
    const successRate =
      executedTotal > 0
        ? Math.round((statusCounts.completed / executedTotal) * 100)
        : null;
    const decidedTotal =
      statusCounts.completed +
      statusCounts.approved +
      statusCounts.failed +
      statusCounts.rejected;
    const approvalRate =
      decidedTotal > 0
        ? Math.round(
            ((statusCounts.completed +
              statusCounts.approved +
              statusCounts.failed) /
              decidedTotal) *
              100
          )
        : null;

    // Daily time-series (filled with 0s for smooth charts)
    const dailyMap = buildEmptyDailySeries(days);
    for (const row of dailyMessageRows) {
      const entry = dailyMap.get(row._id);
      if (entry) {
        entry.messages = row.messages;
        entry.avgLatencyMs = row.avgLatencyMs
          ? Math.round(row.avgLatencyMs)
          : 0;
      }
    }
    for (const row of dailyActionRows) {
      const entry = dailyMap.get(row._id);
      if (entry) {
        entry.actions = row.actions;
      }
    }

    // Tool action breakdown
    const toolMap = new Map();
    for (const row of actionBreakdownRows) {
      const actionName = row._id.action || "unknown";
      const status = row._id.status || "pending_approval";
      if (!toolMap.has(actionName)) {
        toolMap.set(actionName, {
          action: actionName,
          total: 0,
          completed: 0,
          approved: 0,
          pending_approval: 0,
          rejected: 0,
          failed: 0,
        });
      }
      const item = toolMap.get(actionName);
      item.total += row.count;
      if (status in item) {
        item[status] += row.count;
      }
    }
    const actionBreakdown = [...toolMap.values()].sort(
      (a, b) => b.total - a.total
    );

    // Agent breakdown
    const agentBreakdown = agentBreakdownRows.map((row) => ({
      agentName: row._id,
      responses: row.responses,
      avgLatencyMs: row.avgLatencyMs ? Math.round(row.avgLatencyMs) : 0,
      errorCount: row.errorCount || 0,
    }));

    const responsePayload = {
      success: true,
      rangeDays: days,
      kpis: {
        conversations: conversationCount,
        messages: messageCount,
        totalActions,
        statusCounts,
        successRate,
        approvalRate,
        avgLatencyMs,
        p50LatencyMs,
        p95LatencyMs,
        latencySamples: latencies.length,
        avgTtftMs,
        ttftSamples: ttftValues.length,
      },
      dailyStats: [...dailyMap.values()],
      actionBreakdown,
      agentBreakdown,
    };

    await appCache.set(cacheKey, responsePayload, ACTIVITY_CACHE_TTL_MS);
    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error("Activity summary error:", error);
    return res.status(500).json({
      success: false,
      message: `Failed to load activity summary: ${error.message}`,
    });
  }
};

export const getActivityLogs = async (req, res) => {
  try {
    const userId = req.user._id;
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      50,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );
    const status = String(req.query.status || "").trim();
    const action = String(req.query.action || "").trim();
    const search = String(req.query.search || "").trim();

    const filter = { userId };
    if (status && ALLOWED_STATUSES.has(status)) {
      filter.status = status;
    }
    if (action && action !== "all") {
      filter.action = action;
    }
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { agentName: regex },
        { action: regex },
        { reason: regex },
        { "details.to": regex },
        { "details.subject": regex },
        { "details.summary": regex },
        { "details.caption": regex },
      ];
    }

    const rows = await ActionLog.find(filter)
      .select(
        "_id agentName conversationId action status details reason createdAt updatedAt"
      )
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .read("secondaryPreferred")
      .lean();

    const hasMore = rows.length > limit;
    const logs = hasMore ? rows.slice(0, limit) : rows;

    return res.status(200).json({
      success: true,
      logs,
      pagination: {
        page,
        limit,
        hasMore,
      },
    });
  } catch (error) {
    console.error("Activity logs error:", error);
    return res.status(500).json({
      success: false,
      message: `Failed to load audit logs: ${error.message}`,
    });
  }
};
