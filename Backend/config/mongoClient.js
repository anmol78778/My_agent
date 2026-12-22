import mongoose from "mongoose";
import { MongoDBSaver } from "@langchain/langgraph-checkpoint-mongodb";

let cachedSaver = null;

// Reuse Mongoose's already-connected native MongoClient so the backend opens
// ONE single Atlas pool instead of two separate pools (eliminates cold 20s+ connects)
export const getSharedMongoClient = () => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("MongoDB connection is not ready yet");
  }
  return mongoose.connection.getClient();
};

export const getSharedCheckpointer = () => {
  if (!cachedSaver) {
    cachedSaver = new MongoDBSaver({
      client: getSharedMongoClient(),
      dbName: "langgraph",
    });
  }
  return cachedSaver;
};

export const deleteThreadCheckpoints = async (threadId) => {
  if (!threadId) return;
  try {
    const db = getSharedMongoClient().db("langgraph");
    await Promise.all([
      db.collection("checkpoints").deleteMany({ thread_id: threadId }),
      db.collection("checkpoint_writes").deleteMany({ thread_id: threadId }),
    ]);
  } catch (error) {
    console.warn("Could not clean LangGraph checkpoints:", error.message);
  }
};

export const closeSharedMongoClient = async () => {
  cachedSaver = null;
  // Mongoose owns the underlying client lifecycle and closes it in mongoose.connection.close()
};
