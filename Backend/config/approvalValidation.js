import { z } from "zod";
import { DEFAULT_TIMEZONE } from "./constants.js";

// Shared SSRF guard reused by both MCP server and approval validation
export const validatePublicHttpsUrl = (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("Invalid image URL provided.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error(
      "Instagram requires a publicly accessible HTTPS image URL."
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    throw new Error(
      "Instagram cannot fetch images from localhost or private network addresses. Provide a public HTTPS image URL."
    );
  }
  return parsed.toString();
};

const optionalEmailSchema = z
  .union([z.string().trim().email("Must be a valid email address"), z.literal("")])
  .optional()
  .transform((val) => (val === "" ? undefined : val));

const attendeesSchema = z
  .array(z.string().trim().email("Every attendee must be a valid email address"))
  .max(20, "Maximum 20 attendees allowed")
  .optional()
  .transform((arr) => (Array.isArray(arr) && arr.length > 0 ? arr : undefined));

// Exact MCP argument allowlists for Feature 1 (Edit before approving)
export const EDITABLE_FIELDS_BY_TOOL = Object.freeze({
  send_email: ["to", "cc", "bcc", "subject", "body"],
  create_calendar_event: [
    "summary",
    "startDateTime",
    "endDateTime",
    "location",
    "attendees",
  ],
  create_drive_file: ["name", "content"],
  publish_instagram_image: ["imageUrl", "caption"],
  // Delete actions remain approve/reject only
  delete_calendar_event: [],
  delete_drive_file: [],
});

export const isEditableTool = (toolName) =>
  Array.isArray(EDITABLE_FIELDS_BY_TOOL[toolName]) &&
  EDITABLE_FIELDS_BY_TOOL[toolName].length > 0;

// Full validated schemas matching Backend/mcp/server.js real argument names
const APPROVAL_ARGS_SCHEMAS = {
  send_email: z.object({
    to: z.string().trim().email("Valid recipient email (to) is required"),
    subject: z
      .string()
      .trim()
      .min(1, "Subject cannot be empty")
      .max(200, "Subject must be 200 characters or fewer"),
    body: z
      .string()
      .trim()
      .min(1, "Email body cannot be empty")
      .max(10000, "Email body must be 10,000 characters or fewer"),
    cc: optionalEmailSchema,
    bcc: optionalEmailSchema,
    threadId: z.string().trim().min(1).optional(),
    inReplyTo: z.string().trim().min(1).optional(),
  }),

  create_calendar_event: z
    .object({
      summary: z
        .string()
        .trim()
        .min(1, "Event title cannot be empty")
        .max(200, "Event title must be 200 characters or fewer"),
      description: z.string().trim().max(5000).optional(),
      location: z
        .union([z.string().trim().max(500), z.literal("")])
        .optional()
        .transform((val) => (val === "" ? undefined : val)),
      startDateTime: z
        .string()
        .trim()
        .datetime({
          offset: true,
          message: "Start time must be ISO 8601 with timezone offset (e.g. +05:30)",
        }),
      endDateTime: z
        .string()
        .trim()
        .datetime({
          offset: true,
          message: "End time must be ISO 8601 with timezone offset (e.g. +05:30)",
        }),
      timeZone: z.string().trim().min(1).default(DEFAULT_TIMEZONE),
      attendees: attendeesSchema,
    })
    .superRefine((val, ctx) => {
      const start = new Date(val.startDateTime);
      const end = new Date(val.endDateTime);
      if (Number.isNaN(start.getTime())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["startDateTime"],
          message: "Invalid start date/time.",
        });
        return;
      }
      if (Number.isNaN(end.getTime())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endDateTime"],
          message: "Invalid end date/time.",
        });
        return;
      }
      if (end <= start) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endDateTime"],
          message: "The event end time must be later than its start time.",
        });
      }
      if (start <= new Date()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["startDateTime"],
          message: "The event start time must be in the future.",
        });
      }
    }),

  delete_calendar_event: z.object({
    eventId: z.string().trim().min(1, "eventId is required"),
    summary: z.string().trim().max(200).optional(),
  }),

  create_drive_file: z.object({
    name: z
      .string()
      .trim()
      .min(1, "File name cannot be empty")
      .max(200, "File name must be 200 characters or fewer"),
    mimeType: z
      .enum([
        "application/vnd.google-apps.document",
        "application/vnd.google-apps.folder",
        "text/plain",
        "text/markdown",
        "text/csv",
        "application/json",
      ])
      .default("application/vnd.google-apps.document"),
    content: z
      .string()
      .max(50000, "File content must be 50,000 characters or fewer")
      .optional(),
    folderId: z.string().trim().min(1).optional(),
  }),

  delete_drive_file: z.object({
    fileId: z.string().trim().min(1, "fileId is required"),
    name: z.string().trim().max(200).optional(),
  }),

  publish_instagram_image: z
    .object({
      imageUrl: z.string().trim().url("Must be a valid image URL"),
      caption: z
        .union([z.string().trim().max(2200, "Caption max 2,200 characters"), z.literal("")])
        .optional()
        .transform((val) => (val === "" ? undefined : val)),
    })
    .superRefine((val, ctx) => {
      try {
        validatePublicHttpsUrl(val.imageUrl);
      } catch (err) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["imageUrl"],
          message: err.message,
        });
      }
    }),
};

