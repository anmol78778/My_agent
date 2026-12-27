import crypto from "node:crypto";
import IdempotencyRecord from "../../models/idempotency.model.js";
import { redactSensitiveText } from "./errorClassifier.js";

// Side-effecting tools that must never be blindly duplicated on retry
export const SIDE_EFFECT_TOOLS = new Set([
  "send_email",
  "create_calendar_event",
  "delete_calendar_event",
  "create_drive_file",
  "delete_drive_file",
  "publish_instagram_image",
]);

export const isSideEffectingTool = (toolName) => SIDE_EFFECT_TOOLS.has(toolName);

// Deterministic JSON stringify so identical args always hash identically
const stableStringify = (value) => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => k !== "authToken")
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
};

export const hashToolArgs = (args = {}) =>
  crypto.createHash("sha256").update(stableStringify(args)).digest("hex");

/**
 * Build a deterministic operation key scoped to execution/task + tool + normalized args.
 * Same retry/resume in the same execution produces the exact same key; a deliberate new
 * request in a different execution/turn gets its own unique key.
 */
export const buildOperationKey = ({
  executionId = "default",
  toolName,
  args = {},
  toolCallId = null,
}) => {
  const argsHash = hashToolArgs(args);
  // Scope to executionId + tool + hash (so even a new LLM toolCallId during checkpoint resume
  // inside the same execution resolves to the same idempotent operation)
  const scope = String(executionId || toolCallId || "default").slice(0, 64);
  return `${scope}:${toolName}:${argsHash.slice(0, 24)}`;
};

/**
 * Try to extract an external resource identifier from a tool's JSON result.
 */
export const extractExternalResourceId = (toolName, parsedResult) => {
  if (!parsedResult || typeof parsedResult !== "object") return null;
  if (toolName === "send_email") {
    return parsedResult.messageId || parsedResult.id || parsedResult.data?.id || null;
  }
  if (toolName === "create_calendar_event" || toolName === "delete_calendar_event") {
    return parsedResult.eventId || parsedResult.event?.id || parsedResult.id || null;
  }
  if (toolName === "create_drive_file" || toolName === "delete_drive_file") {
    return parsedResult.fileId || parsedResult.file?.id || parsedResult.id || null;
  }
  if (toolName === "publish_instagram_image") {
    return parsedResult.mediaId || parsedResult.id || parsedResult.postId || null;
  }
  return parsedResult.id || null;
};

/**
 * Default MongoDB-backed store adapter (easily swappable in unit tests with an in-memory store).
 */
export const createMongoIdempotencyStore = () => ({
  async find({ userId, operationKey }) {
    return IdempotencyRecord.findOne({ userId, operationKey }).lean();
  },

  async createInProgress({ userId, operationKey, executionId, toolName, argsHash }) {
    try {
      const doc = await IdempotencyRecord.create({
        userId,
        operationKey,
        executionId,
        toolName,
        argsHash,
        status: "in_progress",
        attempts: 1,
      });
      return { acquired: true, record: doc.toObject() };
    } catch (error) {
      if (error?.code === 11000) {
        const existing = await IdempotencyRecord.findOne({ userId, operationKey }).lean();
        return { acquired: false, record: existing };
      }
      throw error;
    }
  },

  async incrementAttempt({ userId, operationKey }) {
    return IdempotencyRecord.findOneAndUpdate(
      { userId, operationKey },
      { $set: { status: "in_progress" }, $inc: { attempts: 1 } },
      { new: true }
    ).lean();
  },

  async markSucceeded({ userId, operationKey, resultPayload, externalResourceId }) {
    return IdempotencyRecord.findOneAndUpdate(
      { userId, operationKey },
      {
        $set: {
          status: "succeeded",
          resultPayload: resultPayload ? String(resultPayload).slice(0, 8000) : null,
          externalResourceId: externalResourceId ? String(externalResourceId).slice(0, 200) : null,
          lastErrorMessage: null,
        },
      },
      { new: true }
    ).lean();
  },

  async markUncertain({ userId, operationKey, errorMessage }) {
    return IdempotencyRecord.findOneAndUpdate(
      { userId, operationKey },
      {
        $set: {
          status: "uncertain",
          lastErrorMessage: redactSensitiveText(errorMessage, 500),
        },
      },
      { new: true }
    ).lean();
  },

  async markFailed({ userId, operationKey, errorMessage }) {
    return IdempotencyRecord.findOneAndUpdate(
      { userId, operationKey },
      {
        $set: {
          status: "failed",
          lastErrorMessage: redactSensitiveText(errorMessage, 500),
        },
      },
      { new: true }
    ).lean();
  },
});

/**
 * In-memory idempotency store used by automated tests (zero MongoDB required).
 */
