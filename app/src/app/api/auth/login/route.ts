import { NextRequest, NextResponse } from "next/server";
import { loginSchema } from "@/lib/validate";
import { comparePassword, signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth-crypto";
import { prisma } from "@/lib/prisma";
import { error, success } from "@/lib/response";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const rlKey = `login:${clientIp(req)}`;
  const rl = await rateLimit(rlKey, 15, 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many sign-in attempts. Please wait a minute and retry." },
      { status: 429, headers: rl.headers },
    );
  }
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      await auditLog({
        action: "auth.login_failed",
        entityType: "user",
        entityId: email,
        metadata: { reason: "user_not_found" },
        ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      }).catch(() => {});
      return error("Invalid credentials", 401);
    }

    const valid = await comparePassword(password, user.passwordHash);
    if (!valid) {
      await auditLog({
        userId: user.id,
        action: "auth.login_failed",
        entityType: "user",
        entityId: user.id,
        metadata: { reason: "invalid_password" },
        ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      }).catch(() => {});
      return error("Invalid credentials", 401);
    }

    const payload = { userId: user.id, email: user.email, role: user.role as "USER" | "ADMIN", tv: (user as any).tokenVersion ?? 0 };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    await setAuthCookies(accessToken, refreshToken);

    await auditLog({
      userId: user.id,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
      metadata: { email: user.email },
      ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    }).catch(() => {});

    return success({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      accessToken,
    });
  } catch (e: any) {
    logger.error("auth_login_failed", { error: e?.message || String(e) });
    return error("Login failed. Please try again.", 500);
  }
}
