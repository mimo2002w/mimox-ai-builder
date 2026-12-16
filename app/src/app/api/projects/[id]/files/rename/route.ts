import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { z } from "zod";
import { renameProjectFile } from "@/lib/project-files";
import { mirrorFileToWorkspace } from "@/lib/fs-watcher";

const renameSchema = z.object({ oldPath: z.string().min(1), newPath: z.string().min(1) });

function safePath(p: string) {
  return !p.includes("..") && !p.startsWith("/") && !p.includes("\\");
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const body = await req.json();
    const parsed = renameSchema.safeParse(body);
    if (!parsed.success) return error("Validation failed", 400, parsed.error.flatten());
    const { oldPath, newPath } = parsed.data;
    if (!safePath(oldPath) || !safePath(newPath)) return error("Invalid path", 400);

    const owned = await prisma.project.findFirst({ where: { id: resolvedParams.id, ownerId: user.id } });
    if (!owned) return error("Project not found", 404);

    let updated;
    try {
      updated = await renameProjectFile(resolvedParams.id, user.id, oldPath, newPath);
    } catch (e: any) {
      if (e?.message === "Target path already exists") return error("Target path already exists", 409);
      throw e;
    }
    if (!updated) return error("File not found", 404);

    await mirrorFileToWorkspace(resolvedParams.id, user.id, newPath, updated.content ?? "");
    await mirrorFileToWorkspace(resolvedParams.id, user.id, oldPath, null);
    return success({ file: updated });
  });
}
