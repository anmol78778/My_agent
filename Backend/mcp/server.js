import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import dotenv from "dotenv";
import axios from "axios";
import { z } from "zod";
import { TavilySearch } from "@langchain/tavily";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import { google } from "googleapis";

import connectDb from "../config/db.js";
import Integration from "../models/integration.model.js";
import { decrypt, encrypt } from "../config/encrypt-decrypt.js";
import { createGoogleOAuthClient } from "../config/googleOAuth.js";
import {
  DEFAULT_INSTAGRAM_GRAPH_VERSION,
  DEFAULT_TIMEZONE,
  MCP_JWT_AUDIENCE,
  MCP_JWT_ISSUER,
  SERVICES,
} from "../config/constants.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
  path: path.resolve(__dirname, "../.env"),
  quiet: true,
});

const server = new McpServer({
  name: "automate-ai-mcp-server",
  version: "1.0.0",
});

// Helper: MCP tool response formatters
const ok = (payload) => ({
  content: [
    {
      type: "text",
      text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
    },
  ],
});

const fail = (message) => ({
  isError: true,
  content: [
    {
      type: "text",
      text: JSON.stringify({ success: false, error: message }),
    },
  ],
});

// Helper: Verify short-lived internal JWT passed from Backend -> MCP
const verifyAuthToken = (token) => {
  if (!process.env.MCP_AUTH_SECRET) {
    throw new Error("MCP_AUTH_SECRET is missing on server");
  }
  const payload = jwt.verify(token, process.env.MCP_AUTH_SECRET, {
    algorithms: ["HS256"],
    issuer: MCP_JWT_ISSUER,
    audience: MCP_JWT_AUDIENCE,
  });
  if (!payload?.sub) {
    throw new Error("Invalid MCP authentication token");
  }
  return payload.sub;
};

// Helper: Ensure MongoDB is connected (quietly, never writing to stdout)
const ensureDb = async () => {
  await connectDb({ quiet: true });
};

// Helper: Build authenticated Google OAuth client for a specific user & service
const getGoogleOAuthClientForUser = async (userId, requiredService) => {
  await ensureDb();

  const serviceCandidates =
    requiredService === SERVICES.GOOGLE_CALENDAR
      ? [SERVICES.GOOGLE_CALENDAR, "google_calender"]
      : [requiredService];

  const integration = await Integration.findOne({
    userId,
    provider: "google",
    services: { $in: serviceCandidates },
    status: "connected",
  }).select("+tokens.accessToken +tokens.refreshToken");

  if (!integration) {
    throw new Error(
      `Google (${requiredService}) is not connected. Please connect your Google account in Integrations.`
    );
  }

  if (!integration.tokens?.refreshToken && !integration.tokens?.accessToken) {
    throw new Error(
      "Google tokens are missing. Please reconnect your Google account in Integrations."
    );
  }

  const credentials = {};
  if (integration.tokens.refreshToken) {
    credentials.refresh_token = decrypt(integration.tokens.refreshToken);
  }
  const tokenExpiryMs = integration.tokens.expiresAt
    ? new Date(integration.tokens.expiresAt).getTime()
    : 0;
  const isAccessTokenFresh =
    Boolean(integration.tokens.accessToken) &&
    tokenExpiryMs > Date.now() + 60_000;

  if (isAccessTokenFresh) {
    credentials.access_token = decrypt(integration.tokens.accessToken);
    credentials.expiry_date = tokenExpiryMs;
  } else if (!credentials.refresh_token && integration.tokens.accessToken) {
    credentials.access_token = decrypt(integration.tokens.accessToken);
  }

  const oauthClient = createGoogleOAuthClient();
  oauthClient.setCredentials(credentials);

  // Persist refreshed tokens back to MongoDB automatically
  oauthClient.on("tokens", (newTokens) => {
    const tokenUpdates = { lastUsedAt: new Date() };
    if (newTokens.access_token) {
      try {
        tokenUpdates["tokens.accessToken"] = encrypt(newTokens.access_token);
      } catch {
        // Ignore encryption failure in background listener
      }
    }
    if (newTokens.refresh_token) {
      try {
        tokenUpdates["tokens.refreshToken"] = encrypt(newTokens.refresh_token);
      } catch {
        // Ignore encryption failure in background listener
      }
    }
    if (newTokens.expiry_date) {
      tokenUpdates["tokens.expiresAt"] = new Date(newTokens.expiry_date);
    }
    Integration.updateOne({ _id: integration._id }, { $set: tokenUpdates }).catch(
      () => {}
    );
  });

  // Update lastUsedAt non-blocking
  Integration.updateOne(
    { _id: integration._id },
    { $set: { lastUsedAt: new Date() } }
  ).catch(() => {});

  return { oauthClient, integration };
};

