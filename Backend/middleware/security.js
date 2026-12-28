import zlib from "node:zlib";

// Lightweight, zero-dependency security headers, timing logger, gzip compression, and rate limiter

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
  const start = process.hrtime.bigint();
  const originalEnd = res.end;

  res.end = function (...args) {
    if (!res.headersSent) {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      res.setHeader("Server-Timing", `app;dur=${durationMs.toFixed(1)}`);
    }
    return originalEnd.apply(this, args);
  };

  res.on("finish", () => {
    const duration = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    if (res.statusCode >= 400 || duration > 1500) {
      console.warn(
        `[HTTP] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${duration}ms)`
      );
    }
  });
  next();
};

// Zero-dependency gzip compression for JSON/text responses >= 1 KB
export const gzipCompression = (req, res, next) => {
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  if (
    !acceptEncoding.includes("gzip") ||
    req.method === "HEAD" ||
    req.path.endsWith("/stream") ||
    String(res.getHeader("Content-Type") || "").includes("text/event-stream")
  ) {
    return next();
  }

  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (
      res.headersSent ||
      String(res.getHeader("Content-Type") || "").includes("text/event-stream")
    ) {
      return originalJson(body);
    }

    let payload;
    try {
      payload = JSON.stringify(body);
    } catch {
      return originalJson(body);
    }

    if (payload.length < 1024) {
      return originalJson(body);
    }

    zlib.gzip(Buffer.from(payload, "utf8"), { level: 6 }, (err, compressed) => {
      if (err || res.headersSent) {
        return originalJson(body);
      }
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Length", String(compressed.length));
      return res.end(compressed);
    });

    return res;
  };

  next();
};

// Simple in-memory fixed-window rate limiter (per user ID or IP)
export const createRateLimiter = ({
  windowMs = 60_000,
  max = 60,
  message = "Too many requests. Please slow down and try again shortly.",
} = {}) => {
  const buckets = new Map();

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
