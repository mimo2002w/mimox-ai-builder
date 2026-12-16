// Repaired disk-walker (project code intelligence).
//
// This is the orphaned `project-index-core.orphaned-*.bak.ts.txt` disk-walker
// with the two known defects fixed and integrated as an ADDITIONAL layer:
//   1. Regexes with the /g flag used via .test() advanced lastIndex across
//      calls (extractExports) — non-global patterns are used now.
//   2. The import-source capture group was mis-referenced (extractSymbolsTS)
//      — the correct capture groups are used now.
//
// All existing project-index exports remain untouched; this file only adds
// disk-walk based code understanding on top of the DB-backed index.
import * as fs from "fs";
import * as path from "path";

export interface CodeSymbol {
  kind: "function" | "class" | "interface" | "type" | "variable" | "constant" | "import" | "export" | "component" | "hook";
  name: string;
  file: string;
  line: number;
  col: number;
  signature?: string;
  doc?: string;
  isExported: boolean;
  isDefault: boolean;
  complexity: number;
}

export interface CodeImport {
  source: string;
  specifiers: string[];
  defaultImport?: string;
  namespaceImport?: string;
  file: string;
  line: number;
  isTypeOnly: boolean;
}

export interface CodeExport {
  kind: "named" | "default" | "re-export";
  names: string[];
  source?: string;
  file: string;
  line: number;
  isTypeOnly: boolean;
}

export interface EntryPoint {
  type: "html" | "jsx" | "tsx" | "vue" | "server" | "cli" | "config" | "style";
  path: string;
  confidence: number;
  reason: string;
}

export interface FrameworkInfo {
  name: "react" | "nextjs" | "vite" | "express" | "flask" | "fastapi" | "generic" | "unknown";
  version?: string;
  entrypoints: EntryPoint[];
  apis: string[];
  hasBuildScript: boolean;
  hasDevScript: boolean;
  hasTestScript: boolean;
  dependencies: string[];
  devDependencies: string[];
}

export interface ProjectIndexDisk {
  fileCount: number;
  indexedCount: number;
  symbols: CodeSymbol[];
  imports: CodeImport[];
  exports: CodeExport[];
  entryPoints: EntryPoint[];
  framework: FrameworkInfo;
  dependencyGraph: Map<string, string[]>;
  ignorePatterns: string[];
}

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", ".mimox_workspaces", ".mimox-workspaces", ".mimox-dev-db"]);
const SKIP_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".avif", ".woff", ".woff2", ".ttf", ".eot", ".zip", ".gz", ".mp3", ".mp4", ".pdf", ".exe", ".dll", ".lock", ".toml", ".json"]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