// Helper: Retrieve connected Instagram credentials for a user
const getInstagramConnectionForUser = async (userId) => {
  await ensureDb();

  const integration = await Integration.findOne({
    userId,
    provider: "instagram",
    services: SERVICES.INSTAGRAM,
    status: "connected",
  }).select("+tokens.accessToken");

  if (!integration || !integration.tokens?.accessToken) {
    throw new Error(
      "Instagram is not connected. Please connect your Instagram Business account in Integrations."
    );
  }

  if (
    integration.tokens.expiresAt &&
    new Date(integration.tokens.expiresAt) < new Date()
  ) {
    await Integration.updateOne(
      { _id: integration._id },
      { $set: { status: "expired" } }
    ).catch(() => {});
    throw new Error(
      "Instagram access token has expired. Please reconnect your Instagram account in Integrations."
    );
  }

  const accessToken = decrypt(integration.tokens.accessToken);
  const igUserId = integration.providerAccountId;
  const graphVersion = (
    integration.metadata?.graphVersion ||
    process.env.INSTAGRAM_GRAPH_VERSION ||
    DEFAULT_INSTAGRAM_GRAPH_VERSION
  )
    .trim()
    .toLowerCase();

  Integration.updateOne(
    { _id: integration._id },
    { $set: { lastUsedAt: new Date() } }
  ).catch(() => {});

  return { accessToken, igUserId, graphVersion, integration };
};

// Helper: Extract readable error message from Google or Axios errors
const formatApiError = (error, fallback) => {
  const oauthCode = error?.response?.data?.error;
  if (oauthCode === "unauthorized_client" || oauthCode === "invalid_grant") {
    return "Google authorization is expired or mismatched with the current OAuth client. Please open Integrations and click Reconnect (or Disconnect then Connect) on Google.";
  }

  const axiosMsg =
    error?.response?.data?.error?.error_user_msg ||
    error?.response?.data?.error?.message;
  if (axiosMsg) return axiosMsg;

  const googleMsg =
    error?.errors?.[0]?.message || error?.cause?.message || error?.message;
  if (googleMsg) return googleMsg;

  return fallback;
};

// Helper: RFC 2045 base64 wrapping (76 chars per line)
const wrapBase64 = (value) =>
  Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/(.{76})/g, "$1\r\n");

// Helper: Encode header values safely with UTF-8
const encodeMimeHeader = (text) => {
  const safe = String(text).replace(/[\r\n]+/g, " ").trim();
  const base64 = Buffer.from(safe, "utf8").toString("base64");
  return `=?UTF-8?B?${base64}?=`;
};

// Helper: Extract header value from Gmail payload
const getHeader = (headers = [], name) => {
  const target = name.toLowerCase();
  return headers.find((h) => h.name?.toLowerCase() === target)?.value || "";
};

// Helper: Decode base64url body string
const decodeBase64Url = (data) => {
  if (!data) return "";
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
};

// Helper: Basic HTML -> plain text stripper for email fallback
const stripHtml = (html) =>
  String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// Helper: Recursively extract body text & attachments from Gmail MIME payload
