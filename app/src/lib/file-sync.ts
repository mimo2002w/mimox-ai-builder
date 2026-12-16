// Pure, dependency-free helpers shared by the server (watcher, file APIs)
// and the browser (workspace/studio pages) for file-change synchronization.
// Keeping this logic free of Node/browser imports makes it unit-testable.

export type FileChangeAction = "created" | "updated" | "deleted" | "renamed";

export interface FileChangePayload {
  path: string;
  action: FileChangeAction;
  content?: string | null;
  oldPath?: string;
  origin?: string;
  size?: number;
  diff?: import("./diff").FileDiff | null;
}

export interface FileListEntry {
  path: string;
  name: string;
}

const ACTIONS: FileChangeAction[] = ["created", "updated", "deleted", "renamed"];

export function isValidFileChange(x: unknown): x is FileChangePayload {
  if (!x || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  return (
    typeof p.path === "string" &&
    p.path.length > 0 &&
    typeof p.action === "string" &&
    (ACTIONS as string[]).includes(p.action) &&
    (p.content === undefined || p.content === null || typeof p.content === "string") &&
    (p.oldPath === undefined || typeof p.oldPath === "string")
  );
}

export function fileNameOf(p: string): string {
  return p.split("/").filter(Boolean).pop() || p;
}

/** Apply one file change to a flat explorer list. Returns a new array. */
export function applyFileChangeToList(files: FileListEntry[], change: FileChangePayload): FileListEntry[] {
  if (change.action === "deleted") {
    return files.filter((f) => f.path !== change.path);
  }
  if (change.action === "renamed") {
    const withoutOld = change.oldPath ? files.filter((f) => f.path !== change.oldPath) : files;
    const idx = withoutOld.findIndex((f) => f.path === change.path);
    if (idx >= 0) {
      const next = withoutOld.slice();
      next[idx] = { path: change.path, name: fileNameOf(change.path) };
      return next;
    }
    return [...withoutOld, { path: change.path, name: fileNameOf(change.path) }].sort((a, b) =>
      a.path.localeCompare(b.path)
    );
  }
  // created | updated
  const idx = files.findIndex((f) => f.path === change.path);
  if (idx >= 0) {
    if (files[idx].name === fileNameOf(change.path)) return files;
    const next = files.slice();
    next[idx] = { path: change.path, name: fileNameOf(change.path) };
    return next;
  }
  return [...files, { path: change.path, name: fileNameOf(change.path) }].sort((a, b) =>
    a.path.localeCompare(b.path)
  );
}

export interface ExplorerTreeNode {
  name: string;
  path: string;
  isDirectory: boolean;
  children: ExplorerTreeNode[];
}

/**
 * Build a folder tree from a flat file list by deriving directory nodes
 * from path segments (`src/lib/users.ts` → src → lib → users.ts). The DB
 * stores directory rows, but agent-created files arrive as flat paths via
 * live FILE_CHANGED events, so deriving folders from paths keeps the
 * explorer correct in both cases. Directories sort before files.
 */
export function buildExplorerTree(files: FileListEntry[]): ExplorerTreeNode[] {
  const roots: ExplorerTreeNode[] = [];
  const dirByPath = new Map<string, ExplorerTreeNode>();

  const ensureDir = (dirPath: string): ExplorerTreeNode => {
    const existing = dirByPath.get(dirPath);
    if (existing) return existing;
    const node: ExplorerTreeNode = { name: fileNameOf(dirPath), path: dirPath, isDirectory: true, children: [] };
    dirByPath.set(dirPath, node);
    const idx = dirPath.lastIndexOf("/");
    if (idx > 0) ensureDir(dirPath.slice(0, idx)).children.push(node);
    else roots.push(node);
    return node;
  };

  for (const f of files) {
    const parts = f.path.split("/").filter(Boolean);
    if (!parts.length) continue;
    const fileNode: ExplorerTreeNode = {
      name: f.name || parts[parts.length - 1],
      path: f.path,
      isDirectory: false,
      children: [],
    };
    if (parts.length > 1) ensureDir(parts.slice(0, -1).join("/")).children.push(fileNode);
    else roots.push(fileNode);
  }

  const sortNodes = (nodes: ExplorerTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(roots);
  return roots;
}

/** All ancestor directory paths of a file path (`a/b/c.ts` → ["a", "a/b"]). */
export function ancestorDirPaths(p: string): string[] {
  const parts = p.split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

export type RemoteApplyDecision = "apply" | "ignore" | "conflict";

/**
 * Decide what to do with remote (agent/disk) content for an open editor
 * buffer. `current` is what the user sees, `saved` is the last content
 * known to be on disk/DB. Unsaved user edits are never silently lost:
 * a remote change that diverges from both is a conflict.
 */
export function resolveRemoteContent(
  current: string,
  saved: string,
  remote: string
): RemoteApplyDecision {
  if (remote === current) return "ignore";
  if (remote === saved) return "ignore";
  if (current === saved) return "apply";
  return "conflict";
}

export type DiskChangeKind = "created" | "updated" | "deleted" | "unchanged";

/**
 * Classify a watched path from previous/next content hashes (null = absent).
 * Used by the filesystem watcher to turn raw fs events into validated
 * file-change events without publishing duplicates for no-op writes.
 */
export function classifyDiskChange(prevHash: string | null, nextHash: string | null): DiskChangeKind {
  if (prevHash === null && nextHash === null) return "unchanged";
  if (prevHash === null) return "created";
  if (nextHash === null) return "deleted";
  return prevHash === nextHash ? "unchanged" : "updated";
}

/** Extract a validated FILE_CHANGED payload from a bus/SSE event, if any. */
export function fileChangeFromEvent(ev: unknown): FileChangePayload | null {
  if (!ev || typeof ev !== "object") return null;
  const e = ev as Record<string, unknown>;
  // Bus shape: { type: "FILE_CHANGED", payload: {...} }
  if (e.type === "FILE_CHANGED" && isValidFileChange(e.payload)) return e.payload;
  // Run-stream shape: { type: "file", path, action, content }
  if (e.type === "file") {
    const c: FileChangePayload = {
      path: String(e.path ?? ""),
      action: e.action as FileChangeAction,
      content: typeof e.content === "string" ? e.content : null,
      oldPath: typeof e.oldPath === "string" ? e.oldPath : undefined,
    };
    return isValidFileChange(c) ? c : null;
  }
  return null;
}
