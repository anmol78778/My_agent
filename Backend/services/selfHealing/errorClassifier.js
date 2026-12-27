export const ERROR_CATEGORIES = Object.freeze({
  RETRYABLE: "RETRYABLE",
  AUTHENTICATION_ERROR: "AUTHENTICATION_ERROR",
  RATE_LIMIT_ERROR: "RATE_LIMIT_ERROR",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  PERMANENT_ERROR: "PERMANENT_ERROR",
  UNKNOWN_ERROR: "UNKNOWN_ERROR",
});

const SENSITIVE_KEY_PATTERN =
  /(auth|token|secret|password|apikey|api_key|cookie|credential|bearer|privatekey|private_key)/i;

const SECRET_VALUE_PATTERNS = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /ya29\.[A-Za-z0-9\-_]+/g,
  /gsk_[A-Za-z0-9]{16,}/g,
  /EAAG[A-Za-z0-9]+/g,
  /(password|secret|token|api[_-]?key)\s*[:=]\s*["']?[^\s"',}]{6,}["']?/gi,
];

/**
 * Redact tokens, keys, cookies, and credentials from any log string.
 */
export const redactSensitiveText = (input, maxLength = 600) => {
  if (input === null || input === undefined) return "";
  let text = typeof input === "string" ? input : String(input);
  for (const pattern of SECRET_VALUE_PATTERNS) {
    text = text.replace(pattern, "[REDACTED]");
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
};

/**
 * Recursively sanitize an object before storing it in MongoDB logs/UI.
 */
export const sanitizeForLog = (value, depth = 0) => {
  if (value === null || value === undefined) return value;
  if (depth > 3) return "[truncated]";
  if (typeof value === "string") return redactSensitiveText(value, 240);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        clean[k] = "[REDACTED]";
      } else {
        clean[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return clean;
  }
  return redactSensitiveText(value, 120);
};

/**
 * Extract HTTP status code from Axios/Google/Meta/LangChain/fetch error objects or text.
 */
export const extractHttpStatus = (error, textMessage = "") => {
  const candidates = [
    error?.status,
    error?.statusCode,
    error?.code,
    error?.response?.status,
    error?.response?.data?.error?.code,
    error?.cause?.status,
    error?.cause?.statusCode,
  ];
  for (const c of candidates) {
    const num = Number(c);
    if (Number.isInteger(num) && num >= 400 && num <= 599) {
      return num;
    }
  }
  const match = String(textMessage || "").match(/\b(400|401|403|404|408|409|422|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
};

/**
 * Extract Retry-After delay (in milliseconds) from HTTP headers or error text.
 */
export const extractRetryAfterMs = (error, textMessage = "") => {
  const headerVal =
    error?.response?.headers?.["retry-after"] ??
    error?.response?.headers?.get?.("retry-after") ??
    error?.headers?.["retry-after"];

  if (headerVal !== undefined && headerVal !== null) {
    const seconds = Number(headerVal);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(60_000, Math.round(seconds * 1000));
    }
    const dateMs = Date.parse(String(headerVal));
    if (Number.isFinite(dateMs)) {
      return Math.min(60_000, Math.max(0, dateMs - Date.now()));
    }
  }

  const msg = String(textMessage || error?.message || "");
  const secMatch = msg.match(/try again in\s+([0-9]+(?:\.[0-9]+)?)\s*(s|sec|seconds|ms)/i);
  if (secMatch) {
    const amount = Number(secMatch[1]);
    const unit = secMatch[2].toLowerCase();
    const ms = unit === "ms" ? amount : amount * 1000;
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(60_000, Math.round(ms));
    }
  }

  return null;
};

/**
 * Inspect an MCP/tool return value (string, content array, or object) for logical failures
 * that were returned as data instead of thrown as exceptions.
 */
export const inspectToolResultPayload = (rawResult) => {
  if (rawResult === null || rawResult === undefined) {
    return { isError: true, message: "Tool returned an empty response", rawText: "" };
  }

  let rawText = "";
  let explicitErrorFlag = false;

  if (typeof rawResult === "string") {
    rawText = rawResult;
  } else if (Array.isArray(rawResult)) {
    rawText = rawResult
      .map((item) => (typeof item === "string" ? item : item?.text || JSON.stringify(item)))
      .filter(Boolean)
      .join("\n");
  } else if (typeof rawResult === "object") {
    if (rawResult.isError === true) explicitErrorFlag = true;
    if (Array.isArray(rawResult.content)) {
      rawText = rawResult.content
        .map((item) => (typeof item === "string" ? item : item?.text || ""))
        .filter(Boolean)
        .join("\n");
    } else {
      rawText = JSON.stringify(rawResult);
    }
  } else {
    rawText = String(rawResult);
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return { isError: true, message: "Tool returned empty output", rawText: "" };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      if (parsed.success === false || explicitErrorFlag) {
        return {
          isError: true,
          parsed,
          message: String(parsed.error || parsed.message || "Tool execution failed"),
          rawText: trimmed,
        };
      }
      if (parsed.error && parsed.success !== true) {
        return {
          isError: true,
          parsed,
          message:
            typeof parsed.error === "string"
              ? parsed.error
              : parsed.error?.message || JSON.stringify(parsed.error),
          rawText: trimmed,
        };
      }
      return { isError: false, parsed, message: null, rawText: trimmed };
    }
  } catch {
    // Non-JSON text: check explicit MCP error flag or unambiguous error prefixes
    if (explicitErrorFlag) {
      return { isError: true, message: trimmed, rawText: trimmed };
    }
    if (
      /^(error:|failed to|unable to|exception:)/i.test(trimmed) ||
      /(invalid_grant|unauthorized_client|not connected|rate_limit_exceeded|token has been expired|oauth exception)/i.test(
        trimmed
      )
    ) {
      return { isError: true, message: trimmed, rawText: trimmed };
    }
  }

  return { isError: false, parsed: null, message: null, rawText: trimmed };
};