const extractEmailContent = (payload) => {
  let plainText = "";
  let htmlText = "";
  const attachments = [];

  const walk = (part) => {
    if (!part) return;
    const mimeType = part.mimeType || "";

    if (part.filename && part.filename.length > 0) {
      attachments.push({
        filename: part.filename,
        mimeType,
        size: part.body?.size || 0,
      });
    }

    if (mimeType === "text/plain" && part.body?.data && !plainText) {
      plainText = decodeBase64Url(part.body.data);
    } else if (mimeType === "text/html" && part.body?.data && !htmlText) {
      htmlText = decodeBase64Url(part.body.data);
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(payload);

  const text = plainText || stripHtml(htmlText);
  return { text: text.trim(), attachments };
};

// Helper: Check if a URL is a safe public HTTPS URL (for Instagram media)
const validatePublicHttpsUrl = (rawUrl) => {
  let parsed;
  try {
    parsed = new URL(rawUrl);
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
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error(
      "Instagram cannot fetch images from localhost or private network addresses. Provide a public HTTPS image URL."
    );
  }
  return parsed.toString();
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Initialize Tavily only if API key is present
const tavilySearch = process.env.TAVILY_API_KEY
  ? new TavilySearch({
      apiKey: process.env.TAVILY_API_KEY,
      maxResults: 5,
      topic: "general",
    })
  : null;

if (!tavilySearch) {
  console.error(
    "[MCP] Warning: TAVILY_API_KEY is missing. web_search tool will return an error until configured."
  );
}

// ---------------------------------------------------------------------------
// 1. WEB SEARCH TOOL
// ---------------------------------------------------------------------------
server.registerTool(
  "web_search",
  {
    description:
      "Search the web for current information, weather, tutorials, and latest news.",
    inputSchema: z.object({
      query: z.string().trim().min(1).max(500),
    }),
  },
  async ({ query }) => {
    try {
      if (!tavilySearch) {
        return fail("Web search is unavailable because TAVILY_API_KEY is not configured.");
      }
      const result = await tavilySearch.invoke({ query });
      return ok(result);
    } catch (error) {
      console.error("[MCP] web_search error:", error);
      return fail(formatApiError(error, "Web search failed"));
    }
  }
);

// ---------------------------------------------------------------------------
// 2. GMAIL TOOLS: list_emails, read_email, send_email
// ---------------------------------------------------------------------------
server.registerTool(
  "list_emails",
  {
    description:
      "Search or list emails from the authenticated user's connected Gmail account. Supports Gmail search syntax (e.g. 'in:inbox', 'is:unread', 'from:alice@example.com', 'subject:invoice').",
    inputSchema: z.object({
      authToken: z.string().min(1),
      query: z.string().trim().max(500).default("in:inbox"),
      maxResults: z.number().int().min(1).max(25).default(10),
    }),
  },
  async ({ authToken, query, maxResults }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GMAIL
      );
      const gmail = google.gmail({ version: "v1", auth: oauthClient });

      const listResponse = await gmail.users.messages.list({
        userId: "me",
        q: query || "in:inbox",
        maxResults,
      });

      const messageRefs = listResponse.data.messages || [];
      if (messageRefs.length === 0) {
        return ok({
          success: true,
          query,
          count: 0,
          emails: [],
        });
      }

      const details = await Promise.all(
        messageRefs.map(async (ref) => {
          const msg = await gmail.users.messages.get({
            userId: "me",
            id: ref.id,
            format: "metadata",
            metadataHeaders: ["From", "To", "Subject", "Date"],
          });
          const headers = msg.data.payload?.headers || [];
          const labelIds = msg.data.labelIds || [];
          return {
            id: msg.data.id,
            threadId: msg.data.threadId,
            from: getHeader(headers, "From"),
            to: getHeader(headers, "To"),
            subject: getHeader(headers, "Subject") || "(No Subject)",
            date: getHeader(headers, "Date"),
            snippet: msg.data.snippet || "",
            isUnread: labelIds.includes("UNREAD"),
          };
        })
      );

      return ok({
        success: true,
        query,
        count: details.length,
        emails: details,
      });
    } catch (error) {
      console.error("[MCP] list_emails error:", error);
      return fail(formatApiError(error, "Failed to list emails"));
    }
  }
);

server.registerTool(
  "read_email",
  {
    description:
      "Read the full content and metadata of a specific email by its Gmail message ID.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      messageId: z.string().trim().min(1),
    }),
  },
  async ({ authToken, messageId }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GMAIL
      );
      const gmail = google.gmail({ version: "v1", auth: oauthClient });

      const msg = await gmail.users.messages.get({
        userId: "me",
        id: messageId,
        format: "full",
      });

      const headers = msg.data.payload?.headers || [];
      const { text, attachments } = extractEmailContent(msg.data.payload);
      const maxLen = 6000;
      const truncated = text.length > maxLen;

      return ok({
        success: true,
        email: {
          id: msg.data.id,
          threadId: msg.data.threadId,
          from: getHeader(headers, "From"),
          to: getHeader(headers, "To"),
          cc: getHeader(headers, "Cc"),
          subject: getHeader(headers, "Subject") || "(No Subject)",
          date: getHeader(headers, "Date"),
          messageIdHeader: getHeader(headers, "Message-ID"),
          labels: msg.data.labelIds || [],
          body: truncated ? `${text.slice(0, maxLen)}\n\n[truncated]` : text,
          attachments,
        },
      });
    } catch (error) {
      console.error("[MCP] read_email error:", error);
      return fail(formatApiError(error, "Failed to read email"));
    }
  }
);

