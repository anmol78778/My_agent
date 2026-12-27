import crypto from "node:crypto";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { invokeWithFallback } from "../../config/llm.js";
import {
  classifyError,
  ERROR_CATEGORIES,
  inspectToolResultPayload,
  redactSensitiveText,
} from "./errorClassifier.js";
import {
  computeBackoffMs,
  getRetryPolicy,
  shouldRetryFailure,
  sleep,
  withTimeout,
} from "./retryManager.js";
import {
  acquireIdempotencyGuard,
  recordIdempotencyFailure,
  recordIdempotencySuccess,
  recordIdempotencyUncertain,
} from "./idempotencyService.js";
import { defaultExecutionTracker } from "./executionTracker.js";

const buildDeterministicDiagnosis = (classified, toolName) => {
  switch (classified.category) {
    case ERROR_CATEGORIES.RATE_LIMIT_ERROR:
      return {
        summary: `Rate limit hit while calling '${toolName}'. Temporary throttling detected.`,
        decision: "RETRY_WITH_BACKOFF",
        interventionType: "manual_review",
        requiredAction: "Wait briefly and retry once API rate limit resets.",
        suggestedRoute: null,
        diagnosedBy: "deterministic",
      };
    case ERROR_CATEGORIES.AUTHENTICATION_ERROR:
      return {
        summary: `Authentication or authorization failed for '${toolName}'. OAuth credentials may be expired, revoked, missing required scopes, or the API may be disabled.`,
        decision: "USER_INTERVENTION_AUTH",
        interventionType: "auth_reconnect",
        requiredAction: "Reconnect your account in Integrations (and verify required permissions/scopes), then retry this execution.",
        suggestedRoute: "/integrations",
        diagnosedBy: "deterministic",
      };
    case ERROR_CATEGORIES.VALIDATION_ERROR:
      return {
        summary: `Invalid or incomplete parameters provided to '${toolName}'. Retrying unchanged arguments would fail again.`,
        decision: "USER_INTERVENTION_INPUT",
        interventionType: "fix_input",
        requiredAction: "Review and correct the input arguments (e.g., email address, date format, or image URL) and resubmit.",
        suggestedRoute: null,
        diagnosedBy: "deterministic",
      };
    case ERROR_CATEGORIES.RETRYABLE:
      return {
        summary: classified.uncertainOutcome
          ? `Network timeout or dropped connection during '${toolName}'. Outcome on the external service is uncertain.`
          : `Transient server or network error during '${toolName}'${classified.httpStatus ? ` (HTTP ${classified.httpStatus})` : ""}.`,
        decision: classified.uncertainOutcome
          ? "VERIFY_OR_INTERVENE"
          : "RETRY_WITH_BACKOFF",
        interventionType: "manual_review",
        requiredAction: classified.uncertainOutcome
          ? "Verify in the target app whether the action already completed before retrying."
          : "Retry this step once the external service stabilizes.",
        suggestedRoute: null,
        diagnosedBy: "deterministic",
      };
    case ERROR_CATEGORIES.PERMANENT_ERROR:
      return {
        summary: `Permanent error in '${toolName}'. Repeating the same request will not succeed.`,
        decision: "TERMINATE",
        interventionType: "manual_review",
        requiredAction: "Review the error message and adjust your request or target resource.",
        suggestedRoute: null,
        diagnosedBy: "deterministic",
      };
    default:
      return {
        summary: `Unexpected failure occurred during '${toolName}'.`,
        decision: "TERMINATE",
        interventionType: "manual_review",
        requiredAction: "Inspect the execution timeline and retry manually if safe.",
        suggestedRoute: null,
        diagnosedBy: "deterministic",
      };
  }
};

/**
 * Optional bounded LLM-assisted diagnosis strictly for complex UNKNOWN_ERRORs.
 * Never overrides deterministic security/auth/validation policies or retry caps.
 */
