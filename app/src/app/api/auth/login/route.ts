import { NextRequest, NextResponse } from "next/server";
import { loginSchema } from "@/lib/validate";
import { comparePassword, signAccessToken, signRefreshToken, setAuthCookies } from "@/lib/auth-crypto";
import { prisma } from "@/lib/prisma";
import { error, success } from "@/lib/response";
import { checkRateLimit, clientIp, rateLimitHeaders } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const rlKey = `login:${clientIp(req)}`;
  if (!checkRateLimit(rlKey, 15, 60 * 1000)) {
    return NextResponse.json(
      { ok: false, error: "Too many sign-in attempts. Please wait a minute and retry." },
      { status: 429, headers: rateLimitHeaders(rlKey, 15, 60 * 1000) }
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
      return error("Invalid credentials", 401);
    }

    const valid = await comparePassword(password, user.passwordHash);
    if (!valid) {
      return error("Invalid credentials", 401);
    }

    const payload = { userId: user.id, email: user.email, role: user.role as "USER" | "ADMIN", tv: (user as any).tokenVersion ?? 0 };
    const accessToken = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    await setAuthCookies(accessToken, refreshToken);

    return success({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      accessToken,
    });
  } catch (e: any) {
    return error(e.message || "Login failed", 500);
  }
}
