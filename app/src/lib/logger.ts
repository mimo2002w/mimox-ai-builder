// Structured JSON logger — one line per event, suitable for log aggregators.
// Every line carries the active request ID (when inside a request). Secret
// fields (password, token, secret, key, database_url, redis_url, ...) are
// redacted so secrets never reach logs.
import { getRequestId } from "./request-id";

type Level = "info" | "warn" | "error";

const SECRET_KEYS = [
  "password", "passwd", "pwd", "secret", "token", "jwt", "nextauth",
  "api_key", "apikey", "access_key", "secret_key", "private_key",
  "database_url", "redis_url", "connection_string", "authorization",
];

function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SECRET_KEYS.some((s) => lower.includes(s));
}

function redact(value: unknown): unknown {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSecretKey(k) ? "[REDACTED]" : redact(v);
    }
    return out;
  }
  return value;
}

function emit(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    service: "mimox",
    requestId: getRequestId(),
    ...(redact(fields) as Record<string, unknown>),
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  info: (event: string, fields?: Record<string, unknown>) => emit("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => emit("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => emit("error", event, fields),
};
