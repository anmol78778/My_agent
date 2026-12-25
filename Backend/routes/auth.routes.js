import express from "express";
import {
  checkUsernameAvailability,
  getProfile,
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
authRouter.get("/profile", protect, getProfile);
authRouter.get("/username-available", protect, checkUsernameAvailability);
authRouter.patch("/profile", protect, updateProfile);

export default authRouter;
