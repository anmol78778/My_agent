import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  HeartPulse,
  Loader2,
  RefreshCcw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Workflow,
  Wrench,
  X,
  XCircle,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  cancelExecution,
  getExecutionDetail,
  getExecutions,
  getExecutionSummary,
  retryExecution,
} from "@/features/execution";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

const ghostBtn =
  "rounded-xl border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 hover:text-white";

const STATUS_META = {
  RUNNING: {
    label: "Running",
    cls: "border-sky-400/25 bg-sky-500/10 text-sky-300",
    dot: "bg-sky-400",
  },
  SUCCESS: {
    label: "Success",
    cls: "border-emerald-400/25 bg-emerald-500/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  RECOVERING: {
    label: "Recovering",
    cls: "border-violet-400/25 bg-violet-500/10 text-violet-300",
    dot: "bg-violet-400",
  },
  WAITING_FOR_APPROVAL: {
    label: "Waiting Approval",
    cls: "border-amber-400/25 bg-amber-500/10 text-amber-300",
    dot: "bg-amber-400",
  },
  FAILED: {
    label: "Failed",
    cls: "border-red-400/25 bg-red-500/10 text-red-300",
    dot: "bg-red-400",
  },
  CANCELLED: {
    label: "Cancelled",
    cls: "border-zinc-400/25 bg-zinc-500/15 text-zinc-300",
    dot: "bg-zinc-400",
  },
};

const ERROR_BADGE_CLS = {
  RETRYABLE: "border-amber-400/25 bg-amber-500/10 text-amber-300",
  RATE_LIMIT_ERROR: "border-orange-400/25 bg-orange-500/10 text-orange-300",
  AUTHENTICATION_ERROR: "border-rose-400/25 bg-rose-500/10 text-rose-300",
  VALIDATION_ERROR: "border-yellow-400/25 bg-yellow-500/10 text-yellow-200",
  PERMANENT_ERROR: "border-red-400/25 bg-red-500/10 text-red-300",
  UNKNOWN_ERROR: "border-zinc-400/25 bg-zinc-500/15 text-zinc-300",
};

const TIMELINE_DOT_CLS = {
  success: "bg-emerald-400 ring-emerald-400/25",
  warning: "bg-amber-400 ring-amber-400/25",
  error: "bg-red-400 ring-red-400/25",
  info: "bg-sky-400 ring-sky-400/25",
};

const FILTER_STATUSES = [
  { id: "all", label: "All" },
  { id: "SUCCESS", label: "Success" },
  { id: "RECOVERING", label: "Recovering" },
  { id: "WAITING_FOR_APPROVAL", label: "Waiting" },
  { id: "FAILED", label: "Failed" },
  { id: "RUNNING", label: "Running" },
  { id: "CANCELLED", label: "Cancelled" },
];

const formatDuration = (ms) => {
  if (!ms || ms <= 0) return "—";
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)}m`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
};

const formatClockTime = (iso) => {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(iso));
};

const formatShortDateTime = (iso) => {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
};

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.FAILED;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${meta.cls}`}
    >
      <span
        className={`size-1.5 rounded-full ${meta.dot} ${
          status === "RUNNING" || status === "RECOVERING" ? "animate-pulse" : ""
        }`}
      />
      {meta.label}
    </span>
  );
}

