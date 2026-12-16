// Pure project-indexing core: ignore rules, language/symbol/import
// extraction, API-route discovery, entrypoints, frameworks, search and
// relevance scoring. No Node/DB imports — unit-testable in isolation.
// The DB-backed cache lives in project-index.ts.

export interface IndexFileInput {
  path: string;
  content: string | null;
  size?: number;
}

export type SymbolKind = "function" | "class" | "interface" | "type" | "const" | "component" | "route";

export interface SymbolInfo {
  name: string;
  kind: SymbolKind;
  line: number;
}

export interface FileIndexEntry {
  path: string;
  size: number;
  language: string;
  hash: string;
  lines: number;
  indexed: boolean;
  symbols: SymbolInfo[];
  imports: string[];
}

export interface ApiRouteInfo {
  method: string | null;
  path: string;
  file: string;
  line: number;
}

export interface ManifestSummary {
  path: string;
  name: string | null;
  scripts: string[];
  dependencies: string[];
}

export interface ProjectSummary {
  languages: Array<{ language: string; files: number; bytes: number }>;
  frameworks: string[];
  entryPoints: string[];
  apiRoutes: ApiRouteInfo[];
  manifests: ManifestSummary[];
  architecture: string;
}

export const ALWAYS_IGNORE_DIRS = [
  "node_modules", ".git", ".next", "dist", "build", "out", "coverage",
  "__pycache__", ".venv", "venv", "target", ".cache", ".turbo", ".mimox-workspaces",
];

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".avif", ".woff", ".woff2",
  ".ttf", ".eot", ".zip", ".gz", ".tar", ".mp3", ".mp4", ".pdf", ".exe", ".dll",
  ".so", ".dylib", ".class", ".jar", ".wasm",
]);

export const MAX_INDEXED_FILE_BYTES = 256 * 1024;
const MAX_SYMBOLS_PER_FILE = 200;
const MAX_IMPORTS_PER_FILE = 100;

export function contentHash(content: string): string {
  // FNV-1a — change detection only, not security-sensitive.
  let h1 = 0x811c9dc5;
  for (let i = 0; i < content.length; i++) {
    h1 ^= content.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + ":" + content.length;
}

function globToRegExp(pattern: string): RegExp {
  let re = "^";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        // ** crosses directories
        if (pattern[i + 2] === "/") { re += "(?:.*/)?"; i += 2; }
        else { re += ".*"; i += 1; }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  re += "$";
  return new RegExp(re);
}

export function parseIgnorePatterns(gitignore: string | null | undefined): string[] {
  if (!gitignore) return [];
  const out: string[] = [];
  for (const raw of gitignore.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    out.push(line);
  }
  return out;
}

function matchPattern(path: string, rawPattern: string): boolean {
  let pattern = rawPattern;
  const anchored = pattern.startsWith("/");
  if (anchored) pattern = pattern.slice(1);
  const dirOnly = pattern.endsWith("/");
  if (dirOnly) pattern = pattern.slice(0, -1);
  if (!pattern) return false;

  const segments = path.split("/");
  const hasSlash = pattern.includes("/");

  if (!hasSlash && !anchored) {
    // Bare name matches any segment.
    const re = globToRegExp(pattern);
    return segments.some((s) => re.test(s));
  }
  // Anchored/path pattern matches from root, or any leading prefix of segments.
  const re = globToRegExp(pattern);
  if (re.test(path)) return true;
  for (let i = 1; i < segments.length; i++) {
    if (re.test(segments.slice(0, i).join("/"))) return true;
  }
  return false;
}

export function isIgnored(path: string, patterns: string[]): boolean {
  const segments = path.split("/");
  if (segments.some((s) => ALWAYS_IGNORE_DIRS.includes(s))) return true;
  let ignored = false;
  for (const raw of patterns) {
    const negated = raw.startsWith("!");
    const pattern = negated ? raw.slice(1) : raw;
    if (matchPattern(path, pattern)) ignored = !negated;
  }
  return ignored;
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  ".ts": "typescript", ".tsx": "typescript",
  ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".py": "python",
  ".html": "html", ".htm": "html",
  ".css": "css", ".scss": "css", ".less": "css",
  ".json": "json",
  ".md": "markdown",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".rb": "ruby",
  ".php": "php",
  ".c": "c", ".h": "c", ".cpp": "cpp", ".cc": "cpp", ".hpp": "cpp",
  ".cs": "csharp",
  ".sh": "shell",
  ".yml": "yaml", ".yaml": "yaml",
  ".toml": "toml",
  ".sql": "sql",
  ".vue": "vue",
  ".svelte": "svelte",
};

export function languageOf(path: string): string {
  const idx = path.lastIndexOf(".");
  if (idx < 0) {
    const base = path.split("/").pop() || path;
    if (base === "Dockerfile") return "dockerfile";
    if (base === "Makefile") return "makefile";
    return "text";
  }
  return LANGUAGE_BY_EXT[path.slice(idx).toLowerCase()] || "text";
}

export function isBinaryPath(path: string): boolean {
  const idx = path.lastIndexOf(".");
  return idx >= 0 && BINARY_EXTENSIONS.has(path.slice(idx).toLowerCase());
}

const JS_SYMBOL_PATTERNS: Array<{ re: RegExp; kind: SymbolKind }> = [
  { re: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/, kind: "function" },
  { re: /^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class" },
  { re: /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: "interface" },
  { re: /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<|=)/, kind: "type" },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function|\()/, kind: "const" },
  { re: /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Z][\w$]*)\s*=/, kind: "component" },
];

