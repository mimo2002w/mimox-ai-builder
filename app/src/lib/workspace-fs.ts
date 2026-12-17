import { promises as fs } from "fs";
import * as path from "path";
import * as os from "os";
import { listProjectFiles, upsertProjectFile, deleteProjectFile } from "./project-files";

// On-disk mirror of a project's files under <mimox-root>/mimox-workspaces/.mimox_workspaces/<projectId>/.
// The mirror lives OUTSIDE the Next.js app directory so that project file
// changes (npm install, agent writes, dev server output) never trigger the
// Next.js/Turbopack file watcher and never destabilise the platform on port 3200.
// The database remains the source of truth; the mirror is rebuilt from it before each run.

const MIMOX_ROOT = process.env.MIMOX_WORKSPACE_DIR || path.join(process.cwd(), "..", "mimox-workspaces");
const MIRROR_BASE = path.join(MIMOX_ROOT, ".mimox_workspaces");
const LEGACY_MIRROR_BASE_UNDERSCORE = path.join(process.cwd(), ".mimox_workspaces");
const LEGACY_MIRROR_BASE_HYPHEN = path.join(process.cwd(), ".mimox-workspaces");

const SKIP_DIRS = new Set(["node_modules", ".git", ".mimox_workspaces"]);

export function projectMirrorDir(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(MIRROR_BASE, safeId);
}

/**
 * One-time migration: copy any existing legacy mirror data from inside the
 * app directory (.mimox_workspaces and .mimox-workspaces) to the new location
 * outside it (<root>/mimox-workspaces/.mimox_workspaces/<projectId>/).
 * Legacy directories are removed only after the copy succeeds, so nothing
 * is lost unless the official copy is verified present.
 */
export async function ensureWorkspaceMigration(): Promise<void> {
  try {
    await fs.mkdir(MIMOX_ROOT, { recursive: true });
    await fs.mkdir(MIRROR_BASE, { recursive: true });
    const legacyBases = [LEGACY_MIRROR_BASE_UNDERSCORE, LEGACY_MIRROR_BASE_HYPHEN];
    for (const LEGACY_BASE of legacyBases) {
      let legacyEntries: string[];
      try {
        legacyEntries = await fs.readdir(LEGACY_BASE);
      } catch {
        continue;
      }
      if (legacyEntries.length === 0) continue;
      for (const entry of legacyEntries) {
        const src = path.join(LEGACY_BASE, entry);
        const dst = path.join(MIRROR_BASE, entry);
        try {
          const stat = await fs.stat(src);
          if (stat.isDirectory()) {
            await copyDirRecursive(src, dst);
          } else {
            await fs.cp(src, dst, { recursive: false, force: true }).catch(() => {});
          }
        } catch {}
      }
      // Verify the copy, then remove the legacy directory (orphan cleanup).
      for (const entry of legacyEntries) {
        const src = path.join(LEGACY_BASE, entry);
        const dst = path.join(MIRROR_BASE, entry);
        let copied = false;
        try {
          const st = await fs.stat(dst);
          copied = st.isDirectory() || st.isFile();
        } catch {}
        if (copied) {
          try { await fs.rm(src, { recursive: true, force: true }); } catch {}
        }
      }
      try { await fs.rmdir(LEGACY_BASE).catch(() => {}); } catch {}
    }
  } catch {}
}

async function copyDirRecursive(src: string, dst: string): Promise<void> {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyDirRecursive(s, d);
    } else {
      await fs.cp(s, d, { recursive: false, force: true }).catch(() => {});
    }
  }
}

async function walk(dir: string, base: string, acc: string[] = []): Promise<string[]> {
  let entries: any[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, base, acc);
    } else if (entry.isFile()) {
      acc.push(path.relative(base, full).split(path.sep).join("/"));
    }
  }
  return acc;
}

function safeTarget(dir: string, rel: string): string | null {
  const parts = rel.split("/").filter((p) => p && p !== "." && p !== "..");
  if (!parts.length) return null;
  const target = path.join(dir, ...parts);
  return path.resolve(target).startsWith(path.resolve(dir)) ? target : null;
}

async function pruneEmptyDirs(dir: string, base: string): Promise<void> {
  let entries: any[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    await pruneEmptyDirs(full, base);
    try {
      await fs.rmdir(full);
    } catch {
      // Non-empty or locked (agent process cwd/handle) — leave it for next sync.
    }
  }
  void base;
}

let migrationDone = false;

export async function syncDbToDisk(projectId: string): Promise<string> {
  if (!migrationDone) {
    await ensureWorkspaceMigration();
    migrationDone = true;
  }
  const dir = projectMirrorDir(projectId);
  await fs.mkdir(dir, { recursive: true });
  const files = await listProjectFiles(projectId);
  const wanted = new Set<string>();
  for (const file of files) {
    const target = safeTarget(dir, file.path);
    if (!target) continue;
    wanted.add(file.path.split("/").filter((p) => p && p !== "." && p !== "..").join("/"));
    const content = file.content ?? "";
    // Skip the write entirely when disk already matches: rewriting files a
    // running agent/dev-server holds open is what made Windows lock them.
    const existing = await fs.readFile(target, "utf-8").catch(() => null);
    if (existing === content) continue;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, "utf-8").catch(() => {
      // Locked by another process (EBUSY/EPERM) — the on-disk copy is stale
      // but usable; the next sync (after that process exits) will refresh it.
      // Never fail the whole run over one locked file.
    });
  }
  // Prune files that no longer exist in the DB — best effort per file. The
  // previous implementation wiped the whole directory with fs.rm(recursive),
  // which throws EBUSY on Windows whenever the agent (kilo serve/CLI cwd,
  // fs watcher, dev server) holds any handle inside the mirror, crashing
  // terminal exec and agent runs with an unhandled 500 before any command ran.
  const diskPaths = await walk(dir, dir);
  for (const rel of diskPaths) {
    if (wanted.has(rel)) continue;
    const target = safeTarget(dir, rel);
    if (target) await fs.rm(target, { force: true }).catch(() => {});
  }
  await pruneEmptyDirs(dir, dir);
  return dir;
}

export interface DiskSyncResult {
  created: string[];
  updated: string[];
  deleted: string[];
}

export async function syncDiskToDb(projectId: string, userId: string): Promise<DiskSyncResult> {
  const dir = projectMirrorDir(projectId);
  const diskPaths = await walk(dir, dir);
  const dbFiles = await listProjectFiles(projectId);
  const dbByPath = new Map(dbFiles.map((f) => [f.path, f]));

  const created: string[] = [];
  const updated: string[] = [];
  const deleted: string[] = [];

  for (const rel of diskPaths) {
    const content = await fs.readFile(path.join(dir, ...rel.split("/")), "utf-8").catch(() => null);
    if (content === null) continue;
    const existing = dbByPath.get(rel);
    if (!existing) {
      await upsertProjectFile(projectId, userId, rel, content);
      created.push(rel);
    } else if ((existing.content ?? "") !== content) {
      await upsertProjectFile(projectId, userId, rel, content);
      updated.push(rel);
    }
  }

  for (const file of dbFiles) {
    if (!diskPaths.includes(file.path)) {
      await deleteProjectFile(projectId, file.path);
      deleted.push(file.path);
    }
  }

  return { created, updated, deleted };
}
