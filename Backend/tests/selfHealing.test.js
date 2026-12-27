import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyError,
  ERROR_CATEGORIES,
  redactSensitiveText,
  sanitizeForLog,
} from "../services/selfHealing/errorClassifier.js";
import {
  computeBackoffMs,
  shouldRetryFailure,
} from "../services/selfHealing/retryManager.js";
import {
  createMemoryIdempotencyStore,
  buildOperationKey,
} from "../services/selfHealing/idempotencyService.js";
import { createMemoryExecutionTracker } from "../services/selfHealing/executionTracker.js";
import { executeToolWithHealing } from "../services/selfHealing/recoveryEngine.js";
import {
  cancelExecutionWorkflow,
  resumeExecutionWorkflow,
} from "../services/selfHealing/workflowRecoveryService.js";

const instantSleep = async () => {};

test("1. Successful execution without failures records step and timeline cleanly", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Researcher",
    taskSummary: "Search weather",
  });

  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "web_search",
    args: { query: "weather in Delhi" },
    invokeFn: async () => JSON.stringify({ success: true, summary: "Sunny 26C" }),
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  assert.equal(result.success, true);
  assert.equal(result.attempts, 1);
  assert.equal(result.recovered, false);
  const stored = await tracker.getExecution(exec.executionId, "user_1");
  assert.equal(stored.steps.length, 1);
  assert.equal(stored.steps[0].status, "SUCCESS");
  assert.ok(stored.timeline.some((e) => e.type === "step_succeeded"));
});

test("2. Temporary API failure (503) followed by successful retry marks recovered", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const sleepCalls = [];
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Assistant",
    taskSummary: "List emails",
  });

  let callCount = 0;
  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "list_emails",
    args: { query: "in:inbox" },
    invokeFn: async () => {
      callCount += 1;
      if (callCount === 1) {
        const err = new Error("Gmail API temporarily unavailable");
        err.status = 503;
        throw err;
      }
      return JSON.stringify({ success: true, emails: [] });
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 2, baseDelayMs: 100 },
    sleepFn: async (ms) => {
      sleepCalls.push(ms);
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.recovered, true);
  assert.equal(result.attempts, 2);
  assert.equal(callCount, 2);
  assert.equal(sleepCalls.length, 1);

  const stored = await tracker.getExecution(exec.executionId, "user_1");
  assert.equal(stored.recovered, true);
  assert.equal(stored.retryCount, 1);
  assert.ok(stored.timeline.some((e) => e.type === "error_classified"));
  assert.ok(stored.timeline.some((e) => e.type === "recovery_scheduled"));
  assert.ok(stored.timeline.some((e) => e.type === "recovery_succeeded"));
});

test("3. Repeated API failure exceeding retry limits terminates safely", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Assistant",
    taskSummary: "Read drive file",
  });

  let callCount = 0;
  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "read_drive_file",
    args: { fileId: "doc_123" },
    invokeFn: async () => {
      callCount += 1;
      const err = new Error("Bad gateway from upstream");
      err.status = 502;
      throw err;
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 2, baseDelayMs: 50 },
    sleepFn: instantSleep,
  });

  assert.equal(result.success, false);
  assert.equal(callCount, 3); // 1 initial + 2 retries
  assert.equal(result.attempts, 3);
  assert.equal(result.errorCategory, ERROR_CATEGORIES.RETRYABLE);
  const stored = await tracker.getExecution(exec.executionId, "user_1");
  assert.equal(stored.status, "FAILED");
  assert.equal(stored.steps[0].attempts.length, 3);
});

test("4. Permanent failure (404 / invalid media) never retries", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "SocialBot",
    taskSummary: "Delete missing event",
  });

  let callCount = 0;
  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "delete_calendar_event",
    args: { eventId: "evt_missing" },
    invokeFn: async () => {
      callCount += 1;
      return JSON.stringify({ success: false, status: 404, error: "Event not found" });
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 3 },
    sleepFn: instantSleep,
  });

  assert.equal(result.success, false);
  assert.equal(callCount, 1);
  assert.equal(result.errorCategory, ERROR_CATEGORIES.PERMANENT_ERROR);
  const stored = await tracker.getExecution(exec.executionId, "user_1");
  assert.equal(stored.status, "FAILED");
});

test("5. Rate-limit (429) respects Retry-After header and recovers", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const delays = [];
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Researcher",
    taskSummary: "Search web",
  });

  let attempts = 0;
  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "web_search",
    args: { query: "langgraph docs" },
    invokeFn: async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error("Rate limit exceeded");
        err.response = { status: 429, headers: { "retry-after": "3" } };
        throw err;
      }
      return JSON.stringify({ success: true, results: ["LangGraph"] });
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 2, baseDelayMs: 200, maxDelayMs: 10_000 },
    sleepFn: async (ms) => {
      delays.push(ms);
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.recovered, true);
  assert.equal(delays[0], 3000);
});

