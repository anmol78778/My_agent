import { google } from "googleapis";
import Integration from "../models/integration.model.js";
import { decrypt, encrypt } from "../config/encrypt-decrypt.js";
import { createGoogleOAuthClient } from "../config/googleOAuth.js";
import { SERVICES } from "../config/constants.js";

const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "zoho.com",
  "gmx.com",
  "mail.com",
]);

const UNTRUSTED_READ_TOOLS = new Map([
  ["list_emails", "email"],
  ["read_email", "email"],
  ["list_drive_files", "file"],
  ["read_drive_file", "file"],
  ["search_drive_knowledge", "file"],
  ["web_search", "web"],
]);

// Short-lived memo cache so LangGraph re-running actionApprovalNode on resume
// never repeats read-only external verification calls unnecessarily
const inspectionCache = new Map();
const INSPECTION_CACHE_TTL_MS = 10 * 60_000;
const MAX_INSPECTION_CACHE = 200;

const parseJsonSafe = (raw) => {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
};

const unwrapToolContent = (content) => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => (typeof item === "string" ? item : item?.text || ""))
      .filter(Boolean)
      .join("\n");
  }
  return JSON.stringify(content || "");
};

const getEmailDomain = (email) => {
  const parts = String(email || "").trim().toLowerCase().split("@");
  return parts.length === 2 && parts[1] ? parts[1] : "";
};

const extractEmailAddress = (raw) => {
  const str = String(raw || "").trim();
  const bracketMatch = str.match(/<([^>]+)>/);
  return (bracketMatch ? bracketMatch[1] : str).trim().toLowerCase();
};

/**
 * Slice LangGraph messages to ONLY the current turn (after the latest HumanMessage).
 */
export const getCurrentTurnMessages = (messages = []) => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const type = messages[i]?._getType?.() || messages[i]?.role;
    if (type === "human" || type === "user") {
      return messages.slice(i + 1);
    }
  }
  return messages;
};

const getTurnToolMessages = (messages = []) =>
  getCurrentTurnMessages(messages).filter((msg) => {
    const type = msg?._getType?.() || msg?.role;
    return type === "tool";
  });

/**
 * Feature 2: Deterministically build "Data used" strictly from read tools that
 * actually ran in this turn. Never trusts the LLM to author this list.
 */
export const extractTurnSources = (messages = []) => {
  const toolMessages = getTurnToolMessages(messages);
  const sources = [];
  const seen = new Set();

  const pushSource = (item) => {
    const key = `${item.type}:${item.label}:${item.detail || ""}:${item.url || ""}`;
    if (!item.label || seen.has(key)) return;
    seen.add(key);
    sources.push({
      type: item.type,
      toolName: item.toolName || "",
      label: String(item.label).slice(0, 140),
      detail: item.detail ? String(item.detail).slice(0, 140) : "",
      url: item.url ? String(item.url).slice(0, 500) : null,
    });
  };

  for (const msg of toolMessages) {
    const toolName = msg?.name || "";
    const text = unwrapToolContent(msg?.content);
    const parsed = parseJsonSafe(text);
    if (!parsed || parsed.success === false) continue;

    if (toolName === "read_email" && parsed.email) {
      pushSource({
        type: "email",
        toolName,
        label: parsed.email.subject || "(No Subject)",
        detail: parsed.email.from || "",
      });
    } else if (toolName === "list_emails" && Array.isArray(parsed.emails)) {
      for (const email of parsed.emails.slice(0, 4)) {
        pushSource({
          type: "email",
          toolName,
          label: email.subject || "(No Subject)",
          detail: email.from || "",
        });
      }
    } else if (toolName === "read_drive_file" && parsed.file) {
      pushSource({
        type: "file",
        toolName,
        label: parsed.file.name || parsed.file.id || "Drive file",
        detail: parsed.file.type || parsed.file.mimeType || "",
        url: parsed.file.webViewLink || null,
      });
    } else if (toolName === "search_drive_knowledge" && Array.isArray(parsed.sources)) {
      for (const src of parsed.sources.slice(0, 5)) {
        const pageSuffix =
          typeof src.pageNumber === "number" && src.pageNumber > 0
            ? `Page ${src.pageNumber}`
            : "";
        pushSource({
          type: "file",
          toolName,
          label: src.documentName || "Drive document",
          detail: pageSuffix,
          url: src.sourceUrl || null,
        });
      }
    } else if (toolName === "list_drive_files" && Array.isArray(parsed.files)) {
      for (const file of parsed.files.slice(0, 4)) {
        pushSource({
          type: "file",
          toolName,
          label: file.name || file.id || "Drive file",
          detail: file.owner || "",
          url: file.webViewLink || null,
        });
      }
    } else if (toolName === "list_calendar_events" && Array.isArray(parsed.events)) {
      for (const evt of parsed.events.slice(0, 4)) {
        pushSource({
          type: "event",
          toolName,
          label: evt.summary || "(Untitled Event)",
          detail: evt.start || "",
          url: evt.htmlLink || null,
        });
      }
    } else if (toolName === "web_search") {
      const results = Array.isArray(parsed.results)
        ? parsed.results
        : Array.isArray(parsed)
          ? parsed
          : [];
      for (const r of results.slice(0, 4)) {
        if (r?.url || r?.title) {
          pushSource({
            type: "web",
            toolName,
            label: r.title || r.url,
            detail: r.url || "",
            url: r.url || null,
          });
        }
      }
    } else if (toolName === "list_instagram_media" && Array.isArray(parsed.media)) {
      for (const m of parsed.media.slice(0, 3)) {
        pushSource({
          type: "instagram",
          toolName,
          label: m.caption ? m.caption.slice(0, 80) : `Instagram post ${m.id || ""}`,
          detail: m.timestamp || "",
          url: m.permalink || null,
        });
      }
    }
  }

  return sources.slice(0, 12);
};

