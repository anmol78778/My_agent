import { getAuth } from "firebase-admin/auth";
import { app } from "../config/firebase.js";
import { appCache, CACHE_KEYS } from "../config/cache.js";
import User from "../models/user.model.js";
import Agent from "../models/agent.model.js";
import Conversation from "../models/conversation.model.js";
import Integration from "../models/integration.model.js";
import ActionLog from "../models/actionLog.model.js";
import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  verifyRefreshToken,
} from "../config/authTokens.js";

const USERNAME_REGEX = /^[a-z0-9](?:[a-z0-9._]{1,28}[a-z0-9])?$/;
const RASTER_DATA_URL_REGEX =
  /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const PHONE_REGEX = /^[+]?[0-9\s\-().]{4,24}$/;
const ALLOWED_COVER_PRESETS = new Set([
  "preset:aurora",
  "preset:midnight",
  "preset:ocean",
  "preset:sunset",
  "preset:emerald",
  "preset:graphite",
]);

const MAX_AVATAR_LENGTH = 350_000;
const MAX_COVER_LENGTH = 650_000;

const USER_LIGHT_SELECT =
  "_id firebaseUid name username email profilePicture customProfilePicture customName about statusText location website phone timezone socialLinks authProvider emailVerified role lastLoginAt loginCount createdAt";

const USER_AUTH_SELECT = `${USER_LIGHT_SELECT} tokenVersion isActive`;

const normalizeUsername = (raw) =>
  String(raw ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();

const isValidHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const validateImageField = (raw, { maxLength, label, allowPresets = false }) => {
  if (typeof raw !== "string") {
    return { valid: false, message: `${label} must be a string` };
  }
  const value = raw.trim();
  if (!value) {
    return { valid: true, value: "" };
  }
  if (allowPresets && ALLOWED_COVER_PRESETS.has(value)) {
    return { valid: true, value };
  }
  if (value.startsWith("data:")) {
    if (value.length > maxLength) {
      return {
        valid: false,
        message: `${label} is too large. Please choose a smaller image.`,
      };
    }
    if (!RASTER_DATA_URL_REGEX.test(value)) {
      return {
        valid: false,
        message: `${label} must be a JPG, PNG, or WebP image.`,
      };
    }
    return { valid: true, value };
  }
  if (value.length > 1000) {
    return { valid: false, message: `${label} URL is too long.` };
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") {
      return {
        valid: false,
        message: `${label} URL must start with https://`,
      };
    }
    return { valid: true, value: parsed.toString() };
  } catch {
    return {
      valid: false,
      message: `${label} must be a valid https:// image URL or uploaded image.`,
    };
  }
};

const mapAuthProvider = (decoded) => {
  const providerId = decoded?.firebase?.sign_in_provider || "";
  if (providerId === "google.com") return "google";
  if (providerId === "password") return "password";
  return "other";
};

const toSafeUser = (user, { includeCover = false } = {}) => ({
  _id: user._id,
  firebaseUid: user.firebaseUid,
  name: user.name,
  username: user.username || "",
  email: user.email,
  profilePicture: user.profilePicture || "",
  customProfilePicture: Boolean(user.customProfilePicture),
  customName: Boolean(user.customName),
  about: user.about || "",
  statusText: user.statusText || "",
  location: user.location || "",
  website: user.website || "",
  phone: user.phone || "",
  timezone: user.timezone || "Asia/Kolkata",
  socialLinks: {
    github: user.socialLinks?.github || "",
    linkedin: user.socialLinks?.linkedin || "",
    twitter: user.socialLinks?.twitter || "",
    instagram: user.socialLinks?.instagram || "",
  },
  ...(includeCover ? { coverPhoto: user.coverPhoto || "" } : {}),
  authProvider: user.authProvider || "google",
  emailVerified: Boolean(user.emailVerified),
  role: user.role || "user",
  lastLoginAt: user.lastLoginAt || null,
  loginCount: user.loginCount || 0,
  createdAt: user.createdAt,
});

