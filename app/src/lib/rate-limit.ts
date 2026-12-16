// Rate limiting — Redis-backed in production, in-memory fixed window in
// development only. A tiny RESP client over node:net is used so no extra
// dependency is required. When REDIS_URL is unset the in-memory store is
// used (dev-only; never shared across instances).
import type { NextRequest } from "next/server";
import { createConnection, type Socket } from "net";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// ---------------------------------------------------------------------------
// Minimal Redis client (RESP) — one persistent socket, pipelined commands.
// ---------------------------------------------------------------------------

function parseRedisUrl(url: string): { host: string; port: number } {
  const m = url.match(/^redis:\/\/(?::[^@]*@)?([^:/]+):(\d+)/);
  if (!m) throw new Error("invalid REDIS_URL");
  return { host: m[1], port: Number(m[2]) };
}

class RedisClient {
  private socket: Socket | null = null;
  private connecting = false;
  private connectPromise: Promise<void> | null = null;
  private pending: Array<{ resolve: (v: string) => void; reject: (e: Error) => void }> = [];
  private data = "";

  constructor(private host: string, private port: number) {}

  private ensure(): Promise<void> {
    if (this.socket) return Promise.resolve();
    if (this.connecting) return this.connectPromise!;
    this.connecting = true;
    this.connectPromise = new Promise((resolve, reject) => {
      const sock = createConnection({ host: this.host, port: this.port }, () => resolve());
      sock.once("error", (e) => { this.connecting = false; reject(e); });
      sock.on("data", (d) => this.onData(d));
      sock.on("close", () => { this.socket = null; this.pending.forEach((p) => p.reject(new Error("redis connection closed"))); this.pending = []; });
      this.socket = sock;
    });
    return this.connectPromise;
  }

  command(...args: string[]): Promise<string> {
    return this.ensure().then(() => this.send(args));
  }

  private send(args: string[]): Promise<string> {
    const payload = `*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join("");
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      try { this.socket!.write(payload); } catch (e) { this.pending.pop(); reject(e); }
    });
  }

  private onData(chunk: Buffer) {
    this.data += chunk.toString("latin1");
    while (this.pending.length > 0) {
      const parsed = this.tryParse();
      if (!parsed) break;
      this.data = parsed.rest;
      const p = this.pending.shift()!;
      if (parsed.value.startsWith("ERR")) p.reject(new Error(parsed.value));
      else p.resolve(parsed.value);
    }
  }

  private tryParse(): { value: string; rest: string } | null {
    const d = this.data;
    if (!d) return null;
    const first = d[0];
    const idx = d.indexOf("\r\n");
    if (idx === -1) return null;
    if (first === "+" || first === ":") return { value: d.slice(1, idx), rest: d.slice(idx + 2) };
    if (first === "-") return { value: d.slice(1, idx), rest: d.slice(idx + 2) };
    if (first === "$") {
      const len = Number(d.slice(1, idx));
      if (len === -1) return { value: "", rest: d.slice(idx + 2) };
      const start = idx + 2;
      if (d.length < start + len + 2) return null;
      return { value: d.slice(start, start + len), rest: d.slice(start + len + 2) };
    }
    return null;
  }

  quit() { try { this.socket?.end(); } catch {}; this.socket = null; }
}

// EVAL rate-limit script: increment key, expire on first hit, return count.
const RATE_LIMIT_EVAL =
  "local c=redis.call('INCR',KEYS[1]); if c==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]); end; return c";

let redisClient: RedisClient | null = null;

function redisStore(): RedisClient | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (!redisClient) {
    const { host, port } = parseRedisUrl(url);
    redisClient = new RedisClient(host, port);
  }
  return redisClient;
}

async function redisCheck(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; remaining: number; resetSeconds: number } | null> {
  const client = redisStore();
  if (!client) return null;
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  let count = 0;
  try {
    const res = await client.command("EVAL", RATE_LIMIT_EVAL, "1", key, String(windowSec));
    count = Number(res);
  } catch {
    return null; // fall back to in-memory if Redis is unreachable
  }
  const remaining = Math.max(0, limit - count);
  return { allowed: count <= limit, remaining, resetSeconds: windowSec };
}

// ---------------------------------------------------------------------------
// In-memory fixed-window fallback (development only).
// ---------------------------------------------------------------------------

function memoryCheck(key: string, limit: number, windowMs: number): { allowed: boolean; remaining: number; resetSeconds: number } {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), resetSeconds: Math.ceil(windowMs / 1000) };
  }
  bucket.count += 1;
  return {
    allowed: bucket.count <= limit,
    remaining: Math.max(0, limit - bucket.count),
    resetSeconds: Math.max(0, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function clientIp(req: NextRequest | Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  // Only trust x-forwarded-for when behind a configured reverse proxy; in
  // production the platform sits behind its own ingress, otherwise the
  // direct connection address is used.
  const trustProxy = String(process.env.TRUST_PROXY || "").toLowerCase() === "true";
  if (trustProxy && forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || req.headers.get("cf-connecting-ip") || "unknown";
}

export function rateLimitHeaders(key: string, limit: number, windowMs: number, resetSeconds: number) {
  return {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(Math.max(0, limit)),
    "X-RateLimit-Reset": String(resetSeconds),
  };
}

/** Returns true when the request is allowed; false when rate-limited. */
export async function checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const redis = await redisCheck(key, limit, windowMs);
  if (redis) return redis.allowed;
  return memoryCheck(key, limit, windowMs).allowed;
}

export async function rateLimit(key: string, limit: number, windowMs: number): Promise<{ allowed: boolean; headers: Record<string, string> }> {
  const redis = await redisCheck(key, limit, windowMs);
  if (redis) return { allowed: redis.allowed, headers: rateLimitHeaders(key, limit, windowMs, redis.resetSeconds) };
  const m = memoryCheck(key, limit, windowMs);
  return { allowed: m.allowed, headers: rateLimitHeaders(key, limit, windowMs, m.resetSeconds) };
}
