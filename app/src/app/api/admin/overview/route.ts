import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";
import { getAgentStatus } from "@/lib/agent";
import { isDockerAvailable } from "@/app/api/projects/[id]/terminal/exec/route";

export const dynamic = "force-dynamic";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user) return { error: error("Unauthorized", 401) };
  if (user.role !== "ADMIN") return { error: error("Forbidden: administrator role required", 403) };
  return { user };
}

export async function GET() {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;

  // This Prisma client's promises are thenables without .catch() — wrap in
  // Promise.resolve() so a failed count/list degrades to 0/[] instead of 500.
  const [userCount, projectCount, activityCount, fileCount, users, recentProjects, agent, docker] = await Promise.all([
    Promise.resolve((prisma as any).user.count()).catch(() => 0),
    Promise.resolve((prisma as any).project.count()).catch(() => 0),
    Promise.resolve((prisma as any).aIActivity.count()).catch(() => 0),
    Promise.resolve((prisma as any).projectFile.count()).catch(() => 0),
    Promise.resolve((prisma as any).user.findMany({
      select: { id: true, email: true, name: true, role: true, image: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    })).catch(() => []),
    Promise.resolve((prisma as any).project.findMany({
      orderBy: { updatedAt: "desc" },
      select: { id: true, name: true, status: true, ownerId: true, createdAt: true, updatedAt: true },
    })).then((rows: any[]) => (rows || []).slice(0, 25)).catch(() => []),
    getAgentStatus().catch(() => null),
    isDockerAvailable().catch(() => false),
  ]);

  // Owner emails for the recent-projects table (no secrets involved).
  const ownerIds = new Set((recentProjects || []).map((p: any) => p.ownerId));
  const allUsers = await Promise.resolve((prisma as any).user.findMany({ select: { id: true, email: true } })).catch(() => []);
  const emailById = new Map((allUsers || []).filter((u: any) => ownerIds.has(u.id)).map((u: any) => [u.id, u.email]));

  return success({
    counts: { users: userCount, projects: projectCount, activities: activityCount, files: fileCount },
    users: (users || []).map((u: any) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      image: u.image ?? null,
      createdAt: u.createdAt,
    })),
    recentProjects: (recentProjects || []).map((p: any) => ({ ...p, ownerEmail: emailById.get(p.ownerId) || null })),
    health: {
      uptimeSeconds: Math.round(process.uptime()),
      database: process.env.DATA_STORE === "postgres" ? "postgres" : "local-json",
      agent,
      dockerAvailable: docker,
      node: process.version,
    },
  });
}