export const login = async (req, res) => {
  try {
    const firebaseToken =
      typeof req.body?.token === "string" ? req.body.token.trim() : "";

    if (!firebaseToken) {
      return res.status(400).json({
        success: false,
        message: "Authentication token is required",
      });
    }

    let decoded;
    try {
      // checkRevoked = true ensures revoked Firebase tokens are rejected
      decoded = await getAuth(app).verifyIdToken(firebaseToken, true);
    } catch (verifyErr) {
      const code = verifyErr?.code || "";
      const isRevoked = code === "auth/id-token-revoked";
      const isExpired = code === "auth/id-token-expired";
      return res.status(401).json({
        success: false,
        code: isRevoked
          ? "FIREBASE_TOKEN_REVOKED"
          : isExpired
            ? "FIREBASE_TOKEN_EXPIRED"
            : "INVALID_FIREBASE_TOKEN",
        message: isRevoked
          ? "Your sign-in session was revoked. Please sign in again."
          : isExpired
            ? "Your sign-in token expired. Please try again."
            : "Invalid authentication token. Please sign in again.",
      });
    }

    if (!decoded?.uid || !decoded?.email) {
      return res.status(400).json({
        success: false,
        message: "Unable to verify account email from provider",
      });
    }

    const authProvider = mapAuthProvider(decoded);
    const normalizedEmail = decoded.email.toLowerCase().trim();
    const displayName =
      String(req.body?.name || "").trim() ||
      decoded.name ||
      normalizedEmail.split("@")[0] ||
      "User";

    // Look up by firebaseUid first, fallback to verified email to prevent duplicate-key errors across providers
    let user = await User.findOne({ firebaseUid: decoded.uid });
    if (!user && decoded.email_verified) {
      user = await User.findOne({ email: normalizedEmail });
    }

    if (user && user.isActive === false) {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_DISABLED",
        message: "Your account has been suspended. Please contact support.",
      });
    }

    if (!user) {
      user = await User.create({
        firebaseUid: decoded.uid,
        name: displayName.slice(0, 120),
        email: normalizedEmail,
        profilePicture: decoded.picture || "",
        authProvider,
        emailVerified: Boolean(decoded.email_verified),
        lastLoginAt: new Date(),
        loginCount: 1,
      });
    } else {
      user.firebaseUid = decoded.uid;
      user.email = normalizedEmail;
      if (decoded.name && !user.name && !user.customName) {
        user.name = decoded.name.slice(0, 120);
      } else if (
        !user.customName &&
        req.body?.name &&
        typeof req.body.name === "string" &&
        req.body.name.trim()
      ) {
        user.name = req.body.name.trim().slice(0, 120);
      }
      // Preserve user's custom uploaded/chosen profile picture across logins
      if (decoded.picture && !user.customProfilePicture) {
        user.profilePicture = decoded.picture;
      }
      user.authProvider = authProvider;
      user.emailVerified = Boolean(decoded.email_verified || user.emailVerified);
      user.lastLoginAt = new Date();
      user.loginCount = (user.loginCount || 0) + 1;
      await user.save();
    }

    setAuthCookies(res, user);
    appCache.del(CACHE_KEYS.user(String(user._id)));

    return res.status(200).json({
      success: true,
      user: toSafeUser(user),
    });
  } catch (error) {
    console.error("LOGIN CONTROLLER ERROR:", error);
    return res.status(500).json({
      success: false,
      message: "Login failed. Please try again.",
    });
  }
};

export const refreshSession = async (req, res) => {
  try {
    const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
    if (!refreshToken) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: "NO_REFRESH_TOKEN",
        message: "Please sign in again",
      });
    }

    const decoded = verifyRefreshToken(refreshToken);
    const user = await User.findById(decoded.sub)
      .select(USER_AUTH_SELECT)
      .lean();

    if (!user || user.isActive === false) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: "ACCOUNT_UNAVAILABLE",
        message: "Session is no longer valid",
      });
    }

    if ((user.tokenVersion ?? 0) !== (decoded.ver ?? -1)) {
      clearAuthCookies(res);
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "Session has been revoked. Please sign in again.",
      });
    }

    // Rotate access & refresh cookies cleanly
    setAuthCookies(res, user);
    appCache.del(CACHE_KEYS.user(String(user._id)));

    return res.status(200).json({
      success: true,
      user: toSafeUser(user),
    });
  } catch {
    clearAuthCookies(res);
    return res.status(401).json({
      success: false,
      code: "INVALID_REFRESH_TOKEN",
      message: "Session expired. Please sign in again.",
    });
  }
};