/**
 * Deterministic centralized error classifier.
 * Guarantees LLM diagnosis can never override security/auth/validation policies.
 */
export const classifyError = (
  error,
  { toolName = "unknown", executionId = null, retryCount = 0, workflowState = {} } = {}
) => {
  const rawMessage =
    typeof error === "string"
      ? error
      : error?.response?.data?.error?.message ||
        error?.response?.data?.message ||
        error?.message ||
        "Unknown execution error";

  const message = redactSensitiveText(rawMessage, 600);
  const lower = message.toLowerCase();
  const code = String(error?.code || error?.cause?.code || "").toUpperCase();
  const httpStatus = extractHttpStatus(error, rawMessage);
  const retryAfterMs = extractRetryAfterMs(error, rawMessage);

  let category = ERROR_CATEGORIES.UNKNOWN_ERROR;
  let retryable = false;
  let uncertainOutcome = false;

  // 1. Rate-limit errors (429 / quota / throttle)
  if (
    httpStatus === 429 ||
    /rate.?limit|too many requests|quota exceeded|resource_exhausted|throttl/.test(lower)
  ) {
    category = ERROR_CATEGORIES.RATE_LIMIT_ERROR;
    retryable = true;
  }
  // 2. Authentication / Authorization errors (never auto-retry without fresh credentials)
  else if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /invalid_grant|unauthorized_client|unauthori[sz]ed|invalid credentials|token.{0,20}(expired|revoked|missing|invalid)|not connected|permission denied|insufficient.{0,20}(permission|scope)|access_denied|api has not been used|api is not enabled|has not been enabled|oauth|session.{0,12}(expired|revoked)/.test(
      lower
    )
  ) {
    category = ERROR_CATEGORIES.AUTHENTICATION_ERROR;
    retryable = false;
  }
  // 3. Validation / malformed input or AI tool arguments (never retry unchanged args)
  else if (
    httpStatus === 400 ||
    httpStatus === 422 ||
    /invalid.{0,25}(email|recipient|url|argument|parameter|date|datetime|json|format|input|field|id)|validation|zoderror|required field|malformed|division by zero|missing required|bad request/.test(
      lower
    )
  ) {
    category = ERROR_CATEGORIES.VALIDATION_ERROR;
    retryable = false;
  }
  // 4. Retryable transient network / timeout / 5xx server failures
  else if (
    httpStatus === 408 ||
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENOTFOUND", "EPIPE", "ABORT_ERR"].includes(
      code
    ) ||
    /timeout|timed out|socket hang up|network error|temporar|service unavailable|bad gateway|gateway timeout|fetch failed|overloaded|internal error|connection reset/.test(
      lower
    )
  ) {
    category = ERROR_CATEGORIES.RETRYABLE;
    retryable = true;
    // Timeouts / dropped sockets after sending request may have already succeeded server-side
    if (
      httpStatus === 408 ||
      httpStatus === 504 ||
      ["ETIMEDOUT", "ECONNRESET", "EPIPE", "ABORT_ERR"].includes(code) ||
      /timeout|timed out|socket hang up|connection reset/.test(lower)
    ) {
      uncertainOutcome = true;
    }
  }
  // 5. Permanent / not-found / unsupported errors
  else if (
    httpStatus === 404 ||
    httpStatus === 405 ||
    httpStatus === 410 ||
    httpStatus === 413 ||
    httpStatus === 415 ||
    /not found|does not exist|permanently|unsupported|cannot publish|media.{0,20}invalid|account.{0,20}disabled|ssrf|blocked url|private ip|disabled tool|cancelled by the user/.test(
      lower
    )
  ) {
    category = ERROR_CATEGORIES.PERMANENT_ERROR;
    retryable = false;
  }

  return {
    category,
    message,
    httpStatus,
    code: code || null,
    retryable,
    retryAfterMs,
    uncertainOutcome,
    failedTool: toolName,
    executionId,
    retryCount,
    timestamp: new Date().toISOString(),
    workflowState: sanitizeForLog(workflowState),
  };
};
