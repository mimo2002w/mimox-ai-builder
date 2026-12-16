// Origin / CSRF protection for cookie-authenticated mutating requests.
// Browsers send the Origin header on cross-origin requests; same-origin
// API calls from the app carry Origin == app origin. A missing or mismatched
// Origin on a mutating request is rejected (defense in depth alongside
// SameSite cookies).
import { env } from "./env";

function configuredOrigin(): string | null {
  try {
    return env().NEXTAUTH_URL || null;
  } catch {
    return process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || null;
  }
}

export function originIsAllowed(origin: string | null): boolean {
  if (!origin) return false;
  const allowed = configuredOrigin();
  if (!allowed) return false;
  try {
    return new URL(origin).origin === new URL(allowed).origin;
  } catch {
    return false;
  }
}

export interface CsrfResult {
  ok: boolean;
  reason?: string;
}

export function assertCsrfOrigin(req: { method?: string; headers: { get: (name: string) => string | null } }): CsrfResult {
  const method = String(req.method ?? "GET").toUpperCase();
  const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  if (!isMutating) return { ok: true };
  const origin = req.headers.get("origin");
  if (!originIsAllowed(origin)) {
    return { ok: false, reason: origin ? "origin_not_allowed" : "missing_origin" };
  }
  return { ok: true };
}
