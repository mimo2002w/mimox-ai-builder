import { listProjectFiles, readProjectFile } from "./project-files";
import { subscribeAgentEvents } from "./agent-bus";
import { projectMirrorDir } from "./workspace-fs";
import * as fs from "fs";
import * as path from "path";
import { parseProjectIndex as diskParseProjectIndex, summarizeProjectIndex as diskSummarizeProjectIndex, findRelevantFiles as diskFindRelevantFiles } from "./project-index-diskwalk";
import {
  MAX_INDEXED_FILE_BYTES,
  buildFileEntry,
  contentHash,
  excerptAround,
  extractApiRoutes,
  firstMatchLine,
  isBinaryPath,
  isIgnored,
  parseIgnorePatterns,
  scoreEntry,
  searchFiles,
  summarizeProject,
  tokenizeQuery,
  type ApiRouteInfo,
  type FileIndexEntry,
  type ProjectSummary,
} from "./project-index-core";

// DB-backed incremental project index. The index stores only derived data
// (hashes, symbols, imports) — never file contents — so memory stays bounded
// on large projects. Rebuilds reuse unchanged entries by content hash and
// are invalidated per-path by FILE_CHANGED bus events, so the index can
// never serve stale structure after agent/editor writes.

interface IndexState {
  builtAt: string;
  entries: Map<string, FileIndexEntry>;
  summary: ProjectSummary;
  fileCount: number;
  indexedCount: number;
  lastRebuilt: number;
  lastReused: number;
}

const g = globalThis as unknown as {
  __mimoxProjectIndex?: Map<string, IndexState>;
  __mimoxProjectIndexSubs?: Set<string>;
};
const cache: Map<string, IndexState> = (g.__mimoxProjectIndex ??= new Map());
const subscribed: Set<string> = (g.__mimoxProjectIndexSubs ??= new Set());

export function invalidateProjectIndex(projectId: string, filePath?: string) {
  const state = cache.get(projectId);
  if (!state) return;
  if (filePath) state.entries.delete(filePath);
  else cache.delete(projectId);
}

function ensureInvalidationSubscription(projectId: string) {
  if (subscribed.has(projectId)) return;
  subscribed.add(projectId);
  subscribeAgentEvents(projectId, (event) => {
    if (event.type !== "FILE_CHANGED") return;
    const payload = event.payload || {};
    const state = cache.get(projectId);
    if (!state) return;
    if (typeof payload.oldPath === "string") state.entries.delete(payload.oldPath);
    if (typeof payload.path === "string") {
      if (payload.action === "deleted") state.entries.delete(payload.path);
      else state.entries.delete(payload.path); // force re-extraction next build
    }
  });
}

const MANIFEST_PATHS = new Set([
  "package.json", "requirements.txt", "pyproject.toml", "go.mod", "Cargo.toml", "pom.xml", "composer.json",
]);

export async function getProjectIndex(
  projectId: string,
  opts: { refresh?: boolean } = {}
): Promise<{ index: IndexState; summary: ProjectSummary }> {
  ensureInvalidationSubscription(projectId);
  const rows = await listProjectFiles(projectId);
  const byPath = new Map(rows.map((r) => [r.path, r]));

  const gitignore = byPath.get(".gitignore")?.content ?? null;
  const patterns = parseIgnorePatterns(gitignore);

  const previous = opts.refresh ? undefined : cache.get(projectId);
  const entries = new Map<string, FileIndexEntry>();
  let rebuilt = 0;
  let reused = 0;

  for (const row of rows) {
    if (isIgnored(row.path, patterns)) continue;
    if (row.path === ".gitignore") continue;
    const content = row.content ?? "";
    const cached = previous?.entries.get(row.path);
    if (cached && cached.hash === contentHash(content)) {
      entries.set(row.path, cached);
      reused++;
    } else {
      entries.set(row.path, buildFileEntry({ path: row.path, content, size: content.length }));
      rebuilt++;
    }
  }

  const manifestInputs = [...byPath.entries()]
    .filter(([p]) => MANIFEST_PATHS.has(p))
    .map(([path, r]) => ({ path, content: r.content ?? null }));

  const summary = summarizeProject([...entries.values()], manifestInputs);

  // API routes need content scanning — do it only for indexed-size files.
  const routes: ApiRouteInfo[] = [];
  for (const row of rows) {
    if (!entries.has(row.path)) continue;
    const content = row.content ?? "";
    if (content.length > MAX_INDEXED_FILE_BYTES || content.includes("\0")) continue;
    routes.push(...extractApiRoutes(row.path, content));
    if (routes.length >= 200) break;
  }
  summary.apiRoutes = routes.slice(0, 200);

  const state: IndexState = {
    builtAt: new Date().toISOString(),
    entries,
    summary,
    fileCount: entries.size,
    indexedCount: [...entries.values()].filter((e) => e.indexed).length,
    lastRebuilt: rebuilt,
    lastReused: reused,
  };
  cache.set(projectId, state);
  return { index: state, summary };
}

export async function searchProjectCode(
  projectId: string,
  query: string,
  opts: { regex?: boolean; limit?: number } = {}
) {
  const { index } = await getProjectIndex(projectId);
  const rows = await listProjectFiles(projectId);
  const files = rows
    .filter((r) => index.entries.get(r.path)?.indexed)
    .map((r) => ({ path: r.path, content: r.content ?? "" }));
  return searchFiles(files, query, { regex: opts.regex, limit: opts.limit ?? 50 });
}

