import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { createProjectSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";
import { seedProjectTemplate } from "@/lib/templates";
import { logger } from "@/lib/logger";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { initProjectGit } from "@/lib/git-project";

export async function GET() {
  return handleAuth(async (user) => {
    const projects = await prisma.project.findMany({
      where: { ownerId: user.id },
      include: {
        _count: { select: { files: true, aiActivities: true, terminalSessions: true } },
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
        workspace: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    return success({ projects });
  });
}

export async function POST(req: Request) {
  return handleAuth(async (user) => {
    const rl = await rateLimit(`projects:create:${user.id}`, 30, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many project creation requests. Please wait and retry.", 429);
    }
    const body = await req.json();
    const parsed = createProjectSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { name, description, workspaceId, template } = parsed.data;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "");

    const project = await prisma.project.create({
      data: {
        name,
        slug,
        description: description || null,
        ownerId: user.id,
        workspaceId: workspaceId || null,
        status: "IDLE",
      },
      include: {
        _count: { select: { files: true } },
        workspace: { select: { id: true, name: true, slug: true } },
      },
    });

    initProjectGit(project.id);

    // Seed the chosen starter template as real project files.
    let seededFiles = 0;
    try {
      seededFiles = await seedProjectTemplate(project.id, user.id, template || "html", name);
    } catch (e) {
      logger.error("template_seed_failed", { projectId: project.id, error: e instanceof Error ? e.message : "unknown" });
    }

    await auditLog({ userId: user.id, action: "project.create", entityType: "project", entityId: project.id, metadata: { name, slug } });

    return success({ project, seededFiles, template: template || "html" }, 201);
  });
}
