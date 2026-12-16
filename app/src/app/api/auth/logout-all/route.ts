import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";
import { clearAuthCookies } from "@/lib/auth-crypto";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/** Revokes every session for the current user (including this one). */
export async function POST() {
  const current = await getCurrentUser();
  if (!current) return error("Unauthorized", 401);

  const user: any = await prisma.user.findUnique({ where: { id: current.id } });
  if (!user) return error("Unauthorized", 401);

  await prisma.user.update({
    where: { id: user.id },
    data: { tokenVersion: (user.tokenVersion ?? 0) + 1 },
  });
  await clearAuthCookies();
  logger.info("all_sessions_revoked", { userId: user.id });
  return success({ message: "Signed out everywhere." });
}
