import { MongoClient } from "mongodb";
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";

dotenv.config({
  path: fileURLToPath(new URL("../.env", import.meta.url)),
  quiet: true,
});

// Single shared MongoClient & checkpointer reused by both chatGraph and agentGraph
// (reduces Atlas connection usage by 50% compared to one client per graph)
export const sharedMongoClient = new MongoClient(process.env.MONGODB_URI, {
  family: 4,
  serverSelectionTimeoutMS: 20000,
  connectTimeoutMS: 20000,
  maxPoolSize: 10,
  minPoolSize: 1,
  maxIdleTimeMS: 30000,
});

export const sharedCheckpointer = new MongoDBSaver({
  client: sharedMongoClient,
  dbName: "langgraph",
});

export const deleteThreadCheckpoints = async (threadId) => {
  if (!threadId) return;
  try {
    const db = sharedMongoClient.db("langgraph");
    await Promise.all([
      db.collection("checkpoints").deleteMany({ thread_id: threadId }),
      db.collection("checkpoint_writes").deleteMany({ thread_id: threadId }),
    ]);
  } catch (error) {
    console.warn("Could not clean LangGraph checkpoints:", error.message);
  }
};

export const closeSharedMongoClient = async () => {
  try {
    await sharedMongoClient.close();
  } catch {
    // Ignore close errors during shutdown
  }
};