server.registerTool(
  "send_email",
  {
    description:
      "Send an email through the authenticated user's connected Gmail account. Only execute after explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      to: z.string().email(),
      subject: z.string().trim().min(1).max(200),
      body: z.string().trim().min(1).max(10000),
      cc: z.string().email().optional(),
      bcc: z.string().email().optional(),
      threadId: z.string().trim().min(1).optional(),
      inReplyTo: z.string().trim().min(1).optional(),
    }),
  },
  async ({ authToken, to, subject, body, cc, bcc, threadId, inReplyTo }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GMAIL
      );
      const gmail = google.gmail({ version: "v1", auth: oauthClient });

      const emailLines = [
        `To: ${to.replace(/[\r\n]+/g, "")}`,
        ...(cc ? [`Cc: ${cc.replace(/[\r\n]+/g, "")}`] : []),
        ...(bcc ? [`Bcc: ${bcc.replace(/[\r\n]+/g, "")}`] : []),
        `Subject: ${encodeMimeHeader(subject)}`,
        ...(inReplyTo
          ? [
              `In-Reply-To: ${inReplyTo.replace(/[\r\n]+/g, "")}`,
              `References: ${inReplyTo.replace(/[\r\n]+/g, "")}`,
            ]
          : []),
        "MIME-Version: 1.0",
        'Content-Type: text/plain; charset="UTF-8"',
        "Content-Transfer-Encoding: base64",
        "",
        wrapBase64(body),
      ];

      const rawEmail = emailLines.join("\r\n");
      const encodedMessage = Buffer.from(rawEmail, "utf8").toString("base64url");

      const response = await gmail.users.messages.send({
        userId: "me",
        requestBody: {
          raw: encodedMessage,
          ...(threadId ? { threadId } : {}),
        },
      });

      return ok({
        success: true,
        message: "Email sent successfully",
        messageId: response?.data?.id,
        threadId: response?.data?.threadId,
        recipient: to,
        subject,
      });
    } catch (error) {
      console.error("[MCP] send_email error:", error);
      return fail(formatApiError(error, "Email sending failed"));
    }
  }
);

// ---------------------------------------------------------------------------
// 3. GOOGLE CALENDAR TOOLS: list_calendar_events, create_calendar_event, delete_calendar_event
// ---------------------------------------------------------------------------
server.registerTool(
  "list_calendar_events",
  {
    description:
      "List upcoming or date-range events from the authenticated user's primary Google Calendar.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      timeMin: z.string().datetime({ offset: true }).optional(),
      timeMax: z.string().datetime({ offset: true }).optional(),
      maxResults: z.number().int().min(1).max(50).default(10),
      query: z.string().trim().max(200).optional(),
      timeZone: z.string().trim().min(1).default(DEFAULT_TIMEZONE),
    }),
  },
  async ({ authToken, timeMin, timeMax, maxResults, query, timeZone }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_CALENDAR
      );
      const calendar = google.calendar({ version: "v3", auth: oauthClient });

      const response = await calendar.events.list({
        calendarId: "primary",
        timeMin: timeMin || new Date().toISOString(),
        ...(timeMax ? { timeMax } : {}),
        ...(query ? { q: query } : {}),
        timeZone,
        maxResults,
        singleEvents: true,
        orderBy: "startTime",
      });

      const events = (response.data.items || []).map((event) => ({
        id: event.id,
        summary: event.summary || "(Untitled Event)",
        description: event.description || "",
        location: event.location || "",
        start: event.start?.dateTime || event.start?.date || null,
        end: event.end?.dateTime || event.end?.date || null,
        status: event.status,
        htmlLink: event.htmlLink,
        attendees: (event.attendees || []).map((a) => ({
          email: a.email,
          responseStatus: a.responseStatus,
        })),
      }));

      return ok({
        success: true,
        timeZone,
        count: events.length,
        events,
      });
    } catch (error) {
      console.error("[MCP] list_calendar_events error:", error);
      return fail(formatApiError(error, "Failed to list calendar events"));
    }
  }
);