test("6. Authentication failure (invalid_grant / 401) escalates to user intervention without retry", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Mailer",
    taskSummary: "Send report email",
  });

  let attempts = 0;
  const result = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "send_email",
    args: { to: "alice@example.com", subject: "Report", body: "Hello" },
    invokeFn: async () => {
      attempts += 1;
      return JSON.stringify({
        success: false,
        error: "invalid_grant: Token has been expired or revoked",
      });
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 3 },
    sleepFn: instantSleep,
  });

  assert.equal(result.success, false);
  assert.equal(attempts, 1); // MUST NOT auto-retry auth errors
  assert.equal(result.errorCategory, ERROR_CATEGORIES.AUTHENTICATION_ERROR);
  assert.equal(result.requiresIntervention, true);
  assert.equal(result.intervention.suggestedRoute, "/integrations");

  const stored = await tracker.getExecution(exec.executionId, "user_1");
  assert.equal(stored.status, "WAITING_FOR_APPROVAL");
  assert.equal(stored.intervention.required, true);
  assert.equal(stored.intervention.type, "auth_reconnect");
});

test("7. Workflow recovery preserves completed Drive doc step and skips re-creating it", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentId: "agent_1",
    agentName: "MultiStepAgent",
    taskSummary: "Research -> Doc -> Email",
    threadId: "user_1:agent_1:sess_1",
  });

  let driveCalls = 0;
  let emailCalls = 0;

  // Step 1: Research succeeds
  await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "web_search",
    args: { query: "AI reliability" },
    invokeFn: async () => JSON.stringify({ success: true, facts: ["Checkpoints"] }),
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  // Step 2: Google Doc created (side-effecting)
  const docArgs = { name: "AI Report", mimeType: "application/vnd.google-apps.document", content: "Notes" };
  await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "create_drive_file",
    args: docArgs,
    invokeFn: async () => {
      driveCalls += 1;
      return JSON.stringify({ success: true, fileId: "drive_file_001" });
    },
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  // Step 3: Gmail fails with auth error
  await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "send_email",
    args: { to: "team@example.com", subject: "AI Report", body: "Link" },
    invokeFn: async () => {
      emailCalls += 1;
      return JSON.stringify({ success: false, status: 401, error: "unauthorized_client" });
    },
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  // Resume workflow via workflowRecoveryService (mocked graph simulates replaying doc + retrying email)
  const resumed = await resumeExecutionWorkflow({
    executionId: exec.executionId,
    userId: "user_1",
    tracker,
    agentLoader: async () => ({ _id: "agent_1", name: "MultiStepAgent" }),
    graphFactory: async () => ({
      invoke: async () => {
        // Attempt same Drive create -> idempotency returns cached drive_file_001 without calling API!
        await executeToolWithHealing({
          executionId: exec.executionId,
          userId: "user_1",
          toolName: "create_drive_file",
          args: docArgs,
          invokeFn: async () => {
            driveCalls += 1;
            return JSON.stringify({ success: true, fileId: "drive_file_DUPLICATE" });
          },
          tracker,
          idempotencyStore,
          sleepFn: instantSleep,
        });
        // Now Gmail succeeds after user reconnected OAuth
        await executeToolWithHealing({
          executionId: exec.executionId,
          userId: "user_1",
          toolName: "send_email",
          args: { to: "team@example.com", subject: "AI Report", body: "Link" },
          invokeFn: async () => {
            emailCalls += 1;
            return JSON.stringify({ success: true, messageId: "msg_999" });
          },
          tracker,
          idempotencyStore,
          sleepFn: instantSleep,
        });
        return { messages: [{ content: "Completed after recovery!" }] };
      },
    }),
  });

  assert.equal(driveCalls, 1, "Google Doc must NOT be created twice during recovery");
  assert.equal(emailCalls, 2, "Gmail should run once before reconnect and once on recovery");
  assert.equal(resumed.execution.status, "SUCCESS");
  assert.equal(resumed.execution.resumeCount, 1);
  assert.ok(resumed.execution.timeline.some((e) => e.type === "idempotency_hit"));
  assert.ok(resumed.execution.timeline.some((e) => e.type === "workflow_resumed"));
});

