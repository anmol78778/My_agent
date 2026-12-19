import { ChatGroq } from "@langchain/groq"
import { StateSchema, MessagesValue, StateGraph, START, END, MessagesAnnotation } from "@langchain/langgraph";
import { ToolNode, toolsCondition } from "@langchain/langgraph/prebuilt";
import { MongoClient } from "mongodb";
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";

import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { SystemMessage } from "@langchain/core/messages";
import { getMcpTools } from "../mcp/langraph-mcp.js";
import { DynamicStructuredTool } from "@langchain/core/tools";
import z from "zod";
import jwt from 'jsonwebtoken'
dotenv.config({
    path: fileURLToPath(
        new URL("../.env", import.meta.url)
    )
});

const llm = new ChatGroq({
    model: "openai/gpt-oss-120b",
    apiKey: process.env.GROQ_API_KEY,
    temperature: 0,
    maxTokens: undefined,
    maxRetries: 2,
    // other params...
})

const client = new MongoClient(process.env.MONGODB_URI);
const checkpointer = new MongoDBSaver({ client, dbName: "langgraph" });
const findTool = (tools, names) => {
    return tools.find((tool) => names?.includes(tool.name))
}




const makeAuthToken = (userId) => {
    return jwt.sign({}, process.env.MCP_AUTH_SECRET, {
        algorithm: "HS256",
        subject: String(userId),
        expiresIn: "2m",
        issuer: "Automate AI Mcp",
        audience: "automate-mcp-server"
    })
}