export async function searchProjectSymbols(projectId: string, query: string, limit = 100) {
  const { index } = await getProjectIndex(projectId);
  const needle = query.toLowerCase();
  const out: Array<{ path: string; name: string; kind: string; line: number }> = [];
  for (const entry of index.entries.values()) {
    for (const sym of entry.symbols) {
      const name = sym.name.toLowerCase();
      if (name === needle || name.includes(needle)) {
        out.push({ path: entry.path, name: sym.name, kind: sym.kind, line: sym.line });
        if (out.length >= limit) return out;
      }
    }
  }
  out.sort((a, b) => (a.name === query ? -1 : b.name === query ? 1 : a.path.localeCompare(b.path)));
  return out;
}

export function summarizeIndexForPrompt(summary: ProjectSummary, fileCount: number, indexedCount: number): string {
  const lines: string[] = [];
  lines.push(`Project: ${fileCount} files (${indexedCount} indexed), architecture: ${summary.architecture}.`);
  if (summary.frameworks.length) lines.push(`Frameworks: ${summary.frameworks.join(", ")}.`);
  if (summary.languages.length) {
    lines.push(`Languages: ${summary.languages.slice(0, 8).map((l) => `${l.language} (${l.files} files)`).join(", ")}.`);
  }
  if (summary.entryPoints.length) lines.push(`Entry points: ${summary.entryPoints.join(", ")}.`);
  for (const m of summary.manifests) {
    const bits: string[] = [];
    if (m.name) bits.push(`name=${m.name}`);
    if (m.scripts.length) bits.push(`scripts=[${m.scripts.join(", ")}]`);
    if (m.dependencies.length) bits.push(`deps=${m.dependencies.length}`);
    if (bits.length) lines.push(`Manifest ${m.path}: ${bits.join("; ")}.`);
  }
  if (summary.apiRoutes.length) {
    lines.push(`API routes: ${summary.apiRoutes.slice(0, 20).map((r) => `${r.method ?? "*"} ${r.path} (${r.file})`).join("; ")}.`);
  }
  return lines.join("\n");
}

/**
 * Retrieve the most relevant excerpts for a free-text query — never the
 * whole project. Scores by path/symbol/import/content hits and returns
 * line-numbered excerpts around the best match in the top files.
 */
export async function getRelevantContext(
  projectId: string,
  query: string,
  budgetChars = 12000
): Promise<{ context: string; filesUsed: string[]; summary: ProjectSummary }> {
  const { index, summary } = await getProjectIndex(projectId);
  const terms = tokenizeQuery(query);
  const rows = await listProjectFiles(projectId);
  const byPath = new Map(rows.map((r) => [r.path, r]));

  const scored: Array<{ entry: FileIndexEntry; score: number }> = [];
  for (const entry of index.entries.values()) {
    const row = byPath.get(entry.path);
    const content = entry.indexed ? row?.content ?? null : null;
    const score = scoreEntry(entry, terms, content);
    const isEntry = summary.entryPoints.includes(entry.path) ? 5 : 0;
    const isManifest = MANIFEST_PATHS.has(entry.path) ? 5 : 0;
    if (score + isEntry + isManifest > 0 || terms.length === 0) {
      scored.push({ entry, score: score + isEntry + isManifest });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 8);

  const parts: string[] = [summarizeIndexForPrompt(summary, index.fileCount, index.indexedCount)];
  const filesUsed: string[] = [];
  let used = parts[0].length;

  for (const { entry } of top) {
    const row = byPath.get(entry.path);
    if (!row) continue;
    if (isBinaryPath(entry.path)) continue;
    const content = row.content ?? "";
    filesUsed.push(entry.path);
    let excerpt: string;
    if (MANIFEST_PATHS.has(entry.path)) {
      excerpt = content.slice(0, 600);
    } else if (entry.indexed && content) {
      const line = firstMatchLine(content, terms);
      excerpt = excerptAround(content, line, 5, 1600);
    } else {
      excerpt = "(not indexed — metadata only: " + entry.symbols.slice(0, 10).map((s) => s.name).join(", ") + ")";
    }
    const block = `\n--- ${entry.path} ---\n${excerpt}`;
    if (used + block.length > budgetChars) {
      const remaining = budgetChars - used;
      if (remaining < 200) break;
      parts.push(block.slice(0, remaining));
      used = budgetChars;
      break;
    }
    parts.push(block);
    used += block.length;
  }

  return { context: parts.join("\n"), filesUsed, summary };
}

export async function readIndexedFileExcerpt(projectId: string, filePath: string, centerLine?: number, radius = 20) {
  const file = await readProjectFile(projectId, filePath);
  if (!file) return null;
  const content = file.content ?? "";
  if (centerLine) return excerptAround(content, centerLine, radius, 4000);
  return excerptAround(content, 1, radius, 4000);
}

/**
 * Additional code-understanding layer: walks the on-disk project mirror
 * (outside the app directory) and extracts symbols/imports/exports/framework
 * via regex-based parsing. Complements the DB-backed index above; all
 * existing exports remain unchanged.
 */
export async function diskWalkProject(projectId: string) {
  const dir = projectMirrorDir(projectId);
  let exists = false;
  try { fs.statSync(dir); exists = true; } catch { exists = false; }
  if (!exists) {
    return { fileCount: 0, indexedCount: 0, symbols: [], imports: [], exports: [], entryPoints: [], framework: { name: "unknown", entrypoints: [], apis: [], hasBuildScript: false, hasDevScript: false, hasTestScript: false, dependencies: [], devDependencies: [] }, dependencyGraph: new Map<string, string[]>(), ignorePatterns: [] };
  }
  return diskParseProjectIndex(dir);
}

export { diskParseProjectIndex, diskSummarizeProjectIndex, diskFindRelevantFiles };

function readdirRecursive(dir: string): string[] {
  const out: string[] = [];
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...readdirRecursive(full));
    else out.push(full);
  }
  return out;
}