server.registerTool(
  "create_calendar_event",
  {
    description:
      "Create an event in the authenticated user's primary Google Calendar. Resolve relative dates using the current date. Default timezone: Asia/Kolkata. Only execute after explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      summary: z.string().trim().min(1).max(200),
      description: z.string().trim().max(5000).optional(),
      location: z.string().trim().max(500).optional(),
      startDateTime: z.string().datetime({ offset: true }),
      endDateTime: z.string().datetime({ offset: true }),
      timeZone: z.string().trim().min(1).default(DEFAULT_TIMEZONE),
      attendees: z.array(z.string().email()).max(20).optional(),
    }),
  },
  async ({
    authToken,
    summary,
    description,
    location,
    startDateTime,
    endDateTime,
    timeZone,
    attendees,
  }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_CALENDAR
      );

      const start = new Date(startDateTime);
      const end = new Date(endDateTime);

      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return fail("Invalid start or end date/time format.");
      }

      if (end <= start) {
        return fail("The event end time must be later than its start time.");
      }

      if (start <= new Date()) {
        return fail("The event start time must be in the future.");
      }

      const calendar = google.calendar({ version: "v3", auth: oauthClient });
      const response = await calendar.events.insert({
        calendarId: "primary",
        sendUpdates: attendees?.length ? "all" : "none",
        requestBody: {
          summary,
          ...(description ? { description } : {}),
          ...(location ? { location } : {}),
          start: { dateTime: start.toISOString(), timeZone },
          end: { dateTime: end.toISOString(), timeZone },
          ...(attendees?.length
            ? { attendees: attendees.map((email) => ({ email })) }
            : {}),
        },
      });

      return ok({
        success: true,
        message: "Calendar event created successfully",
        event: {
          id: response.data.id,
          summary: response.data.summary,
          location: response.data.location || "",
          start: response.data.start,
          end: response.data.end,
          attendees: response.data.attendees || [],
          htmlLink: response.data.htmlLink,
        },
      });
    } catch (error) {
      console.error("[MCP] create_calendar_event error:", error);
      return fail(formatApiError(error, "Failed to create calendar event"));
    }
  }
);

server.registerTool(
  "delete_calendar_event",
  {
    description:
      "Delete an event from the authenticated user's primary Google Calendar by event ID. Only execute after explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      eventId: z.string().trim().min(1),
      summary: z.string().trim().max(200).optional(),
    }),
  },
  async ({ authToken, eventId, summary }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_CALENDAR
      );
      const calendar = google.calendar({ version: "v3", auth: oauthClient });

      await calendar.events.delete({
        calendarId: "primary",
        eventId,
      });

      return ok({
        success: true,
        message: "Calendar event deleted successfully",
        eventId,
        ...(summary ? { summary } : {}),
      });
    } catch (error) {
      console.error("[MCP] delete_calendar_event error:", error);
      return fail(formatApiError(error, "Failed to delete calendar event"));
    }
  }
);

