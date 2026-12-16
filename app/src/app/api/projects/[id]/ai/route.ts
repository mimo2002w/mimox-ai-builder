import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    const activities = await prisma.aIActivity.findMany({
      where: { projectId: resolvedParams.id },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return success({ activities });
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const body = await req.json();
    const { type, title, description, payload, status } = body;

    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    const activity = await prisma.aIActivity.create({
      data: {
        projectId: resolvedParams.id,
        userId: user.id,
        type,
        status: status || "PENDING",
        title,
        description: description || null,
        payload: payload || {},
        startedAt: status === "IN_PROGRESS" ? new Date() : null,
        completedAt: status === "COMPLETED" || status === "FAILED" ? new Date() : null,
      },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    return success({ activity }, 201);
  });
}
