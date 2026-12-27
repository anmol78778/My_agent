import { describe, expect, it } from "vitest";
import { claimAndValidateApproval } from "../services/approvalService.js";
import {
  mergeAndValidateApprovalArgs,
  stripMetaFields,
} from "../config/approvalValidation.js";
import {
  detectUntrustedContentInTurn,
  extractTurnSources,
  findNewWarningFlags,
} from "../services/approvalInspector.js";

const createMemoryMessageStore = (initialDocs = []) => {
  const docs = new Map(initialDocs.map((d) => [d._id, structuredClone(d)]));
  return {
    async findByIdAndUser(messageId, userId) {
      const doc = docs.get(messageId);
      if (!doc || String(doc.userId) !== String(userId)) return null;
      return structuredClone(doc);
    },
    async atomicClaimPending(messageId, userId) {
      const doc = docs.get(messageId);
      if (!doc || String(doc.userId) !== String(userId)) return null;
      if (doc.approvalStatus !== "pending") return null;
      doc.approvalStatus = "processing";
      return structuredClone(doc);
    },
    getRaw(messageId) {
      return docs.get(messageId);
    },
  };
};

describe("Smarter Approval Cards", () => {
  it("1. Edited arguments are exactly what gets executed (and reason metadata is stripped)", async () => {
    const store = createMemoryMessageStore([
      {
        _id: "msg_1",
        userId: "user_owner",
        approvalStatus: "pending",
        pendingActions: [
          {
            id: "call_email_1",
            name: "send_email",
            args: {
              to: "old@example.com",
              subject: "Old Subject",
              body: "Old Body",
              threadId: "thr_99",
              reason: "Replying to client request",
            },
            originalArgs: {
              to: "old@example.com",
              subject: "Old Subject",
              body: "Old Body",
              threadId: "thr_99",
            },
            reason: "Replying to client request",
            flags: [],
            sources: [],
          },
        ],
      },
    ]);

    const result = await claimAndValidateApproval({
      messageId: "msg_1",
      userId: "user_owner",
      userEmail: "owner@company.com",
      body: {
        actionId: "call_email_1",
        approved: true,
        // Attempt to tamper with tool name & uneditable threadId (must be ignored/rejected)
        name: "delete_drive_file",
        editedFields: {
          to: "updated@company.com",
          subject: "Updated Subject",
          body: "Updated Body",
        },
      },
      messageStore: store,
      flagChecker: async () => [],
    });

    expect(result.ok).toBe(true);
    expect(result.aggregateStatus).toBe("approved");
    expect(result.decisionsForGraph.call_email_1.approved).toBe(true);
    expect(result.decisionsForGraph.call_email_1.finalArgs).toEqual({
      to: "updated@company.com",
      subject: "Updated Subject",
      body: "Updated Body",
      threadId: "thr_99",
    });
    expect(result.decisionsForGraph.call_email_1.finalArgs.reason).toBeUndefined();
    expect(result.resolvedActions[0].name).toBe("send_email");
    expect(result.resolvedActions[0].edited).toBe(true);
    expect(result.resolvedActions[0].editedFields).toEqual(["to", "subject", "body"]);
    expect(stripMetaFields({ to: "a@b.com", reason: "why" })).toEqual({ to: "a@b.com" });
  });

  it("2. Invalid edits (bad email, past/inverted dates, SSRF URL, delete edit, disallowed field) are rejected", async () => {
    // Bad email
    const badEmail = mergeAndValidateApprovalArgs({
      toolName: "send_email",
      originalArgs: { to: "a@b.com", subject: "Hi", body: "Hello" },
      editedFields: { to: "not-an-email" },
    });
    expect(badEmail.ok).toBe(false);
    expect(badEmail.fieldErrors.to).toBeTruthy();

    // Past & inverted calendar dates
    const pastEvent = mergeAndValidateApprovalArgs({
      toolName: "create_calendar_event",
      originalArgs: {
        summary: "Sync",
        startDateTime: "2030-01-10T10:00:00+05:30",
        endDateTime: "2030-01-10T11:00:00+05:30",
      },
      editedFields: {
        startDateTime: "2020-01-10T10:00:00+05:30",
        endDateTime: "2020-01-10T09:00:00+05:30",
      },
    });
    expect(pastEvent.ok).toBe(false);

    // SSRF localhost URL for Instagram
    const ssrfIg = mergeAndValidateApprovalArgs({
      toolName: "publish_instagram_image",
      originalArgs: { imageUrl: "https://cdn.example.com/pic.jpg", caption: "Hi" },
      editedFields: { imageUrl: "https://127.0.0.1/secret.png" },
    });
    expect(ssrfIg.ok).toBe(false);
    expect(ssrfIg.fieldErrors.imageUrl).toMatch(/localhost|private/i);

    // Editing a delete action is blocked
    const editDelete = mergeAndValidateApprovalArgs({
      toolName: "delete_drive_file",
      originalArgs: { fileId: "file_1", name: "Notes.doc" },
      editedFields: { fileId: "file_other" },
    });
    expect(editDelete.ok).toBe(false);

    // Disallowed field on send_email (threadId) is blocked
    const editUnallowed = mergeAndValidateApprovalArgs({
      toolName: "send_email",
      originalArgs: { to: "a@b.com", subject: "Hi", body: "Hello", threadId: "t1" },
      editedFields: { threadId: "t_hijack" },
    });
    expect(editUnallowed.ok).toBe(false);
  });

  it("3. Double approval runs only once (concurrent & sequential retries rejected with 409)", async () => {
    const store = createMemoryMessageStore([
      {
        _id: "msg_double",
        userId: "user_1",
        approvalStatus: "pending",
        pendingActions: [
          {
            id: "call_ig_1",
            name: "publish_instagram_image",
            args: { imageUrl: "https://images.example.com/post.jpg", caption: "Launch!" },
            originalArgs: {
              imageUrl: "https://images.example.com/post.jpg",
              caption: "Launch!",
            },
            flags: [],
          },
        ],
      },
    ]);

    const [first, second] = await Promise.all([
      claimAndValidateApproval({
        messageId: "msg_double",
        userId: "user_1",
        body: { actionId: "call_ig_1", approved: true },
        messageStore: store,
        flagChecker: async () => [],
      }),
      claimAndValidateApproval({
        messageId: "msg_double",
        userId: "user_1",
        body: { actionId: "call_ig_1", approved: true },
        messageStore: store,
        flagChecker: async () => [],
      }),
    ]);

    const successes = [first, second].filter((r) => r.ok);
    const conflicts = [first, second].filter((r) => !r.ok && r.status === 409);
    expect(successes.length).toBe(1);
    expect(conflicts.length).toBe(1);
    expect(store.getRaw("msg_double").approvalStatus).toBe("processing");
  });

  it("4. Another user cannot approve or reject my pending action", async () => {
    const store = createMemoryMessageStore([
      {
        _id: "msg_tenant",
        userId: "alice_id",
        approvalStatus: "pending",
        pendingActions: [
          {
            id: "call_del_1",
            name: "delete_calendar_event",
            args: { eventId: "evt_1", summary: "Alice Private Meeting" },
            originalArgs: { eventId: "evt_1", summary: "Alice Private Meeting" },
            flags: [],
          },
        ],
      },
    ]);

    const attempt = await claimAndValidateApproval({
      messageId: "msg_tenant",
      userId: "bob_intruder_id",
      body: { actionId: "call_del_1", approved: true },
      messageStore: store,
      flagChecker: async () => [],
    });

    expect(attempt.ok).toBe(false);
    expect(attempt.status).toBe(404);
    expect(store.getRaw("msg_tenant").approvalStatus).toBe("pending");
  });

  it("5. Recomputes warning flags after edits and requires re-confirmation for new flags", async () => {
    const store = createMemoryMessageStore([
      {
        _id: "msg_flags",
        userId: "user_org",
        approvalStatus: "pending",
        pendingActions: [
          {
            id: "call_mail_flag",
            name: "send_email",
            args: { to: "colleague@acme.com", subject: "Hi", body: "Hello" },
            originalArgs: { to: "colleague@acme.com", subject: "Hi", body: "Hello" },
            flags: [],
          },
        ],
      },
    ]);

    const newFlagChecker = async ({ args }) =>
      args.to.endsWith("@external.io")
        ? [
            {
              key: `external_domain:${args.to}`,
              code: "external_domain",
              severity: "warning",
              title: "External recipient domain",
              message: `${args.to} is outside acme.com`,
              unverified: false,
            },
          ]
        : [];

    // First attempt introduces external recipient -> 409 NEW_WARNING_FLAGS
    const unconfirmed = await claimAndValidateApproval({
      messageId: "msg_flags",
      userId: "user_org",
      body: {
        actionId: "call_mail_flag",
        approved: true,
        editedFields: { to: "stranger@external.io" },
      },
      messageStore: store,
      flagChecker: newFlagChecker,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.status).toBe(409);
    expect(unconfirmed.code).toBe("NEW_WARNING_FLAGS");
    expect(store.getRaw("msg_flags").approvalStatus).toBe("pending");

    // Re-confirming the new flag allows approval cleanly
    const confirmed = await claimAndValidateApproval({
      messageId: "msg_flags",
      userId: "user_org",
      body: {
        actionId: "call_mail_flag",
        approved: true,
        editedFields: { to: "stranger@external.io" },
        confirmedFlagKeys: ["external_domain:stranger@external.io"],
      },
      messageStore: store,
      flagChecker: newFlagChecker,
    });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.resolvedActions[0].flags.length).toBe(1);
    expect(findNewWarningFlags([], unconfirmed.flags).length).toBe(1);
  });

  it("6. Handles multiple pending actions in one turn and deterministic sources extraction", async () => {
    const store = createMemoryMessageStore([
      {
        _id: "msg_multi",
        userId: "user_1",
        approvalStatus: "pending",
        pendingActions: [
          {
            id: "c_doc",
            name: "create_drive_file",
            args: { name: "Draft", content: "v1" },
            originalArgs: { name: "Draft", content: "v1" },
            flags: [],
          },
          {
            id: "c_del",
            name: "delete_drive_file",
            args: { fileId: "old_f", name: "Old Draft" },
            originalArgs: { fileId: "old_f", name: "Old Draft" },
            flags: [],
          },
        ],
      },
    ]);

    const res = await claimAndValidateApproval({
      messageId: "msg_multi",
      userId: "user_1",
      body: {
        actions: [
          { actionId: "c_doc", approved: true, editedFields: { name: "Final Draft" } },
          { actionId: "c_del", approved: false, reason: "Keep old draft" },
        ],
      },
      messageStore: store,
      flagChecker: async () => [],
    });

    expect(res.ok).toBe(true);
    expect(res.aggregateStatus).toBe("partial");
    expect(res.decisionsForGraph.c_doc.finalArgs.name).toBe("Final Draft");
    expect(res.decisionsForGraph.c_del.approved).toBe(false);

    // Deterministic sources & untrusted content detection
    const turnMsgs = [
      { _getType: () => "human", content: "Summarize my email and reply" },
      {
        _getType: () => "tool",
        name: "read_email",
        content: JSON.stringify({
          success: true,
          email: { subject: "Invoice #42", from: "billing@vendor.com" },
        }),
      },
      {
        _getType: () => "tool",
        name: "read_drive_file",
        content: JSON.stringify({
          success: true,
          file: { name: "Budget.xlsx", webViewLink: "https://drive.google.com/1" },
        }),
      },
    ];
    const sources = extractTurnSources(turnMsgs);
    expect(sources.length).toBe(2);
    expect(sources[0]).toMatchObject({ type: "email", label: "Invoice #42" });
    expect(sources[1]).toMatchObject({ type: "file", label: "Budget.xlsx" });
    expect(detectUntrustedContentInTurn(turnMsgs)).toEqual({
      untrusted: true,
      sourceTypes: ["email", "file"],
    });
  });
});
