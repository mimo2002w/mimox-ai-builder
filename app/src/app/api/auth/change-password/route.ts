import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { changePasswordSchema } from "@/lib/validate";
import { getCurrentUser } from "@/lib/auth-db";
import { comparePassword, hashPassword, signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth-crypto";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const current = await getCurrentUser();
  if (!current) return error("Unauthorized", 401);

  const body = await req.json().catch(() => ({}));
  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) return error("Invalid password payload", 400);

  const user: any = await prisma.user.findUnique({ where: { id: current.id } });
  if (!user) return error("Unauthorized", 401);

  const ok = await comparePassword(parsed.data.currentPassword, user.passwordHash);
  if (!ok) {
    return error("Current password is incorrect. Google sign-in accounts do not have a MIMOX password.", 400);
  }

  const nextVersion = (user.tokenVersion ?? 0) + 1;
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(parsed.data.newPassword), tokenVersion: nextVersion },
  });

  // Keep this device signed in with fresh tokens; all other sessions are revoked.
  const payload = { userId: user.id, email: user.email, role: user.role as "USER" | "ADMIN", tv: nextVersion };
  await setAuthCookies(signAccessToken(payload), signRefreshToken(payload));

  logger.info("password_changed", { userId: user.id });
  return success({ message: "Password changed. Other sessions have been signed out." });
}
