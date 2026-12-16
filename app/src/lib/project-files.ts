import { prisma } from "./prisma";
import { publishFileChange } from "./agent-bus";
import { buildFileChangeDiff } from "./diff";

// Shared file operations used by the files API, template seeding, the agent
// tool loop and disk mirroring. All access is scoped by projectId; callers
// must verify project ownership before invoking these helpers.
//
// Every successful mutation publishes a validated FILE_CHANGED event to the
// project's SSE bus immediately after the write succeeds, so connected
// editors/explorer/preview update during agent execution — not only when
// the agent finishes. Content is inlined for reasonably sized text files
// so clients can update without an extra fetch; larger files are refetched.

export interface FileRecord {
  id: string;
  path: string;
  name: string;
  content: string | null;
  size: number | null;
  isDirectory: boolean;
  parentId: string | null;
}

const MAX_INLINE_CONTENT = 512 * 1024;

function inlineContent(content: string | null): string | null {
  if (content === null) return null;
  return content.length <= MAX_INLINE_CONTENT ? content : null;
}

export async function listProjectFiles(projectId: string): Promise<FileRecord[]> {
  const files = await (prisma as any).projectFile.findMany({
    where: { projectId },
    orderBy: [{ path: "asc" }],
  });
  // Filter in JS: the JSON mock store leaves isDirectory unset (undefined)
  // on file rows because Prisma schema defaults are not applied there.
  return (files as FileRecord[]).filter((f) => !f.isDirectory);
}

export async function readProjectFile(projectId: string, filePath: string): Promise<FileRecord | null> {
  const file = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: filePath },
  });
  if (!file || (file as FileRecord).isDirectory) return null;
  return file as FileRecord;
}

async function ensureParentDirs(projectId: string, dirPath: string) {
  if (!dirPath) return undefined;
  let currentParent: string | undefined;
  let accumulated = "";
  for (const part of dirPath.split("/").filter(Boolean)) {
    accumulated = accumulated ? `${accumulated}/${part}` : part;
    let dir = await (prisma as any).projectFile.findFirst({
      where: { projectId, path: accumulated, isDirectory: true },
    });
    if (!dir) {
      dir = await (prisma as any).projectFile.create({
        data: { projectId, path: accumulated, name: part, isDirectory: true, parentId: currentParent },
      });
    }
    currentParent = dir.id;
  }
  return currentParent;
}

export async function upsertProjectFile(
  projectId: string,
  userId: string,
  filePath: string,
  content: string
): Promise<FileRecord> {
  const cleanPath = filePath.replace(/^\/+/, "").split("/").filter((p) => p && p !== "." && p !== "..").join("/");
  if (!cleanPath) throw new Error("Invalid file path");
  const dirPath = cleanPath.includes("/") ? cleanPath.substring(0, cleanPath.lastIndexOf("/")) : "";
  const parentId = await ensureParentDirs(projectId, dirPath);

  const existing = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: cleanPath },
  });
  const oldContent: string | null = existing && !existing.isDirectory ? (existing.content ?? null) : null;
  let record: FileRecord;
  if (existing) {
    record = (await (prisma as any).projectFile.update({
      where: { id: existing.id },
      data: { content, size: content.length, modifiedById: userId },
    })) as FileRecord;
  } else {
    record = (await (prisma as any).projectFile.create({
      data: {
        projectId,
        path: cleanPath,
        name: cleanPath.split("/").pop() || cleanPath,
        content,
        size: content.length,
        parentId,
        modifiedById: userId,
      },
    })) as FileRecord;
  }

  const diff = oldContent === content ? undefined : buildFileChangeDiff(oldContent, content) ?? undefined;
  publishFileChange(projectId, {
    path: cleanPath,
    action: existing ? "updated" : "created",
    content: inlineContent(content),
    origin: "agent",
    diff,
  });
  return record;
}

export async function deleteProjectFile(projectId: string, filePath: string): Promise<boolean> {
  const file = await readProjectFile(projectId, filePath);
  if (!file) return false;
  await (prisma as any).projectFile.delete({ where: { id: file.id } });
  publishFileChange(projectId, { path: file.path, action: "deleted", origin: "agent" });
  return true;
}

export async function renameProjectFile(
  projectId: string,
  userId: string,
  oldPath: string,
  newPath: string
): Promise<FileRecord | null> {
  const file = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: oldPath },
  });
  if (!file) return null;
  const clash = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: newPath },
  });
  if (clash) throw new Error("Target path already exists");
  const updated = (await (prisma as any).projectFile.update({
    where: { id: file.id },
    data: { path: newPath, name: newPath.split("/").pop() || newPath, modifiedById: userId },
  })) as FileRecord;
  publishFileChange(projectId, {
    path: newPath,
    action: "renamed",
    oldPath,
    content: inlineContent(updated.content ?? null),
    origin: "user",
  });
  return updated;
}
