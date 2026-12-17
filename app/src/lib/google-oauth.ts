// Google OAuth 2.0 (Authorization Code flow) — issues the same MIMOX JWT
// cookie session as email/password auth, so every existing route, API and
// workflow keeps working unchanged. Requires:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
//   GOOGLE_REDIRECT_URI (optional — defaults to <origin>/api/auth/google/callback)
import { randomBytes, randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "./prisma";
import { hashPassword, signAccessToken, signRefreshToken } from "./auth-crypto";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const OAUTH_STATE_COOKIE = "mimox_oauth_state";
const STATE_MAX_AGE = 600; // 10 minutes

export interface GoogleProfile {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

interface GoogleTokens {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
}

export function isGoogleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function getPublicOrigin(req: NextRequest): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXTAUTH_URL?.trim() ||
    process.env.RENDER_EXTERNAL_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  if (proto && host) return `${proto}://${host}`;
  return req.nextUrl.origin;
}

export function getRedirectUri(req: NextRequest): string {
  const configured = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (configured) return configured;
  return `${getPublicOrigin(req)}/api/auth/google/callback`;
}

function stateCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: STATE_MAX_AGE,
  };
}

/** Builds the Google consent URL + CSRF state. */
export function buildGoogleAuthUrl(req: NextRequest): { url: string; state: string } {
  const state = randomBytes(24).toString("hex");
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID as string,
    redirect_uri: getRedirectUri(req),
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "offline",
    prompt: "select_account",
    include_granted_scopes: "true",
  });
  return { url: `${AUTH_URL}?${params.toString()}`, state };
}

async function exchangeCode(code: string, redirectUri: string): Promise<GoogleTokens> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID as string,
      client_secret: process.env.GOOGLE_CLIENT_SECRET as string,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error("Google token exchange failed");
  return (await res.json()) as GoogleTokens;
}

async function fetchGoogleProfile(accessToken: string): Promise<GoogleProfile> {
  const res = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error("Google profile fetch failed");
  const profile = (await res.json()) as GoogleProfile;
  if (!profile.sub || !profile.email) throw new Error("Google profile missing identity");
  return profile;
}

/**
 * Finds or creates the MIMOX user for a Google profile and links the Google
 * account (Account table) idempotently. OAuth-only users get an unusable
 * random password hash — they authenticate exclusively through Google.
 */
async function upsertGoogleUser(profile: GoogleProfile, tokens: GoogleTokens) {
  let user = await prisma.user.findUnique({ where: { email: profile.email } });

  if (!user) {
    user = await prisma.user.create({
      data: {
        email: profile.email,
        name: profile.name || null,
        image: profile.picture || null,
        // Random, unusable credential — secret never leaves the server.
        passwordHash: await hashPassword(randomUUID() + randomBytes(32).toString("hex")),
        emailVerified: new Date(),
      },
    });
  } else {
    const patch: Record<string, unknown> = {};
    if (profile.name && profile.name !== user.name) patch.name = profile.name;
    if (profile.picture && profile.picture !== user.image) patch.image = profile.picture;
    if (!user.emailVerified) patch.emailVerified = new Date();
    if (Object.keys(patch).length > 0) {
      user = await prisma.user.update({ where: { id: user.id }, data: patch });
    }
  }

  const existing = await prisma.account.findMany({
    where: { provider: "google", providerAccountId: profile.sub },
  });
  if (!existing || existing.length === 0) {
    await prisma.account.create({
      data: {
        userId: user.id,
        type: "oauth",
        provider: "google",
        providerAccountId: profile.sub,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        id_token: tokens.id_token || null,
        token_type: tokens.token_type || null,
        scope: tokens.scope || null,
        expires_at: tokens.expires_in ? Math.floor(Date.now() / 1000) + tokens.expires_in : null,
      },
    });
  }

  return user;
}

function applyAuthCookies(res: NextResponse, accessToken: string, refreshToken: string) {
  const secure = process.env.NODE_ENV === "production";
  res.cookies.set("mimox_access", accessToken, {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 15 * 60,
  });
  res.cookies.set("mimox_refresh", refreshToken, {
    httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 7 * 24 * 60 * 60,
  });
  return res;
}

/** GET /api/auth/google — redirects the browser to Google sign-in. */
export function googleSignInRedirect(req: NextRequest): NextResponse {
  if (!isGoogleConfigured()) {
    return NextResponse.redirect(new URL("/login?error=google_not_configured", getPublicOrigin(req)));
  }
  const { url, state } = buildGoogleAuthUrl(req);
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_STATE_COOKIE, state, stateCookieOptions());
  return res;
}

/** POST /api/auth/google — JSON variant ({ url }) kept for API compatibility. */
export function googleSignInJson(req: NextRequest): NextResponse {
  if (!isGoogleConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Google sign-in is not configured on this deployment." },
      { status: 503 }
    );
  }
  const { url, state } = buildGoogleAuthUrl(req);
  const res = NextResponse.json({ ok: true, data: { url } });
  res.cookies.set(OAUTH_STATE_COOKIE, state, stateCookieOptions());
  return res;
}

/** GET /api/auth/google/callback — completes sign-in and lands on /dashboard. */
export async function handleGoogleCallback(req: NextRequest): Promise<NextResponse> {
  const origin = getPublicOrigin(req);
  const fail = (code: string) =>
    NextResponse.redirect(new URL(`/login?error=${code}`, origin));

  const { searchParams } = req.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const expectedState = req.cookies.get(OAUTH_STATE_COOKIE)?.value;

  if (searchParams.get("error") || !code || !state || !expectedState || state !== expectedState) {
    return fail("google_failed");
  }
  if (!isGoogleConfigured()) return fail("google_not_configured");

  try {
    const tokens = await exchangeCode(code, getRedirectUri(req));
    const profile = await fetchGoogleProfile(tokens.access_token);
    if (profile.email_verified === false) return fail("google_failed");

    const user = await upsertGoogleUser(profile, tokens);
    const payload = { userId: user.id, email: user.email, role: user.role as "USER" | "ADMIN", tv: (user as any).tokenVersion ?? 0 };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    const res = NextResponse.redirect(new URL("/dashboard", origin));
    res.cookies.delete(OAUTH_STATE_COOKIE);
    return applyAuthCookies(res, accessToken, refreshToken);
  } catch {
    return fail("google_failed");
  }
}
