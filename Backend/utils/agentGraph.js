import { ChatGroq } from "@langchain/groq";
import {
  Command,
  END,
  interrupt,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { getSharedCheckpointer } from "../config/mongoClient.js";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

import { getMcpTools } from "../mcp/langraph-mcp.js";
import Integration from "../models/integration.model.js";
import {
  APPROVAL_TOOL_NAMES,
  DEFAULT_TIMEZONE,
  MCP_JWT_AUDIENCE,
  MCP_JWT_ISSUER,
  SERVICES,
  TOOL_IDS,
} from "../config/constants.js";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
});

const llm = new ChatGroq({
  model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  apiKey: process.env.GROQ_API_KEY,
  temperature: 0,
  maxRetries: 2,
});

const agentGraphCache = new Map();
const MAX_CACHED_GRAPHS = 50;
const GRAPH_CACHE_TTL_MS = 5 * 60_000;

const getGraphCacheKey = (agent, userId) => {
  const toolsKey = [...(agent?.tools || [])].sort().join(",");
  const updatedKey = agent?.updatedAt ? new Date(agent.updatedAt).getTime() : 0;
  return `${userId}:${agent?._id}:${updatedKey}:${toolsKey}`;
};

const findTool = (tools, names) =>
  tools.find((tool) => names.includes(tool.name));

const makeAuthToken = (userId) =>
  jwt.sign({}, process.env.MCP_AUTH_SECRET, {
    algorithm: "HS256",
    subject: String(userId),
    expiresIn: "2m",
    issuer: MCP_JWT_ISSUER,
    audience: MCP_JWT_AUDIENCE,
  });

const normalizeToolOutput = (result) => {
  if (typeof result === "string") return result;
  if (Array.isArray(result)) {
    const textParts = result
      .map((item) => (typeof item === "string" ? item : item?.text || JSON.stringify(item)))
      .filter(Boolean);
    return textParts.join("\n");
  }
  return JSON.stringify(result);
};

