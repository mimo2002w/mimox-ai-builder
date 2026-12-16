import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { deleteProjectFile, readProjectFile, upsertProjectFile } from "@/lib/project-files";
import { mirrorFileToWorkspace } from "@/lib/fs-watcher";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; filePath: string[] }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    const fullPath = resolvedParams.filePath.join("/");
    const file = await prisma.projectFile.findFirst({
      where: { projectId: resolvedParams.id, path: fullPath },
    });

    if (!file) {
      return error("File not found", 404);
    }

    return success({ file });
  });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; filePath: string[] }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const body = await req.json();
    const fullPath = resolvedParams.filePath.join("/");

    const owned = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!owned) return error("File not found", 404);

    const existing = await readProjectFile(resolvedParams.id, fullPath);
    if (!existing) {
      return error("File not found", 404);
    }

    const content = typeof body.content === "string" ? body.content : (existing.content ?? "");
    const updated = await upsertProjectFile(resolvedParams.id, user.id, fullPath, content);
    await mirrorFileToWorkspace(resolvedParams.id, user.id, fullPath, content);

    return success({ file: updated });
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; filePath: string[] }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const fullPath = resolvedParams.filePath.join("/");

    const owned = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!owned) return error("File not found", 404);

    const removed = await deleteProjectFile(resolvedParams.id, fullPath);
    if (!removed) {
      return error("File not found", 404);
    }
    await mirrorFileToWorkspace(resolvedParams.id, user.id, fullPath, null);
    return success({ message: "File deleted" });
  });
}