export const logout = async (req, res) => {
  try {
    clearAuthCookies(res);
    return res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Logout error: ${error.message}`,
    });
  }
};

export const logoutAllDevices = async (req, res) => {
  try {
    const userId = req.user._id;
    const updated = await User.findByIdAndUpdate(
      userId,
      { $inc: { tokenVersion: 1 } },
      { new: true }
    )
      .select("firebaseUid")
      .lean();

    appCache.del(CACHE_KEYS.user(String(userId)));

    // Best-effort Firebase refresh token revocation
    if (updated?.firebaseUid) {
      getAuth(app)
        .revokeRefreshTokens(updated.firebaseUid)
        .catch(() => {});
    }

    clearAuthCookies(res);

    return res.status(200).json({
      success: true,
      message: "Signed out from all devices successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Logout all error: ${error.message}`,
    });
  }
};

export const getProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const [user, agentsCount, conversationsCount, integrationsCount, actionsCount] =
      await Promise.all([
        User.findById(userId)
          .select(`${USER_LIGHT_SELECT} +coverPhoto`)
          .read("secondaryPreferred")
          .lean(),
        Agent.countDocuments({ userId }).read("secondaryPreferred"),
        Conversation.countDocuments({ userId, isArchived: { $ne: true } }).read(
          "secondaryPreferred"
        ),
        Integration.countDocuments({ userId, status: "connected" }).read(
          "secondaryPreferred"
        ),
        ActionLog.countDocuments({ userId }).read("secondaryPreferred"),
      ]);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      user: toSafeUser(user, { includeCover: true }),
      stats: {
        agents: agentsCount,
        conversations: conversationsCount,
        integrations: integrationsCount,
        actions: actionsCount,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Failed to load profile: ${error.message}`,
    });
  }
};

export const checkUsernameAvailability = async (req, res) => {
  try {
    const username = normalizeUsername(req.query?.username);
    if (!username) {
      return res.status(200).json({
        success: true,
        available: true,
        username: "",
      });
    }
    if (
      username.length < 3 ||
      username.length > 30 ||
      username.includes("..") ||
      !USERNAME_REGEX.test(username)
    ) {
      return res.status(200).json({
        success: true,
        available: false,
        valid: false,
        username,
        message:
          "Use 3-30 lowercase letters, numbers, dots, or underscores (no consecutive dots).",
      });
    }

    const existing = await User.findOne({
      username,
      _id: { $ne: req.user._id },
    })
      .select("_id")
      .read("secondaryPreferred")
      .lean();

    return res.status(200).json({
      success: true,
      valid: true,
      available: !existing,
      username,
      message: existing ? "Username is already taken" : "Username is available",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Username check error: ${error.message}`,
    });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const body = req.body || {};
    const updates = {};

    if ("name" in body) {
      const rawName = typeof body.name === "string" ? body.name.trim() : "";
      if (!rawName || rawName.length < 2 || rawName.length > 120) {
        return res.status(400).json({
          success: false,
          message: "Display name must be between 2 and 120 characters",
        });
      }
      updates.name = rawName;
      updates.customName = true;
    }

    if ("username" in body) {
      const username = normalizeUsername(body.username);
      if (username) {
        if (
          username.length < 3 ||
          username.length > 30 ||
          username.includes("..") ||
          !USERNAME_REGEX.test(username)
        ) {
          return res.status(400).json({
            success: false,
            message:
              "Username must be 3-30 characters using lowercase letters, numbers, dots, or underscores.",
          });
        }
        const conflict = await User.findOne({
          username,
          _id: { $ne: req.user._id },
        })
          .select("_id")
          .lean();
        if (conflict) {
          return res.status(409).json({
            success: false,
            code: "USERNAME_TAKEN",
            message: "That username is already taken. Please choose another.",
          });
        }
      }
      updates.username = username;
    }

    if ("about" in body) {
      const about = typeof body.about === "string" ? body.about.trim() : "";
      if (about.length > 160) {
        return res.status(400).json({
          success: false,
          message: "About / bio must be 160 characters or fewer",
        });
      }
      updates.about = about;
    }

    if ("statusText" in body) {
      const statusText =
        typeof body.statusText === "string" ? body.statusText.trim() : "";
      if (statusText.length > 80) {
        return res.status(400).json({
          success: false,
          message: "Status message must be 80 characters or fewer",
        });
      }
      updates.statusText = statusText;
    }

    if ("location" in body) {
      const location =
        typeof body.location === "string" ? body.location.trim() : "";
      if (location.length > 80) {
        return res.status(400).json({
          success: false,
          message: "Location must be 80 characters or fewer",
        });
      }
      updates.location = location;
    }

    if ("phone" in body) {
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      if (phone && !PHONE_REGEX.test(phone)) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid phone number",
        });
      }
      updates.phone = phone;
    }

    if ("website" in body) {
      const website = typeof body.website === "string" ? body.website.trim() : "";
      if (website) {
        if (website.length > 200 || !isValidHttpUrl(website)) {
          return res.status(400).json({
            success: false,
            message: "Website must be a valid http:// or https:// URL",
          });
        }
      }
      updates.website = website;
    }

    if ("timezone" in body) {
      const timezone =
        typeof body.timezone === "string" ? body.timezone.trim() : "";
      if (timezone.length > 64) {
        return res.status(400).json({
          success: false,
          message: "Invalid timezone",
        });
      }
      updates.timezone = timezone || "Asia/Kolkata";
    }

    if ("socialLinks" in body) {
      if (typeof body.socialLinks !== "object" || body.socialLinks === null) {
        return res.status(400).json({
          success: false,
          message: "Invalid social links payload",
        });
      }
      const allowedPlatforms = ["github", "linkedin", "twitter", "instagram"];
      for (const platform of allowedPlatforms) {
        if (platform in body.socialLinks) {
          const val =
            typeof body.socialLinks[platform] === "string"
              ? body.socialLinks[platform].trim()
              : "";
          if (val && (val.length > 200 || !isValidHttpUrl(val))) {
            return res.status(400).json({
              success: false,
              message: `${platform} link must be a valid http:// or https:// URL`,
            });
          }
          updates[`socialLinks.${platform}`] = val;
        }
      }
    }

    if (body.removeProfilePicture === true) {
      updates.profilePicture = "";
      updates.customProfilePicture = true;
    } else if ("profilePicture" in body) {
      const result = validateImageField(body.profilePicture, {
        maxLength: MAX_AVATAR_LENGTH,
        label: "Profile picture",
      });
      if (!result.valid) {
        return res.status(400).json({ success: false, message: result.message });
      }
      updates.profilePicture = result.value;
      updates.customProfilePicture = true;
    }

    if (body.removeCoverPhoto === true) {
      updates.coverPhoto = "";
    } else if ("coverPhoto" in body) {
      const result = validateImageField(body.coverPhoto, {
        maxLength: MAX_COVER_LENGTH,
        label: "Cover photo",
        allowPresets: true,
      });
      if (!result.valid) {
        return res.status(400).json({ success: false, message: result.message });
      }
      updates.coverPhoto = result.value;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid profile fields provided to update",
      });
    }

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updates },
      { new: true, runValidators: true }
    )
      .select(`${USER_LIGHT_SELECT} +coverPhoto`)
      .lean();

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    await appCache.del(CACHE_KEYS.user(String(req.user._id)));

    return res.status(200).json({
      success: true,
      user: toSafeUser(updated, { includeCover: true }),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        code: "USERNAME_TAKEN",
        message: "That username is already taken. Please choose another.",
      });
    }
    return res.status(500).json({
      success: false,
      message: `Profile update error: ${error.message}`,
    });
  }
};

export const me = async (req, res) => {
  try {
    return res.status(200).json(toSafeUser(req.user));
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: `Me error: ${error.message}`,
    });
  }
};