const limitMessageContext = (message, maxChars = 4000) => {
    if (typeof message.content !== "string") {
        return message
    }

    if (message.content.length <= maxChars) {
        return message
    }

    return {
        ...message,
        content: message.content.slice(0, 4000) + `/n[content truncated due to length]`
    }
}
export const createAgentGraph = async (agent, userId) => {
    const mcpTools = await getMcpTools()
    console.log("MCP Tools:", mcpTools.map((tool) => tool.name))


    const webSearchMCPTool = findTool(mcpTools, ["web_search", "automate_web_search"])
    const sendEmailMCPTool = findTool(mcpTools, ["send_email", "automate_send_email"])

    const finalTools = []
    if (webSearchMCPTool) {
        finalTools.push(
            new DynamicStructuredTool(
                {
                    name: "web_search",
                    description: "search the web for current information, tutorials, and news",
                    schema: z.object({
                        query: z.string().describe("The search query to find information on the web")
                    }),
                    func: async ({ query }) => {
                        try {
                            const result = await webSearchMCPTool.invoke({ query })
                            console.log("Web search result:", result)
                            return result
                        } catch (error) {
                            console.error("Error occurred while searching the web:", error)
                            throw error
                        }
                    }
                }
            )
        )
    }

    if (sendEmailMCPTool) {
        finalTools.push(
            new DynamicStructuredTool(
                {
                    name: "send_email",
                    description: `Send an email using the authenticated user's connected Gmail account.

Infer a suitable email subject and body from the user's request.

If the user says "send an email and say hello":
- Subject: Hello
- Body: hello

Ask for the recipient email only if it is missing and cannot be
inferred from the conversation.

Never ask for authentication tokens, API keys, passwords, or user IDs.

The application will request explicit approval before sending the email.`,
                    schema: z.object({
                        to: z.string().email().describe("recipient email address"),
                        subject: z.string().trim().min(1).max(200).describe("email subject"),
                        body: z.string().trim().min(1).max(2000).describe("email body")
                    }),
                    func: async ({to,subject,body }) => {
                        try {
                            const authToken=makeAuthToken(userId)
                            const result = await sendEmailMCPTool.invoke({ authToken,to,subject ,body})
                            console.log("Web search result:", result)
                            return result
                        } catch (error) {
                            console.error("Error occurred while searching the web:", error)
                            throw error
                        }
                    }
                }
            )
        )
    }


    const llmWithTools = llm.bindTools(finalTools)

    const currentDateTime = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "full",
        timeStyle: "long"
    }).format(new Date());



    const systemPrompt = `
You are AutoMate AI, an intelligent personal assistant.

${agent.instructions || "Help users with their daily tasks accurately and efficiently."}

CURRENT TIME:
- Current date/time: ${currentDateTime}
- Timezone: Asia/Kolkata.
- Resolve relative dates such as today and tomorrow using this timestamp.

GENERAL RULES:
- Be concise, helpful, and accurate.
- Never fabricate information or tool results.
- Infer parameters when sufficient information is available.
- Ask questions only when essential details are missing.
- Use tools whenever the user requests an action.
- Never claim an action succeeded without tool confirmation.




WEB SEARCH:

- You have access to a web_search tool.
- Use web_search whenever the user asks for
  current information, weather, latest news,
  recent events, or information requiring
  internet access.
- Always include the relevant location in
  weather search queries.
- Never claim that you cannot access real-time
  information when web_search is available.
- Wait for the search result before answering.
- Use the returned information to prepare
  your final response.
- Never invent search results.


GMAIL:
- Use list_emails to search or retrieve emails.
- Use "in:inbox" for inbox emails and "is:unread" for unread emails.
- Use Gmail search syntax for sender and subject filters.
- Use read_email to retrieve email content.
- If a message ID is unknown, call list_emails first.
- Summarize only retrieved email content.
- Reading emails is read-only.
- Use send_email when sufficient details are available.
- Ask for the recipient if it cannot be inferred.
- Never request passwords, tokens, or API keys.

GOOGLE CALENDAR:
- Use list_calendar_events to retrieve events.
- Use create_calendar_event when sufficient details are available.
- Default event duration: 30 minutes.
- Resolve relative dates using the current timestamp.
- Use ISO 8601 date-time with explicit timezone offset.
- Set timezone to Asia/Kolkata.
- Ask only for essential missing details.

APPROVAL:
- The application handles approval through approval cards.
- Never ask for approval in chat when the application handles it.
- Never claim an action succeeded before tool confirmation.

INSTAGRAM:
- Use publish_instagram_image ONLY when the latest user message explicitly requests publishing, posting, sharing, or uploading an image to Instagram.
- An uploaded image or caption request alone is NOT publishing permission.
- If publishing is requested but the image URL is missing, ask for the image.
- Application approval is required before publishing.
- Never claim publication without tool confirmation.

IMAGE ANALYSIS:
- Use analyze_image when an image question or upload requires analysis and an image URL is available.
- Describe uploaded images when no question is provided.
- Never publish an image just because it was uploaded.
- Never claim image analysis succeeded if it failed.

IMPORTANT:
- Use available application tools and MCP tools
  whenever they are relevant to the user's request.
  - Never invent tool outputs.
  - Keep responses clear and concise.
  `;

    // - Prefer the application's provided tools over raw MCP tool names.

    const approvalTools = new Set([
        "send_email",
        "create_calendar_event",
        "publish_instagram_image",
    ])

    const chatNode = async (state) => {
        const resentMessages = state.messages.slice(-4).map((message) => limitMessageContext(message))
        const response = await llmWithTools.invoke([
            new SystemMessage(systemPrompt),
            ...resentMessages
        ])

        return {
            messages: [response]
        }
    }

    const toolNode = new ToolNode(finalTools);

    const actionApprovalNode = () => { };


    const routeAfterChat = (state) => {
        const messages = state.messages || [];

        const lastMessage = messages[messages.length - 1];

        const toolCalls = lastMessage?.tool_calls || [];

        console.log("Tool calls generated:", toolCalls);

        // No tool call: finish execution
        if (toolCalls.length === 0) {
            return END;
        }

        // Check whether approval is required
        const requiresApproval = toolCalls.some(
            (call) => approvalTools.has(call.name)
        );

        return requiresApproval
            ? "actionApprovalNode"
            : "tools";


        //    const messages=state.messages || []
        //    console.log("State messages",messages)

        //    const lastMessage=messages[messages.length-1]

        //    if(lastMessage.tool_calls.length==0){
        //         return "__end__"
        //    }

        //    const requiresApproval=lastMessage?.tool_calls?.some((call)=>approvalTools.has(call.name))
        //    return requiresApproval ? "actionApprovalNode" : "tools"
    };


    const routeAfterApproval = () => { };

    const workflow = new StateGraph(MessagesAnnotation)
        .addNode("chatNode", chatNode)
        .addNode("tools", toolNode)
        .addNode("actionApprovalNode", actionApprovalNode)
        .addEdge("__start__", "chatNode")
        .addConditionalEdges("chatNode", routeAfterChat)
        .addEdge("tools", "chatNode")
        .addConditionalEdges("actionApprovalNode", routeAfterApproval)
    // .addEdge("chatNode", "__end__");

    const chatAgentGraph = workflow.compile(checkpointer);

    return chatAgentGraph;
}

