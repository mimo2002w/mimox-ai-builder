// Kilo workspace adapter: syncs ProjectFile rows to an isolated directory.
// The workspace lives OUTSIDE the Next.js app directory so that project file
// changes never trigger the Next.js/Turbopack file watcher.
import { prisma } from "@/lib/prisma";
import * as fs from "fs";
import * as path from "path";
import { deleteProjectFile, upsertProjectFile } from "./project-files";
import { ensureWorkspaceMigration } from "./workspace-fs";

const MIMOX_ROOT = process.env.MIMOX_WORKSPACE_DIR || path.join(process.cwd(), "..", "mimox-workspaces");

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build"]);

let migrationDone = false;

function safeJoin(base: string, rel: string) {
  const resolved = path.resolve(base, rel);
  if (!resolved.startsWith(path.resolve(base))) throw new Error("Path traversal");
  return resolved;
}

export function workspaceDir(projectId: string, userId: string) {
  // Single official mirror location outside the app directory:
  // <root>/mimox-workspaces/.mimox_workspaces/<projectId>/
  // (userId is retained in the signature for call-site compatibility.)
  return path.join(MIMOX_ROOT, ".mimox_workspaces", projectId);
}

export async function syncProjectToWorkspace(projectId: string, userId: string) {
  if (!migrationDone) {
    await ensureWorkspaceMigration();
    migrationDone = true;
  }
  const dir = workspaceDir(projectId, userId);
  fs.mkdirSync(dir, { recursive: true });
  const files = await prisma.projectFile.findMany({ where: { projectId } });
  for (const f of files) {
    const full = safeJoin(dir, f.path);
    if (f.isDirectory) fs.mkdirSync(full, { recursive: true });
    else { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, f.content ?? ""); }
  }
  return dir;
}

// Syncs disk → DB through the shared project-files helpers, so every real
// difference publishes a FILE_CHANGED event even when this runs as the
// final reconciliation after an agent run. During the run itself the
// filesystem watcher (fs-watcher.ts) performs the same sync incrementally.
export async function syncWorkspaceToProject(projectId: string, userId: string) {
  const dir = workspaceDir(projectId, userId);
  const dbFiles = await prisma.projectFile.findMany({ where: { projectId } });
  const dbMap = new Map(dbFiles.map((f: any) => [f.path, f]));
  const seen = new Set<string>();

  async function walk(current: string, rel: string) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      seen.add(r);
      const full = path.join(current, e.name);
      if (e.isDirectory()) {
        if (!dbMap.has(r)) {
          await prisma.projectFile.create({ data: { projectId, path: r, name: e.name, isDirectory: true } });
        }
        await walk(full, r);
      } else {
        const buf = fs.readFileSync(full);
        if (buf.includes(0)) continue;
        const content = buf.toString("utf-8");
        const existing = dbMap.get(r);
        if (!existing) {
          await upsertProjectFile(projectId, userId, r, content);
        } else if ((existing as any).isDirectory) {
          // Path was a directory in DB but is a file on disk: replace it.
          await prisma.projectFile.delete({ where: { id: (existing as any).id } });
          await upsertProjectFile(projectId, userId, r, content);
        } else if ((existing as any).content !== content) {
          await upsertProjectFile(projectId, userId, r, content);
        }
      }
    }
  }
  if (fs.existsSync(dir)) await walk(dir, "");

  for (const f of dbFiles) {
    if (!seen.has(f.path) && !(f as any).isDirectory) {
      await deleteProjectFile(projectId, f.path);
    } else if (!seen.has(f.path)) {
      await prisma.projectFile.delete({ where: { id: f.id } });
    }
  }
  return dir;
}
