import * as bcrypt from "bcryptjs";
import * as jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { prisma } from "./prisma";

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return secret;
}
const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || "12", 10);

export type UserRole = "USER" | "ADMIN";

export interface JWTPayload {
  userId: string;
  email: string;
  role: UserRole;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signAccessToken(payload: JWTPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: process.env.JWT_ACCESS_EXPIRY || "15m" });
}

export function signRefreshToken(payload: JWTPayload): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn: process.env.JWT_REFRESH_EXPIRY || "7d" });
}

export function verifyToken(token: string): JWTPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as JWTPayload;
  } catch {
    return null;
  }
}

export async function setAuthCookies(accessToken: string, refreshToken: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set("mimox_access", accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 15 * 60,
  });
  cookieStore.set("mimox_refresh", refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
}

export async function clearAuthCookies(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set("mimox_access", "", { path: "/", maxAge: 0 });
  cookieStore.set("mimox_refresh", "", { path: "/", maxAge: 0 });
}

export async function getAccessToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get("mimox_access")?.value ?? null;
}

export async function getCurrentUser(): Promise<{ id: string; email: string; name: string | null; role: string } | null> {
  const token = await getAccessToken();
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, email: true, name: true, role: true },
  });
  return user ? { id: user.id, email: user.email, name: user.name, role: user.role } : null;
}

export async function requireAuth(): Promise<{ id: string; email: string; name: string | null; role: string }> {
  const user = await getCurrentUser();
  if (!user) {
    const error: any = new Error("Unauthorized");
    error.status = 401;
    throw error;
  }
  return user;
}

export async function requireRole(allowed: UserRole[]): Promise<{ id: string; email: string; name: string | null; role: string }> {
  const user = await requireAuth();
  if (!allowed.includes(user.role as UserRole)) {
    const error: any = new Error("Forbidden");
    error.status = 403;
    throw error;
  }
  return user;
}