// Helper: Escape single quotes and backslashes for Google Drive query syntax
const escapeDriveQuery = (value) =>
  String(value || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");

const GOOGLE_EXPORT_MAP = {
  "application/vnd.google-apps.document": {
    exportMime: "text/plain",
    label: "Google Doc",
  },
  "application/vnd.google-apps.spreadsheet": {
    exportMime: "text/csv",
    label: "Google Sheet",
  },
  "application/vnd.google-apps.presentation": {
    exportMime: "text/plain",
    label: "Google Slides",
  },
};

const READABLE_TEXT_MIME_PREFIXES = ["text/"];
const READABLE_TEXT_MIMES = new Set([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/x-yaml",
  "application/csv",
]);

const isReadableTextMime = (mimeType = "") =>
  READABLE_TEXT_MIMES.has(mimeType) ||
  READABLE_TEXT_MIME_PREFIXES.some((prefix) => mimeType.startsWith(prefix));

// ---------------------------------------------------------------------------
// 4. GOOGLE DRIVE TOOLS: list_drive_files, read_drive_file, create_drive_file, delete_drive_file
// ---------------------------------------------------------------------------
server.registerTool(
  "list_drive_files",
  {
    description:
      "List or search files and folders in the authenticated user's Google Drive. Supports name search, folder filter, and MIME type filter (e.g. 'application/vnd.google-apps.folder', 'application/vnd.google-apps.document', 'application/pdf').",
    inputSchema: z.object({
      authToken: z.string().min(1),
      query: z.string().trim().max(200).optional(),
      mimeType: z.string().trim().max(150).optional(),
      folderId: z.string().trim().max(120).optional(),
      maxResults: z.number().int().min(1).max(25).default(10),
    }),
  },
  async ({ authToken, query, mimeType, folderId, maxResults }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_DRIVE
      );
      const drive = google.drive({ version: "v3", auth: oauthClient });

      const clauses = ["trashed = false"];
      if (query) {
        const escaped = escapeDriveQuery(query);
        clauses.push(`(name contains '${escaped}' or fullText contains '${escaped}')`);
      }
      if (mimeType) {
        clauses.push(`mimeType = '${escapeDriveQuery(mimeType)}'`);
      }
      if (folderId) {
        clauses.push(`'${escapeDriveQuery(folderId)}' in parents`);
      }

      const response = await drive.files.list({
        q: clauses.join(" and "),
        pageSize: maxResults,
        orderBy: "modifiedTime desc",
        fields:
          "files(id, name, mimeType, size, modifiedTime, webViewLink, parents, owners(displayName,emailAddress))",
      });

      const files = (response.data.files || []).map((file) => ({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.size ? Number(file.size) : null,
        modifiedTime: file.modifiedTime,
        webViewLink: file.webViewLink || null,
        parents: file.parents || [],
        owner: file.owners?.[0]?.emailAddress || file.owners?.[0]?.displayName || null,
      }));

      return ok({
        success: true,
        count: files.length,
        files,
      });
    } catch (error) {
      console.error("[MCP] list_drive_files error:", error);
      return fail(formatApiError(error, "Failed to list Google Drive files"));
    }
  }
);

server.registerTool(
  "read_drive_file",
  {
    description:
      "Read text content and metadata of a Google Drive file by its fileId (supports Google Docs, Sheets as CSV, Slides, TXT, Markdown, CSV, JSON). Call list_drive_files first if you don't know the fileId.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      fileId: z.string().trim().min(1),
    }),
  },
  async ({ authToken, fileId }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_DRIVE
      );
      const drive = google.drive({ version: "v3", auth: oauthClient });

      const metaResp = await drive.files.get({
        fileId,
        fields: "id, name, mimeType, size, modifiedTime, webViewLink, description",
      });
      const file = metaResp.data;
      const mimeType = file.mimeType || "";
      const maxLen = 8000;

      // Export Google Workspace native files as readable text/csv
      if (GOOGLE_EXPORT_MAP[mimeType]) {
        const exportResp = await drive.files.export(
          { fileId, mimeType: GOOGLE_EXPORT_MAP[mimeType].exportMime },
          { responseType: "text" }
        );
        const text = String(exportResp.data || "").trim();
        const truncated = text.length > maxLen;
        return ok({
          success: true,
          file: {
            id: file.id,
            name: file.name,
            type: GOOGLE_EXPORT_MAP[mimeType].label,
            mimeType,
            modifiedTime: file.modifiedTime,
            webViewLink: file.webViewLink || null,
            content: truncated ? `${text.slice(0, maxLen)}\n\n[truncated]` : text,
          },
        });
      }

      // Download plain-text / JSON / CSV / Markdown files directly
      if (isReadableTextMime(mimeType)) {
        const mediaResp = await drive.files.get(
          { fileId, alt: "media" },
          { responseType: "text" }
        );
        const raw =
          typeof mediaResp.data === "string"
            ? mediaResp.data
            : JSON.stringify(mediaResp.data, null, 2);
        const text = raw.trim();
        const truncated = text.length > maxLen;
        return ok({
          success: true,
          file: {
            id: file.id,
            name: file.name,
            mimeType,
            size: file.size ? Number(file.size) : null,
            modifiedTime: file.modifiedTime,
            webViewLink: file.webViewLink || null,
            content: truncated ? `${text.slice(0, maxLen)}\n\n[truncated]` : text,
          },
        });
      }

      // Binary files (PDF, images, videos, folders): return metadata & link
      return ok({
        success: true,
        file: {
          id: file.id,
          name: file.name,
          mimeType,
          size: file.size ? Number(file.size) : null,
          modifiedTime: file.modifiedTime,
          webViewLink: file.webViewLink || null,
          description: file.description || "",
          content: null,
          note: "This file format is binary or a folder. Use webViewLink to open it directly in Google Drive.",
        },
      });
    } catch (error) {
      console.error("[MCP] read_drive_file error:", error);
      return fail(formatApiError(error, "Failed to read Google Drive file"));
    }
  }
);

