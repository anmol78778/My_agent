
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
                .toString("base64")
                .replace(/\+/g, "-")
                .replace(/\//g, "_")
                .replace(/=+$/, "");

            const response = await gmail.users.messages.send({
                userId: "me",
                requestBody: { raw: encodedMessage }
            })

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify({
                            success:true,
                            message:"email sent successfully",
                            messageId:response?.data?.id,
                            recipient:to,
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