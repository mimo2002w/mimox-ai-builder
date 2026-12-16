import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { resetPasswordSchema } from "@/lib/validate";
import { hashPassword, clearAuthCookies } from "@/lib/auth-crypto";
import { checkRateLimit, clientIp, rateLimitHeaders } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 10;

export async function POST(req: NextRequest) {
  const key = `reset:${clientIp(req)}`;
  if (!checkRateLimit(key, LIMIT, WINDOW_MS)) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please try again later." },
      { status: 429, headers: rateLimitHeaders(key, LIMIT, WINDOW_MS) }
    );
  }

  const body = await req.json().catch(() => ({}));
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) return error("Invalid reset request", 400);

  const hashed = createHash("sha256").update(parsed.data.token).digest("hex");
  const record = await (prisma as any).verificationToken.findFirst({ where: { token: hashed } });
  if (!record || !String(record.identifier || "").startsWith("reset:")) {
    return error("This reset link is invalid or has already been used.", 400);
  }
  if (new Date(record.expires).getTime() <= Date.now()) {
    await (prisma as any).verificationToken.delete({ where: { token: hashed } });
    return error("This reset link has expired. Request a new one.", 400);
  }

  const userId = String(record.identifier).slice("reset:".length);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return error("Account not found", 400);

  const newHash = await hashPassword(parsed.data.password);
  await prisma.user.update({
    where: { id: user.id },
    // Rotating the password also revokes every existing session.
    data: { passwordHash: newHash, tokenVersion: ((user as any).tokenVersion ?? 0) + 1 },
  });
  await (prisma as any).verificationToken.delete({ where: { token: hashed } });
  await clearAuthCookies();

  logger.info("password_reset_completed", { userId: user.id });
  return success({ message: "Password updated. Please sign in with your new password." });
}