/**
 * Determine whether any untrusted external content (email, file, web) was read in this turn.
 */
export const detectUntrustedContentInTurn = (messages = []) => {
  const toolMessages = getTurnToolMessages(messages);
  const foundTypes = new Set();

  for (const msg of toolMessages) {
    const toolName = msg?.name || "";
    const mappedType = UNTRUSTED_READ_TOOLS.get(toolName);
    if (mappedType) {
      foundTypes.add(mappedType);
    }
  }

  return {
    untrusted: foundTypes.size > 0,
    sourceTypes: [...foundTypes],
  };
};

/**
 * Default Google OAuth client loader reusing existing Integration encryption.
 */
export const defaultGoogleClientProvider = async (userId, requiredService) => {
  const serviceCandidates =
    requiredService === SERVICES.GOOGLE_CALENDAR
      ? [SERVICES.GOOGLE_CALENDAR, "google_calender"]
      : [requiredService];

  const integration = await Integration.findOne({
    userId,
    provider: "google",
    services: { $in: serviceCandidates },
    status: "connected",
  })
    .select("+tokens.accessToken +tokens.refreshToken account.email")
    .lean();

  if (!integration || (!integration.tokens?.refreshToken && !integration.tokens?.accessToken)) {
    throw new Error(`Google (${requiredService}) is not connected.`);
  }

  const credentials = {};
  if (integration.tokens.refreshToken) {
    credentials.refresh_token = decrypt(integration.tokens.refreshToken);
  }
  const expiryMs = integration.tokens.expiresAt
    ? new Date(integration.tokens.expiresAt).getTime()
    : 0;
  if (integration.tokens.accessToken && expiryMs > Date.now() + 60_000) {
    credentials.access_token = decrypt(integration.tokens.accessToken);
    credentials.expiry_date = expiryMs;
  } else if (!credentials.refresh_token && integration.tokens.accessToken) {
    credentials.access_token = decrypt(integration.tokens.accessToken);
  }

  const oauthClient = createGoogleOAuthClient();
  oauthClient.setCredentials(credentials);

  oauthClient.on("tokens", (newTokens) => {
    const updates = { lastUsedAt: new Date() };
    if (newTokens.access_token) {
      try {
        updates["tokens.accessToken"] = encrypt(newTokens.access_token);
      } catch {
        // Ignore encryption failure in background refresh
      }
    }
    if (newTokens.refresh_token) {
      try {
        updates["tokens.refreshToken"] = encrypt(newTokens.refresh_token);
      } catch {
        // Ignore
      }
    }
    if (newTokens.expiry_date) {
      updates["tokens.expiresAt"] = new Date(newTokens.expiry_date);
    }
    Integration.updateOne({ _id: integration._id }, { $set: updates }).catch(() => {});
  });

  return {
    oauthClient,
    accountEmail: integration.account?.email || "",
  };
};