export function extractSymbols(content: string, language: string): SymbolInfo[] {
  const out: SymbolInfo[] = [];
  const lines = content.split("\n");
  const isJs = language === "javascript" || language === "typescript" || language === "vue" || language === "svelte";
  for (let i = 0; i < lines.length && out.length < MAX_SYMBOLS_PER_FILE; i++) {
    const line = lines[i];
    if (isJs) {
      for (const { re, kind } of JS_SYMBOL_PATTERNS) {
        const m = line.match(re);
        if (m) {
          out.push({ name: m[1], kind: kind === "component" && /^[A-Z]/.test(m[1]) ? "component" : kind, line: i + 1 });
          break;
        }
      }
    } else if (language === "python") {
      const m = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/) || line.match(/^\s*class\s+([A-Za-z_]\w*)/);
      if (m) out.push({ name: m[1], kind: /^\s*class\s/.test(line) ? "class" : "function", line: i + 1 });
    } else if (language === "go") {
      const m = line.match(/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/) || line.match(/^\s*type\s+([A-Za-z_]\w*)\s+/);
      if (m) out.push({ name: m[1], kind: /^(\s*)func\s/.test(line) ? "function" : "type", line: i + 1 });
    } else if (language === "rust") {
      const m = line.match(/^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/) || line.match(/^\s*(?:pub\s+)?struct\s+([A-Za-z_]\w*)/);
      if (m) out.push({ name: m[1], kind: /fn\s/.test(line) ? "function" : "type", line: i + 1 });
    } else if (language === "java" || language === "csharp" || language === "cpp" || language === "c") {
      const m = line.match(/\b(?:class|interface|struct|enum)\s+([A-Za-z_]\w*)/);
      if (m) out.push({ name: m[1], kind: "class", line: i + 1 });
    } else if (language === "ruby") {
      const m = line.match(/^\s*def\s+([A-Za-z_]\w*)/) || line.match(/^\s*class\s+([A-Za-z_]\w*)/);
      if (m) out.push({ name: m[1], kind: /class\s/.test(line) ? "class" : "function", line: i + 1 });
    }
  }
  return out;
}

export function extractImports(content: string, language: string): string[] {
  const out = new Set<string>();
  const patterns: RegExp[] =
    language === "python"
      ? [/^\s*from\s+([\w.]+)\s+import/, /^\s*import\s+([\w.]+)/]
      : language === "go"
        ? [/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/, /^\s*"([^"]+)"/]
        : language === "css"
          ? [/@import\s+(?:url\()?["']([^"')]+)["']/]
          : [
              /^\s*import\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/,
              /^\s*export\s+[^"']*?\s+from\s+["']([^"']+)["']/,
              /\brequire\(\s*["']([^"']+)["']\s*\)/,
              /\bimport\(\s*["']([^"']+)["']\s*\)/,
            ];
  for (const line of content.split("\n")) {
    for (const re of patterns) {
      const m = line.match(re);
      if (m) {
        out.add(m[1]);
        if (out.size >= MAX_IMPORTS_PER_FILE) return [...out];
      }
    }
  }
  return [...out];
}

function nextRoutePathFromFile(file: string): string | null {
  const m = file.match(/^(?:src\/)?app\/(api\/.+)\/route\.[tj]sx?$/);
  if (m) {
    return "/" + m[1]
      .split("/")
      .filter((seg) => !(seg.startsWith("(") && seg.endsWith(")")))
      .map((seg) => {
        const dyn = seg.match(/^\[(\.\.\.)?(.+)\]$/);
        return dyn ? `:${dyn[2]}` : seg;
      })
      .join("/");
  }
  const pages = file.match(/^(?:src\/)?pages\/api\/(.+)\.[tj]sx?$/);
  if (pages) return "/api/" + pages[1];
  return null;
}