const runLlmDiagnosisSafe = async (classified, toolName, llmDiagnoseFn = null) => {
  try {
    if (typeof llmDiagnoseFn === "function") {
      const result = await withTimeout(
        () => llmDiagnoseFn({ classified, toolName }),
        4000,
        "LLM diagnosis"
      );
      if (result?.summary) {
        return {
          summary: redactSensitiveText(result.summary, 400),
          requiredAction: result.requiredAction
            ? redactSensitiveText(result.requiredAction, 300)
            : null,
          diagnosedBy: "llm_assisted",
        };
      }
      return null;
    }

    const aiMsg = await withTimeout(
      () =>
        invokeWithFallback([
          new SystemMessage(
            "You are a backend reliability engineer. Diagnose the tool failure concisely in JSON with keys: {\"summary\":\"...\",\"requiredAction\":\"...\"}. Never suggest bypassing auth or retrying forever. Keep values under 180 chars."
          ),
          new HumanMessage(
            `Tool: ${toolName}\nCategory: ${classified.category}\nHTTP: ${classified.httpStatus || "none"}\nError: ${classified.message}`
          ),
        ]),
      4500,
      "LLM diagnosis"
    );

    const raw = typeof aiMsg?.content === "string" ? aiMsg.content : "";
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (parsed?.summary) {
      return {
        summary: redactSensitiveText(parsed.summary, 400),
        requiredAction: parsed.requiredAction
          ? redactSensitiveText(parsed.requiredAction, 300)
          : null,
        diagnosedBy: "llm_assisted",
      };
    }
    return null;
  } catch {
    return null;
  }
};

export const diagnoseFailure = async ({
  classifiedError,
  toolName,
  enableLlmDiagnosis = false,
  llmDiagnoseFn = null,
}) => {
  const base = buildDeterministicDiagnosis(classifiedError, toolName);

  // Only invoke LLM diagnosis for genuinely ambiguous UNKNOWN_ERROR cases
  if (
    enableLlmDiagnosis &&
    classifiedError.category === ERROR_CATEGORIES.UNKNOWN_ERROR
  ) {
    const llmResult = await runLlmDiagnosisSafe(classifiedError, toolName, llmDiagnoseFn);
    if (llmResult) {
      return {
        ...base,
        summary: llmResult.summary,
        requiredAction: llmResult.requiredAction || base.requiredAction,
        diagnosedBy: "llm_assisted",
      };
    }
  }

  return base;
};

const buildInterventionPayload = ({
  toolName,
  classified,
  diagnosis,
  completedSteps = [],
  canRetry = false,
}) => ({
  required: true,
  type: diagnosis.interventionType || "manual_review",
  whatFailed: `Tool '${toolName}' failed (${classified.category})`,
  whyFailed: diagnosis.summary || classified.message,
  completedSteps,
  requiredAction: diagnosis.requiredAction || "Review the error details and decide next step.",
  canRetry,
  suggestedRoute: diagnosis.suggestedRoute || null,
});

/**
 * Execute a single MCP or local tool call through the complete self-healing pipeline:
 *   1. Idempotency pre-flight guard (prevents duplicate emails/docs/events/IG posts)
 *   2. Hard timeout wrapper
 *   3. Logical + thrown error detection & centralized classification
 *   4. Deterministic (+ optional bounded LLM) diagnosis
 *   5. Exponential backoff + Retry-After recovery for recoverable failures ONLY
 *   6. Outcome verification & HITL escalation for auth/uncertain/permanent failures
 */