/**
 * Strip non-MCP metadata fields (such as agent explanation 'reason') before executing tool.
 */
export const stripMetaFields = (args = {}) => {
  if (!args || typeof args !== "object") return {};
  const { reason: _reason, ...toolArgs } = args;
  return toolArgs;
};

const normalizeForCompare = (val) => {
  if (val === undefined || val === null || val === "") return "";
  if (Array.isArray(val)) return [...val].map((x) => String(x).trim()).sort().join(",");
  return String(val).trim();
};

/**
 * Merge only allowlisted editedFields from the client onto server-trusted originalArgs,
 * validate against the tool's real Zod schema (plus date rules & SSRF guard),
 * and report which fields actually changed.
 */
export const mergeAndValidateApprovalArgs = ({
  toolName,
  originalArgs = {},
  editedFields = null,
}) => {
  const schema = APPROVAL_ARGS_SCHEMAS[toolName];
  if (!schema) {
    return {
      ok: false,
      error: `Unsupported approval tool: ${toolName}`,
      fieldErrors: {},
    };
  }

  const baseArgs = stripMetaFields(originalArgs);
  const allowedFields = EDITABLE_FIELDS_BY_TOOL[toolName] || [];
  const allowedSet = new Set(allowedFields);
  const merged = { ...baseArgs };
  const fieldErrors = {};

  if (editedFields && typeof editedFields === "object") {
    for (const [key, value] of Object.entries(editedFields)) {
      if (!allowedSet.has(key)) {
        return {
          ok: false,
          error:
            allowedFields.length === 0
              ? `'${toolName}' does not allow editing before approval.`
              : `Field '${key}' cannot be edited for '${toolName}'.`,
          fieldErrors: { [key]: `Field '${key}' is not editable.` },
        };
      }
      if (value === undefined) continue;
      if (key === "attendees") {
        if (typeof value === "string") {
          merged[key] = value
            .split(",")
            .map((e) => e.trim())
            .filter(Boolean);
        } else if (Array.isArray(value)) {
          merged[key] = value.map((e) => String(e).trim()).filter(Boolean);
        } else {
          merged[key] = value;
        }
      } else {
        merged[key] = value;
      }
    }
  }

  const parsed = schema.safeParse(merged);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const pathKey = issue.path.join(".") || "_root";
      if (!fieldErrors[pathKey]) {
        fieldErrors[pathKey] = issue.message;
      }
    }
    const firstMsg = parsed.error.issues[0]?.message || "Invalid action arguments.";
    return {
      ok: false,
      error: firstMsg,
      fieldErrors,
    };
  }

  const finalArgs = parsed.data;
  // Detect exact editable fields changed vs originalArgs
  const editedFieldNames = [];
  for (const field of allowedFields) {
    if (normalizeForCompare(baseArgs[field]) !== normalizeForCompare(finalArgs[field])) {
      editedFieldNames.push(field);
    }
  }

  return {
    ok: true,
    finalArgs,
    originalArgs: baseArgs,
    edited: editedFieldNames.length > 0,
    editedFields: editedFieldNames,
  };
};
