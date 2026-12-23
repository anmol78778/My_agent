import {
  END,
  MessagesAnnotation,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { SystemMessage } from "@langchain/core/messages";
import { getSharedCheckpointer } from "../config/mongoClient.js";
import { invokeWithFallback } from "../config/llm.js";

const chatNode = async (state) => {
  const recentMessages = state.messages.slice(-8);
  const response = await invokeWithFallback([
    new SystemMessage(
      "You are Automate AI, a concise and helpful assistant. If the user wants to use Gmail, Google Calendar, Google Drive, Instagram, or Web Search tools, remind them to select or create an agent with those tools enabled."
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
