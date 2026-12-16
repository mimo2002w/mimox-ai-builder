// Pure helpers for the preview engine: project-kind detection, asset path
// safety, entrypoint resolution, MIME types and HTML asset rewriting.
// Dependency-free so they can be unit-tested directly.

export interface PreviewFileRef {
  path: string;
  content?: string | null;
}

export type PreviewFramework = "vite" | "next" | "generic" | null;

export interface PreviewKind {
  kind: "static" | "dev-server";
  /** package.json script to run for dev-server projects. */
  script?: string;
  framework: PreviewFramework;
}

const ENTRY_CANDIDATES = ["index.html", "public/index.html", "src/index.html"];

export function resolveEntryPath(paths: string[]): string | null {
  for (const candidate of ENTRY_CANDIDATES) {
    if (paths.includes(candidate)) return candidate;
  }
  const rootHtml = paths
    .filter((p) => !p.includes("/") && p.toLowerCase().endsWith(".html"))
    .sort();
  return rootHtml[0] ?? null;
}

export function detectPreviewKind(files: PreviewFileRef[]): PreviewKind {
  const paths = files.map((f) => f.path);
  const pkgFile = files.find((f) => f.path === "package.json");
  let pkg: { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null = null;
  if (pkgFile?.content) {
    try {
      pkg = JSON.parse(pkgFile.content);
    } catch {
      pkg = null;
    }
  }
  const scripts: Record<string, string> = pkg?.scripts || {};
  const deps: Record<string, string> = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  let framework: PreviewFramework = null;
  if (deps["vite"] || /vite/.test(scripts.dev || "")) framework = "vite";
  else if (deps["next"] || /next\s+dev/.test(scripts.dev || "")) framework = "next";
  else if (Object.keys(deps).length > 0 || Object.keys(scripts).length > 0) framework = "generic";

  // Script NAME ("dev" | "start" | "serve") — preview.ts runs `npm run <name>`.
  const script = scripts.dev ? "dev" : scripts.start ? "start" : scripts.serve ? "serve" : undefined;
  const hasEntry = resolveEntryPath(paths) !== null;

  // A runnable dev/start script means the project is a real app, not a
  // static page — unless it is a plain static site that also ships a
  // package.json without dev tooling (no framework detected).
  if (script && (framework === "vite" || framework === "next")) {
    return { kind: "dev-server", script, framework };
  }
  if (script && !hasEntry) {
    return { kind: "dev-server", script, framework };
  }
  return { kind: "static", framework };
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
};

export function mimeTypeFor(filePath: string): string {
  const idx = filePath.lastIndexOf(".");
  if (idx < 0) return "application/octet-stream";
  return MIME_TYPES[filePath.slice(idx).toLowerCase()] || "application/octet-stream";
}

/**
 * Normalize a user-supplied asset path to a project-relative path.
 * Returns null for anything unsafe (traversal, absolute, backslashes).
 */
export function safeAssetPath(raw: string): string | null {
  if (!raw) return null;
  const decoded = safeDecode(raw);
  if (decoded.includes("\\") || decoded.includes("\0")) return null;
  const trimmed = decoded.replace(/^\/+/, "");
  const parts = trimmed.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    out.push(part);
  }
  return out.length ? out.join("/") : null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Prepare served HTML so relative and root-absolute asset references
 * resolve under the preview base URL (e.g. /api/projects/<id>/preview/).
 * - Injects <base href="..."> when the document has none.
 * - Rewrites href="/x" / src="/x" (single leading slash) to the base so
 *   templates that reference assets absolutely still load inside preview.
 * External (https://, //) and protocol refs are left untouched.
 */
export function rewriteHtmlAssets(html: string, baseHref: string): string {
  const base = baseHref.endsWith("/") ? baseHref : `${baseHref}/`;
  let out = html.replace(
    /(\b(?:href|src)\s*=\s*["'])(\/(?!\/))/gi,
    (_m, prefix: string) => `${prefix}${base}`
  );
  if (!/<base\b/i.test(out)) {
    const baseTag = `<base href="${base}">`;
    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b[^>]*>/i, (m) => `${m}${baseTag}`);
    } else if (/<html\b[^>]*>/i.test(out)) {
      out = out.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${baseTag}</head>`);
    } else {
      out = `${baseTag}${out}`;
    }
  }
  return out;
}
