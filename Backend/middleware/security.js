// Lightweight, zero-dependency security headers, timing logger, and rate limiter

export const securityHeaders = (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  next();
};

export const requestLogger = (req, res, next) => {
  if (req.path === "/health" || req.path === "/") {
    return next();
  }
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (res.statusCode >= 400 || duration > 1500) {
      console.warn(
        `[HTTP] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${duration}ms)`
      );
    }
  });
  next();
};

// Simple in-memory fixed-window rate limiter (per user ID or IP)
export const createRateLimiter = ({
  windowMs = 60_000,
  max = 60,
  message = "Too many requests. Please slow down and try again shortly.",
} = {}) => {
  const buckets = new Map();

  // Periodic cleanup so memory never grows unbounded
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(key);
      }
    }
  }, windowMs);
  timer.unref?.();

  return (req, res, next) => {
    const key = req.user?._id?.toString() || req.ip || "unknown";
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (existing.count >= max) {
      const retryAfter = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        success: false,
        message,
        retryAfter,
      });
    }

    existing.count += 1;
    next();
  };
};