function extractSymbolsTS(content: string, file: string): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];
  const lines = content.split("\n");

  const defaultExportRe = /export\s+default\s+(async\s+)?(function\s+(\w+)|class\s+(\w+)|(\w+))\s*/;
  const namedExportRe = /export\s+(?:async\s+)?(function\s+(\w+)|class\s+(\w+)|const\s+(\w+)\s*[=:]|let\s+(\w+)\s*[=:]|var\s+(\w+)\s*[=:]|interface\s+(\w+)|type\s+(\w+)\s*=|enum\s+(\w+))\s*/;
  const funcRe = /(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)/g;
  const classRe = /(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/g;
  const interfaceRe = /(?:export\s+)?interface\s+(\w+)/g;
  const typeRe = /(?:export\s+)?type\s+(\w+)\s*=/g;
  const varRe = /(?:export\s+)?(?:const|let|var)\s+(\w+)\s*[:=]/g;
  const arrowRe = /(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s*)?\(([^)]*)\)\s*=>/g;
  // Groups: [1]=named-braces [2]=default [3]=ns-as-alias [4]=single-default [5]=named-after-comma [6]=source
  const importRe = /import\s+(?:(?:\{\s*([^}]*)\s*\}|(\w+)(?:\s*,\s*\*\s*as\s*(\w+))?|(\w+))\s*(?:,\s*\{\s*([^}]*)\s*\})?)\s*from\s*["']([^"']+)["']/g;
  const importTypeRe = /import\s+type\s+{(?:[^}]*)}\s*from\s*["']([^"']+)["']/g;
  const exportRe = /export\s+(?:{(?:[^}]*)}|default\s+(\w+)|(\w+)\s+from\s*["']([^"']+)["']|(\w+))/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    let m: RegExpExecArray | null;
    while ((m = defaultExportRe.exec(line)) !== null) {
      const name = m[3] || m[4] || m[5] || "default";
      symbols.push({ kind: m[3] ? "function" : m[4] ? "class" : "variable", name, file, line: lineNum, col: 0, isExported: true, isDefault: true, complexity: 5 });
      defaultExportRe.lastIndex = 0;
    }
    while ((m = namedExportRe.exec(line)) !== null) {
      const name = m[2] || m[3] || m[4] || m[5] || m[6] || m[7] || m[8] || m[9] || "";
      if (!name) continue;
      let kind: CodeSymbol["kind"] = "variable";
      if (m[2]) kind = "function";
      else if (m[3]) kind = "class";
      else if (m[7]) kind = "interface";
      else if (m[8]) kind = "type";
      symbols.push({ kind, name, file, line: lineNum, col: 0, isExported: true, isDefault: false, complexity: 5 });
      namedExportRe.lastIndex = 0;
    }
    while ((m = funcRe.exec(line)) !== null) {
      symbols.push({ kind: "function", name: m[1], file, line: lineNum, col: 0, signature: `(${m[2] || ""})`, isExported: line.includes("export"), isDefault: false, complexity: estimateComplexity(line) });
    }
    while ((m = classRe.exec(line)) !== null) {
      symbols.push({ kind: "class", name: m[1], file, line: lineNum, col: 0, isExported: line.includes("export"), isDefault: false, complexity: 6 });
    }
    while ((m = interfaceRe.exec(line)) !== null) {
      symbols.push({ kind: "interface", name: m[1], file, line: lineNum, col: 0, isExported: line.includes("export"), isDefault: false, complexity: 4 });
    }
    while ((m = typeRe.exec(line)) !== null) {
      symbols.push({ kind: "type", name: m[1], file, line: lineNum, col: 0, isExported: line.includes("export"), isDefault: false, complexity: 3 });
    }
    while ((m = arrowRe.exec(line)) !== null) {
      symbols.push({ kind: "function", name: m[1], file, line: lineNum, col: 0, signature: `(${m[2] || ""}) =>`, isExported: line.includes("export"), isDefault: false, complexity: 5 });
    }
    while ((m = varRe.exec(line)) !== null) {
      const name = m?.[1] ?? "";
      if (symbols.some((s) => s.name === name && s.line === lineNum)) continue;
      symbols.push({ kind: line.includes("const") ? "constant" : "variable", name, file, line: lineNum, col: 0, isExported: line.includes("export"), isDefault: false, complexity: 2 });
    }
    while ((m = importRe.exec(line)) !== null) {
      const named = m[1] ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
      // FIXED: correct import name/source capture groups.
      const importName = m[2] || m[4] || (m[1] ? String(m[1].split(",")[0]).trim() : "") || "";
      const source = m[6] || "";
      symbols.push({ kind: "import", name: importName, file, line: lineNum, col: 0, isExported: false, isDefault: !!m[2], complexity: 1 });
      symbols.push({ kind: "import", name: source, file, line: lineNum, col: 0, isExported: false, isDefault: false, complexity: 1 });
    }
    while ((m = exportRe.exec(line)) !== null) {
      if (m[2]) {
        symbols.push({ kind: "export", name: m[2], file, line: lineNum, col: 0, isExported: true, isDefault: false, complexity: 2 });
      }
    }
  }
  return symbols;
}

function extractImports(content: string, file: string): CodeImport[] {
  const imports: CodeImport[] = [];
  const importRe = /import\s+(?:(?:\{\s*([^}]*)\s*\}|(\w+)(?:\s*,\s*\*\s*as\s*(\w+))?|(\w+))\s*(?:,\s*\{\s*([^}]*)\s*\})?)\s*from\s*["']([^"']+)["']/g;
  const importTypeRe = /import\s+type\s+{(?:[^}]*)}\s*from\s*["']([^"']+)["']/g;
  const lines = content.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(line)) !== null) {
      const named = m[1] ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
      imports.push({ source: m[6], specifiers: named, defaultImport: m[2] || m[4] || undefined, namespaceImport: m[3] || undefined, file, line: i + 1, isTypeOnly: false });
    }
    while ((m = importTypeRe.exec(line)) !== null) {
      imports.push({ source: m[1], specifiers: [], file, line: i + 1, isTypeOnly: true });
    }
  }
  return imports;
}