export const createMemoryIdempotencyStore = () => {
  const map = new Map();
  const keyOf = (userId, operationKey) => `${userId}:${operationKey}`;

  return {
    async find({ userId, operationKey }) {
      return map.get(keyOf(userId, operationKey)) || null;
    },
    async createInProgress({ userId, operationKey, executionId, toolName, argsHash }) {
      const k = keyOf(userId, operationKey);
      if (map.has(k)) {
        return { acquired: false, record: map.get(k) };
      }
      const record = {
        userId,
        operationKey,
        executionId,
        toolName,
        argsHash,
        status: "in_progress",
        attempts: 1,
        resultPayload: null,
        externalResourceId: null,
        lastErrorMessage: null,
      };
      map.set(k, record);
      return { acquired: true, record };
    },
    async incrementAttempt({ userId, operationKey }) {
      const record = map.get(keyOf(userId, operationKey));
      if (!record) return null;
      record.status = "in_progress";
      record.attempts += 1;
      return record;
    },
    async markSucceeded({ userId, operationKey, resultPayload, externalResourceId }) {
      const record = map.get(keyOf(userId, operationKey));
      if (!record) return null;
      record.status = "succeeded";
      record.resultPayload = resultPayload ? String(resultPayload).slice(0, 8000) : null;
      record.externalResourceId = externalResourceId || null;
      record.lastErrorMessage = null;
      return record;
    },
    async markUncertain({ userId, operationKey, errorMessage }) {
      const record = map.get(keyOf(userId, operationKey));
      if (!record) return null;
      record.status = "uncertain";
      record.lastErrorMessage = redactSensitiveText(errorMessage, 500);
      return record;
    },
    async markFailed({ userId, operationKey, errorMessage }) {
      const record = map.get(keyOf(userId, operationKey));
      if (!record) return null;
      record.status = "failed";
      record.lastErrorMessage = redactSensitiveText(errorMessage, 500);
      return record;
    },
  };
};

const defaultStore = createMongoIdempotencyStore();

/**
 * Evaluate idempotency state before executing a side-effecting tool.
 * Actions returned:
 *   - "execute"   -> safe to invoke tool now
 *   - "return"    -> already succeeded previously; replay cached result safely
 *   - "block"     -> uncertain or concurrent in-flight; do NOT risk duplicate side effect
 */
export const acquireIdempotencyGuard = async ({
  userId,
  executionId,
  toolName,
  args = {},
  toolCallId = null,
  verifyExternalState = null,
  store = defaultStore,
}) => {
  if (!isSideEffectingTool(toolName)) {
    return { action: "execute", operationKey: null, isSideEffecting: false };
  }

  const operationKey = buildOperationKey({ executionId, toolName, args, toolCallId });
  const argsHash = hashToolArgs(args);

  const attempt = await store.createInProgress({
    userId,
    operationKey,
    executionId,
    toolName,
    argsHash,
  });

  if (attempt.acquired) {
    return { action: "execute", operationKey, isSideEffecting: true, record: attempt.record };
  }

  const existing = attempt.record;
  if (!existing) {
    return { action: "execute", operationKey, isSideEffecting: true };
  }

  if (existing.status === "succeeded") {
    return {
      action: "return",
      operationKey,
      isSideEffecting: true,
      cachedResult:
        existing.resultPayload ||
        JSON.stringify({
          success: true,
          deduplicated: true,
          externalResourceId: existing.externalResourceId,
          message: `Skipped duplicate '${toolName}' execution — previous attempt already succeeded.`,
        }),
      externalResourceId: existing.externalResourceId,
      record: existing,
    };
  }

  // If the previous attempt outcome is uncertain, try external verification first if supplied
  if (existing.status === "uncertain") {
    if (typeof verifyExternalState === "function") {
      try {
        const verification = await verifyExternalState({
          userId,
          toolName,
          args,
          operationKey,
          record: existing,
        });
        if (verification?.confirmedSucceeded) {
          const payload =
            verification.resultPayload ||
            JSON.stringify({
              success: true,
              verifiedExisting: true,
              externalResourceId: verification.externalResourceId || null,
              message: `Verified existing '${toolName}' outcome on external service; prevented duplicate execution.`,
            });
          await store.markSucceeded({
            userId,
            operationKey,
            resultPayload: payload,
            externalResourceId: verification.externalResourceId || null,
          });
          return {
            action: "return",
            operationKey,
            isSideEffecting: true,
            verifiedExisting: true,
            cachedResult: payload,
            externalResourceId: verification.externalResourceId || null,
          };
        }
        if (verification?.confirmedNotApplied) {
          await store.incrementAttempt({ userId, operationKey });
          return { action: "execute", operationKey, isSideEffecting: true, record: existing };
        }
      } catch {
        // Fall through to safe block if verification itself fails
      }
    }

    return {
      action: "block",
      operationKey,
      isSideEffecting: true,
      reason: `Previous attempt of '${toolName}' had an uncertain outcome (e.g., timeout after request was dispatched). Blocked automatic retry to avoid duplicate side effects.`,
      record: existing,
    };
  }

  // Previously failed definitively (known NOT to have succeeded) -> safe to retry
  if (existing.status === "failed") {
    await store.incrementAttempt({ userId, operationKey });
    return { action: "execute", operationKey, isSideEffecting: true, record: existing };
  }

  // Currently in_progress by another concurrent request
  return {
    action: "block",
    operationKey,
    isSideEffecting: true,
    reason: `An identical '${toolName}' operation is already in progress. Blocked duplicate execution.`,
    record: existing,
  };
};

export const recordIdempotencySuccess = async ({
  userId,
  operationKey,
  toolName,
  rawText,
  parsedResult = null,
  store = defaultStore,
}) => {
  if (!operationKey) return null;
  const externalResourceId = extractExternalResourceId(toolName, parsedResult);
  return store.markSucceeded({
    userId,
    operationKey,
    resultPayload: rawText,
    externalResourceId,
  });
};

export const recordIdempotencyUncertain = async ({
  userId,
  operationKey,
  errorMessage,
  store = defaultStore,
}) => {
  if (!operationKey) return null;
  return store.markUncertain({ userId, operationKey, errorMessage });
};

export const recordIdempotencyFailure = async ({
  userId,
  operationKey,
  errorMessage,
  store = defaultStore,
}) => {
  if (!operationKey) return null;
  return store.markFailed({ userId, operationKey, errorMessage });
};