server.registerTool(
  "create_drive_file",
  {
    description:
      "Create a new text file, Google Doc, Markdown/CSV/JSON file, or folder in the authenticated user's Google Drive. Only execute after explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      name: z.string().trim().min(1).max(200),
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
      content: z.string().max(50000).optional(),
      folderId: z.string().trim().min(1).optional(),
    }),
  },
  async ({ authToken, name, mimeType, content, folderId }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_DRIVE
      );
      const drive = google.drive({ version: "v3", auth: oauthClient });

      const requestBody = {
        name,
        mimeType,
        ...(folderId ? { parents: [folderId] } : {}),
      };

      const isFolder = mimeType === "application/vnd.google-apps.folder";
      const isGoogleDoc = mimeType === "application/vnd.google-apps.document";

      let response;
      if (isFolder || !content) {
        response = await drive.files.create({
          requestBody,
          fields: "id, name, mimeType, webViewLink, createdTime",
        });
      } else {
        response = await drive.files.create({
          requestBody,
          media: {
            mimeType: isGoogleDoc ? "text/plain" : mimeType,
            body: content,
          },
          fields: "id, name, mimeType, webViewLink, createdTime",
        });
      }

      return ok({
        success: true,
        message: isFolder
          ? "Google Drive folder created successfully"
          : "Google Drive file created successfully",
        file: response.data,
      });
    } catch (error) {
      console.error("[MCP] create_drive_file error:", error);
      return fail(formatApiError(error, "Failed to create Google Drive file"));
    }
  }
);

server.registerTool(
  "delete_drive_file",
  {
    description:
      "Move a Google Drive file or folder to Trash (recoverable) by fileId. Only works on files created/opened by AutomateAI under drive.file scope. Only execute after explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      fileId: z.string().trim().min(1),
      name: z.string().trim().max(200).optional(),
    }),
  },
  async ({ authToken, fileId, name }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { oauthClient } = await getGoogleOAuthClientForUser(
        userId,
        SERVICES.GOOGLE_DRIVE
      );
      const drive = google.drive({ version: "v3", auth: oauthClient });

      const response = await drive.files.update({
        fileId,
        requestBody: { trashed: true },
        fields: "id, name, trashed",
      });

      return ok({
        success: true,
        message: "Google Drive file moved to Trash successfully",
        file: {
          id: response.data.id,
          name: response.data.name || name || fileId,
          trashed: response.data.trashed,
        },
      });
    } catch (error) {
      console.error("[MCP] delete_drive_file error:", error);
      const rawMsg = formatApiError(error, "Failed to trash Google Drive file");
      if (/insufficient|permission|not writable/i.test(rawMsg)) {
        return fail(
          "Cannot trash this file because it wasn't created by AutomateAI (current OAuth uses the safe 'drive.file' scope). Move it to Trash manually in Google Drive, or switch to full 'drive' scope if needed."
        );
      }
      return fail(rawMsg);
    }
  }
);

// ---------------------------------------------------------------------------
// 5. INSTAGRAM TOOLS: get_instagram_profile, list_instagram_media, publish_instagram_image
// ---------------------------------------------------------------------------
server.registerTool(
  "get_instagram_profile",
  {
    description:
      "Retrieve profile details and account statistics for the authenticated user's connected Instagram Business/Creator account.",
    inputSchema: z.object({
      authToken: z.string().min(1),
    }),
  },
  async ({ authToken }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { accessToken, igUserId, graphVersion } =
        await getInstagramConnectionForUser(userId);

      const response = await axios.get(
        `https://graph.facebook.com/${graphVersion}/${igUserId}`,
        {
          params: {
            fields:
              "id,username,name,biography,followers_count,follows_count,media_count,profile_picture_url,website",
            access_token: accessToken,
          },
          timeout: 15000,
        }
      );

      return ok({
        success: true,
        profile: response.data,
      });
    } catch (error) {
      console.error("[MCP] get_instagram_profile error:", error?.response?.data || error);
      return fail(formatApiError(error, "Failed to fetch Instagram profile"));
    }
  }
);