function extractExports(content: string, file: string): CodeExport[] {
  const exports: CodeExport[] = [];
  const lines = content.split("\n");
  // FIXED: non-global patterns (avoid .test() lastIndex state bug).
  const namedExportRe = /export\s+{(?:[^}]*)}\s*/;
  const defaultExportRe = /export\s+default\s+/;
  const reExportRe = /export\s+(?:\w+\s+)?from\s*["']([^"']+)["']/g;
  const exportVarRe = /export\s+(?:const|let|var|function|class|interface|type)\s+/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (namedExportRe.test(line)) exports.push({ kind: "named", names: [], file, line: i + 1, isTypeOnly: false });
    if (defaultExportRe.test(line)) exports.push({ kind: "default", names: ["default"], file, line: i + 1, isTypeOnly: false });
    let m: RegExpExecArray | null;
    while ((m = reExportRe.exec(line)) !== null) {
      exports.push({ kind: "re-export", names: [], source: m[1], file, line: i + 1, isTypeOnly: false });
    }
    if (exportVarRe.test(line)) exports.push({ kind: "named", names: [], file, line: i + 1, isTypeOnly: false });
  }
  return exports;
}

function estimateComplexity(line: string): number {
  let score = 1;
  for (const token of ["async", "await", "try", "catch", "if (", "for (", "while (", "switch", "?"]) if (line.includes(token)) score += 1;
  return Math.min(score, 10);
}

function detectFramework(pkg: any, paths: string[], symbols: CodeSymbol[]): FrameworkInfo {
  const scripts: Record<string, string> = pkg?.scripts || {};
  const deps: Record<string, string> = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  const entryPoints: EntryPoint[] = [];
  const apis: string[] = [];
  let name: FrameworkInfo["name"] = "unknown";
  if (deps["next"] || paths.some((p) => p.includes("/app/") || p.includes("/pages/") || p.startsWith("app/") || p.startsWith("pages/"))) {
    name = "nextjs";
    entryPoints.push({ type: "server", path: "app/layout.tsx", confidence: 80, reason: "Next.js App Router" });
    entryPoints.push({ type: "server", path: "app/page.tsx", confidence: 80, reason: "Next.js App Router page" });
    entryPoints.push({ type: "server", path: "pages/index.tsx", confidence: 70, reason: "Next.js Pages Router" });
    for (const p of paths) {
      if ((p.includes("/api/") && p.endsWith(".ts")) || (p.includes("/api/") && p.endsWith(".tsx"))) apis.push(p);
    }
  } else if (deps["vite"] || /vite/.test(scripts.dev || "")) {
    name = "vite";
    entryPoints.push({ type: "html", path: "index.html", confidence: 90, reason: "Vite entry point" });
    entryPoints.push({ type: "jsx", path: "src/App.jsx", confidence: 70, reason: "Vite React app" });
    entryPoints.push({ type: "tsx", path: "src/App.tsx", confidence: 70, reason: "Vite TypeScript app" });
  } else if (deps["express"]) {
    name = "express";
    entryPoints.push({ type: "server", path: "server.js", confidence: 70, reason: "Express server" });
    entryPoints.push({ type: "server", path: "server.ts", confidence: 70, reason: "Express TypeScript server" });
    entryPoints.push({ type: "server", path: "index.js", confidence: 60, reason: "Express entry point" });
    entryPoints.push({ type: "server", path: "index.ts", confidence: 60, reason: "Express TypeScript entry point" });
  } else if (deps["react"]) {
    name = "react";
    entryPoints.push({ type: "jsx", path: "src/App.jsx", confidence: 80, reason: "React app" });
    entryPoints.push({ type: "tsx", path: "src/App.tsx", confidence: 80, reason: "React TypeScript app" });
    entryPoints.push({ type: "html", path: "index.html", confidence: 70, reason: "React HTML entry" });
  } else if (Object.keys(deps).length > 0 || Object.keys(scripts).length > 0) {
    name = "generic";
  }
  for (const p of paths) {
    if (p.toLowerCase().endsWith(".html") && !p.includes("/") && !p.includes("public/")) entryPoints.push({ type: "html", path: p, confidence: 90, reason: "Root HTML file" });
  }
  const configFiles = ["vite.config.ts", "vite.config.js", "next.config.ts", "next.config.js", "tailwind.config.ts", "tailwind.config.js"];
  for (const cf of configFiles) if (paths.includes(cf)) entryPoints.push({ type: "config", path: cf, confidence: 60, reason: `Build config: ${cf}` });
  return {
    name,
    version: deps[name === "nextjs" ? "next" : name === "vite" ? "vite" : name === "express" ? "express" : name === "react" ? "react" : ""],
    entrypoints: entryPoints,
    apis,
    hasBuildScript: typeof scripts.build === "string",
    hasDevScript: typeof scripts.dev === "string" || typeof scripts.start === "string",
    hasTestScript: typeof scripts.test === "string",
    dependencies: Object.keys(deps),
    devDependencies: Object.keys(pkg?.devDependencies || {}),
  };
}