/**
 * Enrich delete-only approval cards with real title/time/filename so users never
 * approve deletion of a bare opaque ID.
 */
export const enrichDeleteDisplayMeta = async ({
  userId,
  toolName,
  args = {},
  messages = [],
  googleClientProvider = defaultGoogleClientProvider,
}) => {
  if (toolName === "delete_calendar_event") {
    const eventId = args?.eventId;
    if (!eventId) return { unverified: true, note: "Missing event ID." };

    // 1. Check turn's list_calendar_events output first (zero API call)
    for (const msg of getTurnToolMessages(messages)) {
      if (msg?.name !== "list_calendar_events") continue;
      const parsed = parseJsonSafe(unwrapToolContent(msg?.content));
      const match = parsed?.events?.find((e) => e.id === eventId);
      if (match) {
        return {
          title: match.summary || args.summary || "(Untitled Event)",
          start: match.start || null,
          end: match.end || null,
          location: match.location || "",
          verified: true,
        };
      }
    }

    // 2. Fallback read-only lookup on Google Calendar
    try {
      const { oauthClient } = await googleClientProvider(userId, SERVICES.GOOGLE_CALENDAR);
      const calendar = google.calendar({ version: "v3", auth: oauthClient });
      const resp = await calendar.events.get({ calendarId: "primary", eventId });
      const evt = resp.data;
      return {
        title: evt?.summary || args.summary || "(Untitled Event)",
        start: evt?.start?.dateTime || evt?.start?.date || null,
        end: evt?.end?.dateTime || evt?.end?.date || null,
        location: evt?.location || "",
        verified: true,
      };
    } catch {
      return {
        title: args.summary || null,
        start: null,
        end: null,
        unverified: true,
        note: "Could not verify event title or time from Google Calendar.",
      };
    }
  }

  if (toolName === "delete_drive_file") {
    const fileId = args?.fileId;
    if (!fileId) return { unverified: true, note: "Missing file ID." };

    for (const msg of getTurnToolMessages(messages)) {
      if (msg?.name === "list_drive_files") {
        const parsed = parseJsonSafe(unwrapToolContent(msg?.content));
        const match = parsed?.files?.find((f) => f.id === fileId);
        if (match) {
          return {
            name: match.name || args.name || fileId,
            mimeType: match.mimeType || "",
            modifiedTime: match.modifiedTime || null,
            verified: true,
          };
        }
      }
      if (msg?.name === "read_drive_file") {
        const parsed = parseJsonSafe(unwrapToolContent(msg?.content));
        if (parsed?.file?.id === fileId) {
          return {
            name: parsed.file.name || args.name || fileId,
            mimeType: parsed.file.mimeType || "",
            modifiedTime: parsed.file.modifiedTime || null,
            verified: true,
          };
        }
      }
    }

    try {
      const { oauthClient } = await googleClientProvider(userId, SERVICES.GOOGLE_DRIVE);
      const drive = google.drive({ version: "v3", auth: oauthClient });
      const resp = await drive.files.get({
        fileId,
        fields: "id, name, mimeType, modifiedTime",
      });
      return {
        name: resp.data?.name || args.name || fileId,
        mimeType: resp.data?.mimeType || "",
        modifiedTime: resp.data?.modifiedTime || null,
        verified: true,
      };
    } catch {
      return {
        name: args.name || null,
        unverified: true,
        note: "Could not verify file metadata from Google Drive.",
      };
    }
  }

  return null;
};

/**
 * Feature 3: Compute warning flags STRICTLY in code (never by the LLM).
 * If any external check fails, emits an explicit "Could not verify" flag instead of silence.
 */
