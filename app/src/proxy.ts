import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { assertCsrfOrigin } from "./lib/csrf";
import { logger } from "./lib/logger";
import { generateRequestId } from "./lib/request-id";

// HS256 JWT helpers implemented on WebCrypto so verification/signing work in
// the proxy (middleware) runtime, where `jsonwebtoken` is unavailable.
// Wire-compatible with the tokens issued by src/lib/auth-crypto.ts (same
// secret, same claims), so existing sessions keep working unchanged.

const ACCESS_TTL_SECONDS = 15 * 60;

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return secret;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacKey(secret: string, usage: KeyUsage): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage]
  );
}

export interface EdgeJwtPayload {
  userId: string;
  email: string;
  role: string;
  exp?: number;
}

export async function verifyJwtEdge(token: string): Promise<EdgeJwtPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, signaturePart] = parts;

    const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerPart))) as { alg?: string };
    if (header.alg !== "HS256") return null;

    const key = await hmacKey(jwtSecret(), "verify");
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(signaturePart) as BufferSource,
      new TextEncoder().encode(`${headerPart}.${payloadPart}`) as BufferSource
    );
    if (!valid) return null;

    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadPart))) as EdgeJwtPayload;
    if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) return null;
    if (!payload.userId || !payload.email) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function signAccessJwtEdge(payload: { userId: string; email: string; role: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = base64UrlEncode(
    new TextEncoder().encode(JSON.stringify({ ...payload, iat: now, exp: now + ACCESS_TTL_SECONDS }))
  );
  const signingInput = `${header}.${body}`;
  const key = await hmacKey(jwtSecret(), "sign");
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput) as BufferSource);
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

