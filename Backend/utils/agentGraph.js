import { ChatGroq } from "@langchain/groq"
import { StateSchema, MessagesValue, StateGraph, START, END, MessagesAnnotation } from "@langchain/langgraph";
import { ToolNode,toolsCondition } from "@langchain/langgraph/prebuilt";
import { MongoClient } from "mongodb";
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";

import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { SystemMessage } from "@langchain/core/messages";
import { getMcpTools } from "../mcp/langraph-mcp.js";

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
const checkpointer = new MongoDBSaver({ client,dbName: "langgraph" });

export const createAgentGraph = async (agent,userId)=>{
   const mcpTools=await getMcpTools()
   console.log("MCP Tools:",mcpTools.map((tool)=>tool.name))
   const llmWithTools=llm.bindTools(mcpTools)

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
- Prefer the application's provided tools over raw MCP tool names.
- Never invent tool outputs.
- Keep responses clear and concise.
`;


const approvalTools=new set([
    "send_email",
    "create_calendar_event",
    "publish_instagram_image",
])

const chatNode=async (state)=>{
    const response=await llmWithTools.invoke([
          new SystemMessage(systemPrompt),
          ...state.messages
    ])

    return {
        messages:[response]
    }
}

const toolNode = new ToolNode(mcpTools);

const actionApprovalNode = () => {};


const routeAfterChat = (state) => {
       const messages=state.messages || []
       console.log("State messages",messages)
       const lastMessage=messages[messages.length-1]
       if(lastMessage.tool_calls.length==0){
            return "__end__"
       }

       const requiresApproval=lastMessage?.tool_calls?.some((call)=>approvalTools.has(call.name))
       return requiresApproval ? "actionApprovalNode" : "tools"
};


const routeAfterApproval = () => {};

const workflow = new StateGraph(MessagesAnnotation)
  .addNode("chatNode", chatNode)
  .addNode("tools", toolNode)
  .addNode("actionApprovalNode", actionApprovalNode)
  .addEdge("__start__", "chatNode")
  .addConditionalEdges("chatNode", routeAfterChat)
  .addEdge("tools", "chatNode")
  .addConditionalEdges("actionApprovalNode", routeAfterApproval)
  .addEdge("chatNode", "__end__");

const chatAgentGraph = workflow.compile(checkpointer);

return chatAgentGraph;
}

