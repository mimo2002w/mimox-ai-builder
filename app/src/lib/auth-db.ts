// Auth database operations — requires Prisma, Node.js runtime only
import { prisma } from "./prisma";
import { verifyToken, JWTPayload, UserRole } from "./auth-crypto";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: string;
  tokenVersion: number;
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const { getAccessToken } = await import("./auth-crypto");
  const token = await getAccessToken();
  let payload = token ? verifyToken(token) : null;
  if (!payload) {
    // Access token expired/missing: fall back to the 7-day refresh token so
    // route handlers don't 401 while the session is legitimately alive
    // (the proxy renews the access cookie for subsequent requests).
    try {
      const { cookies } = await import("next/headers");
      const refresh = (await cookies()).get("mimox_refresh")?.value;
      if (refresh) payload = verifyToken(refresh);
    } catch {}
  }
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, email: true, name: true, image: true, role: true, tokenVersion: true },
  });
  if (!user) return null;
  // Session revocation: tokens minted before a tokenVersion bump are invalid.
  if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0)) return null;
  return { id: user.id, email: user.email, name: user.name, image: user.image ?? null, role: user.role, tokenVersion: user.tokenVersion ?? 0 };
}

export async function requireAuth(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    const error: any = new Error("Unauthorized");
    error.status = 401;
    throw error;
  }
  return user;
}

export async function requireRole(allowed: UserRole[]): Promise<AuthUser> {
  const user = await requireAuth();
  if (!allowed.includes(user.role as UserRole)) {
    const error: any = new Error("Forbidden");
    error.status = 403;
    throw error;
  }
  return user;
}
