import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { updateProjectSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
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
    const body = await req.json();
    const parsed = updateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const project = await prisma.project.update({
      where: { id: resolvedParams.id, ownerId: user.id },
      data: parsed.data,
    });

    return success({ project });
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    await prisma.project.delete({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    return success({ message: "Project deleted" });
  });
}
