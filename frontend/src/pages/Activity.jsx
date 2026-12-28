import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Activity as ActivityIcon,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gauge,
  HeartPulse,
  MessageSquare,
  RefreshCcw,
  Search,
  ShieldCheck,
  Workflow,
  XCircle,
  AlertTriangle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getActivityLogs, getActivitySummary } from "@/features/activity";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const STATUS_META = {
  completed: {
    label: "Completed",
    cls: "border-emerald-400/25 bg-emerald-500/10 text-emerald-300",
    bar: "bg-emerald-400",
  },
  approved: {
    label: "Approved",
    cls: "border-sky-400/25 bg-sky-500/10 text-sky-300",
    bar: "bg-sky-400",
  },
  pending_approval: {
    label: "Pending",
    cls: "border-amber-400/25 bg-amber-500/10 text-amber-300",
    bar: "bg-amber-400",
  },
  rejected: {
    label: "Rejected",
    cls: "border-zinc-400/25 bg-zinc-500/15 text-zinc-300",
    bar: "bg-zinc-400",
  },
  failed: {
    label: "Failed",
    cls: "border-red-400/25 bg-red-500/10 text-red-300",
    bar: "bg-red-400",
  },
};

const ACTION_LABELS = {
  send_email: "Send Email",
  create_calendar_event: "Create Event",
  delete_calendar_event: "Delete Event",
  create_drive_file: "Create Drive File",
  delete_drive_file: "Trash Drive File",
  publish_instagram_image: "Publish IG Post",
};

const formatLatency = (ms) => {
  if (!ms || ms <= 0) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
};

const formatShortDate = (isoOrDay) => {
  if (!isoOrDay) return "";
  const dt = new Date(isoOrDay.length === 10 ? `${isoOrDay}T00:00:00+05:30` : isoOrDay);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
  }).format(dt);
};

const formatTimestamp = (iso) => {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
};

const summarizeDetails = (action, details = {}) => {
  if (!details || typeof details !== "object") return "—";
  if (action === "send_email") {
    return `${details.to || "unknown"} — ${details.subject || "(no subject)"}`;
  }
  if (action === "create_calendar_event") {
    return `${details.summary || "(untitled)"} · ${details.startDateTime || ""}`;
  }
  if (action === "delete_calendar_event") {
    return details.summary || details.eventId || "Calendar event";
  }
  if (action === "create_drive_file") {
    return `${details.name || "Untitled"} (${details.mimeType || "doc"})`;
  }
  if (action === "delete_drive_file") {
    return details.name || details.fileId || "Drive file";
  }
  if (action === "publish_instagram_image") {
    return details.caption || details.imageUrl || "Instagram post";
  }
  return JSON.stringify(details).slice(0, 120);
};

