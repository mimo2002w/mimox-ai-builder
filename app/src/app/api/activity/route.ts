import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";

export const dynamic = "force-dynamic";

// GET /api/activity?limit=50 — the current user's agent/terminal activity
// across all of their projects (strictly owner-scoped).
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return error("Unauthorized", 401);

  const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)));

  const activities = await (prisma as any).aIActivity.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });

  const projects = await prisma.project.findMany({ where: { ownerId: user.id } });
  const nameById = new Map((projects || []).map((p: any) => [p.id, p.name]));

  const enriched = (activities || []).slice(0, limit).map((a: any) => ({
    ...a,
    projectName: nameById.get(a.projectId) || "Project",
  }));

  return success({ activities: enriched });
}