function Executions() {
  const [days, setDays] = useState(30);
  const [summary, setSummary] = useState(null);
  const [errorBreakdown, setErrorBreakdown] = useState([]);
  const [executions, setExecutions] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 15, hasMore: false });
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [tableLoading, setTableLoading] = useState(false);
  const [error, setError] = useState("");
  const [banner, setBanner] = useState(null);

  // Detail drawer state
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const loadSummary = useCallback(async (rangeDays = days, force = false) => {
    const res = await getExecutionSummary(rangeDays, { force });
    setSummary(res?.kpis || null);
    setErrorBreakdown(Array.isArray(res?.errorBreakdown) ? res.errorBreakdown : []);
  }, [days]);

  const loadList = useCallback(
    async ({ page = 1, status = statusFilter, search = searchQuery } = {}) => {
      setTableLoading(true);
      try {
        const res = await getExecutions({
          page,
          limit: 15,
          status,
          search,
        });
        setExecutions(Array.isArray(res?.executions) ? res.executions : []);
        setPagination(res?.pagination || { page, limit: 15, hasMore: false });
      } finally {
        setTableLoading(false);
      }
    },
    [statusFilter, searchQuery]
  );

  const refreshAll = useCallback(
    async (rangeDays = days) => {
      setError("");
      setLoading(true);
      try {
        await Promise.all([
          loadSummary(rangeDays, true),
          loadList({ page: 1, status: statusFilter, search: searchQuery }),
        ]);
      } catch (err) {
        setError(
          err?.response?.data?.message ||
            "Failed to load execution monitoring data."
        );
      } finally {
        setLoading(false);
      }
    },
    [days, loadSummary, loadList, statusFilter, searchQuery]
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      getExecutionSummary(days),
      getExecutions({ page: 1, limit: 15, status: statusFilter, search: searchQuery }),
    ])
      .then(([sumRes, listRes]) => {
        if (!active) return;
        setSummary(sumRes?.kpis || null);
        setErrorBreakdown(
          Array.isArray(sumRes?.errorBreakdown) ? sumRes.errorBreakdown : []
        );
        setExecutions(Array.isArray(listRes?.executions) ? listRes.executions : []);
        setPagination(listRes?.pagination || { page: 1, limit: 15, hasMore: false });
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.message ||
            "Failed to load execution monitoring data."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days, statusFilter, searchQuery]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const openDetail = async (executionId) => {
    setSelectedId(executionId);
    setDetailLoading(true);
    setBanner(null);
    try {
      const res = await getExecutionDetail(executionId);
      setDetail(res?.execution || null);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || "Failed to load execution details.",
      });
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleRetry = async (executionId) => {
    if (actionBusy) return;
    setActionBusy(true);
    setBanner(null);
    try {
      const res = await retryExecution(executionId);
      if (res?.execution) {
        setDetail(res.execution);
      }
      setBanner({
        type: "success",
        text: "Workflow recovery triggered from checkpoint.",
      });
      await Promise.all([
        loadSummary(days, true),
        loadList({ page: pagination.page }),
      ]);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || "Could not resume execution.",
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancel = async (executionId) => {
    if (actionBusy) return;
    setActionBusy(true);
    setBanner(null);
    try {
      const res = await cancelExecution(executionId);
      if (res?.execution) {
        setDetail(res.execution);
      }
      setBanner({ type: "success", text: "Execution cancelled." });
      await Promise.all([
        loadSummary(days, true),
        loadList({ page: pagination.page }),
      ]);
    } catch (err) {
      setBanner({
        type: "error",
        text: err?.response?.data?.message || "Could not cancel execution.",
      });
    } finally {
      setActionBusy(false);
    }
  };

  const kpis = summary || {
    totalExecutions: 0,
    successfulExecutions: 0,
    failedExecutions: 0,
    recoveredExecutions: 0,
    recoverySuccessRate: null,
    avgDurationMs: 0,
  };

  const kpiCards = [
    {
      label: "Total Executions",
      value: kpis.totalExecutions,
      icon: Workflow,
      accent: "text-white",
    },
    {
      label: "Successful",
      value: kpis.successfulExecutions,
      icon: CheckCircle2,
      accent: "text-emerald-300",
    },
    {
      label: "Failed",
      value: kpis.failedExecutions,
      icon: XCircle,
      accent: "text-red-300",
    },
    {
      label: "Recovered",
      value: kpis.recoveredExecutions,
      icon: HeartPulse,
      accent: "text-violet-300",
    },
    {
      label: "Recovery Rate",
      value:
        kpis.recoverySuccessRate === null ? "—" : `${kpis.recoverySuccessRate}%`,
      icon: ShieldCheck,
      accent: "text-sky-300",
    },
    {
      label: "Avg Duration",
      value: formatDuration(kpis.avgDurationMs),
      icon: Clock,
      accent: "text-amber-300",
    },
  ];

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[radial-gradient(ellipse_80%_60%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      <div className="relative z-10 mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        {/* Header */}
        <header className="flex h-16 items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="grid size-9 place-items-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 transition hover:bg-white/10 hover:text-white"
              aria-label="Back to chat"
            >
              <ArrowLeft size={16} />
            </Link>
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
                <HeartPulse size={17} />
              </span>
              <div>
                <h1 className="text-sm font-semibold leading-tight tracking-tight">
                  Self-Healing Executions
                </h1>
                <p className="text-[11px] text-zinc-400">
                  Failure detection, recovery timeline &amp; duplicate protection
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden items-center rounded-xl border border-white/10 bg-white/[0.04] p-0.5 sm:flex">
              {[7, 30, 90].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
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
              to="/activity"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-xs text-zinc-200 transition hover:bg-white/10 hover:text-white"
            >
              <Activity size={14} />
              <span className="hidden sm:inline">Activity</span>
            </Link>

            <Button
              type="button"
              variant="outline"
              onClick={() => refreshAll(days)}
              disabled={loading || tableLoading}
              className={`${ghostBtn} h-9 gap-1.5 px-3 text-xs`}
            >
              <RefreshCcw
                size={13}
                className={loading || tableLoading ? "animate-spin" : ""}
              />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          </div>
        </header>

        {error && (
          <div className="mb-4 flex items-center gap-2.5 rounded-2xl border border-red-400/25 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {banner && (
          <div
            className={`mb-4 flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-sm ${
              banner.type === "success"
                ? "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
                : "border-red-400/25 bg-red-500/10 text-red-200"
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="rounded-lg p-1 hover:bg-white/10"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpiCards.map(({ label, value, icon: Icon, accent }) => (
            <div key={label} className={`rounded-2xl p-4 ${darkPanel}`}>
              <div className="flex items-center justify-between text-zinc-400">
                <span className="text-[11px]">{label}</span>
                <Icon size={14} className={accent} />
              </div>
              <p className={`mt-2 text-2xl font-semibold tracking-tight ${accent}`}>
                {loading && !summary ? "—" : value}
              </p>
            </div>
          ))}
        </section>

        {/* Error Classification Breakdown */}
        {errorBreakdown.length > 0 && (
          <section className={`mt-4 rounded-2xl p-4 ${darkPanel}`}>
            <p className="text-xs font-medium text-zinc-300">
              Error Classification Breakdown ({days}d)
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {errorBreakdown.map((item) => (
                <span
                  key={item.category}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium ${
                    ERROR_BADGE_CLS[item.category] || ERROR_BADGE_CLS.UNKNOWN_ERROR
                  }`}
                >
                  {item.category}
                  <span className="rounded-full bg-black/30 px-1.5 py-0.2 text-[10px]">
                    {item.count}
                  </span>
                </span>
              ))}
            </div>
          </section>
        )}

        {/* Filters + Execution History Table */}
        <section className={`mt-5 overflow-hidden rounded-3xl ${darkPanel}`}>
          <div className="flex flex-col gap-3 border-b border-white/10 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_STATUSES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    statusFilter === st.id
                      ? "border-white/30 bg-white text-zinc-900"
                      : "border-white/10 bg-white/[0.03] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search ID, agent, task, tool..."
                className="h-9 rounded-xl border-white/10 bg-black/30 pl-8 text-xs text-white placeholder:text-zinc-500"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-3 font-medium">Execution ID</th>
                  <th className="px-4 py-3 font-medium">Agent</th>
                  <th className="px-4 py-3 font-medium">Task</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Attempts</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium text-right">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {loading && executions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-14 text-center text-zinc-400">
                      <Loader2 size={18} className="mx-auto mb-2 animate-spin" />
                      Loading executions...
                    </td>
                  </tr>
                ) : executions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-14 text-center text-zinc-400">
                      <Sparkles size={20} className="mx-auto mb-2 text-zinc-500" />
                      <p className="text-sm font-medium text-zinc-300">
                        No executions recorded yet
                      </p>
                      <p className="mt-1 text-xs text-zinc-500">
                        Run a task with any custom agent in chat to monitor self-healing in real time.
                      </p>
                    </td>
                  </tr>
                ) : (
                  executions.map((exec) => (
                    <tr
                      key={exec.executionId}
                      onClick={() => openDetail(exec.executionId)}
                      className="cursor-pointer transition hover:bg-white/[0.05]"
                    >
                      <td className="px-4 py-3 font-mono text-[11px] text-zinc-300">
                        {exec.executionId}
                      </td>
                      <td className="px-4 py-3 font-medium text-white">
                        {exec.agentName || "Agent"}
                      </td>
                      <td className="max-w-[240px] truncate px-4 py-3 text-zinc-300">
                        {exec.taskSummary || exec.workflowName || "—"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={exec.status} />
                          {exec.recovered && (
                            <span
                              title="Recovered automatically"
                              className="rounded-full border border-violet-400/25 bg-violet-500/10 px-1.5 py-0.5 text-[10px] text-violet-300"
                            >
                              Healed
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {exec.totalAttempts || 1}
                        {exec.retryCount > 0 && (
                          <span className="ml-1 text-[10px] text-amber-300">
                            ({exec.retryCount} retry)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {formatDuration(exec.durationMs)}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-400">
                        {formatShortDateTime(exec.startedAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-white/10 px-4 py-3 text-xs text-zinc-400">
            <span>Page {pagination.page}</span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pagination.page <= 1 || tableLoading}
                onClick={() => loadList({ page: pagination.page - 1 })}
                className={`${ghostBtn} h-8 gap-1 px-2.5 text-xs`}
              >
                <ChevronLeft size={14} /> Prev
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!pagination.hasMore || tableLoading}
                onClick={() => loadList({ page: pagination.page + 1 })}
                className={`${ghostBtn} h-8 gap-1 px-2.5 text-xs`}
              >
                Next <ChevronRight size={14} />
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* Execution Detail Modal / Drawer */}
      {selectedId && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
          onClick={() => setSelectedId(null)}
        >
          <aside
            className="flex h-full w-full max-w-2xl flex-col overflow-hidden border-l border-white/10 bg-[#15181e]/98 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/10 p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    Execution Details
                  </h2>
                  {detail && <StatusBadge status={detail.status} />}
                  {detail?.recovered && (
                    <span className="rounded-full border border-violet-400/25 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-300">
                      Self-Healed
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate font-mono text-[11px] text-zinc-400">
                  {selectedId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded-xl border border-white/10 p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
              {detailLoading || !detail ? (
                <div className="flex flex-col items-center justify-center py-20 text-zinc-400">
                  <Loader2 size={20} className="mb-2 animate-spin" />
                  <p className="text-xs">Loading execution trace...</p>
                </div>
              ) : (
                <>
                  {/* Quick Metadata */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                      <p className="text-[10px] text-zinc-500">Agent</p>
                      <p className="mt-0.5 truncate text-xs font-medium text-white">
                        {detail.agentName}
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                      <p className="text-[10px] text-zinc-500">Attempts</p>
                      <p className="mt-0.5 text-xs font-medium text-white">
                        {detail.totalAttempts} ({detail.retryCount} retries)
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                      <p className="text-[10px] text-zinc-500">Duration</p>
                      <p className="mt-0.5 text-xs font-medium text-white">
                        {formatDuration(detail.durationMs)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/25 p-3">
                      <p className="text-[10px] text-zinc-500">Resumes</p>
                      <p className="mt-0.5 text-xs font-medium text-white">
                        {detail.resumeCount || 0}
                      </p>
                    </div>
                  </div>

                  {/* Action Links */}
                  <div className="flex flex-wrap items-center gap-2">
                    {detail.conversationId && (
                      <Link
                        to={`/?c=${detail.conversationId}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] px-3 text-xs text-zinc-200 hover:bg-white/10"
                      >
                        <ExternalLink size={13} /> Open Chat
                      </Link>
                    )}
                    {["FAILED", "WAITING_FOR_APPROVAL"].includes(detail.status) &&
                      detail.intervention?.type !== "tool_approval" && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={actionBusy}
                          onClick={() => handleRetry(detail.executionId)}
                          className={`${whiteBtn} h-8 gap-1.5 px-3 text-xs font-medium`}
                        >
                          {actionBusy ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <RotateCcw size={13} />
                          )}
                          Retry from Checkpoint
                        </Button>
                      )}
                    {["RUNNING", "RECOVERING", "WAITING_FOR_APPROVAL"].includes(
                      detail.status
                    ) && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={actionBusy}
                        onClick={() => handleCancel(detail.executionId)}
                        className="h-8 gap-1.5 rounded-xl border border-red-400/25 bg-red-500/10 px-3 text-xs text-red-300 hover:bg-red-500/20"
                      >
                        <XCircle size={13} /> Cancel
                      </Button>
                    )}
                  </div>

                  {/* Human-in-the-Loop Intervention Banner */}
                  {detail.intervention?.required && (
                    <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-4">
                      <div className="flex items-center gap-2 text-amber-200">
                        <ShieldAlert size={16} />
                        <h3 className="text-xs font-semibold">
                          Intervention Required
                        </h3>
                      </div>
                      {detail.intervention.whatFailed && (
                        <p className="mt-2 text-xs font-medium text-white">
                          {detail.intervention.whatFailed}
                        </p>
                      )}
                      {detail.intervention.whyFailed && (
                        <p className="mt-1 text-xs text-zinc-300">
                          {detail.intervention.whyFailed}
                        </p>
                      )}
                      {detail.intervention.completedSteps?.length > 0 && (
                        <div className="mt-2.5">
                          <p className="text-[10px] uppercase tracking-wider text-zinc-400">
                            Already Completed (Preserved)
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {detail.intervention.completedSteps.map((stepName) => (
                              <span
                                key={stepName}
                                className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-200"
                              >
                                <CheckCircle2 size={10} /> {stepName}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {detail.intervention.requiredAction && (
                        <p className="mt-2.5 text-xs text-amber-100">
                          <span className="font-semibold">Action required:</span>{" "}
                          {detail.intervention.requiredAction}
                        </p>
                      )}
                      {detail.intervention.suggestedRoute && (
                        <Link
                          to={detail.intervention.suggestedRoute}
                          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-xl bg-white px-3 text-xs font-medium text-zinc-900 hover:bg-zinc-200"
                        >
                          Open Integrations <ExternalLink size={12} />
                        </Link>
                      )}
                    </div>
                  )}

                  {/* Recovery Timeline */}
                  <div>
                    <h3 className="mb-2.5 text-xs font-semibold text-zinc-200">
                      Recovery Timeline
                    </h3>
                    <div className="space-y-2 rounded-2xl border border-white/10 bg-black/25 p-4">
                      {(detail.timeline || []).length === 0 ? (
                        <p className="text-xs text-zinc-500">No timeline events recorded.</p>
                      ) : (
                        detail.timeline.map((evt, idx) => (
                          <div key={`${evt.type}-${idx}`} className="flex items-start gap-3">
                            <span className="w-16 shrink-0 font-mono text-[10px] leading-5 text-zinc-500">
                              {formatClockTime(evt.timestamp)}
                            </span>
                            <span
                              className={`mt-1.5 size-2 shrink-0 rounded-full ring-4 ${
                                TIMELINE_DOT_CLS[evt.level] || TIMELINE_DOT_CLS.info
                              }`}
                            />
                            <p className="text-xs leading-5 text-zinc-200">
                              {evt.message}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Workflow Steps & Tool History */}
                  <div>
                    <h3 className="mb-2.5 text-xs font-semibold text-zinc-200">
                      Workflow Steps &amp; Tool History
                    </h3>
                    <div className="space-y-2.5">
                      {(detail.steps || []).length === 0 ? (
                        <p className="rounded-2xl border border-white/10 bg-black/25 p-4 text-xs text-zinc-500">
                          No tool steps were invoked for this execution.
                        </p>
                      ) : (
                        detail.steps.map((step) => (
                          <div
                            key={step.stepId}
                            className="rounded-2xl border border-white/10 bg-black/25 p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Wrench size={13} className="text-zinc-400" />
                                <span className="font-mono text-xs font-medium text-white">
                                  {step.name}
                                </span>
                                {step.idempotencyHit && (
                                  <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-300">
                                    Deduplicated
                                  </span>
                                )}
                                {step.recovered && (
                                  <span className="rounded-full border border-violet-400/25 bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-300">
                                    Recovered
                                  </span>
                                )}
                              </div>
                              <StatusBadge status={step.status} />
                            </div>

                            {step.lastError?.category && (
                              <div className="mt-2 rounded-xl border border-red-400/15 bg-red-500/5 p-2.5 text-[11px]">
                                <div className="flex items-center gap-2">
                                  <AlertTriangle size={12} className="text-red-300" />
                                  <span className="font-medium text-red-200">
                                    {step.lastError.category}
                                    {step.lastError.httpStatus
                                      ? ` (HTTP ${step.lastError.httpStatus})`
                                      : ""}
                                  </span>
                                </div>
                                <p className="mt-1 text-zinc-300">
                                  {step.lastError.message}
                                </p>
                                {step.lastError.diagnosis && (
                                  <p className="mt-1 text-zinc-400">
                                    Diagnosis: {step.lastError.diagnosis}
                                  </p>
                                )}
                              </div>
                            )}

                            {(step.attempts || []).length > 0 && (
                              <div className="mt-2.5 space-y-1.5">
                                {step.attempts.map((att) => (
                                  <div
                                    key={`${step.stepId}-${att.attemptNumber}`}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-white/[0.03] px-2.5 py-1.5 text-[11px]"
                                  >
                                    <span className="text-zinc-300">
                                      Attempt #{att.attemptNumber} ·{" "}
                                      <span
                                        className={
                                          att.status === "succeeded" ||
                                          att.status === "skipped_idempotent"
                                            ? "text-emerald-300"
                                            : "text-red-300"
                                        }
                                      >
                                        {att.status}
                                      </span>
                                      {att.errorCategory
                                        ? ` (${att.errorCategory})`
                                        : ""}
                                    </span>
                                    <span className="text-zinc-500">
                                      {formatDuration(att.durationMs)}
                                      {att.backoffMs > 0
                                        ? ` · wait ${att.backoffMs}ms`
                                        : ""}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Final Result */}
                  {detail.finalResult && (
                    <div>
                      <h3 className="mb-2 text-xs font-semibold text-zinc-200">
                        Final Execution Result
                      </h3>
                      <div className="whitespace-pre-wrap rounded-2xl border border-white/10 bg-black/25 p-3.5 text-xs leading-relaxed text-zinc-200">
                        {detail.finalResult}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default Executions;