export const computeWarningFlags = async ({
  userId,
  userEmail = "",
  toolName,
  args = {},
  messages = [],
  googleClientProvider = defaultGoogleClientProvider,
  untrustedInfo = null,
}) => {
  const flags = [];
  const untrusted = untrustedInfo || detectUntrustedContentInTurn(messages);

  // Flag 1: Proposed after reading untrusted external content (email, file, web)
  if (untrusted?.untrusted) {
    const labelList = untrusted.sourceTypes.join(", ");
    flags.push({
      key: `untrusted_content:${untrusted.sourceTypes.sort().join(",")}`,
      code: "untrusted_content",
      severity: "warning",
      title: "Triggered after reading external content",
      message: `This action was proposed after reading ${labelList} data. Verify recipients, links, and content carefully.`,
      unverified: false,
    });
  }

  // Flag 2 & 3: Gmail checks (first-time recipient + external domain)
  if (toolName === "send_email") {
    const recipients = [args.to, args.cc, args.bcc]
      .filter(Boolean)
      .map(extractEmailAddress)
      .filter(Boolean);
    const uniqueRecipients = [...new Set(recipients)];

    let accountEmail = userEmail || "";
    let gmailClient = null;
    let gmailError = null;

    try {
      const conn = await googleClientProvider(userId, SERVICES.GMAIL);
      gmailClient = google.gmail({ version: "v1", auth: conn.oauthClient });
      if (conn.accountEmail) accountEmail = conn.accountEmail;
    } catch (err) {
      gmailError = err;
    }

    // Check external domain (skip for public domains)
    const userDomain = getEmailDomain(accountEmail);
    if (userDomain && !PUBLIC_EMAIL_DOMAINS.has(userDomain)) {
      for (const email of uniqueRecipients) {
        const domain = getEmailDomain(email);
        if (domain && domain !== userDomain) {
          flags.push({
            key: `external_domain:${email}`,
            code: "external_domain",
            severity: "warning",
            title: "External recipient domain",
            message: `${email} is outside your organization domain (${userDomain}).`,
            unverified: false,
          });
        }
      }
    }

    // Check Gmail sent mail for each of to, cc, bcc
    if (!gmailClient) {
      flags.push({
        key: "first_time_recipient:unverified",
        code: "first_time_recipient",
        severity: "unverified",
        title: "Could not verify recipient history",
        message: gmailError?.message
          ? `Could not verify previous sent emails (${gmailError.message}).`
          : "Could not verify previous sent emails in Gmail.",
        unverified: true,
      });
    } else {
      for (const email of uniqueRecipients) {
        try {
          const safeEmail = email.replace(/["'\\]/g, "");
          const listResp = await gmailClient.users.messages.list({
            userId: "me",
            q: `in:sent (to:"${safeEmail}" OR cc:"${safeEmail}" OR bcc:"${safeEmail}")`,
            maxResults: 1,
          });
          const count = listResp?.data?.messages?.length || 0;
          if (count === 0) {
            flags.push({
              key: `first_time_recipient:${email}`,
              code: "first_time_recipient",
              severity: "warning",
              title: "First time emailing recipient",
              message: `No previously sent email to ${email} was found in your Gmail Sent folder.`,
              unverified: false,
            });
          }
        } catch {
          flags.push({
            key: `first_time_recipient:unverified:${email}`,
            code: "first_time_recipient",
            severity: "unverified",
            title: "Could not verify recipient history",
            message: `Could not verify whether you have emailed ${email} before.`,
            unverified: true,
          });
        }
      }
    }
  }

  // Calendar checks: overlap + external attendees
  if (toolName === "create_calendar_event") {
    const attendees = Array.isArray(args.attendees)
      ? [...new Set(args.attendees.map(extractEmailAddress).filter(Boolean))]
      : [];

    let accountEmail = userEmail || "";
    let calendarClient = null;
    let calendarError = null;

    try {
      const conn = await googleClientProvider(userId, SERVICES.GOOGLE_CALENDAR);
      calendarClient = google.calendar({ version: "v3", auth: conn.oauthClient });
      if (conn.accountEmail) accountEmail = conn.accountEmail;
    } catch (err) {
      calendarError = err;
    }

    // External attendee domain check
    const userDomain = getEmailDomain(accountEmail);
    if (userDomain && !PUBLIC_EMAIL_DOMAINS.has(userDomain)) {
      for (const email of attendees) {
        const domain = getEmailDomain(email);
        if (domain && domain !== userDomain) {
          flags.push({
            key: `external_domain:${email}`,
            code: "external_domain",
            severity: "warning",
            title: "External attendee domain",
            message: `${email} is outside your organization domain (${userDomain}).`,
            unverified: false,
          });
        }
      }
    }

    // Overlap check against primary Google Calendar
    if (!calendarClient) {
      flags.push({
        key: "calendar_overlap:unverified",
        code: "calendar_overlap",
        severity: "unverified",
        title: "Could not verify calendar conflicts",
        message: calendarError?.message
          ? `Could not verify overlapping events (${calendarError.message}).`
          : "Could not verify overlapping events in Google Calendar.",
        unverified: true,
      });
    } else if (args.startDateTime && args.endDateTime) {
      try {
        const start = new Date(args.startDateTime);
        const end = new Date(args.endDateTime);
        const resp = await calendarClient.events.list({
          calendarId: "primary",
          timeMin: start.toISOString(),
          timeMax: end.toISOString(),
          singleEvents: true,
          orderBy: "startTime",
          maxResults: 10,
        });
        const overlaps = (resp?.data?.items || []).filter((evt) => {
          if (evt.status === "cancelled") return false;
          const evtStartRaw = evt.start?.dateTime;
          const evtEndRaw = evt.end?.dateTime;
          if (!evtStartRaw || !evtEndRaw) return false; // ignore all-day banners
          const evtStart = new Date(evtStartRaw);
          const evtEnd = new Date(evtEndRaw);
          return evtStart < end && evtEnd > start;
        });
        for (const evt of overlaps) {
          flags.push({
            key: `calendar_overlap:${evt.id}`,
            code: "calendar_overlap",
            severity: "warning",
            title: "Overlaps existing calendar event",
            message: `Conflicts with "${evt.summary || "(Untitled Event)"}" (${evt.start?.dateTime || ""}).`,
            unverified: false,
          });
        }
      } catch {
        flags.push({
          key: "calendar_overlap:unverified",
          code: "calendar_overlap",
          severity: "unverified",
          title: "Could not verify calendar conflicts",
          message: "Google Calendar conflict check failed — review your schedule manually.",
          unverified: true,
        });
      }
    }
  }

  return flags;
};

/**
 * Compare flag sets after an edit to detect newly introduced warnings or unverified checks.
 */
export const findNewWarningFlags = (previousFlags = [], updatedFlags = []) => {
  const prevKeys = new Set(
    (Array.isArray(previousFlags) ? previousFlags : []).map((f) => f?.key).filter(Boolean)
  );
  return (Array.isArray(updatedFlags) ? updatedFlags : []).filter(
    (f) => f?.key && !prevKeys.has(f.key)
  );
};

/**
 * Memoized pre-interrupt enrichment so LangGraph re-running actionApprovalNode
 * on Command({ resume }) is completely safe and avoids duplicate read calls.
 */
export const inspectPendingActionsOnce = async ({
  cacheKey,
  userId,
  userEmail = "",
  toolCalls = [],
  messages = [],
  googleClientProvider = defaultGoogleClientProvider,
}) => {
  if (cacheKey) {
    const cached = inspectionCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  const sources = extractTurnSources(messages);
  const untrustedInfo = detectUntrustedContentInTurn(messages);

  const enriched = await Promise.all(
    toolCalls.map(async (call) => {
      const rawArgs = call.args || {};
      const reason =
        typeof rawArgs.reason === "string" && rawArgs.reason.trim()
          ? rawArgs.reason.trim().slice(0, 400)
          : null;
      const { reason: _omitReason, ...originalArgs } = rawArgs;

      const [flags, displayMeta] = await Promise.all([
        computeWarningFlags({
          userId,
          userEmail,
          toolName: call.name,
          args: originalArgs,
          messages,
          googleClientProvider,
          untrustedInfo,
        }),
        enrichDeleteDisplayMeta({
          userId,
          toolName: call.name,
          args: originalArgs,
          messages,
          googleClientProvider,
        }),
      ]);

      return {
        id: call.id,
        name: call.name,
        args: originalArgs,
        originalArgs,
        reason,
        sources,
        flags,
        displayMeta: displayMeta || undefined,
        status: "pending",
        edited: false,
        editedFields: [],
      };
    })
  );

  if (cacheKey) {
    if (inspectionCache.size >= MAX_INSPECTION_CACHE) {
      const oldest = inspectionCache.keys().next().value;
      if (oldest !== undefined) inspectionCache.delete(oldest);
    }
    inspectionCache.set(cacheKey, {
      value: enriched,
      expiresAt: Date.now() + INSPECTION_CACHE_TTL_MS,
    });
  }

  return enriched;
};
