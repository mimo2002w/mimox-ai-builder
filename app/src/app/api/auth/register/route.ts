import { NextRequest, NextResponse } from "next/server";
import { registerSchema } from "@/lib/validate";
import { hashPassword } from "@/lib/auth-crypto";
import { prisma } from "@/lib/prisma";
import { error, success } from "@/lib/response";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const rlKey = `register:${clientIp(req)}`;
  const rl = await rateLimit(rlKey, 10, 60 * 1000);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many registration attempts. Please wait a minute and retry." },
      { status: 429, headers: rl.headers },
    );
  }
  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { email, password, name } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return error("Email already registered", 409);
    }

    const passwordHash = await hashPassword(password);

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name: name || null,
      },
      select: { id: true, email: true, name: true, role: true, createdAt: true },
    });

    await auditLog({
      userId: user.id,
      action: "auth.register",
      entityType: "user",
      entityId: user.id,
      metadata: { email: user.email },
      ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
      userAgent: req.headers.get("user-agent") ?? undefined,
    }).catch(() => {});

    return success({ user }, 201);
  } catch (e: any) {
    logger.error("auth_register_failed", { error: e?.message || String(e) });
    return error("Registration failed. Please try again.", 500);
  }
}
