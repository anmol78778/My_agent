export const MCP_JWT_ISSUER = "automate-ai-backend";
export const MCP_JWT_AUDIENCE = "automate-mcp-server";

export const SERVICES = {
  GMAIL: "gmail",
  GOOGLE_CALENDAR: "google_calendar",
  INSTAGRAM: "instagram",
};

export const TOOL_IDS = {
  CALCULATOR: "calculator",
  WEB_SEARCH: "web.search",
  GMAIL_READ: "gmail.read",
  GMAIL_SEND: "gmail.send",
  CALENDAR_READ: "calendar.read",
  CALENDAR_CREATE: "calendar.create",
  CALENDAR_DELETE: "calendar.delete",
  INSTAGRAM_READ: "instagram.read",
  INSTAGRAM_PUBLISH: "instagram.publish",
};

export const APPROVAL_TOOL_NAMES = new Set([
  "send_email",
  "create_calendar_event",
  "delete_calendar_event",
  "publish_instagram_image",
]);

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
export const DEFAULT_INSTAGRAM_GRAPH_VERSION = "v21.0";

export const isGoogleOAuthConfigured = () =>
  Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REDIRECT_URI
  );

export const isInstagramOAuthConfigured = () =>
  Boolean(
    process.env.INSTAGRAM_APP_ID &&
      process.env.INSTAGRAM_APP_SECRET &&
      process.env.INSTAGRAM_REDIRECT_URI
  );
