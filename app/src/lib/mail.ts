import { logger } from "./logger";

// Optional email delivery. Uses nodemailer when SMTP_* is configured and the
// package is installed; otherwise the caller falls back to a safe log line
// (and, in non-production dev only, a returned token when explicitly enabled).
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export async function sendMail(msg: MailMessage): Promise<boolean> {
  const host = process.env.SMTP_HOST;
  if (!host) return false;
  try {
    // Optional runtime dependency (installed in production images).
    const nodemailer = (await import("nodemailer").catch(() => null)) as any;
    if (!nodemailer?.createTransport) return false;
    const transport = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === "true",
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM || "no-reply@mimox.local",
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
    logger.info("mail_sent", { to: msg.to, subject: msg.subject });
    return true;
  } catch (e) {
    logger.error("mail_send_failed", { to: msg.to, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "http://localhost:3200").replace(/\/$/, "");
}