// Crisp zero-dependency SVG bar chart with interactive hover tooltips
function DailyActivityChart({ data, metric }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const values = useMemo(
    () =>
      data.map((d) =>
        metric === "latency" ? d.avgLatencyMs || 0 : d.messages || 0
      ),
    [data, metric]
  );
  const maxVal = Math.max(...values, 1);

  if (!data.length) {
    return (
      <div className="flex h-52 items-center justify-center text-xs text-zinc-500">
        No activity recorded in this window.
      </div>
    );
  }

  const labelStep = data.length > 35 ? 10 : data.length > 14 ? 5 : 2;
  const activePoint = hoveredIdx !== null ? data[hoveredIdx] : null;

  return (
    <div className="relative">
      <div className="mb-3 flex h-5 items-center justify-between text-xs text-zinc-400">
        <span>
          Peak:{" "}
          <span className="font-medium text-zinc-200">
            {metric === "latency"
              ? formatLatency(maxVal)
              : `${maxVal} msg${maxVal === 1 ? "" : "s"}`}
          </span>
        </span>
        {activePoint ? (
          <span className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-0.5 text-[11px] text-white">
            {formatShortDate(activePoint.date)} ·{" "}
            {metric === "latency"
              ? formatLatency(activePoint.avgLatencyMs)
              : `${activePoint.messages} msgs · ${activePoint.actions} actions`}
          </span>
        ) : (
          <span className="text-[11px] text-zinc-500">
            Hover bars to inspect
          </span>
        )}
      </div>

      <div className="flex h-44 items-end gap-1 rounded-xl border border-white/[0.06] bg-black/20 px-3 pb-3 pt-4">
        {data.map((point, idx) => {
          const val = values[idx];
          const pct = val > 0 ? Math.max((val / maxVal) * 100, 6) : 2;
          const isHovered = hoveredIdx === idx;
          return (
            <div
              key={point.date}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="group relative flex h-full flex-1 flex-col items-center justify-end"
            >
              <div
                style={{ height: `${pct}%` }}
                className={`w-full max-w-6 rounded-t-md transition-all ${
                  val === 0
                    ? "bg-white/[0.05]"
                    : metric === "latency"
                      ? isHovered
                        ? "bg-emerald-300"
                        : "bg-emerald-400/70"
                      : isHovered
                        ? "bg-violet-300"
                        : "bg-violet-400/75"
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex justify-between px-3 text-[10px] text-zinc-500">
        {data.map((point, idx) =>
          idx % labelStep === 0 || idx === data.length - 1 ? (
            <span key={point.date}>{formatShortDate(point.date)}</span>
          ) : (
            <span key={point.date} className="hidden" />
          )
        )}
      </div>
    </div>
  );
}

function Activity() {
  const [days, setDays] = useState(30);
  const [chartMetric, setChartMetric] = useState("messages");
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [error, setError] = useState("");

  // Audit log filters
  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const loadSummary = useCallback(async (rangeDays, force = false) => {
    setSummaryLoading(true);
    setError("");
    try {
      const data = await getActivitySummary(rangeDays, { force });
      setSummary(data);
    } catch (err) {
      setError(
        err?.response?.data?.message || "Failed to load activity analytics."
      );
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const loadLogs = useCallback(
    async ({ pageNum = 1, append = false, query = search } = {}) => {
      setLogsLoading(true);
      try {
        const data = await getActivityLogs({
          page: pageNum,
          limit: 15,
          status: statusFilter,
          action: actionFilter,
          search: query,
        });
        const rows = Array.isArray(data?.logs) ? data.logs : [];
        setLogs((prev) => (append ? [...prev, ...rows] : rows));
        setHasMore(Boolean(data?.pagination?.hasMore));
        setPage(pageNum);
      } catch (err) {
        console.error("Failed to fetch logs:", err);
      } finally {
        setLogsLoading(false);
      }
    },
    [statusFilter, actionFilter, search]
  );

  useEffect(() => {
    let active = true;
    getActivitySummary(days)
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err?.response?.data?.message || "Failed to load activity analytics."
          );
        }
      })
      .finally(() => {
        if (active) setSummaryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadLogs({ pageNum: 1, append: false, query: search });
    }, search.trim() ? 220 : 0);
    return () => clearTimeout(timer);
  }, [statusFilter, actionFilter, search, loadLogs]);

  const handleRefresh = () => {
    loadSummary(days, true);
    loadLogs({ pageNum: 1, append: false, query: search });
  };

  const kpis = summary?.kpis || {
    conversations: 0,
    messages: 0,
    totalActions: 0,
    successRate: null,
    approvalRate: null,
    avgLatencyMs: 0,
    p50LatencyMs: 0,
    p95LatencyMs: 0,
    latencySamples: 0,
  };

  const actionBreakdown = summary?.actionBreakdown || [];
  const agentBreakdown = summary?.agentBreakdown || [];
  const maxAgentResponses = Math.max(
    ...agentBreakdown.map((a) => a.responses),
    1
  );

  return (
    <div className="relative min-h-screen bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      <div className="relative z-10">
        <header className="z-30 flex h-16 shrink-0 items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
              <Workflow size={17} />
            </span>
            <span className="text-sm font-medium tracking-tight">
              Automate AI
            </span>
          </Link>

          <Link
            to="/"
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} />
            <span>Back to chat</span>
          </Link>
        </header>

        <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
          {/* Header Row */}
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-violet-300/80">
                <ActivityIcon size={15} />
                Observability
              </div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Activity & Audit Logs
              </h1>
              <p className="mt-2 text-sm text-zinc-400">
                Track LLM latency, agent usage, HITL approval decisions, and
                executed tool actions.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex rounded-xl border border-white/10 bg-white/[0.04] p-1">
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setSummaryLoading(true);
                      setDays(d);
                    }}
                    className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                      days === d
                        ? "bg-white text-zinc-900"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>

              <Link
                to="/executions"
                className="flex h-9 items-center gap-1.5 rounded-xl border border-violet-400/25 bg-violet-500/10 px-3 text-xs font-medium text-violet-200 transition hover:bg-violet-500/20"
              >
                <HeartPulse size={13} />
                Executions
              </Link>

              <Button
                type="button"
                variant="ghost"
                onClick={handleRefresh}
                disabled={summaryLoading || logsLoading}
                className="h-9 gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <RefreshCcw
                  size={13}
                  className={summaryLoading ? "animate-spin" : ""}
                />
                Refresh
              </Button>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-2xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-xs text-red-200">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          {/* KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">Messages</span>
                <MessageSquare size={15} />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white">
                {summaryLoading ? "…" : kpis.messages}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {kpis.conversations} conversations
              </p>
            </div>

            <div className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">Actions Triggered</span>
                <ShieldCheck size={15} />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white">
                {summaryLoading ? "…" : kpis.totalActions}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {kpis.statusCounts?.pending_approval || 0} pending approval
              </p>
            </div>

            <div className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">Success Rate</span>
                <CheckCircle2 size={15} className="text-emerald-300" />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white">
                {summaryLoading
                  ? "…"
                  : kpis.successRate !== null
                    ? `${kpis.successRate}%`
                    : "—"}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {kpis.statusCounts?.completed || 0} ok ·{" "}
                {kpis.statusCounts?.failed || 0} failed
              </p>
            </div>

            <div className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">Approval Rate</span>
                <XCircle size={15} className="text-amber-300" />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white">
                {summaryLoading
                  ? "…"
                  : kpis.approvalRate !== null
                    ? `${kpis.approvalRate}%`
                    : "—"}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                {kpis.statusCounts?.rejected || 0} rejected by user
              </p>
            </div>

            <div className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-xs">Avg Latency</span>
                <Gauge size={15} className="text-violet-300" />
              </div>
              <p className="mt-3 text-2xl font-semibold text-white">
                {summaryLoading ? "…" : formatLatency(kpis.avgLatencyMs)}
              </p>
              <p className="mt-1 text-[11px] text-zinc-500">
                p50 {formatLatency(kpis.p50LatencyMs)} · p95{" "}
                {formatLatency(kpis.p95LatencyMs)}
                {kpis.avgTtftMs > 0
                  ? ` · TTFT ${formatLatency(kpis.avgTtftMs)}`
                  : ""}
              </p>
            </div>
          </div>

          {/* Daily Activity & Latency Chart */}
          <div className={`rounded-2xl p-5 ${darkPanel}`}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium text-white">
                  {chartMetric === "messages"
                    ? "Daily Message Volume"
                    : "Daily Avg Response Latency"}
                </h2>
                <p className="text-xs text-zinc-500">
                  Last {days} days (Asia/Kolkata)
                </p>
              </div>
              <div className="flex rounded-xl border border-white/10 bg-black/20 p-1">
                <button
                  type="button"
                  onClick={() => setChartMetric("messages")}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    chartMetric === "messages"
                      ? "bg-violet-500/25 text-violet-200"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Messages
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric("latency")}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    chartMetric === "latency"
                      ? "bg-emerald-500/25 text-emerald-200"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  Latency
                </button>
              </div>
            </div>

            {summaryLoading ? (
              <div className="flex h-52 items-center justify-center gap-2 text-xs text-zinc-500">
                <RefreshCcw size={15} className="animate-spin" />
                Loading chart...
              </div>
            ) : (
              <DailyActivityChart
                data={summary?.dailyStats || []}
                metric={chartMetric}
              />
            )}
          </div>

          {/* Breakdown Row */}
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Tool Action Breakdown */}
            <div className={`rounded-2xl p-5 ${darkPanel}`}>
              <h2 className="text-sm font-medium text-white">
                Actions by Tool
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Execution status breakdown across HITL-gated tools
              </p>

              {actionBreakdown.length === 0 ? (
                <p className="py-10 text-center text-xs text-zinc-500">
                  No approval-gated actions recorded yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {actionBreakdown.map((item) => (
                    <div key={item.action} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-zinc-200">
                          {ACTION_LABELS[item.action] || item.action}
                        </span>
                        <span className="text-zinc-400">
                          {item.total} total
                        </span>
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        {["completed", "approved", "pending_approval", "rejected", "failed"].map(
                          (st) => {
                            const count = item[st] || 0;
                            if (!count) return null;
                            return (
                              <div
                                key={st}
                                style={{
                                  width: `${(count / item.total) * 100}%`,
                                }}
                                title={`${STATUS_META[st].label}: ${count}`}
                                className={STATUS_META[st].bar}
                              />
                            );
                          }
                        )}
                      </div>
                      <div className="flex flex-wrap gap-3 text-[10px] text-zinc-500">
                        {item.completed > 0 && (
                          <span className="text-emerald-300">
                            {item.completed} completed
                          </span>
                        )}
                        {item.pending_approval > 0 && (
                          <span className="text-amber-300">
                            {item.pending_approval} pending
                          </span>
                        )}
                        {item.rejected > 0 && (
                          <span className="text-zinc-300">
                            {item.rejected} rejected
                          </span>
                        )}
                        {item.failed > 0 && (
                          <span className="text-red-300">
                            {item.failed} failed
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Agent Performance */}
            <div className={`rounded-2xl p-5 ${darkPanel}`}>
              <h2 className="text-sm font-medium text-white">
                Agent Performance
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Response volume and average latency per agent
              </p>

              {agentBreakdown.length === 0 ? (
                <p className="py-10 text-center text-xs text-zinc-500">
                  No agent responses recorded yet.
                </p>
              ) : (
                <div className="mt-4 space-y-3.5">
                  {agentBreakdown.map((ag) => (
                    <div key={ag.agentName} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-zinc-200">
                          <Bot size={13} className="shrink-0 text-violet-300" />
                          <span className="truncate">{ag.agentName}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-3 text-[11px] text-zinc-400">
                          <span>{ag.responses} replies</span>
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <Clock size={11} />
                            {formatLatency(ag.avgLatencyMs)}
                          </span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          style={{
                            width: `${Math.max((ag.responses / maxAgentResponses) * 100, 6)}%`,
                          }}
                          className="h-full rounded-full bg-violet-400/75"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Filterable Audit Log Table */}
          <div className={`rounded-2xl p-5 ${darkPanel}`}>
            <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
              <div>
                <h2 className="text-sm font-medium text-white">
                  Action Audit Log
                </h2>
                <p className="text-xs text-zinc-500">
                  Every approval-gated email, calendar event, and Instagram
                  action
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    size={13}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                  />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search logs..."
                    className="h-8 w-44 rounded-lg border-white/10 bg-white/[0.04] pl-8 text-xs text-white placeholder:text-zinc-500 focus-visible:border-white/25 focus-visible:ring-0"
                  />
                </div>

                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  className="h-8 rounded-lg border border-white/10 bg-[#1a1d24] px-2.5 text-xs text-zinc-200 outline-none focus:border-white/25"
                >
                  <option value="all">All Tools</option>
                  <option value="send_email">Send Email</option>
                  <option value="create_calendar_event">Create Event</option>
                  <option value="delete_calendar_event">Delete Event</option>
                  <option value="create_drive_file">Create Drive File</option>
                  <option value="delete_drive_file">Trash Drive File</option>
                  <option value="publish_instagram_image">Publish IG Post</option>
                </select>
              </div>
            </div>

            {/* Status filter pills */}
            <div className="mt-4 flex flex-wrap gap-1.5">
              {[
                { key: "all", label: "All" },
                { key: "completed", label: "Completed" },
                { key: "pending_approval", label: "Pending" },
                { key: "rejected", label: "Rejected" },
                { key: "failed", label: "Failed" },
              ].map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setStatusFilter(pill.key)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                    statusFilter === pill.key
                      ? "border-white bg-white text-zinc-900"
                      : "border-white/10 bg-white/[0.03] text-zinc-400 hover:border-white/20 hover:text-white"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-zinc-500">
                    <th className="pb-2.5 pr-4 font-medium">Time</th>
                    <th className="pb-2.5 pr-4 font-medium">Agent</th>
                    <th className="pb-2.5 pr-4 font-medium">Action</th>
                    <th className="pb-2.5 pr-4 font-medium">Details</th>
                    <th className="pb-2.5 pr-4 font-medium">Status</th>
                    <th className="pb-2.5 text-right font-medium">Chat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {logsLoading && logs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 text-center text-zinc-500"
                      >
                        <RefreshCcw
                          size={14}
                          className="mr-2 inline animate-spin"
                        />
                        Loading audit logs...
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 text-center text-zinc-500"
                      >
                        No action logs match the current filter.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const meta = STATUS_META[log.status] || {
                        label: log.status,
                        cls: "border-white/10 bg-white/[0.05] text-zinc-300",
                      };
                      return (
                        <tr
                          key={log._id}
                          className="transition hover:bg-white/[0.03]"
                        >
                          <td className="whitespace-nowrap py-3 pr-4 text-zinc-400">
                            {formatTimestamp(log.createdAt)}
                          </td>
                          <td className="whitespace-nowrap py-3 pr-4 font-medium text-violet-300">
                            {log.agentName || "Default"}
                          </td>
                          <td className="whitespace-nowrap py-3 pr-4 text-zinc-200">
                            {ACTION_LABELS[log.action] || log.action}
                          </td>
                          <td className="max-w-xs truncate py-3 pr-4 text-zinc-400">
                            <span
                              title={summarizeDetails(log.action, log.details)}
                            >
                              {summarizeDetails(log.action, log.details)}
                            </span>
                            {log.reason && (
                              <span className="block truncate text-[10px] text-red-300/90">
                                {log.reason}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-3 pr-4">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${meta.cls}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-3 text-right">
                            {log.conversationId ? (
                              <Link
                                to={`/?c=${log.conversationId}`}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                              >
                                Open
                                <ExternalLink size={11} />
                              </Link>
                            ) : (
                              <span className="text-zinc-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {hasMore && (
              <div className="mt-4 flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={logsLoading}
                  onClick={() =>
                    loadLogs({ pageNum: page + 1, append: true, query: search })
                  }
                  className="h-9 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-xs text-zinc-300 hover:bg-white/10 hover:text-white"
                >
                  {logsLoading ? "Loading..." : "Load more logs"}
                </Button>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

export default Activity;