export const executeToolWithHealing = async ({
  executionId = null,
  userId,
  toolName,
  args = {},
  toolCallId = null,
  invokeFn,
  verifyExternalState = null,
  retryPolicy = {},
  sleepFn = sleep,
  idempotencyStore = undefined,
  tracker = defaultExecutionTracker,
  completedSteps = null,
  enableLlmDiagnosis = false,
  llmDiagnoseFn = null,
}) => {
  const policy = getRetryPolicy(retryPolicy);
  const stepId = `step_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  // 1. Idempotency guard for side-effecting operations
  const guard = await acquireIdempotencyGuard({
    userId,
    executionId: executionId || toolCallId || "default",
    toolName,
    args,
    toolCallId,
    verifyExternalState,
    ...(idempotencyStore ? { store: idempotencyStore } : {}),
  });

  if (guard.action === "return") {
    if (executionId) {
      await tracker.startStep(executionId, {
        stepId,
        type: "tool_call",
        name: toolName,
        args,
        operationKey: guard.operationKey,
        isSideEffecting: true,
      });
      await tracker.recordStepAttempt(executionId, stepId, {
        attemptNumber: 1,
        startedAt: new Date(),
        finishedAt: new Date(),
        durationMs: 0,
        status: "skipped_idempotent",
        recoveryAction: guard.verifiedExisting
          ? "Verified existing external resource"
          : "Returned previous idempotent result",
      });
      await tracker.finishStep(executionId, stepId, {
        status: "SKIPPED",
        resultSummary: guard.cachedResult,
        idempotencyHit: true,
        event: {
          type: guard.verifiedExisting ? "idempotency_verified" : "idempotency_hit",
          level: "success",
          toolName,
          message: guard.verifiedExisting
            ? `Verified '${toolName}' already completed externally — duplicate call prevented.`
            : `Skipped duplicate '${toolName}' — previous attempt already succeeded.`,
          metadata: { operationKey: guard.operationKey },
        },
      });
    }

    return {
      success: true,
      output: guard.cachedResult,
      recovered: false,
      attempts: 0,
      idempotencyHit: true,
      verifiedExisting: Boolean(guard.verifiedExisting),
      operationKey: guard.operationKey,
    };
  }

  if (guard.action === "block") {
    const knownCompleted =
      completedSteps ||
      (executionId ? await tracker.getCompletedStepNames(executionId) : []);

    const intervention = {
      required: true,
      type: "manual_review",
      whatFailed: `Duplicate protection blocked '${toolName}'`,
      whyFailed: guard.reason,
      completedSteps: knownCompleted,
      requiredAction:
        "Check the target service (Gmail/Drive/Calendar/Instagram) to verify whether the previous attempt succeeded before triggering it again.",
      canRetry: false,
      suggestedRoute: null,
    };

    if (executionId) {
      await tracker.startStep(executionId, {
        stepId,
        type: "tool_call",
        name: toolName,
        args,
        operationKey: guard.operationKey,
        isSideEffecting: true,
      });
      await tracker.finishStep(executionId, stepId, {
        status: "WAITING_FOR_APPROVAL",
        resultSummary: guard.reason,
        lastError: {
          category: ERROR_CATEGORIES.RETRYABLE,
          message: guard.reason,
          diagnosis: guard.reason,
          decision: "BLOCKED_DUPLICATE_PREVENTION",
          diagnosedBy: "deterministic",
        },
        event: {
          type: "intervention_required",
          level: "warning",
          toolName,
          message: `Blocked automatic retry of '${toolName}' to prevent duplicate side effects.`,
          metadata: { operationKey: guard.operationKey },
        },
      });
      await tracker.setExecutionStatus(executionId, {
        status: "WAITING_FOR_APPROVAL",
        intervention,
      });
    }

    return {
      success: false,
      blockedDuplicate: true,
      requiresIntervention: true,
      intervention,
      output: JSON.stringify({
        success: false,
        requiresIntervention: true,
        error: guard.reason,
        actionRequired: intervention.requiredAction,
      }),
      attempts: 0,
      operationKey: guard.operationKey,
    };
  }

  // 2. Start tracked step
  if (executionId) {
    await tracker.startStep(executionId, {
      stepId,
      type: "tool_call",
      name: toolName,
      args,
      operationKey: guard.operationKey,
      isSideEffecting: guard.isSideEffecting,
    });
  }

  const maxAttempts = policy.maxRetries + 1;
  let lastClassified = null;
  let lastDiagnosis = null;
  let attemptCount = 0;

  // 3. Execute with bounded retries
  for (let attemptIndex = 0; attemptIndex < maxAttempts; attemptIndex += 1) {
    attemptCount = attemptIndex + 1;
    const attemptStarted = new Date();

    if (attemptIndex > 0 && executionId) {
      await tracker.addTimelineEvent(executionId, {
        type: "recovery_attempt",
        level: "info",
        toolName,
        message: `Recovery attempt ${attemptIndex} started for '${toolName}'.`,
        metadata: { attemptNumber: attemptCount },
      });
    }

    let rawResult;
    let inspected;
    let caughtError = null;

    try {
      rawResult = await withTimeout(() => invokeFn(), policy.timeoutMs, toolName);
      inspected = inspectToolResultPayload(rawResult);
      if (inspected.isError) {
        caughtError = new Error(inspected.message || `Tool '${toolName}' reported an error`);
        if (inspected.parsed?.status) caughtError.status = inspected.parsed.status;
        if (inspected.parsed?.code) caughtError.code = inspected.parsed.code;
      }
    } catch (error) {
      caughtError = error;
    }

    const attemptFinished = new Date();
    const attemptDurationMs = attemptFinished.getTime() - attemptStarted.getTime();

    // SUCCESS PATH (verified non-error payload)
    if (!caughtError) {
      if (guard.isSideEffecting && guard.operationKey) {
        await recordIdempotencySuccess({
          userId,
          operationKey: guard.operationKey,
          toolName,
          rawText: inspected.rawText,
          parsedResult: inspected.parsed,
          ...(idempotencyStore ? { store: idempotencyStore } : {}),
        });
      }

      if (executionId) {
        await tracker.recordStepAttempt(executionId, stepId, {
          attemptNumber: attemptCount,
          startedAt: attemptStarted,
          finishedAt: attemptFinished,
          durationMs: attemptDurationMs,
          status: "succeeded",
          recoveryAction: attemptIndex > 0 ? "Recovered via retry" : null,
        });

        await tracker.finishStep(executionId, stepId, {
          status: "SUCCESS",
          resultSummary: inspected.rawText,
          recovered: attemptIndex > 0,
          event:
            attemptIndex > 0
              ? {
                  type: "recovery_succeeded",
                  level: "success",
                  toolName,
                  message: `Tool '${toolName}' succeeded on recovery attempt ${attemptIndex} (total attempts: ${attemptCount}).`,
                  metadata: { attempts: attemptCount, durationMs: attemptDurationMs },
                }
              : {
                  type: "step_succeeded",
                  level: "success",
                  toolName,
                  message: `Tool '${toolName}' completed successfully (${attemptDurationMs}ms).`,
                  metadata: { durationMs: attemptDurationMs },
                },
        });

        if (attemptIndex > 0) {
          await tracker.setExecutionStatus(executionId, { status: "RUNNING" });
        }
      }

      return {
        success: true,
        output: inspected.rawText,
        recovered: attemptIndex > 0,
        attempts: attemptCount,
        idempotencyHit: false,
        operationKey: guard.operationKey,
      };
    }

    // FAILURE PATH: classify & diagnose
    const knownCompleted =
      completedSteps ||
      (executionId ? await tracker.getCompletedStepNames(executionId) : []);

    lastClassified = classifyError(caughtError, {
      toolName,
      executionId,
      retryCount: attemptIndex,
      workflowState: { completedSteps: knownCompleted },
    });

    lastDiagnosis = await diagnoseFailure({
      classifiedError: lastClassified,
      toolName,
      enableLlmDiagnosis,
      llmDiagnoseFn,
    });

    // If a side-effecting tool timed out/dropped AFTER dispatch, outcome is uncertain.
    // Try external verification hook if available before deciding to retry or escalate.
    if (guard.isSideEffecting && lastClassified.uncertainOutcome) {
      if (typeof verifyExternalState === "function") {
        try {
          const verification = await verifyExternalState({
            userId,
            toolName,
            args,
            operationKey: guard.operationKey,
            error: lastClassified,
          });
          if (verification?.confirmedSucceeded) {
            const payload =
              verification.resultPayload ||
              JSON.stringify({
                success: true,
                verifiedExisting: true,
                externalResourceId: verification.externalResourceId || null,
                message: `Verified '${toolName}' succeeded on external service despite timeout.`,
              });
            await recordIdempotencySuccess({
              userId,
              operationKey: guard.operationKey,
              toolName,
              rawText: payload,
              parsedResult: { id: verification.externalResourceId },
              ...(idempotencyStore ? { store: idempotencyStore } : {}),
            });
            if (executionId) {
              await tracker.recordStepAttempt(executionId, stepId, {
                attemptNumber: attemptCount,
                startedAt: attemptStarted,
                finishedAt: attemptFinished,
                durationMs: attemptDurationMs,
                status: "succeeded",
                errorCategory: lastClassified.category,
                errorMessage: lastClassified.message,
                recoveryAction: "Verified external outcome after timeout",
              });
              await tracker.finishStep(executionId, stepId, {
                status: "SUCCESS",
                resultSummary: payload,
                recovered: true,
                event: {
                  type: "idempotency_verified",
                  level: "success",
                  toolName,
                  message: `Recovered '${toolName}': confirmed action succeeded externally despite timeout.`,
                },
              });
            }
            return {
              success: true,
              output: payload,
              recovered: true,
              verifiedExisting: true,
              attempts: attemptCount,
              operationKey: guard.operationKey,
            };
          }
        } catch {
          // Proceed safely to uncertain escalation below
        }
      }

      await recordIdempotencyUncertain({
        userId,
        operationKey: guard.operationKey,
        errorMessage: lastClassified.message,
        ...(idempotencyStore ? { store: idempotencyStore } : {}),
      });

      const intervention = buildInterventionPayload({
        toolName,
        classified: lastClassified,
        diagnosis: lastDiagnosis,
        completedSteps: knownCompleted,
        canRetry: false,
      });

      if (executionId) {
        await tracker.recordStepAttempt(executionId, stepId, {
          attemptNumber: attemptCount,
          startedAt: attemptStarted,
          finishedAt: attemptFinished,
          durationMs: attemptDurationMs,
          status: "failed",
          errorCategory: lastClassified.category,
          httpStatus: lastClassified.httpStatus,
          errorMessage: lastClassified.message,
          recoveryAction: "Halted retry (uncertain side-effect outcome)",
        });
        await tracker.finishStep(executionId, stepId, {
          status: "WAITING_FOR_APPROVAL",
          lastError: {
            category: lastClassified.category,
            message: lastClassified.message,
            httpStatus: lastClassified.httpStatus,
            diagnosis: lastDiagnosis.summary,
            decision: lastDiagnosis.decision,
            diagnosedBy: lastDiagnosis.diagnosedBy,
          },
          event: {
            type: "intervention_required",
            level: "warning",
            toolName,
            message: `Halted auto-retry for '${toolName}' because outcome is uncertain after timeout. Please verify before retrying.`,
          },
        });
        await tracker.setExecutionStatus(executionId, {
          status: "WAITING_FOR_APPROVAL",
          errorSummary: {
            category: lastClassified.category,
            failedTool: toolName,
            message: lastClassified.message,
            diagnosis: lastDiagnosis.summary,
            decision: lastDiagnosis.decision,
            timestamp: lastClassified.timestamp,
          },
          intervention,
        });
      }

      return {
        success: false,
        requiresIntervention: true,
        errorCategory: lastClassified.category,
        diagnosis: lastDiagnosis,
        intervention,
        attempts: attemptCount,
        operationKey: guard.operationKey,
        output: JSON.stringify({
          success: false,
          errorCategory: lastClassified.category,
          requiresIntervention: true,
          error: lastClassified.message,
          diagnosis: lastDiagnosis.summary,
          actionRequired: intervention.requiredAction,
          completedSteps: knownCompleted,
        }),
      };
    }

    // Decide whether to retry
    const willRetry = shouldRetryFailure(lastClassified, attemptIndex, policy);
    const backoffMs = willRetry ? computeBackoffMs(attemptIndex, lastClassified, policy) : 0;

    if (executionId) {
      await tracker.recordStepAttempt(executionId, stepId, {
        attemptNumber: attemptCount,
        startedAt: attemptStarted,
        finishedAt: attemptFinished,
        durationMs: attemptDurationMs,
        status: "failed",
        errorCategory: lastClassified.category,
        httpStatus: lastClassified.httpStatus,
        errorMessage: lastClassified.message,
        backoffMs,
        recoveryAction: willRetry
          ? `Retry in ${backoffMs}ms (${lastDiagnosis.decision})`
          : lastDiagnosis.decision,
      });

      await tracker.addTimelineEvent(executionId, {
        type: "error_classified",
        level: willRetry ? "warning" : "error",
        toolName,
        message: `'${toolName}' failed${lastClassified.httpStatus ? ` (HTTP ${lastClassified.httpStatus})` : ""} — classified as ${lastClassified.category}.`,
        metadata: { category: lastClassified.category, httpStatus: lastClassified.httpStatus },
      });

      if (lastDiagnosis.diagnosedBy === "llm_assisted") {
        await tracker.addTimelineEvent(executionId, {
          type: "diagnosis_generated",
          level: "info",
          toolName,
          message: `Diagnosis: ${lastDiagnosis.summary}`,
        });
      }
    }

    if (willRetry) {
      if (guard.isSideEffecting && guard.operationKey) {
        await recordIdempotencyFailure({
          userId,
          operationKey: guard.operationKey,
          errorMessage: lastClassified.message,
          ...(idempotencyStore ? { store: idempotencyStore } : {}),
        });
      }
      if (executionId) {
        await tracker.setExecutionStatus(executionId, {
          status: "RECOVERING",
          event: {
            type: "recovery_scheduled",
            level: "warning",
            toolName,
            message: `Scheduling recovery attempt ${attemptIndex + 1}/${policy.maxRetries} for '${toolName}' in ${backoffMs}ms.`,
            metadata: { backoffMs, category: lastClassified.category },
          },
        });
      }
      await sleepFn(backoffMs);
      continue;
    }

    // Terminal failure or requires human intervention
    if (guard.isSideEffecting && guard.operationKey) {
      await recordIdempotencyFailure({
        userId,
        operationKey: guard.operationKey,
        errorMessage: lastClassified.message,
        ...(idempotencyStore ? { store: idempotencyStore } : {}),
      });
    }
    break;
  }

  const knownCompleted =
    completedSteps ||
    (executionId ? await tracker.getCompletedStepNames(executionId) : []);

  const needsIntervention =
    lastClassified.category === ERROR_CATEGORIES.AUTHENTICATION_ERROR ||
    lastClassified.category === ERROR_CATEGORIES.VALIDATION_ERROR;

  const canRetry =
    lastClassified.category === ERROR_CATEGORIES.AUTHENTICATION_ERROR ||
    lastClassified.category === ERROR_CATEGORIES.RETRYABLE ||
    lastClassified.category === ERROR_CATEGORIES.RATE_LIMIT_ERROR;

  const intervention = buildInterventionPayload({
    toolName,
    classified: lastClassified,
    diagnosis: lastDiagnosis,
    completedSteps: knownCompleted,
    canRetry,
  });

  if (executionId) {
    await tracker.finishStep(executionId, stepId, {
      status: needsIntervention ? "WAITING_FOR_APPROVAL" : "FAILED",
      lastError: {
        category: lastClassified.category,
        message: lastClassified.message,
        httpStatus: lastClassified.httpStatus,
        diagnosis: lastDiagnosis.summary,
        decision: lastDiagnosis.decision,
        diagnosedBy: lastDiagnosis.diagnosedBy,
      },
      event: {
        type: needsIntervention ? "intervention_required" : "step_failed",
        level: needsIntervention ? "warning" : "error",
        toolName,
        message: needsIntervention
          ? `User intervention required for '${toolName}': ${lastDiagnosis.requiredAction}`
          : `'${toolName}' failed permanently after ${attemptCount} attempt(s): ${lastClassified.message}`,
      },
    });

    await tracker.setExecutionStatus(executionId, {
      status: needsIntervention ? "WAITING_FOR_APPROVAL" : "FAILED",
      errorSummary: {
        category: lastClassified.category,
        failedTool: toolName,
        message: lastClassified.message,
        diagnosis: lastDiagnosis.summary,
        decision: lastDiagnosis.decision,
        timestamp: lastClassified.timestamp,
      },
      intervention,
    });
  }

  return {
    success: false,
    requiresIntervention: needsIntervention,
    errorCategory: lastClassified.category,
    diagnosis: lastDiagnosis,
    intervention,
    attempts: attemptCount,
    operationKey: guard.operationKey,
    output: JSON.stringify({
      success: false,
      errorCategory: lastClassified.category,
      requiresIntervention: needsIntervention,
      error: lastClassified.message,
      diagnosis: lastDiagnosis.summary,
      actionRequired: intervention.requiredAction,
      attempts: attemptCount,
      completedSteps: knownCompleted,
    }),
  };
};
