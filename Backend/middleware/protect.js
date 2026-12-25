import User from "../models/user.model.js";
import { appCache, CACHE_KEYS } from "../config/cache.js";
import {
  ACCESS_COOKIE_NAME,
  verifyAccessToken,
} from "../config/authTokens.js";

const USER_CACHE_TTL_MS = 30_000;

const protect = async (req, res, next) => {
  try {
    const token = req.cookies?.[ACCESS_COOKIE_NAME];
    if (!token) {
      return res.status(401).json({
        success: false,
        code: "NO_SESSION",
        message: "Unauthorized",
      });
    }

    const decoded = verifyAccessToken(token);
    const user = await appCache.getOrSet(
      CACHE_KEYS.user(decoded.sub),
      USER_CACHE_TTL_MS,
      () =>
        User.findById(decoded.sub)
          .select(
            "_id name username email profilePicture customProfilePicture customName about statusText location website phone timezone socialLinks firebaseUid authProvider emailVerified role tokenVersion isActive lastLoginAt loginCount createdAt"
          )
          .read("secondaryPreferred")
          .lean()
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        code: "USER_NOT_FOUND",
        message: "Account not found",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_DISABLED",
        message: "Your account has been suspended",
      });
    }

    // Enforce instant session revocation via tokenVersion
    if ((user.tokenVersion ?? 0) !== (decoded.ver ?? -1)) {
      return res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "Session has been revoked. Please sign in again.",
      });
    }

    // Strip internal tokenVersion from req.user exposed to handlers
    const { tokenVersion: _tv, ...safeUser } = user;
    req.user = safeUser;
    next();
  } catch (error) {
    const isExpired = error?.name === "TokenExpiredError";
    return res.status(401).json({
      success: false,
      code: isExpired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
      message: isExpired
        ? "Session expired"
        : "Invalid or expired session",
    });
  }
};

export default protect;