test("8. Duplicate prevention blocks blind retry on uncertain timeout for side-effecting tool", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "InstaAgent",
    taskSummary: "Publish Instagram image",
  });

  let publishCalls = 0;
  const igArgs = { imageUrl: "https://example.com/pic.jpg", caption: "Hello world" };

  // First attempt times out -> outcome uncertain, MUST NOT auto-retry blindly
  const first = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "publish_instagram_image",
    args: igArgs,
    invokeFn: async () => {
      publishCalls += 1;
      const err = new Error("Request timed out");
      err.code = "ETIMEDOUT";
      throw err;
    },
    tracker,
    idempotencyStore,
    retryPolicy: { maxRetries: 3 },
    sleepFn: instantSleep,
  });

  assert.equal(first.success, false);
  assert.equal(first.requiresIntervention, true);
  assert.equal(publishCalls, 1);

  // Subsequent duplicate call is BLOCKED safely instead of double-posting
  const second = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "publish_instagram_image",
    args: igArgs,
    invokeFn: async () => {
      publishCalls += 1;
      return JSON.stringify({ success: true, mediaId: "ig_dup" });
    },
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  assert.equal(second.success, false);
  assert.equal(second.blockedDuplicate, true);
  assert.equal(publishCalls, 1);

  // When external verification confirms the post ALREADY published, it recovers without reposting
  const third = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "publish_instagram_image",
    args: igArgs,
    verifyExternalState: async () => ({
      confirmedSucceeded: true,
      externalResourceId: "ig_verified_42",
    }),
    invokeFn: async () => {
      publishCalls += 1;
      return JSON.stringify({ success: true, mediaId: "ig_should_not_run" });
    },
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  assert.equal(third.success, true);
  assert.equal(third.verifiedExisting, true);
  assert.equal(publishCalls, 1);
});

test("9. Partial workflow failure preserves completed steps in intervention payload", async () => {
  const tracker = createMemoryExecutionTracker();
  const idempotencyStore = createMemoryIdempotencyStore();
  const exec = await tracker.createExecution({
    userId: "user_1",
    agentName: "Planner",
    taskSummary: "Create event and send invalid email",
  });

  await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "create_calendar_event",
    args: {
      summary: "Design Review",
      startDateTime: "2026-12-28T10:00:00+05:30",
      endDateTime: "2026-12-28T10:30:00+05:30",
    },
    invokeFn: async () => JSON.stringify({ success: true, eventId: "evt_101" }),
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  const emailRes = await executeToolWithHealing({
    executionId: exec.executionId,
    userId: "user_1",
    toolName: "send_email",
    args: { to: "not-an-email", subject: "Invite", body: "Join" },
    invokeFn: async () =>
      JSON.stringify({ success: false, status: 400, error: "Invalid email address" }),
    tracker,
    idempotencyStore,
    sleepFn: instantSleep,
  });

  assert.equal(emailRes.success, false);
  assert.equal(emailRes.errorCategory, ERROR_CATEGORIES.VALIDATION_ERROR);
  assert.deepEqual(emailRes.intervention.completedSteps, ["create_calendar_event"]);
});

test("10. Execution history isolation, cancel transition, and credential redaction", async () => {
  const tracker = createMemoryExecutionTracker();
  const exec = await tracker.createExecution({
    userId: "owner_user",
    agentName: "AgentA",
    taskSummary: "Task A",
  });

  // Other user cannot access execution record
  const otherUserView = await tracker.getExecution(exec.executionId, "intruder_user");
  assert.equal(otherUserView, null);

  // Cancellation updates status and timeline cleanly
  await cancelExecutionWorkflow({
    executionId: exec.executionId,
    userId: "owner_user",
    reason: "Stopped by operator",
    tracker,
  });
  const cancelled = await tracker.getExecution(exec.executionId, "owner_user");
  assert.equal(cancelled.status, "CANCELLED");
  assert.ok(cancelled.timeline.some((e) => e.type === "workflow_cancelled"));

  // Sensitive secrets must be redacted in errors & arg summaries
  const redacted = redactSensitiveText(
    "Authorization: Bearer ya29.secretToken12345 failed with api_key=gsk_supersecretkey123456"
  );
  assert.ok(!redacted.includes("ya29.secretToken12345"));
  assert.ok(!redacted.includes("gsk_supersecretkey123456"));

  const cleanArgs = sanitizeForLog({
    authToken: "eyJhbGciOiJIUzI1NiJ9.aaa.bbb",
    to: "user@example.com",
    password: "my-password",
  });
  assert.equal(cleanArgs.authToken, "[REDACTED]");
  assert.equal(cleanArgs.password, "[REDACTED]");
  assert.equal(cleanArgs.to, "user@example.com");

  // Operation key must ignore authToken and key order
  const keyA = buildOperationKey({
    executionId: "ex1",
    toolName: "send_email",
    args: { to: "a@b.com", subject: "Hi", authToken: "token1" },
  });
  const keyB = buildOperationKey({
    executionId: "ex1",
    toolName: "send_email",
    args: { subject: "Hi", to: "a@b.com", authToken: "token2" },
  });
  assert.equal(keyA, keyB);

  // Deterministic classification safety check
  const authClass = classifyError({ status: 401, message: "Unauthorized" });
  assert.equal(shouldRetryFailure(authClass, 0), false);
  const backoff = computeBackoffMs(1, { retryAfterMs: null }, { baseDelayMs: 500, maxDelayMs: 5000, jitterRatio: 0 });
  assert.equal(backoff, 1000);
});
