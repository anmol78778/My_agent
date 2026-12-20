
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import dotenv from "dotenv";
import { z } from "zod";
import { TavilySearch } from "@langchain/tavily";
import path from "node:path";
import { fileURLToPath } from "node:url";

import jwt from 'jsonwebtoken'
import connectDb from "./config/db.js";
import Integration from '../models/integration.model.js'
import { decrypt } from "../config/encrypt-decrypt.js";
import { googleOAuthClient } from "../config/googleOAuth.js";
import { google } from "googleapis";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({
    path: path.resolve(__dirname, "../.env")
});


if (!process.env.TAVILY_API_KEY) {
    throw new Error("TAVILY_API_KEY is missing from Backend/.env");
}

const server = new McpServer({
    name: "automate-ai-mcp-server",
    version: "1.0.0",
});


const verifyAuthToken = (token) => {
    const payload = jwt.verify(token, process.env.MCP_AUTH_SECRET, {
        algorithms: ["HS256"],
        issuer: "Automate Backend",
        audience: "automate-mcp-server"
    })
    return payload.sub
}

const getGoogleOauthClient = async (userId, requiredService) => {
    connectDb()
    const integration = await Integration.findOne({
        userId,
        provider: "google",
        services: requiredService,
        status: "connected"
    }).select("+tokens.refreshToken")
    if (!integration || !integration.tokens?.refreshToken) {
        throw new Error(`Google ${requiredService} is not connected or its refresh token is unavailable`)
    }
    const refresh_token = decrypt(integration?.tokens?.refreshToken)
    const OAuthClient = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );
    OAuthClient.setCredentials({ refresh_token })
    return OAuthClient
}


const tavilySearch = new TavilySearch({
    apiKey: process.env.TAVILY_API_KEY,
    maxResults: 3,
    topic: "general"
});

server.registerTool(
    "web_search",
    {
        description: "Search the web for current information, tutorials, and news",
        inputSchema: z.object({
            query: z.string()
        }),
    },
    async ({ query }) => {
        try {
            const result = await tavilySearch.invoke({ query });

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify(result),
                        // text: typeof result === "string"
                        //     ? result
                        //     : JSON.stringify(result),
                    },
                ]
            };

        } catch (error) {
            console.error("Tavily search error:", error);

            return {
                content: [
                    {
                        type: "text",
                        text: "Web search failed",
                    },
                ]
            };
        }
    }
);


server.registerTool(
    "send_email",
    {
        description: "Send an email through the authenticated user's connected Gmail Account. Only execute after exxplicit user approval.",
        inputSchema: z.object({
            authToken: a.string().min(1),
            to: z.string().email(),
            subject: z.string().trim().min(1).max(200),
            body: z.string().trim().min(1).max(2000)
        }),
    },
    async ({ authToken, to, subject, body }) => {
        try {
            const userId = verifyAuthToken(authToken)
            const oauthClient = await getGoogleOauthClient(userId, "gmail")
            const gmail = google.gmail({
                version: "v1",
                auth: oauthClient
            })

            const base64Subject = Buffer.from(subject, "utf8").toString("base64");
            const encodedSubject = `=?utf-8?B?${base64Subject}?=`;

            const emailLines = [
                `To: ${to}`,
                `Subject: ${encodedSubject}`,
                "MIME-Version: 1.0",
                "Content-Type: text/plain; charset=utf-8",
                "Content-Transfer-Encoding: 7bit",
                "",
                Buffer.from(body, "utf8").toString("base64")
            ];
            const rawEmail = emailLines.join("\r\n");
            const encodedMessage = Buffer.from(rawEmail, "utf8")
                .toString("base64url")


            const response = await gmail.users.messages.send({
                userId: "me",
                requestBody: { raw: encodedMessage }
            })

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({
                            success: true,
                            message: "email sent successfully",
                            messageId: response?.data?.id,
                            recipient: to,
                            subject
                        }),
                    },
                ]
            };
        } catch (error) {
            console.error("Tavily search error:", error);

            return {
                content: [
                    {
                        type: "text",
                        text: "email sending failed",
                    },
                ]
            };
        }
    }
);


server.registerTool(
    "create_calender_event",
    {
        description: "create an event in the authenticated users primary google calneder. Resolve relative dates using current date.Default time zone . Asia/Kolkata.",
        inputSchema: z.object({
            authToken: z.string().min(1),
            summary: z.string().trim().min(1).max(200),
            description: z.string().trim().max(5000).optional(),
            startDateTime: z.string().datetime({ offset: true }),
            endDateTime: z.string().datetime({ offset: true }),
            timeZone: z.string().trim().min(1).default("Asia/Kolkata"),

        }),
    },
    async ({ authToken, summary, description, startDateTime, endDateTime, timeZone }) => {
        try {
            const userId = verifyAuthToken(authToken)
            const oauthClient = await getGoogleOauthClient(userId, "google_calender")
            const start = new Date(startDateTime)
            const end = new Date(endDateTime)

            if (end <= start) {
                return {
                    content: [
                        {
                            type: "text",
                            text: "The event end time must be later than its start time.",
                        },
                    ]
                };
            }
            if (start <= new Date()) {
                return {
                    content: [
                        {
                            type: "text",
                            text: "The event start time must be in the future.",
                        },
                    ]
                };
            }


            const calender = google.calendar({
                version: "v3",
                auth: oauthClient
            })

            const response = await calender.events.insert({
                calendarId: "primary",
                requestBody: {
                    summary,
                    ...(description ? { description } : {}),
                    start: { dateTime: start.toISOString(), timeZone },
                    end: { dateTime: end.toISOString(), timeZone }

                }
            })

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({
                            success: true,
                            message: "calender event created successfully",
                            event: {
                                id: response.data.id,
                                summary: response.data.summary,
                                start: response.data.start,
                                end: response.data.end,
                                htmlLink: response.data.htmlLink
                            }
                        }),
                    },
                ]
            };
        } catch (error) {
            console.error("Tavily search error:", error);

            return {
                content: [
                    {
                        type: "text",
                        text: "create event failed",
                    },
                ]
            };
        }
    }
);


const main = async () => {
    const transport = new StdioServerTransport();

    await server.connect(transport);

    console.error("MCP server started successfully");
};

main().catch((error) => {
    console.error("Error starting MCP server:", error);
    process.exit(1);
});
























// import { McpServer } from "@modelcontextprotocol/server";
// import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
// import dotenv from "dotenv";
// import { z } from "zod";
// import { TavilySearch } from "@langchain/tavily";
// dotenv.config()

// const server = new McpServer({
//     name: "weather",
//     version: "1.0.0",
// });


// const tavilySearch = new TavilySearch({
//     apiKey: process.env.TAVILY_API_KEY,
//     maxResults: 3,
//     topic: "general"
// })

// server.registerTool(
//     "web_search",
//     {
//         description: "search the web for current information,tutorials, and news",
//         inputSchema: z.object({
//             query: z.string()
//         }),
//     },
//     async ({ query }) => {
//         try {
//             const result = await tavilySearch.invoke({ query })
//             return {
//                 content: [
//                     {
//                         type: "text",
//                         text: result,
//                     },
//                 ]
//             };
//         } catch (error) {
//             console.log(error)
//             return {
//           content: [
//             {
//               type: "text",
//               text: "web search failed",
//             },
//           ]
//         };
//         }
//     }
// )


// const main = async () => {
//     const transport = new StdioServerTransport()
//     await server.connect(transport)
//     console.log("mcp server started successfully")
// }


// main().catch((error) => {
//     console.error("Error starting MCP server:", error);
//     process.exit(1);
// })