// Build a strict, per-request Content-Security-Policy using a nonce. The
// nonce must be unique per request, so this is computed inside proxy() on
// every page navigation (never statically in next.config, which would create
// a conflicting second CSP header). Next.js reads the forwarded
// `x-nonce`/CSP during SSR and applies the nonce to framework scripts,
// inline scripts, and inline styles it renders.
function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  // Production: strict nonce-based policy. No unsafe-eval, no unsafe-inline,
  // no strict-dynamic (nonce alone is sufficient; strict-dynamic can be a
  // bypass vector when combined with script injection).
  // Development: Next.js/Turbopack HMR may inject inline scripts and styles
  // that cannot all carry the request nonce, so unsafe-eval (HMR) and
  // unsafe-inline (styles) are narrowly allowed in dev only.
  const scriptEval = isDev ? " 'unsafe-eval'" : "";
  const styleInline = isDev ? " 'unsafe-inline'" : "";
  const localhostFrame = isDev ? " http://127.0.0.1:* ws://127.0.0.1:*" : "";
  const localhostConnect = isDev ? " ws://127.0.0.1:* http://127.0.0.1:*" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${scriptEval}`,
    `style-src 'self' 'nonce-${nonce}'${styleInline}`,
    "img-src 'self' data: https:",
    `connect-src 'self'${localhostConnect}`,
    `frame-src 'self'${localhostFrame}`,
    "object-src 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
  ].join("; ");
}

// Returns request headers carrying x-nonce + CSP (forwarded to Next.js SSR
// so it can extract the nonce) and the CSP string to set on the response.
function withCspHeaders(req: NextRequest, nonce: string): { headers: Headers; csp: string } {
  const headers = new Headers(req.headers);
  const csp = buildCsp(nonce);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", csp);
  return { headers, csp };
}

function applyCsp(res: NextResponse, csp: string): NextResponse {
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/register",
    "/dashboard/:path*",
    "/projects/:path*",
    "/workspace/:path*",
    "/settings/:path*",
    "/api/:path*",
  ],
};

const PROTECTED_PREFIXES = ["/dashboard", "/projects", "/workspace", "/settings"];
const AUTH_PAGES = ["/login", "/register"];

/**
 * Resolves the current session from request cookies.
 * Falls back to the 7-day refresh token and mints a fresh access token so
 * an authenticated user stays signed in across the 15-minute access expiry.
 */
async function resolveSession(req: NextRequest): Promise<{ refreshedToken: string | null; valid: boolean }> {
  const access = req.cookies.get("mimox_access")?.value;
  if (access && (await verifyJwtEdge(access))) return { refreshedToken: null, valid: true };

  const refresh = req.cookies.get("mimox_refresh")?.value;
  if (refresh) {
    const payload = await verifyJwtEdge(refresh);
    if (payload) {
      const fresh = await signAccessJwtEdge({ userId: payload.userId, email: payload.email, role: payload.role });
      return { refreshedToken: fresh, valid: true };
    }
  }
  return { refreshedToken: null, valid: false };
}

function withRefreshedCookie(
  req: NextRequest,
  refreshedToken: string | null,
  requestHeaders: Headers,
  csp: string | null,
): NextResponse {
  if (!refreshedToken) {
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    if (csp) applyCsp(res, csp);
    return res;
  }

  // Propagate the fresh access token into the downstream request headers so
  // route handlers reading cookies() see the renewed token instead of the
  // expired one that triggered this refresh (otherwise the first API call
  // after the 15-minute access expiry fails with 401).
  const headers = new Headers(requestHeaders);
  const parts = (headers.get("cookie") ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("mimox_access="));
  parts.push(`mimox_access=${refreshedToken}`);
  headers.set("cookie", parts.join("; "));

  const res = NextResponse.next({ request: { headers } });
  res.cookies.set("mimox_access", refreshedToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ACCESS_TTL_SECONDS,
  });
  if (csp) applyCsp(res, csp);
  return res;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method;

  // Per-request request ID: forwarded to downstream handlers/routes and echoed
  // back to the client so every request can be traced through logs.
  const requestId = generateRequestId();

  // Generate a per-request nonce for page routes so Next.js can apply it to
  // framework/inline scripts during SSR. API and static routes don't render
  // HTML, so they skip the nonce (and CSP) entirely.
  const isPageRoute = !pathname.startsWith("/api/") && !pathname.startsWith("/_next/");
  let nonce: string | null = null;
  let csp: string | null = null;
  let requestHeaders: Headers;
  if (isPageRoute) {
    nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    ({ headers: requestHeaders, csp } = withCspHeaders(req, nonce));
  } else {
    requestHeaders = new Headers(req.headers);
  }
  requestHeaders.set("x-request-id", requestId);

  function withRequestId(res: NextResponse): NextResponse {
    res.headers.set("x-request-id", requestId);
    return res;
  }

  // Structured access log for API requests (no secrets/tokens in the log).
  if (pathname.startsWith("/api/")) {
    const hasSession = !!req.cookies.get("mimox_access")?.value;
    logger.info("api_request", { requestId, method, path: pathname, session: hasSession });
  }

  if (pathname === "/api/health" || pathname.startsWith("/api/health/")) {
    return withRequestId(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  // CSRF: cookie-*dependent* mutating API requests must carry a matching Origin.
  // Session-creation endpoints (login/register) are exempt — they establish the
  // cookie session rather than rely on an existing one.
  const isAuthSessionCreate = pathname.startsWith("/api/auth/login") || pathname.startsWith("/api/auth/register");
  if (pathname.startsWith("/api/") && /^(POST|PUT|PATCH|DELETE)$/.test(method ?? "") && !isAuthSessionCreate) {
    const csrf = assertCsrfOrigin(req);
    if (!csrf.ok) {
      logger.warn("csrf_rejected", { requestId, method, path: pathname, reason: csrf.reason, origin: req.headers.get("origin") });
      return withRequestId(NextResponse.json(
        { ok: false, error: "CSRF check failed: " + (csrf.reason ?? "rejected") },
        { status: 403 },
      ));
    }
  }

  if (pathname.startsWith("/api/auth/")) {
    return withRequestId(NextResponse.next({ request: { headers: requestHeaders } }));
  }

  const { refreshedToken, valid } = await resolveSession(req);

  if (pathname.startsWith("/api/")) {
    if (!valid) {
      logger.warn("api_unauthorized", { requestId, method, path: pathname });
      return withRequestId(NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 }));
    }
    return withRequestId(withRefreshedCookie(req, refreshedToken, requestHeaders, null));
  }

  const isProtected = PROTECTED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
  const isAuthPage = AUTH_PAGES.includes(pathname);
  const isHome = pathname === "/";

  // Unauthenticated access to the app -> login (preserving the destination).
  if (isProtected && !valid) {
    logger.warn("protected_route_unauthenticated", { requestId, path: pathname });
    const url = new URL("/login", req.url);
    url.searchParams.set("next", pathname);
    return withRequestId(NextResponse.redirect(url));
  }

  // Authenticated visitors skip public/auth pages and land in the dashboard.
  if ((isHome || isAuthPage) && valid) {
    return withRequestId(NextResponse.redirect(new URL("/dashboard", req.url)));
  }

  return withRequestId(withRefreshedCookie(req, refreshedToken, requestHeaders, csp));
}