function shouldSkip(relPath: string): boolean {
  const parts = relPath.split("/");
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  const ext = path.extname(relPath).toLowerCase();
  return SKIP_EXTENSIONS.has(ext);
}

function walkDir(dir: string, base: string, acc: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      walkDir(full, base, acc);
    } else if (entry.isFile() && !shouldSkip(rel)) {
      acc.push(rel);
    }
  }
  return acc;
}

export function parseProjectIndex(dir: string): ProjectIndexDisk {
  const files = walkDir(dir, dir);
  const symbols: CodeSymbol[] = [];
  const imports: CodeImport[] = [];
  const exports: CodeExport[] = [];
  const dependencyGraph = new Map<string, string[]>();
  let pkg: any = null;
  const pkgPath = path.join(dir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")); } catch {}
  }
  const paths = files.map((f) => f.split(path.sep).join("/"));
  for (const rel of paths) {
    const full = path.join(dir, ...rel.split("/"));
    let content: string;
    try {
      const stat = fs.statSync(full);
      if (stat.size > MAX_FILE_BYTES) continue;
      const buf = fs.readFileSync(full);
      if (buf.includes(0)) continue;
      content = buf.toString("utf-8");
    } catch { continue; }
    symbols.push(...extractSymbolsTS(content, rel));
    const fileImports = extractImports(content, rel);
    imports.push(...fileImports);
    dependencyGraph.set(rel, fileImports.map((i) => i.source).filter(Boolean));
    exports.push(...extractExports(content, rel));
  }
  const framework = detectFramework(pkg, paths, symbols);
  return { fileCount: files.length, indexedCount: symbols.length, symbols, imports, exports, entryPoints: framework.entrypoints, framework, dependencyGraph, ignorePatterns: [...SKIP_DIRS].map((d) => `**/${d}/**`) };
}

export function summarizeProjectIndex(index: ProjectIndexDisk): string {
  const lines: string[] = [];
  lines.push(`Framework: ${index.framework.name} (${index.framework.version || "unknown"})`);
  lines.push(`Files: ${index.fileCount} total, ${index.indexedCount} symbols indexed`);
  lines.push(`Entry points: ${index.entryPoints.length}`);
  lines.push(`API routes: ${index.framework.apis.length}`);
  lines.push(`Scripts: build=${index.framework.hasBuildScript}, dev=${index.framework.hasDevScript}, test=${index.framework.hasTestScript}`);
  if (index.entryPoints.length > 0) {
    lines.push("\nKey entry points:");
    for (const ep of index.entryPoints.slice(0, 5)) lines.push(`  - ${ep.path} (${ep.type}, ${ep.confidence}%) — ${ep.reason}`);
  }
  const byKind: Record<string, number> = {};
  for (const s of index.symbols) byKind[s.kind] = (byKind[s.kind] || 0) + 1;
  if (Object.keys(byKind).length > 0) {
    lines.push("\nSymbols by kind:");
    for (const [kind, count] of Object.entries(byKind)) lines.push(`  - ${kind}: ${count}`);
  }
  return lines.join("\n");
}

export function findRelevantFiles(index: ProjectIndexDisk, query: string, limit: number = 10): string[] {
  const q = query.toLowerCase();
  const scored: Array<{ file: string; score: number }> = [];
  for (const symbol of index.symbols) {
    const name = symbol.name.toLowerCase();
    let score = 0;
    if (name.includes(q)) score += 10;
    if (name === q) score += 20;
    if (symbol.file.toLowerCase().includes(q)) score += 5;
    if (score > 0) {
      const existing = scored.find((s) => s.file === symbol.file);
      if (existing) existing.score = Math.max(existing.score, score);
      else scored.push({ file: symbol.file, score });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.file);
}
