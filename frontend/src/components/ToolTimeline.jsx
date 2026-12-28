import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";

const formatDuration = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms)}ms`;
};

/**
 * Pure-JSX collapsible tool execution timeline shown above assistant responses.
 * Expanded automatically while streaming; auto-collapses when complete.
 */
export function ToolTimeline({
  steps = [],
  streaming = false,
  ttftMs = null,
  fallbackInfo = null,
}) {
  // Track explicit user toggles per streaming state so completion auto-collapses
  // cleanly without calling setState inside useEffect
  const [toggleState, setToggleState] = useState({ forStreaming: streaming, open: null });
  const expanded =
    toggleState.forStreaming === streaming && toggleState.open !== null
      ? toggleState.open
      : Boolean(streaming);

  const handleToggle = () => {
    setToggleState({ forStreaming: streaming, open: !expanded });
  };

  const hasSteps = Array.isArray(steps) && steps.length > 0;
  const hasFallback = Boolean(fallbackInfo?.to);
  if (!hasSteps && !hasFallback && !(streaming && ttftMs !== null)) {
    return null;
  }

  const totalDurationMs = hasSteps
    ? steps.reduce((sum, s) => sum + (Number(s.durationMs) || 0), 0)
    : 0;
  const failedCount = hasSteps ? steps.filter((s) => s.ok === false).length : 0;
  const runningCount = hasSteps
    ? steps.filter((s) => s.status === "running").length
    : 0;

  const summaryParts = [];
  if (hasSteps) {
    if (runningCount > 0) {
      summaryParts.push(`Running ${steps.length} step${steps.length === 1 ? "" : "s"}`);
    } else if (failedCount > 0) {
      summaryParts.push(
        `Ran ${steps.length} step${steps.length === 1 ? "" : "s"} (${failedCount} failed)`
      );
    } else {
      summaryParts.push(`Ran ${steps.length} step${steps.length === 1 ? "" : "s"}`);
    }
    if (totalDurationMs > 0 && runningCount === 0) {
      summaryParts.push(formatDuration(totalDurationMs));
    }
  }
  if (ttftMs !== null && ttftMs !== undefined && ttftMs > 0) {
    summaryParts.push(`TTFT ${formatDuration(ttftMs)}`);
  }

  const summaryText = summaryParts.join(" · ") || "Execution details";

  return (
    <div className="mb-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {hasSteps && (
          <button
            type="button"
            onClick={handleToggle}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
          >
            {runningCount > 0 ? (
              <Loader2 size={12} className="animate-spin text-sky-300" />
            ) : failedCount > 0 ? (
              <XCircle size={12} className="text-red-300" />
            ) : (
              <Wrench size={11} className="text-emerald-300" />
            )}
            <span>{summaryText}</span>
            {expanded ? (
              <ChevronDown size={12} className="text-zinc-500" />
            ) : (
              <ChevronRight size={12} className="text-zinc-500" />
            )}
          </button>
        )}

        {!hasSteps && ttftMs !== null && ttftMs > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-400">
            TTFT {formatDuration(ttftMs)}
          </span>
        )}

        {hasFallback && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/20 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200/90">
            <Sparkles size={10} />
            Switched to {fallbackInfo.to}
          </span>
        )}
      </div>

      {hasSteps && expanded && (
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-white/10 bg-black/25 p-2.5">
          {steps.map((step, idx) => {
            const isRunning = step.status === "running";
            const isFailed = !isRunning && step.ok === false;
            return (
              <div
                key={step.callId || `${step.name}-${idx}`}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${
                  isRunning
                    ? "border-sky-400/25 bg-sky-500/10 text-sky-200"
                    : isFailed
                      ? "border-red-400/25 bg-red-500/10 text-red-200"
                      : "border-emerald-400/20 bg-emerald-500/[0.08] text-emerald-200"
                }`}
              >
                {isRunning ? (
                  <Loader2 size={12} className="animate-spin text-sky-300" />
                ) : isFailed ? (
                  <XCircle size={12} className="text-red-300" />
                ) : (
                  <CheckCircle2 size={12} className="text-emerald-300" />
                )}
                <span className="font-medium">{step.label || step.name}</span>
                {!isRunning && step.durationMs > 0 && (
                  <span className="font-mono text-[10px] opacity-70">
                    {formatDuration(step.durationMs)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
