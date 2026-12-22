import express from "express";
import dotenv from "dotenv";
dotenv.config();

import cors from "cors";
import cookieParser from "cookie-parser";
import connectDb from "./config/db.js";
import authRouter from "./routes/auth.routes.js";
import agentRouter from "./routes/agent.routes.js";
import chatRouter from "./routes/chat.routes.js";
import integrationRouter from "./routes/integration.routes.js";

const app = express();
const PORT = Number(process.env.PORT) || 8000;

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.status(200).send("Backend is working!");
});

app.get("/health", (req, res) => {
  res.status(200).json({
    success: true,
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

app.get("/test", (req, res) => {
  res.status(200).json({
    success: true,
    message: "API connection successful!",
  });
});

app.use("/api/auth", authRouter);
app.use("/api/agent", agentRouter);
app.use("/api/chat", chatRouter);
app.use("/api/integrations", integrationRouter);

const startServer = async () => {
  try {
    await connectDb();
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
};

startServer();
