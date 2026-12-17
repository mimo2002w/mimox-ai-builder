import { prisma } from "./prisma";
import { publishFileChange } from "./agent-bus";
import { buildFileChangeDiff } from "./diff";
import { promises as fs } from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { projectMirrorDir } from "./workspace-fs";
import { initProjectGit, commitProjectGit } from "./git-project";
import { validateProjectPath } from "./security";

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
  language?: string;
  mimeType?: string;
  isBinary?: boolean;
  version?: number;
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
  const validated = validateProjectPath(filePath);
  if (!validated.safe || !validated.cleanPath) return null;
  const cleanPath = validated.cleanPath;
  const file = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: cleanPath },
  });
  if (!file || (file as FileRecord).isDirectory) return null;
  const record = file as FileRecord;
  // Binary files are not stored in the DB: read them from the on-disk mirror.
  if (record.content === null && record.isBinary) {
    const disk = await readFileFromDisk(projectId, cleanPath, true);
    if (disk) {
      return { ...record, content: disk.content, size: disk.meta?.size ?? record.size, language: disk.meta?.mime ?? record.language };
    }
  }
  return record;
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

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".pdf": "application/pdf", ".zip": "application/zip", ".tar": "application/x-tar",
  ".gz": "application/gzip", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2",
  ".bin": "application/octet-stream", ".exe": "application/x-msdownload",
  ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

function mimeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function isBinaryContent(content: string): boolean {
  return content.includes("\0");
}

function sidecarPath(projectId: string, relPath: string): string {
  return path.join(projectMirrorDir(projectId), `${relPath}.meta.json`);
}

async function writeFileToDisk(projectId: string, relPath: string, content: string, isBinary: boolean): Promise<void> {
  const dir = projectMirrorDir(projectId);
  const target = path.join(dir, ...relPath.split("/"));
  await fs.mkdir(path.dirname(target), { recursive: true });
  if (isBinary) {
    await fs.writeFile(target, content, "latin1");
  } else {
    const existing = await fs.readFile(target, "utf-8").catch(() => null);
    if (existing === content) return;
    await fs.writeFile(target, content, "utf-8").catch(() => {});
  }
  const hash = crypto.createHash("sha256").update(content, "latin1").digest("hex");
  const meta = { mime: mimeForPath(relPath), size: Buffer.byteLength(content, "utf-8"), hash, isBinary, updatedAt: new Date().toISOString() };
  await fs.writeFile(sidecarPath(projectId, relPath), JSON.stringify(meta), "utf-8").catch(() => {});
}

async function readFileFromDisk(projectId: string, relPath: string, isBinary: boolean): Promise<{ content: string | null; meta: any } | null> {
  const dir = projectMirrorDir(projectId);
  const target = path.join(dir, ...relPath.split("/"));
  let content: string | null = null;
  try {
    content = isBinary ? await fs.readFile(target, "latin1") : await fs.readFile(target, "utf-8");
  } catch {
    return null;
  }
  let meta: any = null;
  try { meta = JSON.parse(await fs.readFile(sidecarPath(projectId, relPath), "utf-8")); } catch {}
  return { content, meta };
}

// Quotas (per project): max file count and max total size. Defaults are
// generous; production operators should tighten them via env vars.
const QUOTA_MAX_FILES = Number(process.env.MIMOX_QUOTA_MAX_FILES_PER_PROJECT || "10000");
const QUOTA_MAX_SIZE = Number(process.env.MIMOX_QUOTA_MAX_SIZE_BYTES_PER_PROJECT || "1073741824"); // 1 GiB

async function enforceQuota(projectId: string, addedSize: number): Promise<void> {
  const files = await listProjectFiles(projectId);
  let totalSize = 0;
  for (const f of files) totalSize += Number(f.size ?? 0);
  if (files.length >= QUOTA_MAX_FILES) {
    throw new Error(`Project file quota exceeded: maximum ${QUOTA_MAX_FILES} files per project.`);
  }
  if (totalSize + addedSize > QUOTA_MAX_SIZE) {
    throw new Error(`Project storage quota exceeded: maximum ${QUOTA_MAX_SIZE} bytes per project.`);
  }
}

export interface UpsertFileOptions {
  // Optimistic locking: the version the caller believes is current. If set and
  // it does not match the stored version, the write is rejected.
  expectedVersion?: number;
}

