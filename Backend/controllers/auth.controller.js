import { getAuth } from "firebase-admin/auth";
import { app } from "../config/firebase.js";
import { appCache, CACHE_KEYS } from "../config/cache.js";
import User from "../models/user.model.js";
import {
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
  verifyRefreshToken,
} from "../config/authTokens.js";

const mapAuthProvider = (decoded) => {
  const providerId = decoded?.firebase?.sign_in_provider || "";
  if (providerId === "google.com") return "google";
  if (providerId === "password") return "password";
  return "other";
};

const toSafeUser = (user) => ({
  _id: user._id,
  firebaseUid: user.firebaseUid,
  name: user.name,
  email: user.email,
  profilePicture: user.profilePicture || "",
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
      if (decoded.name && !user.name) {
        user.name = decoded.name.slice(0, 120);
      } else if (req.body?.name && typeof req.body.name === "string" && req.body.name.trim()) {
        user.name = req.body.name.trim().slice(0, 120);
      }
      if (decoded.picture) {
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
      .select(
        "_id firebaseUid name email profilePicture authProvider emailVerified role tokenVersion isActive lastLoginAt loginCount createdAt"
      )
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

export const updateProfile = async (req, res) => {
  try {
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!rawName || rawName.length < 2 || rawName.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Display name must be between 2 and 120 characters",
      });
    }

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { name: rawName } },
      { new: true, runValidators: true }
    )
      .select(
        "_id firebaseUid name email profilePicture authProvider emailVerified role lastLoginAt loginCount createdAt"
      )
      .lean();

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    appCache.del(CACHE_KEYS.user(String(req.user._id)));

    return res.status(200).json({
      success: true,
      user: toSafeUser(updated),
    });
  } catch (error) {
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
