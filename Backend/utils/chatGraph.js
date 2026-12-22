import { ChatGroq } from "@langchain/groq";
import {
  END,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { MongoClient } from "mongodb";
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";
import { SystemMessage } from "@langchain/core/messages";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
});

const llm = new ChatGroq({
  model: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  apiKey: process.env.GROQ_API_KEY,
  temperature: 0,
  maxRetries: 2,
});

const client = new MongoClient(process.env.MONGODB_URI, {
  family: 4,
  serverSelectionTimeoutMS: 20000,
  connectTimeoutMS: 20000,
});
const checkpointer = new MongoDBSaver({ client, dbName: "langgraph" });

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

const chatGraph = workflow.compile({ checkpointer });

export default chatGraph;
