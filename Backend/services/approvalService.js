import { APPROVAL_TOOL_NAMES } from "../config/constants.js";
import { mergeAndValidateApprovalArgs } from "../config/approvalValidation.js";
import {
  computeWarningFlags,
  findNewWarningFlags,
} from "./approvalInspector.js";

/**
 * Normalize incoming approval payload so both:
 *   - single/batch multi-action format: { actions: [{ actionId, approved, editedFields, confirmedFlagKeys, reason }] }
 *   - legacy single format: { actionId?, approved, editedFields?, confirmedFlagKeys?, reason? }
 * work cleanly without ever trusting tool names or original args from the client.
 */
const buildNormalizedDecisions = ({ pendingActions, body = {} }) => {
  if (Array.isArray(body.actions) && body.actions.length > 0) {
    const byId = new Map();
    for (const item of body.actions) {
      if (item?.actionId && typeof item.approved === "boolean") {
        byId.set(String(item.actionId), {
          approved: item.approved,
          editedFields: item.editedFields || null,
          confirmedFlagKeys: Array.isArray(item.confirmedFlagKeys)
            ? item.confirmedFlagKeys.map(String)
            : [],
          reason: typeof item.reason === "string" ? item.reason.trim() : "",
        });
      }
    }
    return byId;
  }

  // Single-action or legacy approve-all fallback
  if (typeof body.approved !== "boolean") {
    return null;
  }

  const byId = new Map();
  const targetId = body.actionId ? String(body.actionId) : null;

  for (const action of pendingActions) {
    const actionId = String(action.id || "");
    if (targetId && actionId !== targetId) {
      continue;
    }
    byId.set(actionId, {
      approved: body.approved,
      editedFields: body.editedFields || null,
      confirmedFlagKeys: Array.isArray(body.confirmedFlagKeys)
        ? body.confirmedFlagKeys.map(String)
        : [],
      reason: typeof body.reason === "string" ? body.reason.trim() : "",
    });
  }

  return byId;
};

/**
 * Validate, lock (atomic single-resolution), and recompute warning flags for an
 * approval request strictly using server-stored pending actions owned by userId.
 *
 * Accepts injectable store/flagChecker so Vitest can test every security & edge case
 * directly against production logic.
 */
