import express from "express";
import {
  login,
  logout,
  logoutAllDevices,
  me,
  refreshSession,
  updateProfile,
} from "../controllers/auth.controller.js";
import protect from "../middleware/protect.js";
import { createRateLimiter } from "../middleware/security.js";

const authRouter = express.Router();

const loginLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  message: "Too many login attempts. Please wait a minute and try again.",
});

authRouter.post("/login", loginLimiter, login);
authRouter.post("/refresh", refreshSession);
authRouter.post("/logout", logout);
authRouter.post("/logout-all", protect, logoutAllDevices);
authRouter.get("/me", protect, me);
authRouter.patch("/profile", protect, updateProfile);

export default authRouter;