export async function upsertProjectFile(
  projectId: string,
  userId: string,
  filePath: string,
  content: string,
  opts: UpsertFileOptions = {}
): Promise<FileRecord> {
  const validated = validateProjectPath(filePath);
  if (!validated.safe || !validated.cleanPath) throw new Error("Invalid file path: path traversal is not allowed");
  const cleanPath = validated.cleanPath;
  if (!cleanPath) throw new Error("Invalid file path");
  const dirPath = cleanPath.includes("/") ? cleanPath.substring(0, cleanPath.lastIndexOf("/")) : "";
  const parentId = await ensureParentDirs(projectId, dirPath);

  const existing = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: cleanPath },
  });
  const oldContent: string | null = existing && !existing.isDirectory ? (existing.content ?? null) : null;
  const oldVersion: number = existing ? Number(existing.version ?? 1) : 0;

  if (existing && opts.expectedVersion !== undefined && oldVersion !== opts.expectedVersion) {
    throw new Error(`File version conflict: expected ${opts.expectedVersion}, current ${oldVersion}.`);
  }

  const isBinary = isBinaryContent(content);
  const addedSize = Buffer.byteLength(content, "utf-8");

  // Quota check applies to brand-new files; overwrites replace content.
  if (!existing) await enforceQuota(projectId, addedSize);

  await writeFileToDisk(projectId, cleanPath, content, isBinary);

  const nextVersion = oldVersion + 1;
  const data: any = {
    content: isBinary ? null : content,
    size: addedSize,
    version: nextVersion,
    isBinary,
    mimeType: mimeForPath(cleanPath),
    language: mimeForPath(cleanPath),
    modifiedById: userId,
    lastModifiedAt: new Date(),
  };
  let record: FileRecord | null = null;
  if (existing) {
    const currentVersion = Number(existing.version ?? 1);
    const where: any = { id: existing.id };
    const updateData: any = { ...data, version: { increment: 1 } };
    if (opts.expectedVersion !== undefined) {
      where.version = currentVersion;
    }
    try {
      record = (await (prisma as any).projectFile.update({
        where,
        data: updateData,
      })) as FileRecord | null;
    } catch (e: any) {
      if (opts.expectedVersion !== undefined && e?.code === "P2025") {
        throw new Error(
          `File version conflict: expected ${opts.expectedVersion}, current ${currentVersion}.`,
        );
      }
      throw e;
    }
    // Mock store returns null instead of throwing P2025.
    if (!record) {
      if (opts.expectedVersion !== undefined) {
        throw new Error(
          `File version conflict: expected ${opts.expectedVersion}, current ${currentVersion}.`,
        );
      }
      throw new Error("File update failed: record not found");
    }
  } else {
    record = (await (prisma as any).projectFile.create({
      data: {
        projectId,
        path: cleanPath,
        name: cleanPath.split("/").pop() || cleanPath,
        parentId,
        ...data,
      },
    })) as FileRecord;
  }

  if (!record) throw new Error("File update failed: record not found");

  const diff = oldContent === content ? undefined : buildFileChangeDiff(oldContent, content) ?? undefined;
  publishFileChange(projectId, {
    path: cleanPath,
    action: existing ? "updated" : "created",
    content: inlineContent(isBinary ? null : content),
    origin: "agent",
    diff,
  });

  // Auto-commit the project mirror to its per-project Git history.
  initProjectGit(projectId);
  commitProjectGit(projectId, `mimox: ${existing ? "updated" : "created"} ${cleanPath}`);

  return record;
}

export async function deleteProjectFile(projectId: string, filePath: string): Promise<boolean> {
  const validated = validateProjectPath(filePath);
  if (!validated.safe || !validated.cleanPath) return false;
  const cleanPath = validated.cleanPath;
  const file = await readProjectFile(projectId, cleanPath);
  if (!file) return false;
  await (prisma as any).projectFile.delete({ where: { id: file.id } });
  try { await fs.rm(path.join(projectMirrorDir(projectId), ...cleanPath.split("/")), { force: true }); } catch {}
  try { await fs.rm(sidecarPath(projectId, cleanPath), { force: true }); } catch {}
  publishFileChange(projectId, { path: file.path, action: "deleted", origin: "agent" });

  initProjectGit(projectId);
  commitProjectGit(projectId, `mimox: deleted ${file.path}`);
  return true;
}

export async function renameProjectFile(
  projectId: string,
  userId: string,
  oldPath: string,
  newPath: string
): Promise<FileRecord | null> {
  const oldValid = validateProjectPath(oldPath);
  const newValid = validateProjectPath(newPath);
  if (!oldValid.safe || !oldValid.cleanPath || !newValid.safe || !newValid.cleanPath) return null;
  const file = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: oldValid.cleanPath },
  });
  if (!file) return null;
  const clash = await (prisma as any).projectFile.findFirst({
    where: { projectId, path: newValid.cleanPath },
  });
  if (clash) throw new Error("Target path already exists");
  const updated = (await (prisma as any).projectFile.update({
    where: { id: file.id },
    data: { path: newValid.cleanPath, name: newValid.cleanPath.split("/").pop() || newValid.cleanPath, modifiedById: userId, version: Number(file.version ?? 1) + 1 },
  })) as FileRecord;
  publishFileChange(projectId, {
    path: newPath,
    action: "renamed",
    oldPath,
    content: inlineContent(updated.content ?? null),
    origin: "user",
  });

  initProjectGit(projectId);
  commitProjectGit(projectId, `mimox: renamed ${oldPath} -> ${newPath}`);
  return updated;
}
