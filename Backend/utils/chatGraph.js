import { ChatGroq } from "@langchain/groq";
import {
  END,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { SystemMessage } from "@langchain/core/messages";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { getSharedCheckpointer } from "../config/mongoClient.js";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

const llm = new ChatGroq({
  model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  apiKey: process.env.GROQ_API_KEY,
  temperature: 0,
  maxRetries: 2,
});

const chatNode = async (state) => {
  const recentMessages = state.messages.slice(-10);
  const response = await llm.invoke([
    new SystemMessage(
      "You are Automate AI, a concise and helpful assistant. If the user wants to use Gmail, Google Calendar, Instagram, or Web Search tools, remind them to select or create an agent with those tools enabled."
    ),
    ...recentMessages,
  ]);

  return {
    messages: [response],
  };
};

const workflow = new StateGraph(MessagesAnnotation)
  .addNode("chatNode", chatNode)
  .addEdge(START, "chatNode")
  .addEdge("chatNode", END);

let compiledChatGraph = null;

// Compile lazily so Mongoose's shared MongoClient is already connected
export const getChatGraph = () => {
  if (!compiledChatGraph) {
    compiledChatGraph = workflow.compile({
      checkpointer: getSharedCheckpointer(),
    });
  }
  return compiledChatGraph;
};

export default getChatGraph;
