import crypto from "node:crypto";
import jwt from "jsonwebtoken";

export const ACCESS_COOKIE_NAME = "token";
export const REFRESH_COOKIE_NAME = "refreshToken";

export const ACCESS_TOKEN_TTL = "15m";
export const ACCESS_COOKIE_MAX_AGE = 15 * 60 * 1000;
export const REFRESH_TOKEN_TTL = "7d";
export const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const JWT_ISSUER = "automate-ai";
const JWT_AUDIENCE = "automate-ai-web";

const getAccessSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is missing");
  }
  return process.env.JWT_SECRET;
};

// Domain-separated refresh secret (uses JWT_REFRESH_SECRET if provided, otherwise derives cleanly from JWT_SECRET)
const getRefreshSecret = () => {
  if (process.env.JWT_REFRESH_SECRET) {
    return process.env.JWT_REFRESH_SECRET;
  }
  return crypto
    .createHmac("sha256", getAccessSecret())
    .update("automate-ai:refresh-token-key:v1")
    .digest("hex");
};

export const signAccessToken = (user) =>
  jwt.sign(
    {
      sub: String(user._id),
      type: "access",
      ver: user.tokenVersion ?? 0,
      role: user.role || "user",
    },
    getAccessSecret(),
    {
      algorithm: "HS256",
      expiresIn: ACCESS_TOKEN_TTL,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );

export const signRefreshToken = (user) =>
  jwt.sign(
    {
      sub: String(user._id),
      type: "refresh",
      ver: user.tokenVersion ?? 0,
    },
    getRefreshSecret(),
    {
      algorithm: "HS256",
      expiresIn: REFRESH_TOKEN_TTL,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );

export const verifyAccessToken = (token) => {
  const payload = jwt.verify(token, getAccessSecret(), {
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
  if (payload?.type !== "access" || !payload?.sub) {
    throw new Error("Invalid access token");
  }
  return payload;
};

export const verifyRefreshToken = (token) => {
  const payload = jwt.verify(token, getRefreshSecret(), {
    algorithms: ["HS256"],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
  if (payload?.type !== "refresh" || !payload?.sub) {
    throw new Error("Invalid refresh token");
  }
  return payload;
};

export const getAccessCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
});

export const getRefreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  // Browser only attaches refresh cookie to /api/auth/* endpoints
  path: "/api/auth",
});

export const setAuthCookies = (res, user) => {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...getAccessCookieOptions(),
    maxAge: ACCESS_COOKIE_MAX_AGE,
  });

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...getRefreshCookieOptions(),
    maxAge: REFRESH_COOKIE_MAX_AGE,
  });
};

export const clearAuthCookies = (res) => {
  res.clearCookie(ACCESS_COOKIE_NAME, getAccessCookieOptions());
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
};