export const claimAndValidateApproval = async ({
  messageId,
  userId,
  userEmail = "",
  body = {},
  messageStore,
  flagChecker = computeWarningFlags,
}) => {
  // 1. Load message strictly scoped to authenticated userId
  const existing = await messageStore.findByIdAndUser(messageId, userId);
  if (!existing) {
    return {
      ok: false,
      status: 404,
      code: "ACTION_NOT_FOUND",
      message: "Pending approval action not found or does not belong to you.",
    };
  }

  // 2. Prevent double approval / replay
  if (existing.approvalStatus !== "pending") {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_RESOLVED",
      message: `This approval request is already ${existing.approvalStatus || "resolved"}.`,
    };
  }

  const pendingActions = Array.isArray(existing.pendingActions)
    ? existing.pendingActions
    : [];

  if (pendingActions.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "NO_PENDING_ACTIONS",
      message: "No pending actions found on this message.",
    };
  }

  const decisionsMap = buildNormalizedDecisions({ pendingActions, body });
  if (!decisionsMap || decisionsMap.size === 0) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_DECISION",
      message: "Provide a valid approval decision for the pending action(s).",
    };
  }

  // Ensure every pending action on a multi-action turn has a decision
  if (decisionsMap.size !== pendingActions.length) {
    return {
      ok: false,
      status: 400,
      code: "INCOMPLETE_DECISIONS",
      message: "Please approve or reject every pending action in this turn.",
    };
  }

  // 3. Validate each action strictly against server-trusted name & originalArgs
  const resolvedActions = [];
  const decisionsForGraph = {};
  const fieldErrorsByAction = {};
  const newFlagsByAction = {};

  for (const action of pendingActions) {
    const actionId = String(action.id || "");
    const toolName = action.name;

    if (!APPROVAL_TOOL_NAMES.has(toolName)) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_TOOL",
        message: `Tool '${toolName}' is not a valid approval tool.`,
      };
    }

    const decision = decisionsMap.get(actionId);
    const serverOriginalArgs = action.originalArgs || action.args || {};

    if (!decision.approved) {
      decisionsForGraph[actionId] = {
        approved: false,
        reason: decision.reason || "",
      };
      resolvedActions.push({
        id: actionId,
        name: toolName,
        status: "rejected",
        originalArgs: serverOriginalArgs,
        finalArgs: serverOriginalArgs,
        reason: action.reason || null,
        sources: action.sources || [],
        flags: action.flags || [],
        displayMeta: action.displayMeta,
        edited: false,
        editedFields: [],
        rejectReason: decision.reason || "",
      });
      continue;
    }

    // Validate edited fields merged onto server-trusted originalArgs
    const validation = mergeAndValidateApprovalArgs({
      toolName,
      originalArgs: serverOriginalArgs,
      editedFields: decision.editedFields,
    });

    if (!validation.ok) {
      fieldErrorsByAction[actionId] = validation.fieldErrors || {};
      return {
        ok: false,
        status: 400,
        code: "VALIDATION_ERROR",
        message: validation.error,
        actionId,
        fieldErrors: fieldErrorsByAction,
      };
    }

    // 4. Recompute warning flags on server after edits (Feature 3)
    let updatedFlags = Array.isArray(action.flags) ? action.flags : [];
    if (validation.edited) {
      const prevFlags = Array.isArray(action.flags) ? action.flags : [];
      // Preserve turn-level untrusted_content flag from original inspection
      const preservedUntrusted = prevFlags.filter((f) => f.code === "untrusted_content");
      const freshFlags = await flagChecker({
        userId,
        userEmail,
        toolName,
        args: validation.finalArgs,
        messages: [],
      });
      const mergedFlagMap = new Map();
      for (const f of [...preservedUntrusted, ...freshFlags]) {
        if (f?.key) mergedFlagMap.set(f.key, f);
      }
      updatedFlags = [...mergedFlagMap.values()];

      const newlyAdded = findNewWarningFlags(prevFlags, updatedFlags);
      const confirmedSet = new Set(decision.confirmedFlagKeys || []);
      const unconfirmedNew = newlyAdded.filter((f) => !confirmedSet.has(f.key));

      if (unconfirmedNew.length > 0) {
        newFlagsByAction[actionId] = updatedFlags;
        return {
          ok: false,
          status: 409,
          code: "NEW_WARNING_FLAGS",
          message:
            "Your edits triggered new warning flag(s). Please review and confirm again before executing.",
          actionId,
          flags: updatedFlags,
          newFlags: unconfirmedNew,
          editedArgs: validation.finalArgs,
          flagsByAction: newFlagsByAction,
        };
      }
    }

    decisionsForGraph[actionId] = {
      approved: true,
      finalArgs: validation.finalArgs,
      edited: validation.edited,
      editedFields: validation.editedFields,
    };

    resolvedActions.push({
      id: actionId,
      name: toolName,
      status: "approved",
      originalArgs: validation.originalArgs,
      finalArgs: validation.finalArgs,
      reason: action.reason || null,
      sources: action.sources || [],
      flags: updatedFlags,
      displayMeta: action.displayMeta,
      edited: validation.edited,
      editedFields: validation.editedFields,
    });
  }

  // 5. Atomic claim lock: ONLY one concurrent request can transition pending -> processing
  const claimed = await messageStore.atomicClaimPending(messageId, userId);
  if (!claimed) {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_RESOLVED",
      message: "This approval request is already being processed or has been resolved.",
    };
  }

  const approvedCount = resolvedActions.filter((a) => a.status === "approved").length;
  const rejectedCount = resolvedActions.filter((a) => a.status === "rejected").length;
  const aggregateStatus =
    approvedCount > 0 && rejectedCount > 0
      ? "partial"
      : approvedCount > 0
        ? "approved"
        : "rejected";

  return {
    ok: true,
    aggregateStatus,
    approvedCount,
    rejectedCount,
    resolvedActions,
    decisionsForGraph,
  };
};
