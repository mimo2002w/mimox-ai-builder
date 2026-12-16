import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { upsertProjectFile, deleteProjectFile } from "./project-files";
import { classifyDiskChange, type FileChangePayload } from "./file-sync";
import { workspaceDir } from "./kilo-workspace";

// Live filesystem watcher for agent workspaces.
//
// The Kilo CLI/server writes files to an on-disk mirror while it runs.
// Previously those writes were only synced back to the database when the
// session went idle, so the editor showed nothing until completion. This
// watcher debounces raw fs events per path, diffs content hashes against a
// baseline snapshot, writes changed files to the DB (which publishes a
// FILE_CHANGED SSE event) immediately, and also forwards the change to an
// optional synchronous callback (used to stream frames on the agent run
// connection itself).

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build"]);
const SKIP_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".avif", ".woff", ".woff2",
  ".ttf", ".eot", ".zip", ".gz", ".mp3", ".mp4", ".pdf", ".exe", ".dll",
]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const DEBOUNCE_MS = 200;

export type FileChangeCallback = (change: FileChangePayload) => void;

interface WatchEntry {
  projectId: string;
  dbUserId: string;
  dir: string;
  watcher: fs.FSWatcher;
  snapshot: Map<string, string>;
  timers: Map<string, ReturnType<typeof setTimeout>>;
  onChange?: FileChangeCallback;
}

const g = globalThis as unknown as { __mimoxFsWatchers?: Map<string, WatchEntry> };
const registry: Map<string, WatchEntry> = (g.__mimoxFsWatchers ??= new Map());

function keyFor(projectId: string, dir: string): string {
  return `${projectId}|${dir}`;
}

function hashContent(content: string | Buffer): string {
  return crypto.createHash("sha1").update(content).digest("hex");
}

function isSkipped(rel: string): boolean {
  const parts = rel.split("/");
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  const ext = path.extname(rel).toLowerCase();
  return SKIP_EXTENSIONS.has(ext);
}

async function buildSnapshot(dir: string): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>();
  async function walk(current: string, relBase: string) {
    let entries: fs.Dirent[] = [];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile() && !isSkipped(rel)) {
        try {
          const buf = await fs.promises.readFile(full);
          if (buf.length <= MAX_FILE_BYTES) snapshot.set(rel, hashContent(buf));
        } catch {}
      }
    }
  }
  await walk(dir, "");
  return snapshot;
}

async function syncWatchedPath(entry: WatchEntry, rel: string) {
  if (isSkipped(rel)) return;
  const full = path.join(entry.dir, ...rel.split("/"));
  let stat: fs.Stats | null = null;
  try {
    stat = await fs.promises.stat(full);
  } catch {
    stat = null;
  }

  const prevHash = entry.snapshot.get(rel) ?? null;

  if (!stat || !stat.isFile()) {
    if (prevHash !== null) {
      entry.snapshot.delete(rel);
      const removed = await deleteProjectFile(entry.projectId, rel).catch(() => false);
      if (removed) {
        entry.onChange?.({ path: rel, action: "deleted", origin: "watcher" });
      }
    }
    return;
  }

  if (stat.size > MAX_FILE_BYTES) return;

  let buf: Buffer;
  try {
    buf = await fs.promises.readFile(full);
  } catch {
    return;
  }
  if (buf.includes(0)) return; // binary payload — DB stores text content only

  const nextHash = hashContent(buf);
  const kind = classifyDiskChange(prevHash, nextHash);
  if (kind === "unchanged") return;

  entry.snapshot.set(rel, nextHash);
  const content = buf.toString("utf-8");
  await upsertProjectFile(entry.projectId, entry.dbUserId, rel, content).catch(() => null);
  entry.onChange?.({ path: rel, action: kind, content, origin: "watcher" });
}

function scheduleSync(entry: WatchEntry, rel: string) {
  const existing = entry.timers.get(rel);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    entry.timers.delete(rel);
    void syncWatchedPath(entry, rel);
  }, DEBOUNCE_MS);
  entry.timers.set(rel, timer);
}

/**
 * Start (or reuse) a watcher for a project's on-disk workspace. The
 * baseline snapshot is taken from the current disk state, so files synced
 * DB→disk just before an agent run do not produce spurious events.
 * Returns a stop function.
 */
export async function ensureWatching(
  projectId: string,
  dbUserId: string,
  dir: string,
  onChange?: FileChangeCallback
): Promise<() => void> {
  const key = keyFor(projectId, dir);
  const existing = registry.get(key);
  if (existing) {
    existing.dbUserId = dbUserId;
    if (onChange) existing.onChange = onChange;
    return () => stopWatching(projectId, dir);
  }

  if (!fs.existsSync(dir)) {
    return () => {};
  }

  const snapshot = await buildSnapshot(dir);

  let watcher: fs.FSWatcher;
  try {
    watcher = fs.watch(dir, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      const rel = String(filename).split(path.sep).join("/");
      const entry = registry.get(key);
      if (!entry) return;
      scheduleSync(entry, rel);
    });
  } catch {
    return () => {};
  }

  const entry: WatchEntry = {
    projectId,
    dbUserId,
    dir,
    watcher,
    snapshot,
    timers: new Map(),
    onChange,
  };
  watcher.on("error", () => stopWatching(projectId, dir));
  registry.set(key, entry);
  return () => stopWatching(projectId, dir);
}

export function stopWatching(projectId: string, dir?: string) {
  for (const [key, entry] of [...registry.entries()]) {
    if (entry.projectId !== projectId) continue;
    if (dir && entry.dir !== dir) continue;
    for (const t of entry.timers.values()) clearTimeout(t);
    entry.timers.clear();
    try {
      entry.watcher.close();
    } catch {}
    registry.delete(key);
  }
}

export function isWatching(projectId: string): boolean {
  for (const entry of registry.values()) if (entry.projectId === projectId) return true;
  return false;
}

/**
 * Mirror a DB-side edit (editor save, file API, gateway agent) into the
 * on-disk workspace so a running dev/preview server sees it. The watcher
 * snapshot is updated BEFORE the write so the watcher treats its own echo
 * as unchanged instead of re-publishing it.
 */
export async function mirrorFileToWorkspace(
  projectId: string,
  userId: string,
  relPath: string,
  content: string | null
): Promise<void> {
  const dir = workspaceDir(projectId, userId);
  const rel = relPath.replace(/^\/+/, "");
  const full = path.join(dir, ...rel.split("/"));
  if (!path.resolve(full).startsWith(path.resolve(dir))) return;

  const entry = registry.get(keyFor(projectId, dir));
  try {
    if (content === null) {
      entry?.snapshot.delete(rel);
      await fs.promises.rm(full, { force: true });
    } else {
      if (entry) entry.snapshot.set(rel, hashContent(content));
      await fs.promises.mkdir(path.dirname(full), { recursive: true });
      await fs.promises.writeFile(full, content, "utf-8");
    }
  } catch {}
}
