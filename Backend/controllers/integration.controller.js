import jwt from "jsonwebtoken";
import axios from "axios";
import { google } from "googleapis";
import {
  createGoogleOAuthClient,
  GOOGLE_SCOPES,
} from "../config/googleOAuth.js";
import Integration from "../models/integration.model.js";
import { decrypt, encrypt } from "../config/encrypt-decrypt.js";
import {
  appCache,
  CACHE_KEYS,
  invalidateUserIntegrations,
} from "../config/cache.js";
import {
  DEFAULT_INSTAGRAM_GRAPH_VERSION,
  isGoogleOAuthConfigured,
  isInstagramOAuthConfigured,
  SERVICES,
} from "../config/constants.js";

const INTEGRATIONS_CACHE_TTL_MS = 60_000;

const INSTAGRAM_SCOPES = [
  "instagram_basic",
  "instagram_content_publish",
  "pages_show_list",
  "pages_read_engagement",
];

const getFrontendUrl = () =>
  (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");

const getGraphVersion = () =>
  (process.env.INSTAGRAM_GRAPH_VERSION || DEFAULT_INSTAGRAM_GRAPH_VERSION)
    .trim()
    .toLowerCase();

const redirectIntegrations = (res, params) => {
  const query = new URLSearchParams(params).toString();
  return res.redirect(`${getFrontendUrl()}/integrations?${query}`);
};

const verifyOAuthState = (state, expectedPurpose) => {
  if (!state || typeof state !== "string") {
    throw new Error("Missing OAuth state");
  }
  const decoded = jwt.verify(state, process.env.JWT_SECRET);
  if (decoded.purpose !== expectedPurpose || !decoded.userId) {
    throw new Error("Invalid OAuth state");
  }
  return decoded.userId;
};

export const connectGoogle = async (req, res) => {
  try {
    if (!isGoogleOAuthConfigured()) {
      return res.status(503).json({
        success: false,
        message:
          "Google OAuth is not configured. Missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or GOOGLE_REDIRECT_URI.",
      });
    }

    const userId = req.user._id;
    const state = jwt.sign(
      { userId: String(userId), purpose: "google-oauth" },
      process.env.JWT_SECRET,
      { expiresIn: "10m" }
    );

    const oauthClient = createGoogleOAuthClient();
    const url = oauthClient.generateAuthUrl({
      access_type: "offline",
      scope: GOOGLE_SCOPES,
      state,
      prompt: "consent",
      include_granted_scopes: true,
    });

    return res.status(200).json({
      success: true,
      url,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Connect Google error: ${error.message}`,
    });
  }
};

export const googleCallback = async (req, res) => {
  try {
    const { code, state, error } = req.query;

    if (error) {
      return redirectIntegrations(res, {
        google: "error",
        reason: String(error),
      });
    }

    if (!code) {
      return redirectIntegrations(res, {
        google: "error",
        reason: "missing_code",
      });
    }

    const userId = verifyOAuthState(state, "google-oauth");
    const oauthClient = createGoogleOAuthClient();
    const { tokens } = await oauthClient.getToken(String(code));
    oauthClient.setCredentials(tokens);

    const oauth2 = google.oauth2({
      version: "v2",
      auth: oauthClient,
    });

    const { data: profile } = await oauth2.userinfo.get();
    if (!profile?.id || !profile?.email) {
      return redirectIntegrations(res, {
        google: "error",
        reason: "unable_to_identify_account",
      });
    }

    // Ensure user has a single active Google integration record
    const filter = {
      userId,
      provider: "google",
      providerAccountId: String(profile.id),
    };

    let connection = await Integration.findOne(filter).select(
      "+tokens.accessToken +tokens.refreshToken"
    );

    if (!connection) {
      connection = new Integration({
        ...filter,
        services: [],
        tokens: {},
      });
    }

    // Remove legacy typo 'google_calender' and normalize to 'google_calendar'
    const normalizedExisting = (connection.services || []).map((svc) =>
      svc === "google_calender" ? SERVICES.GOOGLE_CALENDAR : svc
    );
    connection.services = [
      ...new Set([
        ...normalizedExisting,
        SERVICES.GMAIL,
        SERVICES.GOOGLE_CALENDAR,
        SERVICES.GOOGLE_DRIVE,
      ]),
    ];

    connection.account = {
      ...(connection.account?.toObject?.() || {}),
      email: profile.email,
      displayName: profile.name || profile.email,
      profilePicture: profile.picture || "",
    };

    connection.scopes = tokens.scope ? tokens.scope.split(" ") : GOOGLE_SCOPES;

    if (tokens.access_token) {
      connection.tokens.accessToken = encrypt(tokens.access_token);
    }

    if (tokens.refresh_token) {
      connection.tokens.refreshToken = encrypt(tokens.refresh_token);
    }

    if (tokens.expiry_date) {
      connection.tokens.expiresAt = new Date(tokens.expiry_date);
    }

    connection.status = "connected";
    connection.connectedAt = new Date();
    await connection.save();
    invalidateUserIntegrations(userId);

    return redirectIntegrations(res, { google: "connected" });
  } catch (error) {
    console.error("Google OAuth callback error:", error);
    return redirectIntegrations(res, {
      google: "error",
      reason: "callback_failed",
    });
  }
};

export const connectInsta = async (req, res) => {
  try {
    if (!isInstagramOAuthConfigured()) {
      return res.status(503).json({
        success: false,
        message:
          "Instagram OAuth is not configured yet. Please add INSTAGRAM_APP_ID, INSTAGRAM_APP_SECRET, and INSTAGRAM_REDIRECT_URI to Backend/.env.",
      });
    }

    const userId = req.user._id;
    const state = jwt.sign(
      { userId: String(userId), purpose: "instagram-oauth" },
      process.env.JWT_SECRET,
      { expiresIn: "10m" }
    );

    const params = new URLSearchParams({
      client_id: process.env.INSTAGRAM_APP_ID,
      redirect_uri: process.env.INSTAGRAM_REDIRECT_URI,
      response_type: "code",
      state,
    });

    if (process.env.INSTAGRAM_CONFIG_ID) {
      // Meta Business Login configuration flow
      params.set("config_id", process.env.INSTAGRAM_CONFIG_ID);
      params.set("override_default_response_type", "true");
    } else {
      // Standard Meta OAuth flow with scopes
      params.set("scope", INSTAGRAM_SCOPES.join(","));
      params.set("auth_type", "rerequest");
    }

    const graphVersion = getGraphVersion();
    const url = `https://www.facebook.com/${graphVersion}/dialog/oauth?${params.toString()}`;

    return res.status(200).json({
      success: true,
      url,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Connect Instagram error: ${error.message}`,
    });
  }
};

const resolveInstagramBusinessAccount = async (graphVersion, accessToken) => {
  // Strategy 1: Business Manager assigned Instagram accounts
  try {
    const assignedResp = await axios.get(
      `https://graph.facebook.com/${graphVersion}/me/assigned_instagram_accounts`,
      {
        params: {
          fields: "id,username,name,profile_picture_url",
          access_token: accessToken,
        },
        timeout: 15000,
      }
    );
    const assigned = assignedResp?.data?.data || [];
    if (assigned.length > 0 && assigned[0]?.id) {
      return { account: assigned[0], pageId: null };
    }
  } catch {
    // Fall through to Page-linked lookup
  }

  // Strategy 2: Facebook Pages with linked instagram_business_account
  const pagesResp = await axios.get(
    `https://graph.facebook.com/${graphVersion}/me/accounts`,
    {
      params: {
        fields:
          "id,name,instagram_business_account{id,username,name,profile_picture_url}",
        access_token: accessToken,
      },
      timeout: 15000,
    }
  );

  const pages = pagesResp?.data?.data || [];
  const pageWithIg = pages.find((page) => page?.instagram_business_account?.id);

  if (pageWithIg?.instagram_business_account) {
    return {
      account: pageWithIg.instagram_business_account,
      pageId: pageWithIg.id,
      pageName: pageWithIg.name,
    };
  }

  return null;
};

export const instaCallback = async (req, res) => {
  try {
    const { code, state, error } = req.query;

    if (error) {
      return redirectIntegrations(res, {
        instagram: "error",
        reason: String(error),
      });
    }

    if (!code) {
      return redirectIntegrations(res, {
        instagram: "error",
        reason: "missing_code",
      });
    }

    if (!isInstagramOAuthConfigured()) {
      return redirectIntegrations(res, {
        instagram: "error",
        reason: "not_configured",
      });
    }

    const userId = verifyOAuthState(state, "instagram-oauth");
    const graphVersion = getGraphVersion();

    // 1. Exchange authorization code for short-lived user token
    const tokenResponse = await axios.get(
      `https://graph.facebook.com/${graphVersion}/oauth/access_token`,
      {
        params: {
          client_id: process.env.INSTAGRAM_APP_ID,
          client_secret: process.env.INSTAGRAM_APP_SECRET,
          redirect_uri: process.env.INSTAGRAM_REDIRECT_URI,
          code: String(code),
        },
        timeout: 15000,
      }
    );

    const shortLivedToken = tokenResponse?.data?.access_token;
    if (!shortLivedToken) {
      return redirectIntegrations(res, {
        instagram: "error",
        reason: "missing_access_token",
      });
    }

    // 2. Exchange short-lived token for a long-lived user token (~60 days)
    let userAccessToken = shortLivedToken;
    let expiresAt = tokenResponse?.data?.expires_in
      ? new Date(Date.now() + Number(tokenResponse.data.expires_in) * 1000)
      : null;

    try {
      const longLivedResp = await axios.get(
        `https://graph.facebook.com/${graphVersion}/oauth/access_token`,
        {
          params: {
            grant_type: "fb_exchange_token",
            client_id: process.env.INSTAGRAM_APP_ID,
            client_secret: process.env.INSTAGRAM_APP_SECRET,
            fb_exchange_token: shortLivedToken,
          },
          timeout: 15000,
        }
      );

      if (longLivedResp?.data?.access_token) {
        userAccessToken = longLivedResp.data.access_token;
        if (longLivedResp.data.expires_in) {
          expiresAt = new Date(
            Date.now() + Number(longLivedResp.data.expires_in) * 1000
          );
        }
      }
    } catch (exchangeError) {
      console.warn(
        "Could not exchange Instagram token for long-lived token, keeping short-lived token:",
        exchangeError?.response?.data || exchangeError.message
      );
    }

    // 3. Resolve Instagram Business/Creator Account ID
    const resolved = await resolveInstagramBusinessAccount(
      graphVersion,
      userAccessToken
    );

    if (!resolved?.account?.id) {
      return redirectIntegrations(res, {
        instagram: "error",
        reason: "no_business_account",
      });
    }

    const { account: igBasic, pageId, pageName } = resolved;

    // 4. Fetch full profile details
    let profile = igBasic;
    try {
      const profileResp = await axios.get(
        `https://graph.facebook.com/${graphVersion}/${igBasic.id}`,
        {
          params: {
            fields: "id,username,name,profile_picture_url",
            access_token: userAccessToken,
          },
          timeout: 15000,
        }
      );
      if (profileResp?.data?.id) {
        profile = profileResp.data;
      }
    } catch {
      // Fall back to basic account object returned above
    }

    const filter = {
      userId,
      provider: "instagram",
      providerAccountId: String(profile.id),
    };

    let connection = await Integration.findOne(filter).select(
      "+tokens.accessToken"
    );

    if (!connection) {
      connection = new Integration({
        ...filter,
        services: [],
        tokens: {},
      });
    }

    connection.services = [
      ...new Set([...(connection.services || []), SERVICES.INSTAGRAM]),
    ];

    connection.account = {
      ...(connection.account?.toObject?.() || {}),
      username: profile.username || "",
      displayName: profile.name || profile.username || "Instagram Account",
      profilePicture: profile.profile_picture_url || "",
    };

    connection.scopes = INSTAGRAM_SCOPES;
    connection.tokens.accessToken = encrypt(userAccessToken);
    connection.tokens.expiresAt = expiresAt;
    connection.status = "connected";
    connection.connectedAt = new Date();
    connection.metadata = {
      ...(connection.metadata || {}),
      graphVersion,
      ...(pageId ? { pageId, pageName } : {}),
    };

    await connection.save();
    invalidateUserIntegrations(userId);

    return redirectIntegrations(res, { instagram: "connected" });
  } catch (error) {
    console.error(
      "Instagram OAuth callback error:",
      error?.response?.data || error
    );
    return redirectIntegrations(res, {
      instagram: "error",
      reason: "callback_failed",
    });
  }
};

export const getIntegrations = async (req, res) => {
  try {
    const userId = req.user._id;
    const payload = await appCache.getOrSet(
      CACHE_KEYS.integrations(String(userId)),
      INTEGRATIONS_CACHE_TTL_MS,
      async () => {
        const integrations = await Integration.find({
          userId,
          status: "connected",
        })
          .select("-tokens.accessToken -tokens.refreshToken")
          .read("secondaryPreferred")
          .lean();

        const googleConnection = integrations.find(
          (item) => item.provider === "google"
        );
        const instagramConnection = integrations.find(
          (item) => item.provider === "instagram"
        );

        const googleServices = googleConnection?.services || [];
        const calendarConnected =
          googleServices.includes(SERVICES.GOOGLE_CALENDAR) ||
          googleServices.includes("google_calender");

        const instagramExpired =
          instagramConnection?.tokens?.expiresAt &&
          new Date(instagramConnection.tokens.expiresAt) < new Date();

        return {
          success: true,
          configured: {
            google: isGoogleOAuthConfigured(),
            instagram: isInstagramOAuthConfigured(),
          },
          integrations: {
            gmail: {
              connected: googleServices.includes(SERVICES.GMAIL),
              email: googleConnection?.account?.email || null,
              displayName: googleConnection?.account?.displayName || null,
              profilePicture: googleConnection?.account?.profilePicture || null,
              connectedAt: googleConnection?.connectedAt || null,
              status: googleConnection?.status || "disconnected",
            },
            google_calendar: {
              connected: calendarConnected,
              email: googleConnection?.account?.email || null,
              displayName: googleConnection?.account?.displayName || null,
              profilePicture: googleConnection?.account?.profilePicture || null,
              connectedAt: googleConnection?.connectedAt || null,
              status: googleConnection?.status || "disconnected",
            },
            google_drive: {
              connected: googleServices.includes(SERVICES.GOOGLE_DRIVE),
              email: googleConnection?.account?.email || null,
              displayName: googleConnection?.account?.displayName || null,
              profilePicture: googleConnection?.account?.profilePicture || null,
              connectedAt: googleConnection?.connectedAt || null,
              status: googleConnection?.status || "disconnected",
            },
            instagram: {
              connected:
                Boolean(
                  instagramConnection?.services?.includes(SERVICES.INSTAGRAM)
                ) && !instagramExpired,
              username: instagramConnection?.account?.username || null,
              displayName: instagramConnection?.account?.displayName || null,
              profilePicture:
                instagramConnection?.account?.profilePicture || null,
              connectedAt: instagramConnection?.connectedAt || null,
              status: instagramConnection?.status || "disconnected",
            },
          },
        };
      }
    );

    return res.status(200).json(payload);
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Get integrations error: ${error.message}`,
    });
  }
};

export const disconnectGoogle = async (req, res) => {
  try {
    const userId = req.user._id;
    const connection = await Integration.findOne({
      userId,
      provider: "google",
    }).select("+tokens.accessToken +tokens.refreshToken");

    if (!connection) {
      return res.status(404).json({ message: "Google connection not found" });
    }

    // Best-effort token revocation on Google side
    try {
      const tokenToRevoke =
        connection.tokens?.refreshToken || connection.tokens?.accessToken;
      if (tokenToRevoke) {
        const oauthClient = createGoogleOAuthClient();
        await oauthClient.revokeToken(decrypt(tokenToRevoke));
      }
    } catch {
      // Non-fatal: still delete local credentials
    }

    await Integration.deleteMany({ userId, provider: "google" });
    invalidateUserIntegrations(userId);

    return res.status(200).json({
      success: true,
      message: "Google disconnected successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Google disconnect failed: ${error.message}`,
    });
  }
};

export const disconnectInstagram = async (req, res) => {
  try {
    const userId = req.user._id;
    const connection = await Integration.findOne({
      userId,
      provider: "instagram",
    });

    if (!connection) {
      return res
        .status(404)
        .json({ message: "Instagram connection not found" });
    }

    await Integration.deleteMany({ userId, provider: "instagram" });
    invalidateUserIntegrations(userId);

    return res.status(200).json({
      success: true,
      message: "Instagram disconnected successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Instagram disconnect failed: ${error.message}`,
    });
  }
};
