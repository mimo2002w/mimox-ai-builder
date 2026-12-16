// In-memory fixed-window rate limiter (single-instance deployments).
// For multi-instance production, swap for Redis (see DEPLOYMENT.md).
import type { NextRequest } from "next/server";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export function clientIp(req: NextRequest | Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || req.headers.get("cf-connecting-ip") || "unknown";
}

/** Returns true when the request is allowed; false when rate-limited. */
export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export function rateLimitHeaders(key: string, limit: number, windowMs: number) {
  const bucket = buckets.get(key);
  const remaining = bucket ? Math.max(0, limit - bucket.count) : limit;
  const resetSeconds = bucket ? Math.max(0, Math.ceil((bucket.resetAt - Date.now()) / 1000)) : Math.ceil(windowMs / 1000);
  return {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(resetSeconds),
  };
}
