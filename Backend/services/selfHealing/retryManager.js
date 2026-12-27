import { ERROR_CATEGORIES } from "./errorClassifier.js";

const DEFAULT_CONFIG = Object.freeze({
  maxRetries: Math.max(0, Math.min(5, Number(process.env.SELF_HEAL_MAX_RETRIES) || 2)),
  baseDelayMs: Math.max(50, Number(process.env.SELF_HEAL_BASE_DELAY_MS) || 600),
  maxDelayMs: Math.max(500, Number(process.env.SELF_HEAL_MAX_DELAY_MS) || 12_000),
  jitterRatio: 0.2,
  timeoutMs: Math.max(2000, Number(process.env.SELF_HEAL_TOOL_TIMEOUT_MS) || 25_000),
});

const RETRYABLE_CATEGORIES = new Set([
  ERROR_CATEGORIES.RETRYABLE,
  ERROR_CATEGORIES.RATE_LIMIT_ERROR,
]);

export const getRetryPolicy = (overrides = {}) => ({
  ...DEFAULT_CONFIG,
  ...overrides,
});

/**
 * Determine whether a classified failure is eligible for automatic retry.
 * Auth, validation, permanent, and unknown failures never retry blindly.
 */
export const shouldRetryFailure = (classifiedError, attemptIndex, policy = DEFAULT_CONFIG) => {
  if (!classifiedError) return false;
  if (!RETRYABLE_CATEGORIES.has(classifiedError.category)) return false;
  if (classifiedError.retryable !== true) return false;
  return attemptIndex < policy.maxRetries;
};

/**
 * Compute exponential backoff delay with optional jitter and HTTP Retry-After respect.
 */
export const computeBackoffMs = (
  attemptIndex,
  classifiedError = null,
  policy = DEFAULT_CONFIG,
  randomFn = Math.random
) => {
  // Respect server Retry-After header for HTTP 429 / 503 when available
  if (
    classifiedError?.retryAfterMs !== null &&
    classifiedError?.retryAfterMs !== undefined &&
    Number.isFinite(classifiedError.retryAfterMs)
  ) {
    return Math.min(policy.maxDelayMs, Math.max(100, Math.round(classifiedError.retryAfterMs)));
  }

  const exponential = policy.baseDelayMs * Math.pow(2, Math.max(0, attemptIndex));
  const capped = Math.min(policy.maxDelayMs, exponential);
  const jitter = capped * policy.jitterRatio * (randomFn() * 2 - 1);
  return Math.max(50, Math.min(policy.maxDelayMs, Math.round(capped + jitter)));
};

export const sleep = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });

/**
 * Run an async operation with a hard timeout that always cleans up its timer.
 */
export const withTimeout = (fn, timeoutMs = DEFAULT_CONFIG.timeoutMs, label = "Operation") => {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${timeoutMs}ms`);
      err.code = "ETIMEDOUT";
      reject(err);
    }, timeoutMs);
    timer.unref?.();
  });

  return Promise.race([Promise.resolve().then(fn), timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
};