server.registerTool(
  "list_instagram_media",
  {
    description:
      "List recent posts (media) from the authenticated user's connected Instagram Business/Creator account.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      limit: z.number().int().min(1).max(25).default(10),
    }),
  },
  async ({ authToken, limit }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const { accessToken, igUserId, graphVersion } =
        await getInstagramConnectionForUser(userId);

      const response = await axios.get(
        `https://graph.facebook.com/${graphVersion}/${igUserId}/media`,
        {
          params: {
            fields:
              "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count",
            limit,
            access_token: accessToken,
          },
          timeout: 15000,
        }
      );

      const media = response?.data?.data || [];
      return ok({
        success: true,
        count: media.length,
        media,
      });
    } catch (error) {
      console.error("[MCP] list_instagram_media error:", error?.response?.data || error);
      return fail(formatApiError(error, "Failed to list Instagram media"));
    }
  }
);

server.registerTool(
  "publish_instagram_image",
  {
    description:
      "Publish an image post with an optional caption to the authenticated user's connected Instagram Business/Creator account. Requires a publicly reachable HTTPS image URL and explicit user approval.",
    inputSchema: z.object({
      authToken: z.string().min(1),
      imageUrl: z.string().url(),
      caption: z.string().trim().max(2200).optional(),
    }),
  },
  async ({ authToken, imageUrl, caption }) => {
    try {
      const userId = verifyAuthToken(authToken);
      const safeImageUrl = validatePublicHttpsUrl(imageUrl);
      const { accessToken, igUserId, graphVersion } =
        await getInstagramConnectionForUser(userId);

      // Step 1: Create media container
      const containerResp = await axios.post(
        `https://graph.facebook.com/${graphVersion}/${igUserId}/media`,
        null,
        {
          params: {
            image_url: safeImageUrl,
            ...(caption ? { caption } : {}),
            access_token: accessToken,
          },
          timeout: 20000,
        }
      );

      const creationId = containerResp?.data?.id;
      if (!creationId) {
        return fail("Instagram did not return a media container ID.");
      }

      // Step 2: Poll container status until FINISHED (max ~30s)
      let statusCode = "IN_PROGRESS";
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const statusResp = await axios.get(
          `https://graph.facebook.com/${graphVersion}/${creationId}`,
          {
            params: {
              fields: "status_code,status",
              access_token: accessToken,
            },
            timeout: 15000,
          }
        );
        statusCode = statusResp?.data?.status_code || "FINISHED";
        if (statusCode === "FINISHED" || statusCode === "PUBLISHED") {
          break;
        }
        if (statusCode === "ERROR" || statusCode === "EXPIRED") {
          return fail(
            `Instagram media processing failed (${statusCode}): ${statusResp?.data?.status || "unknown error"}`
          );
        }
        await sleep(3000);
      }

      if (statusCode === "IN_PROGRESS") {
        return fail(
          "Instagram media container is still processing. Please try publishing again in a moment."
        );
      }

      // Step 3: Publish the container
      const publishResp = await axios.post(
        `https://graph.facebook.com/${graphVersion}/${igUserId}/media_publish`,
        null,
        {
          params: {
            creation_id: creationId,
            access_token: accessToken,
          },
          timeout: 20000,
        }
      );

      const mediaId = publishResp?.data?.id;
      if (!mediaId) {
        return fail("Instagram failed to publish the media container.");
      }

      // Step 4: Best-effort permalink lookup
      let permalink = null;
      try {
        const mediaResp = await axios.get(
          `https://graph.facebook.com/${graphVersion}/${mediaId}`,
          {
            params: {
              fields: "id,permalink,timestamp",
              access_token: accessToken,
            },
            timeout: 15000,
          }
        );
        permalink = mediaResp?.data?.permalink || null;
      } catch {
        // Non-fatal
      }

      return ok({
        success: true,
        message: "Instagram image published successfully",
        mediaId,
        permalink,
        caption: caption || "",
      });
    } catch (error) {
      console.error(
        "[MCP] publish_instagram_image error:",
        error?.response?.data || error
      );
      return fail(formatApiError(error, "Failed to publish Instagram image"));
    }
  }
);

const main = async () => {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[MCP] automate-ai-mcp-server started successfully");
};

main().catch((error) => {
  console.error("[MCP] Fatal startup error:", error);
  process.exit(1);
});