export function extractApiRoutes(file: string, content: string): ApiRouteInfo[] {
  const out: ApiRouteInfo[] = [];
  const lines = content.split("\n");

  const fileRoute = nextRoutePathFromFile(file);
  if (fileRoute) {
    const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"];
    for (let i = 0; i < lines.length; i++) {
      for (const method of methods) {
        if (new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(lines[i])) {
          out.push({ method, path: fileRoute, file, line: i + 1 });
        }
      }
    }
    if (out.length === 0) out.push({ method: null, path: fileRoute, file, line: 1 });
    return out;
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const express = line.match(/\bapp\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*["'`]([^"'`]+)["'`]/);
    if (express) out.push({ method: express[1].toUpperCase(), path: express[2], file, line: i + 1 });
    const router = line.match(/\brouter\s*\.\s*(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/);
    if (router) out.push({ method: router[1].toUpperCase(), path: router[2], file, line: i + 1 });
    const flask = line.match(/@(app|bp|blueprint)\.route\(\s*["']([^"']+)["']\)/);
    if (flask) out.push({ method: null, path: flask[2], file, line: i + 1 });
    const fastapi = line.match(/@app\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']\)/);
    if (fastapi) out.push({ method: fastapi[1].toUpperCase(), path: fastapi[2], file, line: i + 1 });
    if (out.length >= 100) break;
  }
  return out;
}

export function buildFileEntry(input: IndexFileInput): FileIndexEntry {
  const content = input.content ?? "";
  const size = input.size ?? content.length;
  const language = languageOf(input.path);
  const indexed = !isBinaryPath(input.path) && size <= MAX_INDEXED_FILE_BYTES && !content.includes("\0");
  return {
    path: input.path,
    size,
    language,
    hash: contentHash(content),
    lines: content ? content.split("\n").length : 0,
    indexed,
    symbols: indexed ? extractSymbols(content, language) : [],
    imports: indexed ? extractImports(content, language) : [],
  };
}

const ENTRY_CANDIDATES = [
  "index.html", "public/index.html",
  "src/main.tsx", "src/main.ts", "src/main.jsx", "src/main.js",
  "src/index.tsx", "src/index.ts", "src/index.js",
  "main.js", "index.js", "server.js", "app.js",
  "main.py", "app.py", "manage.py", "wsgi.py",
  "src/main.rs", "main.go", "cmd/server/main.go",
];

export function findEntryPoints(paths: string[], manifests: ManifestSummary[]): string[] {
  const out = new Set<string>();
  for (const c of ENTRY_CANDIDATES) if (paths.includes(c)) out.add(c);
  const mainGo = paths.filter((p) => p.endsWith("/main.go"));
  for (const p of mainGo.slice(0, 3)) out.add(p);
  for (const m of manifests) {
    void m;
  }
  return [...out];
}

const FRAMEWORK_DEPS: Array<{ dep?: string; file?: string; label: string }> = [
  { dep: "next", label: "Next.js" },
  { dep: "react", label: "React" },
  { dep: "vue", label: "Vue" },
  { dep: "@angular/core", label: "Angular" },
  { dep: "vite", label: "Vite" },
  { dep: "express", label: "Express" },
  { dep: "fastify", label: "Fastify" },
  { dep: "astro", label: "Astro" },
  { dep: "svelte", label: "Svelte" },
  { file: "manage.py", label: "Django" },
  { file: "requirements.txt", label: "Python (pip)" },
  { file: "go.mod", label: "Go" },
  { file: "Cargo.toml", label: "Rust" },
];

export function summarizeProject(
  entries: FileIndexEntry[],
  manifestInputs: Array<{ path: string; content: string | null }>
): ProjectSummary {
  const paths = entries.map((e) => e.path);
  const byLang = new Map<string, { language: string; files: number; bytes: number }>();
  for (const e of entries) {
    const cur = byLang.get(e.language) || { language: e.language, files: 0, bytes: 0 };
    cur.files++;
    cur.bytes += e.size;
    byLang.set(e.language, cur);
  }
  const languages = [...byLang.values()].sort((a, b) => b.files - a.files);

  const manifests: ManifestSummary[] = [];
  const allDeps = new Set<string>();
  for (const m of manifestInputs) {
    if (m.path === "package.json" && m.content) {
      try {
        const pkg = JSON.parse(m.content) as any;
        const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
        deps.forEach((d) => allDeps.add(d));
        manifests.push({
          path: m.path,
          name: typeof pkg.name === "string" ? pkg.name : null,
          scripts: Object.keys(pkg.scripts || {}),
          dependencies: deps,
        });
      } catch {
        manifests.push({ path: m.path, name: null, scripts: [], dependencies: [] });
      }
    } else if (m.path === "requirements.txt" && m.content) {
      const deps = m.content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => l.split(/[=<>~ \[]/)[0]);
      deps.forEach((d) => allDeps.add(d));
      manifests.push({ path: m.path, name: null, scripts: [], dependencies: deps });
    } else {
      manifests.push({ path: m.path, name: null, scripts: [], dependencies: [] });
    }
  }

  const frameworks: string[] = [];
  for (const f of FRAMEWORK_DEPS) {
    if ((f.dep && allDeps.has(f.dep)) || (f.file && paths.includes(f.file))) frameworks.push(f.label);
  }
  if (paths.some((p) => p.includes("vite.config."))) frameworks.push("Vite");
  if (paths.some((p) => p.includes("next.config."))) frameworks.push("Next.js");
  const uniqueFrameworks = [...new Set(frameworks)];

  const entryPoints = findEntryPoints(paths, manifests);

  let architecture = "Static site";
  const hasApi = entries.some((e) => nextRoutePathFromFile(e.path) !== null);
  const hasBackendDep = ["express", "fastify"].some((d) => allDeps.has(d)) || paths.includes("manage.py") || paths.includes("requirements.txt") || paths.includes("go.mod");
  const hasFrontend = ["react", "vue", "next", "@angular/core", "svelte"].some((d) => allDeps.has(d)) || paths.includes("index.html");
  if (hasApi || hasBackendDep) architecture = hasFrontend ? "Full-stack (frontend + backend/API)" : "Backend / API service";
  else if (hasFrontend) architecture = "Frontend app";

  return { languages, frameworks: uniqueFrameworks, entryPoints, apiRoutes: [], manifests, architecture };
}

export interface CodeMatch {
  path: string;
  line: number;
  text: string;
}

export function searchFiles(
  files: Array<{ path: string; content: string }>,
  query: string,
  opts: { regex?: boolean; limit?: number; maxLineLength?: number } = {}
): CodeMatch[] {
  const limit = opts.limit ?? 50;
  const maxLineLength = opts.maxLineLength ?? 240;
  let re: RegExp | null = null;
  if (opts.regex) {
    try { re = new RegExp(query, "i"); } catch { re = null; }
  }
  const needle = query.toLowerCase();
  const out: CodeMatch[] = [];
  for (const f of files) {
    const lines = f.content.split("\n");
    for (let i = 0; i < lines.length && out.length < limit; i++) {
      const line = lines[i];
      const hit = re ? re.test(line) : line.toLowerCase().includes(needle);
      if (hit) {
        const trimmed = line.trim();
        out.push({ path: f.path, line: i + 1, text: trimmed.length > maxLineLength ? trimmed.slice(0, maxLineLength) + "…" : trimmed });
      }
    }
    if (out.length >= limit) break;
  }
  return out;
}

export function tokenizeQuery(q: string): string[] {
  const terms = new Set<string>();
  for (const raw of q.split(/[^A-Za-z0-9_$]+/)) {
    if (!raw) continue;
    const split = raw.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
    for (const part of split.split(" ")) {
      const t = part.toLowerCase();
      if (t.length >= 3) terms.add(t);
    }
  }
  return [...terms];
}

export function scoreEntry(entry: FileIndexEntry, terms: string[], content: string | null): number {
  let score = 0;
  const pathLower = entry.path.toLowerCase();
  for (const term of terms) {
    if (pathLower.includes(term)) score += 10;
    for (const sym of entry.symbols) {
      const name = sym.name.toLowerCase();
      if (name === term) score += 16;
      else if (name.includes(term)) score += 8;
    }
    for (const imp of entry.imports) {
      if (imp.toLowerCase().includes(term)) score += 2;
    }
  }
  if (content && terms.length) {
    const lower = content.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      let idx = 0;
      while (hits < 40) {
        const found = lower.indexOf(term, idx);
        if (found < 0) break;
        hits++;
        idx = found + term.length;
      }
    }
    score += Math.min(hits, 12);
  }
  return score;
}

export function excerptAround(content: string, centerLine: number, radius = 5, maxChars = 1800): string {
  const lines = content.split("\n");
  const center = Math.max(1, Math.min(centerLine, lines.length));
  const start = Math.max(1, center - radius);
  const end = Math.min(lines.length, center + radius);
  const text = lines
    .slice(start - 1, end)
    .map((l, i) => `${start + i}: ${l}`)
    .join("\n");
  return text.length > maxChars ? text.slice(0, maxChars) + "\n…" : text;
}

export function firstMatchLine(content: string, terms: string[]): number {
  const lines = content.split("\n");
  const lowers = terms;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].toLowerCase();
    if (lowers.some((t) => l.includes(t))) return i + 1;
  }
  return 1;
}
