import express from "express";
import dotenv from "dotenv";
dotenv.config();

import cors from "cors";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import connectDb from "./config/db.js";
import { appCache, closeCache } from "./config/cache.js";
import { closeSharedMongoClient } from "./config/mongoClient.js";
import { getMcpTools } from "./mcp/langraph-mcp.js";
import authRouter from "./routes/auth.routes.js";
import agentRouter from "./routes/agent.routes.js";
import chatRouter from "./routes/chat.routes.js";
import integrationRouter from "./routes/integration.routes.js";
import activityRouter from "./routes/activity.routes.js";
import executionRouter from "./routes/execution.routes.js";
import knowledgeRouter from "./routes/knowledge.routes.js";
import {
  createRateLimiter,
  gzipCompression,
  requestLogger,
  securityHeaders,
} from "./middleware/security.js";

const app = express();
const PORT = Number(process.env.PORT) || 8000;

app.disable("x-powered-by");
// Trust first reverse proxy (Render, Railway, Cloudflare, Nginx) for client IPs & HTTPS cookies
app.set("trust proxy", 1);
app.use(securityHeaders);
app.use(requestLogger);
app.use(gzipCompression);

const allowedOrigins = (
  process.env.FRONTEND_URL || 
  "http://localhost:5173,https://aiautomation-tau.vercel.app"
)
  .split(",")
  .map((url) => url.trim().replace(/\/+$/, ""))
  .filter(Boolean);

// Always allow local Vite dev server during local development
if (
  process.env.NODE_ENV !== "production" &&
  !allowedOrigins.includes("http://localhost:5173")
) {
  allowedOrigins.push("http://localhost:5173");
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow same-origin / server-to-server / curl requests with no Origin header
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/+$/, "");
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: "Too many auth attempts. Please wait a minute and try again.",
});

const chatLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 40,
  message: "Too many chat requests. Please wait a moment and try again.",
});

app.get("/", (req, res) => {
  res.status(200).send("Backend is working!");
});

app.get("/health", (req, res) => {
  const dbStateMap = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };
  const readyState = mongoose.connection.readyState;
  res.status(readyState === 1 ? 200 : 503).json({
    success: readyState === 1,
    status: readyState === 1 ? "ok" : "degraded",
    database: dbStateMap[readyState] || "unknown",
    cache: appCache.stats(),
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get("/test", (req, res) => {
  res.status(200).json({
    success: true,
    message: "API connection successful!",
  });
});

app.use("/api/auth", authLimiter, authRouter);
app.use("/api/agent", agentRouter);
app.use("/api/chat", chatLimiter, chatRouter);
app.use("/api/integrations", integrationRouter);
app.use("/api/activity", activityRouter);
app.use("/api/executions", executionRouter);
app.use("/api/knowledge", knowledgeRouter);

// Consistent JSON 404 handler for unknown API routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// Global error handler (Express 5)
app.use((err, req, res, _next) => {
  console.error("[ERROR]", req.method, req.originalUrl, err);
  res.status(err.status || 500).json({
    success: false,
    message:
      process.env.NODE_ENV === "production"
        ? "Internal server error"
        : err.message || "Internal server error",
  });
});

let httpServer;

const shutdown = async (signal) => {
  console.log(`\nReceived ${signal}. Closing server gracefully...`);
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
  await Promise.allSettled([
    mongoose.connection.close(),
    closeSharedMongoClient(),
    closeCache(),
  ]);
  process.exit(0);
};

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

const startServer = async () => {
  try {
    await connectDb();
    httpServer = app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
      // Warm up MCP stdio server in the background so first agent chat is instant
      getMcpTools().catch((err) => {
        console.warn("MCP warmup warning:", err.message);
      });
    });
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
};

startServer();
