import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { updateProjectSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const { searchParams } = new URL(req.url);
    const { skip, take } = parsePaginationFromSearch(searchParams);

    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id, isArchived: false },
      include: {
        files: { orderBy: [{ isDirectory: "desc" }, { name: "asc" }], take: 50 },
        _count: { select: { files: true, aiActivities: true, terminalSessions: true } },
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
        workspace: { select: { id: true, name: true, slug: true } },
        aiActivities: { orderBy: { createdAt: "desc" }, take: 10 },
      },
    });

    if (!project) {
      return error("Project not found", 404);
    }

    return success({ project });
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`projects:update:${user.id}`, 60, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many project update requests. Please wait and retry.", 429);
    }
    const body = await req.json();
    const parsed = updateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    let project: any;
    try {
      project = await prisma.$transaction(async (tx: any) => {
        const updated = await tx.project.update({
          where: { id: resolvedParams.id, ownerId: user.id },
          data: parsed.data,
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: "project.update",
            entityType: "project",
            entityId: resolvedParams.id,
            metadata: parsed.data,
          },
        });
        return updated;
      });
    } catch (e: any) {
      if (e?.code === "P2025") return error("Project not found", 404);
      logger.error("project_update_transaction_failed", { projectId: resolvedParams.id, error: e?.message || String(e) });
      return error("Project update failed. Please try again.", 500);
    }

    return success({ project });
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`projects:delete:${user.id}`, 10, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many project deletion requests. Please wait and retry.", 429);
    }

    // Soft-delete: archive instead of hard delete to preserve data integrity
    // and audit trail. Related files/activities are preserved.
    let project: any;
    try {
      project = await prisma.$transaction(async (tx: any) => {
        const archived = await tx.project.update({
          where: { id: resolvedParams.id, ownerId: user.id },
          data: { isArchived: true, status: "ARCHIVED" },
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: "project.delete",
            entityType: "project",
            entityId: resolvedParams.id,
            metadata: { name: archived.name, slug: archived.slug },
          },
        });
        return archived;
      });
    } catch (e: any) {
      if (e?.code === "P2025") return error("Project not found", 404);
      logger.error("project_delete_transaction_failed", { projectId: resolvedParams.id, error: e?.message || String(e) });
      return error("Project deletion failed. Please try again.", 500);
    }

    return success({ message: "Project archived", project: { id: project.id, isArchived: project.isArchived } });
  });
}

function parsePaginationFromSearch(searchParams: URLSearchParams) {
  const page = Math.max(1, Number(searchParams.get("page") ?? "1"));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? "20")));
  const skip = (page - 1) * pageSize;
  return { skip, take: pageSize };
}
