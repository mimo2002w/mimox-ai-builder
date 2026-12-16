import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildFileEntry,
  extractApiRoutes,
  isIgnored,
  parseIgnorePatterns,
  scoreEntry,
  searchFiles,
  summarizeProject,
  tokenizeQuery,
} from "./.build/project-index-core.js";

test("gitignore: dirs, bare names, globs, anchored, negation, defaults", () => {
  const patterns = parseIgnorePatterns("# comment\nnode_modules/\n*.log\n/generated\nbuild\n!keep.log\n");
  assert.equal(isIgnored("node_modules/react/index.js", patterns), true);
  assert.equal(isIgnored("src/app.log", patterns), true);
  assert.equal(isIgnored("keep.log", patterns), false);
  assert.equal(isIgnored("generated/bundle.js", patterns), true);
  assert.equal(isIgnored("src/generated/bundle.js", patterns), false); // anchored /generated
  assert.equal(isIgnored("src/build/out.js", patterns), true); // bare name any segment
  assert.equal(isIgnored("src/index.ts", patterns), false);
  assert.equal(isIgnored("anything/node_modules/x.js", []), true); // always-ignore
  assert.equal(isIgnored(".git/config", []), true);
  assert.equal(isIgnored("src/app.ts", parseIgnorePatterns("**/*.test.ts\n")), false);
  assert.equal(isIgnored("src/app.test.ts", parseIgnorePatterns("**/*.test.ts\n")), true);
});

test("symbols and imports extracted for TS and Python", () => {
  const ts = [
    `import { Router } from "./router";`,
    `export async function fetchUsers(id: string) { return id; }`,
    `export class UserService {}`,
    `export interface Session { userId: string }`,
    `export type Role = "admin" | "user";`,
    `const loadSession = async () => ({});`,
    `export function UserCard() { return null; }`,
  ].join("\n");
  const entry = buildFileEntry({ path: "src/lib/users.ts", content: ts });
  const names = entry.symbols.map((s) => s.name);
  assert.ok(names.includes("fetchUsers"), names.join(","));
  assert.ok(names.includes("UserService"));
  assert.ok(names.includes("Session"));
  assert.ok(names.includes("Role"));
  assert.ok(names.includes("loadSession"));
  assert.ok(names.includes("UserCard"));
  assert.deepEqual(entry.imports, ["./router"]);
  assert.equal(entry.language, "typescript");
  assert.equal(entry.indexed, true);

  const py = "import os\nfrom typing import List\nclass AuthService:\n    def login(self):\n        pass\n";
  const pyEntry = buildFileEntry({ path: "svc/auth_service.py", content: py });
  assert.ok(pyEntry.symbols.some((s) => s.name === "AuthService" && s.kind === "class"));
  assert.ok(pyEntry.symbols.some((s) => s.name === "login"));
  assert.ok(pyEntry.imports.includes("os"));
  assert.ok(pyEntry.imports.includes("typing"));
});

test("binary and oversize files are metadata-only", () => {
  const png = buildFileEntry({ path: "assets/logo.png", content: "x".repeat(100) });
  assert.equal(png.indexed, false);
  assert.equal(png.symbols.length, 0);
});

test("API routes discovered from Next route files, Express and Flask", () => {
  const next = extractApiRoutes(
    "src/app/api/users/[id]/route.ts",
    "export async function GET() {}\nexport function POST() {}\n"
  );
  assert.deepEqual(
    next.map((r) => `${r.method} ${r.path}`),
    ["GET /api/users/:id", "POST /api/users/:id"]
  );
  const express = extractApiRoutes("server.js", `app.get("/health", h);\nrouter.post("/login", h);\n`);
  assert.deepEqual(express.map((r) => `${r.method} ${r.path}`), ["GET /health", "POST /login"]);
  const flask = extractApiRoutes("app.py", `@app.route("/items")\ndef items():\n    pass\n`);
  assert.equal(flask[0].path, "/items");
});

test("summary detects frameworks, languages, entrypoints, manifests", () => {
  const files = [
    { path: "package.json", content: JSON.stringify({ name: "demo", scripts: { dev: "vite", test: "vitest" }, dependencies: { react: "^19" }, devDependencies: { vite: "^6" } }) },
    { path: "index.html", content: "<html></html>" },
    { path: "src/main.tsx", content: "import React from 'react'" },
    { path: "vite.config.ts", content: "export default {}" },
  ];
  const entries = files.map((f) => buildFileEntry(f));
  const summary = summarizeProject(entries, files.filter((f) => f.path === "package.json"));
  assert.ok(summary.frameworks.includes("React"));
  assert.ok(summary.frameworks.includes("Vite"));
  assert.ok(summary.entryPoints.includes("index.html"));
  assert.ok(summary.entryPoints.includes("src/main.tsx"));
  assert.equal(summary.manifests[0].name, "demo");
  assert.deepEqual(summary.manifests[0].scripts, ["dev", "test"]);
  assert.ok(summary.languages.some((l) => l.language === "typescript"));
  assert.match(summary.architecture, /Frontend/);
});

test("search: literal case-insensitive, regex mode, invalid regex falls back", () => {
  const files = [
    { path: "a.ts", content: "const FetchUsers = () => {}\nconst other = 1;\n" },
    { path: "b.ts", content: "fetchUsers(id);\n" },
  ];
  const literal = searchFiles(files, "fetchusers");
  assert.equal(literal.length, 2);
  const regex = searchFiles(files, "const\\s+\\w+\\s*=", { regex: true });
  assert.ok(regex.some((m) => m.path === "a.ts" && m.line === 1));
  const bad = searchFiles(files, "[unclosed", { regex: true });
  assert.equal(bad.length, 0);
});

test("tokenize splits camelCase and drops short terms; scoring ranks symbol hits", () => {
  assert.deepEqual(tokenizeQuery("fetchUserProfile by ID"), ["fetch", "user", "profile"]);
  const entry = buildFileEntry({ path: "src/lib/users.ts", content: "export function fetchUsers() {}\n" });
  const other = buildFileEntry({ path: "src/lib/misc.ts", content: "export function unrelatedThing() {}\n" });
  const scoreHit = scoreEntry(entry, ["fetchusers"], "export function fetchUsers() {}");
  const scoreOther = scoreEntry(other, ["fetchusers"], "nothing here");
  assert.ok(scoreHit > scoreOther);
});
