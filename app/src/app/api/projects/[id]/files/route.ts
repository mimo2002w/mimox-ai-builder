import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { fileSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";
import { upsertProjectFile } from "@/lib/project-files";
import { mirrorFileToWorkspace } from "@/lib/fs-watcher";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
      include: {
        files: {
          orderBy: [{ isDirectory: "desc" }, { name: "asc" }],
        },
      },
    });

    if (!project) {
      return error("Project not found", 404);
    }

    const files = Array.isArray(project.files) ? project.files : [];

    // Build tree. Parent by parentId when the row has one; otherwise fall
    // back to the path hierarchy (older rows were created without parentId
    // on directory rows, which made every nested folder a separate root).
    // Missing intermediate directories are synthesized as virtual nodes so
    // legacy files still nest under their folders.
    const byId = new Map<string, any>();
    const byPath = new Map<string, any>();
    const roots: any[] = [];

    for (const f of files) {
      const node = { ...f, children: [] };
      byId.set(f.id, node);
      if (f.path) byPath.set(f.path, node);
    }

    const parentPathOf = (p: string) => {
      const idx = p.lastIndexOf("/");
      return idx > 0 ? p.slice(0, idx) : "";
    };

    const ensureDirNode = (dirPath: string): any | null => {
      if (!dirPath) return null;
      const existing = byPath.get(dirPath);
      if (existing) return existing;
      const node: any = {
        id: `virtual:${dirPath}`,
        path: dirPath,
        name: dirPath.split("/").pop() || dirPath,
        isDirectory: true,
        parentId: null,
        children: [],
        virtual: true,
      };
      byPath.set(dirPath, node);
      const parent = ensureDirNode(parentPathOf(dirPath));
      if (parent) parent.children.push(node);
      else roots.push(node);
      return node;
    };

    for (const f of files) {
      const node = byId.get(f.id)!;
      let parent: any = null;
      if (f.parentId && byId.has(f.parentId)) {
        parent = byId.get(f.parentId);
      } else if (f.path) {
        parent = ensureDirNode(parentPathOf(f.path));
      }
      if (parent && parent !== node) parent.children.push(node);
      else roots.push(node);
    }

    const sortTree = (nodes: any[]) => {
      nodes.sort((a, b) => {
        if (!!a.isDirectory !== !!b.isDirectory) return a.isDirectory ? -1 : 1;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
      for (const n of nodes) sortTree(n.children || []);
    };
    sortTree(roots);

    return success({ files: roots });
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`files:write:${user.id}`, 120, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many file write requests. Please wait and retry.", 429);
    }
    const body = await req.json();
    const parsed = fileSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { path: filePath, content, isDirectory } = parsed.data;

    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    if (isDirectory) {
      const name = filePath.split("/").pop() || filePath;
      const existing = await prisma.projectFile.findFirst({
        where: { projectId: resolvedParams.id, path: filePath },
      });
      const file = existing ?? await prisma.projectFile.create({
        data: {
          projectId: resolvedParams.id,
          path: filePath,
          name,
          content: null,
          size: 0,
          modifiedById: user.id,
          isDirectory: true,
        },
      });

      await auditLog({ userId: user.id, action: "file.create", entityType: "projectFile", entityId: file.id, metadata: { projectId: resolvedParams.id, path: filePath, isDirectory: true } });

      return success({ file }, 201);
    }

    // Shared helper: creates parent dirs, writes the row, and publishes a
    // FILE_CHANGED event to connected editors/explorer/preview.
    const file = await upsertProjectFile(resolvedParams.id, user.id, filePath, content ?? "");
    await mirrorFileToWorkspace(resolvedParams.id, user.id, file.path, content ?? "");

    await auditLog({ userId: user.id, action: "file.edit", entityType: "projectFile", entityId: file.id, metadata: { projectId: resolvedParams.id, path: filePath } });

    return success({ file }, 201);
  });
}
