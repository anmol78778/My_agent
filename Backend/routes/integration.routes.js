import express from "express";
import protect from "../middleware/protect.js";
import {
  connectGoogle,
  connectInsta,
  disconnectGoogle,
  disconnectInstagram,
  getIntegrations,
  googleCallback,
  instaCallback,
} from "../controllers/integration.controller.js";

const integrationRouter = express.Router();

integrationRouter.get("/google/connect", protect, connectGoogle);
integrationRouter.get("/google/callback", googleCallback);
integrationRouter.delete("/google/disconnect", protect, disconnectGoogle);

integrationRouter.get("/instagram/connect", protect, connectInsta);
integrationRouter.get("/instagram/callback", instaCallback);
integrationRouter.delete("/instagram/disconnect", protect, disconnectInstagram);

integrationRouter.get("/all", protect, getIntegrations);

export default integrationRouter;
