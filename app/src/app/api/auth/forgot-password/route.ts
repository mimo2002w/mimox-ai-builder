import { createHash, randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { forgotPasswordSchema } from "@/lib/validate";
import { checkRateLimit, clientIp, rateLimitHeaders } from "@/lib/rate-limit";
import { sendMail, appBaseUrl } from "@/lib/mail";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 5;

export async function POST(req: NextRequest) {
  const key = `forgot:${clientIp(req)}`;
  if (!checkRateLimit(key, LIMIT, WINDOW_MS)) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please try again later." },
      { status: 429, headers: rateLimitHeaders(key, LIMIT, WINDOW_MS) }
    );
  }

  const body = await req.json().catch(() => ({}));
  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) return error("Invalid email address", 400);

  // Always respond generically — never reveal whether the account exists.
  const generic = success({ message: "If an account exists for this email, a password reset link has been sent." });

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user) {
    logger.info("password_reset_requested_unknown", {});
    return generic;
  }

  const rawToken = randomBytes(32).toString("hex");
  const hashed = createHash("sha256").update(rawToken).digest("hex");
  const identifier = `reset:${user.id}`;
  await (prisma as any).verificationToken.deleteMany({ where: { identifier } });
  await (prisma as any).verificationToken.create({
    data: { identifier, token: hashed, expires: new Date(Date.now() + 60 * 60 * 1000) },
  });

  const resetUrl = `${appBaseUrl()}/reset-password?token=${rawToken}`;
  const sent = await sendMail({
    to: user.email,
    subject: "Reset your MIMOX BUILDER AI password",
    text: `Reset your password (valid for 1 hour): ${resetUrl}`,
    html: `<p>Reset your MIMOX BUILDER AI password (valid for 1 hour):<br/><a href="${resetUrl}">${resetUrl}</a></p>`,
  });

  if (!sent) {
    logger.warn("password_reset_email_not_delivered", { userId: user.id, smtpConfigured: Boolean(process.env.SMTP_HOST) });
    // Dev-only escape hatch for local testing without an SMTP server.
    if (process.env.ALLOW_DEV_RESET_TOKEN === "true") {
      return success({
        message: "If an account exists for this email, a password reset link has been sent.",
        resetToken: rawToken,
      });
    }
  }

  return generic;
}
