/**
 * Lightweight Server-Sent Events (SSE) helpers for live token & tool streaming.
 */

export const initSse = (res) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
};

export const sendSseEvent = (res, event, data) => {
  if (!res || res.writableEnded || res.destroyed) {
    return false;
  }
  const serialized = typeof data === "string" ? data : JSON.stringify(data);
  res.write(`event: ${event}\ndata: ${serialized}\n\n`);
  return true;
};

export const startHeartbeat = (res, intervalMs = 15_000) => {
  const timer = setInterval(() => {
    if (!res || res.writableEnded || res.destroyed) {
      clearInterval(timer);
      return;
    }
    res.write(": keepalive\n\n");
  }, intervalMs);

  timer.unref?.();

  return () => {
    clearInterval(timer);
  };
};