// Safe recursive-descent arithmetic evaluator (no eval / Function)
const evaluateMathExpression = (raw) => {
  const expr = String(raw || "").replace(/\s+/g, "");
  if (!/^[0-9+\-*/().^%]+$/.test(expr)) {
    throw new Error("Only numbers and basic operators (+, -, *, /, %, ^, parentheses) are allowed.");
  }

  let pos = 0;
  const peek = () => expr[pos];
  const consume = () => expr[pos++];

  const parseExpression = () => {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      value = op === "+" ? value + right : value - right;
    }
    return value;
  };

  const parseTerm = () => {
    let value = parsePower();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parsePower();
      if ((op === "/" || op === "%") && right === 0) {
        throw new Error("Division by zero");
      }
      if (op === "*") value *= right;
      else if (op === "/") value /= right;
      else value %= right;
    }
    return value;
  };

  const parsePower = () => {
    let base = parseUnary();
    if (peek() === "^") {
      consume();
      const exponent = parsePower();
      base = Math.pow(base, exponent);
    }
    return base;
  };

  const parseUnary = () => {
    if (peek() === "+") {
      consume();
      return parseUnary();
    }
    if (peek() === "-") {
      consume();
      return -parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = () => {
    if (peek() === "(") {
      consume();
      const value = parseExpression();
      if (consume() !== ")") {
        throw new Error("Unmatched opening parenthesis");
      }
      return value;
    }
    const start = pos;
    while (/[0-9.]/.test(peek() || "")) {
      consume();
    }
    if (start === pos) {
      throw new Error(`Unexpected character at position ${pos}`);
    }
    const num = Number(expr.slice(start, pos));
    if (!Number.isFinite(num)) {
      throw new Error("Invalid number");
    }
    return num;
  };

  const result = parseExpression();
  if (pos !== expr.length) {
    throw new Error("Unexpected trailing characters in expression");
  }
  if (!Number.isFinite(result)) {
    throw new Error("Calculation resulted in a non-finite number");
  }
  return result;
};

// Truncate long ToolMessage / HumanMessage content WITHOUT breaking LangChain message instances
const limitMessageContext = (message, maxChars = 6000) => {
  if (!message || typeof message.content !== "string") {
    return message;
  }
  if (message.content.length <= maxChars) {
    return message;
  }
  const truncated = `${message.content.slice(0, maxChars)}\n[content truncated due to length]`;

  if (message._getType?.() === "tool") {
    return new ToolMessage({
      content: truncated,
      tool_call_id: message.tool_call_id,
      name: message.name,
    });
  }
  if (message._getType?.() === "human") {
    return new HumanMessage(truncated);
  }
  if (message._getType?.() === "ai") {
    return new AIMessage({
      content: truncated,
      tool_calls: message.tool_calls,
    });
  }
  return message;
};

// Keep a clean recent window that never starts on an orphaned ToolMessage
const buildRecentMessages = (messages = [], maxMessages = 14) => {
  let slice = messages.slice(-maxMessages);
  while (slice.length > 0 && slice[0]?._getType?.() === "tool") {
    slice = slice.slice(1);
  }
  return slice.map((msg) => limitMessageContext(msg));
};

const isToolEnabled = (enabledSet, toolId) => {
  if (!enabledSet || enabledSet.size === 0) return false;
  return enabledSet.has(toolId);
};

const buildAgentTools = (mcpTools, enabledToolIds, userId) => {
  const enabledSet = new Set(Array.isArray(enabledToolIds) ? enabledToolIds : []);
  const finalTools = [];

  // Calculator (local safe tool)
  if (isToolEnabled(enabledSet, TOOL_IDS.CALCULATOR)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "calculator",
        description:
          "Evaluate mathematical arithmetic expressions accurately (supports +, -, *, /, %, ^, and parentheses).",
        schema: z.object({
          expression: z.string().trim().min(1).max(200).describe("Math expression, e.g. '(125 * 1.18) + 40'"),
        }),
        func: async ({ expression }) => {
          try {
            const value = evaluateMathExpression(expression);
            return JSON.stringify({ success: true, expression, result: value });
          } catch (error) {
            return JSON.stringify({ success: false, error: error.message });
          }
        },
      })
    );
  }

  // Web search
  const webSearchMCPTool = findTool(mcpTools, ["web_search", "automate_web_search"]);
  if (webSearchMCPTool && isToolEnabled(enabledSet, TOOL_IDS.WEB_SEARCH)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "web_search",
        description:
          "Search the web for current information, weather, tutorials, and latest news.",
        schema: z.object({
          query: z.string().trim().min(1).max(500).describe("Search query"),
        }),
        func: async ({ query }) => {
          const result = await webSearchMCPTool.invoke({ query });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  // Gmail Read: list_emails & read_email
  const listEmailsMCPTool = findTool(mcpTools, ["list_emails", "automate_list_emails"]);
  const readEmailMCPTool = findTool(mcpTools, ["read_email", "automate_read_email"]);
  if (isToolEnabled(enabledSet, TOOL_IDS.GMAIL_READ)) {
    if (listEmailsMCPTool) {
      finalTools.push(
        new DynamicStructuredTool({
          name: "list_emails",
          description:
            "Search or list emails in the user's connected Gmail account. Use 'in:inbox' for inbox or 'is:unread' for unread emails.",
          schema: z.object({
            query: z.string().trim().max(500).default("in:inbox").describe("Gmail search query"),
            maxResults: z.number().int().min(1).max(25).default(10).describe("Maximum emails to return"),
          }),
          func: async ({ query, maxResults }) => {
            const authToken = makeAuthToken(userId);
            const result = await listEmailsMCPTool.invoke({ authToken, query, maxResults });
            return normalizeToolOutput(result);
          },
        })
      );
    }

    if (readEmailMCPTool) {
      finalTools.push(
        new DynamicStructuredTool({
          name: "read_email",
          description:
            "Read the full body and metadata of a Gmail email using its messageId. Call list_emails first if you do not have the messageId.",
          schema: z.object({
            messageId: z.string().trim().min(1).describe("Gmail message ID"),
          }),
          func: async ({ messageId }) => {
            const authToken = makeAuthToken(userId);
            const result = await readEmailMCPTool.invoke({ authToken, messageId });
            return normalizeToolOutput(result);
          },
        })
      );
    }
  }

  // Gmail Send: send_email (approval required)
  const sendEmailMCPTool = findTool(mcpTools, ["send_email", "automate_send_email"]);
  if (sendEmailMCPTool && isToolEnabled(enabledSet, TOOL_IDS.GMAIL_SEND)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "send_email",
        description:
          "Send an email through the user's connected Gmail account. Infer a clear subject and body. Ask for recipient email only if missing. Never ask for tokens/passwords. The app automatically requests user approval before sending.",
        schema: z.object({
          to: z.string().email().describe("Recipient email address"),
          subject: z.string().trim().min(1).max(200).describe("Email subject"),
          body: z.string().trim().min(1).max(10000).describe("Plain text email body"),
          cc: z.string().email().optional().describe("Optional CC email address"),
          bcc: z.string().email().optional().describe("Optional BCC email address"),
          threadId: z.string().trim().min(1).optional().describe("Optional Gmail thread ID when replying"),
          inReplyTo: z.string().trim().min(1).optional().describe("Optional Message-ID header when replying"),
        }),
        func: async (args) => {
          const authToken = makeAuthToken(userId);
          const result = await sendEmailMCPTool.invoke({ authToken, ...args });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  // Calendar Read: list_calendar_events
  const listEventsMCPTool = findTool(mcpTools, [
    "list_calendar_events",
    "automate_list_calendar_events",
  ]);
  if (listEventsMCPTool && isToolEnabled(enabledSet, TOOL_IDS.CALENDAR_READ)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "list_calendar_events",
        description:
          "List upcoming or date-range events from the user's primary Google Calendar.",
        schema: z.object({
          timeMin: z.string().datetime({ offset: true }).optional().describe("ISO 8601 start filter with timezone offset"),
          timeMax: z.string().datetime({ offset: true }).optional().describe("ISO 8601 end filter with timezone offset"),
          maxResults: z.number().int().min(1).max(50).default(10).describe("Maximum events to return"),
          query: z.string().trim().max(200).optional().describe("Optional search text"),
          timeZone: z.string().trim().min(1).default(DEFAULT_TIMEZONE).describe("IANA timezone"),
        }),
        func: async (args) => {
          const authToken = makeAuthToken(userId);
          const result = await listEventsMCPTool.invoke({ authToken, ...args });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  // Calendar Create: create_calendar_event (approval required)
  const createEventMCPTool = findTool(mcpTools, [
    "create_calendar_event",
    "automate_create_calendar_event",
    "create_calender_event",
    "automate_create_calender_event",
  ]);
  if (createEventMCPTool && isToolEnabled(enabledSet, TOOL_IDS.CALENDAR_CREATE)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "create_calendar_event",
        description:
          "Create an event in the user's primary Google Calendar. Default duration: 30 minutes. Default timezone: Asia/Kolkata. Always use ISO 8601 date-time with explicit offset (+05:30). The app automatically requests user approval before creating.",
        schema: z.object({
          summary: z.string().trim().min(1).max(200).describe("Event title"),
          description: z.string().trim().max(5000).optional().describe("Event description"),
          location: z.string().trim().max(500).optional().describe("Event location or meeting link"),
          startDateTime: z.string().datetime({ offset: true }).describe("ISO 8601 start datetime with offset"),
          endDateTime: z.string().datetime({ offset: true }).describe("ISO 8601 end datetime with offset"),
          timeZone: z.string().trim().min(1).default(DEFAULT_TIMEZONE).describe("IANA timezone"),
          attendees: z.array(z.string().email()).max(20).optional().describe("Attendee email addresses"),
        }),
        func: async (args) => {
          const authToken = makeAuthToken(userId);
          const result = await createEventMCPTool.invoke({ authToken, ...args });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  // Calendar Delete: delete_calendar_event (approval required)
  const deleteEventMCPTool = findTool(mcpTools, [
    "delete_calendar_event",
    "automate_delete_calendar_event",
  ]);
  if (deleteEventMCPTool && isToolEnabled(enabledSet, TOOL_IDS.CALENDAR_DELETE)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "delete_calendar_event",
        description:
          "Delete an event from the user's primary Google Calendar by eventId. Call list_calendar_events first if you don't know the eventId. The app automatically requests user approval before deleting.",
        schema: z.object({
          eventId: z.string().trim().min(1).describe("Google Calendar event ID"),
          summary: z.string().trim().max(200).optional().describe("Event title for display on approval card"),
        }),
        func: async (args) => {
          const authToken = makeAuthToken(userId);
          const result = await deleteEventMCPTool.invoke({ authToken, ...args });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  // Instagram Read: get_instagram_profile & list_instagram_media
  const igProfileMCPTool = findTool(mcpTools, [
    "get_instagram_profile",
    "automate_get_instagram_profile",
  ]);
  const igMediaMCPTool = findTool(mcpTools, [
    "list_instagram_media",
    "automate_list_instagram_media",
  ]);
  if (isToolEnabled(enabledSet, TOOL_IDS.INSTAGRAM_READ)) {
    if (igProfileMCPTool) {
      finalTools.push(
        new DynamicStructuredTool({
          name: "get_instagram_profile",
          description:
            "Get profile details and statistics (followers, following, post count, bio) of the user's connected Instagram Business/Creator account.",
          schema: z.object({}),
          func: async () => {
            const authToken = makeAuthToken(userId);
            const result = await igProfileMCPTool.invoke({ authToken });
            return normalizeToolOutput(result);
          },
        })
      );
    }
    if (igMediaMCPTool) {
      finalTools.push(
        new DynamicStructuredTool({
          name: "list_instagram_media",
          description:
            "List recent posts from the user's connected Instagram Business/Creator account.",
          schema: z.object({
            limit: z.number().int().min(1).max(25).default(10).describe("Number of posts to fetch"),
          }),
          func: async ({ limit }) => {
            const authToken = makeAuthToken(userId);
            const result = await igMediaMCPTool.invoke({ authToken, limit });
            return normalizeToolOutput(result);
          },
        })
      );
    }
  }

  // Instagram Publish: publish_instagram_image (approval required)
  const publishIgMCPTool = findTool(mcpTools, [
    "publish_instagram_image",
    "automate_publish_instagram_image",
  ]);
  if (publishIgMCPTool && isToolEnabled(enabledSet, TOOL_IDS.INSTAGRAM_PUBLISH)) {
    finalTools.push(
      new DynamicStructuredTool({
        name: "publish_instagram_image",
        description:
          "Publish an image post to the user's connected Instagram Business/Creator account. ONLY call when the user explicitly requests publishing/posting/sharing to Instagram and a public HTTPS image URL is provided. The app automatically requests user approval before publishing.",
        schema: z.object({
          imageUrl: z.string().url().describe("Publicly accessible HTTPS URL of the image"),
          caption: z.string().trim().max(2200).optional().describe("Instagram post caption"),
        }),
        func: async (args) => {
          const authToken = makeAuthToken(userId);
          const result = await publishIgMCPTool.invoke({ authToken, ...args });
          return normalizeToolOutput(result);
        },
      })
    );
  }

  return finalTools;
};

const getLiveConnectionSummary = async (userId) => {
  try {
    const integrations = await Integration.find({
      userId,
      status: "connected",
    })
      .select("provider services account.email account.username tokens.expiresAt -_id")
      .read("secondaryPreferred")
      .lean();

    const googleConn = integrations.find((i) => i.provider === "google");
    const igConn = integrations.find((i) => i.provider === "instagram");
    const gServices = googleConn?.services || [];

    const gmailConnected = gServices.includes(SERVICES.GMAIL);
    const calendarConnected =
      gServices.includes(SERVICES.GOOGLE_CALENDAR) ||
      gServices.includes("google_calender");
    const igExpired =
      igConn?.tokens?.expiresAt && new Date(igConn.tokens.expiresAt) < new Date();
    const igConnected =
      Boolean(igConn?.services?.includes(SERVICES.INSTAGRAM)) && !igExpired;

    return [
      `- Gmail: ${gmailConnected ? `CONNECTED (${googleConn?.account?.email || "Google account"})` : "NOT CONNECTED"}`,
      `- Google Calendar: ${calendarConnected ? `CONNECTED (${googleConn?.account?.email || "Google account"})` : "NOT CONNECTED"}`,
      `- Instagram: ${igConnected ? `CONNECTED (@${igConn?.account?.username || "account"})` : "NOT CONNECTED"}`,
    ].join("\n");
  } catch {
    return "- Account status unavailable (attempt the requested tool directly to verify).";
  }
};

export const createAgentGraph = async (agent, userId) => {
  const cacheKey = getGraphCacheKey(agent, userId);
  const cached = agentGraphCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.graph;
  }

  const mcpTools = await getMcpTools();
  const finalTools = buildAgentTools(mcpTools, agent?.tools || [], userId);
  const enabledToolNames = finalTools.map((t) => t.name);

  const model = finalTools.length > 0 ? llm.bindTools(finalTools) : llm;

  const allToolLabels = {
    [TOOL_IDS.CALCULATOR]: "Calculator",
    [TOOL_IDS.WEB_SEARCH]: "Web Search",
    [TOOL_IDS.GMAIL_READ]: "Read Gmail",
    [TOOL_IDS.GMAIL_SEND]: "Send Gmail",
    [TOOL_IDS.CALENDAR_READ]: "Read Calendar",
    [TOOL_IDS.CALENDAR_CREATE]: "Create Calendar Events",
    [TOOL_IDS.CALENDAR_DELETE]: "Delete Calendar Events",
    [TOOL_IDS.INSTAGRAM_READ]: "Read Instagram",
    [TOOL_IDS.INSTAGRAM_PUBLISH]: "Publish to Instagram",
  };
  const enabledToolIdsSet = new Set(Array.isArray(agent?.tools) ? agent.tools : []);
  const disabledToolLabels = Object.entries(allToolLabels)
    .filter(([id]) => !enabledToolIdsSet.has(id))
    .map(([, label]) => label);

  const buildSystemPrompt = async () => {
    const [liveConnections] = await Promise.all([
      getLiveConnectionSummary(userId),
    ]);
    const currentDateTime = new Intl.DateTimeFormat("en-IN", {
      timeZone: DEFAULT_TIMEZONE,
      dateStyle: "full",
      timeStyle: "long",
    }).format(new Date());

    return `You are ${agent?.name || "AutoMate AI"}, an intelligent personal automation assistant.

AGENT INSTRUCTIONS:
${agent?.instructions || "Help users with their daily tasks accurately and efficiently."}

${agent?.knowledgeBase ? `KNOWLEDGE BASE:\n${agent.knowledgeBase}\n` : ""}
CURRENT TIME:
- Current date/time: ${currentDateTime}
- Timezone: ${DEFAULT_TIMEZONE} (UTC+05:30).
- Resolve relative dates such as "today", "tomorrow", or "next Monday" using this timestamp.

LIVE CONNECTED ACCOUNTS (authoritative real-time state — overrides ANY earlier message in this chat):
${liveConnections}

ENABLED TOOLS:
${enabledToolNames.length > 0 ? enabledToolNames.join(", ") : "None"}

DISABLED TOOLS (not enabled on this agent):
${disabledToolLabels.length > 0 ? disabledToolLabels.join(", ") : "None"}

GENERAL RULES:
- Be concise, helpful, and accurate.
- Never fabricate information or tool outputs.
- Infer parameters whenever sufficient information is available.
- Ask questions only when essential details are missing.
- Never claim an action succeeded unless confirmed by a tool result.
- Never ask for API keys, tokens, passwords, or user IDs.
- TRUST "LIVE CONNECTED ACCOUNTS" over earlier chat messages! If Gmail/Calendar/Instagram shows CONNECTED above and the tool is in ENABLED TOOLS, ALWAYS call the tool immediately — NEVER repeat an earlier "not connected" or "unauthorized_client" error from chat history.
- If the user asks for an action whose tool is in DISABLED TOOLS, clearly tell them which tool name to enable on "${agent?.name || "this agent"}" via **My Agents → Edit** (do NOT just say you lack the capability).

APPROVAL WORKFLOW:
- Sending emails (send_email), creating calendar events (create_calendar_event), deleting calendar events (delete_calendar_event), and publishing Instagram images (publish_instagram_image) are automatically paused by the application for user approval via an approval card.
- Do NOT ask the user to say "yes/confirm" in chat before calling those tools — call the tool directly once you have all required parameters so the approval card appears.
- If a tool call is cancelled/rejected by the user, acknowledge the cancellation politely and do not retry unless asked.

GMAIL GUIDELINES:
- Use list_emails to search emails ('in:inbox', 'is:unread', 'from:...', 'subject:...').
- Use read_email after obtaining a messageId from list_emails.
- Summarize only retrieved email content.

CALENDAR GUIDELINES:
- Use list_calendar_events to view events or find event IDs before deleting.
- Default event duration is 30 minutes if not specified.
- Always format startDateTime and endDateTime as ISO 8601 strings with explicit timezone offset (e.g. 2026-12-23T15:00:00+05:30).

INSTAGRAM GUIDELINES:
- Use get_instagram_profile / list_instagram_media for read-only account queries.
- Use publish_instagram_image ONLY when the user explicitly asks to post/publish an image AND a public HTTPS image URL is provided. If the image URL is missing, ask the user for it.
`;
  };

  const chatNode = async (state) => {
    const [systemPrompt] = await Promise.all([buildSystemPrompt()]);
    const recentMessages = buildRecentMessages(state.messages, 14);
    const response = await model.invoke([
      new SystemMessage(systemPrompt),
      ...recentMessages,
    ]);
    return { messages: [response] };
  };

  const toolNode = finalTools.length > 0 ? new ToolNode(finalTools) : null;

  const actionApprovalNode = async (state) => {
    const messages = state.messages || [];
    const lastMessage = messages[messages.length - 1];
    const pendingCalls = (lastMessage?.tool_calls || []).map((call) => ({
      id: call.id,
      name: call.name,
      args: call.args,
    }));

    const decision = interrupt({
      type: "tool_approval",
      pendingActions: pendingCalls,
    });

    if (decision?.approved) {
      return new Command({ goto: "tools" });
    }

    const reason = decision?.reason
      ? `Reason: ${decision.reason}`
      : "The user declined this action.";

    const cancellationMessages = (lastMessage?.tool_calls || []).map(
      (call) =>
        new ToolMessage({
          tool_call_id: call.id,
          name: call.name,
          content: JSON.stringify({
            success: false,
            cancelled: true,
            message: `Action '${call.name}' was cancelled by the user. ${reason}`,
          }),
        })
    );

    return new Command({
      goto: "chatNode",
      update: { messages: cancellationMessages },
    });
  };

  const routeAfterChat = (state) => {
    const messages = state.messages || [];
    const lastMessage = messages[messages.length - 1];
    const toolCalls = lastMessage?.tool_calls || [];

    if (toolCalls.length === 0 || !toolNode) {
      return END;
    }

    const requiresApproval = toolCalls.some((call) =>
      APPROVAL_TOOL_NAMES.has(call.name)
    );

    return requiresApproval ? "actionApprovalNode" : "tools";
  };

  const workflow = new StateGraph(MessagesAnnotation)
    .addNode("chatNode", chatNode)
    .addEdge(START, "chatNode");

  if (toolNode) {
    workflow
      .addNode("tools", toolNode)
      .addNode("actionApprovalNode", actionApprovalNode, {
        ends: ["tools", "chatNode"],
      })
      .addConditionalEdges("chatNode", routeAfterChat, [
        "tools",
        "actionApprovalNode",
        END,
      ])
      .addEdge("tools", "chatNode");
  } else {
    workflow.addEdge("chatNode", END);
  }

  const compiled = workflow.compile({ checkpointer: getSharedCheckpointer() });

  if (agentGraphCache.size >= MAX_CACHED_GRAPHS) {
    const oldestKey = agentGraphCache.keys().next().value;
    agentGraphCache.delete(oldestKey);
  }
  agentGraphCache.set(cacheKey, {
    graph: compiled,
    expiresAt: Date.now() + GRAPH_CACHE_TTL_MS,
  });

  return compiled;
};
