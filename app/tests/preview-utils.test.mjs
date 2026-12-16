import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detectPreviewKind,
  mimeTypeFor,
  resolveEntryPath,
  rewriteHtmlAssets,
  safeAssetPath,
} from "./.build/preview-utils.js";

const pkg = (obj) => JSON.stringify(obj);

test("static HTML project is detected as static", () => {
  const files = [
    { path: "index.html", content: "<html></html>" },
    { path: "style.css", content: "body{}" },
    { path: "app.js", content: "console.log(1)" },
  ];
  const kind = detectPreviewKind(files);
  assert.equal(kind.kind, "static");
});

test("Vite project with dev script is a dev-server project", () => {
  const files = [
    {
      path: "package.json",
      content: pkg({
        scripts: { dev: "vite", build: "vite build" },
        devDependencies: { vite: "^6.0.0", "@vitejs/plugin-react": "^4.3.0" },
      }),
    },
    { path: "index.html", content: "<html></html>" },
    { path: "src/main.jsx", content: "import React from 'react'" },
  ];
  const kind = detectPreviewKind(files);
  assert.equal(kind.kind, "dev-server");
  assert.equal(kind.framework, "vite");
  assert.equal(kind.script, "dev");
});

test("Next.js project is detected as next dev-server", () => {
  const files = [
    { path: "package.json", content: pkg({ scripts: { dev: "next dev" }, dependencies: { next: "16.5.1" } }) },
    { path: "src/app/page.tsx", content: "export default () => null" },
  ];
  const kind = detectPreviewKind(files);
  assert.equal(kind.kind, "dev-server");
  assert.equal(kind.framework, "next");
});

test("Node API with only a start script is a generic dev-server project", () => {
  const files = [
    { path: "package.json", content: pkg({ scripts: { start: "node src/index.js" }, dependencies: { express: "^4.19.0" } }) },
    { path: "src/index.js", content: "require('express')" },
  ];
  const kind = detectPreviewKind(files);
  assert.equal(kind.kind, "dev-server");
  assert.equal(kind.script, "start");
});

test("package.json without a runnable script falls back to static when index.html exists", () => {
  const files = [
    { path: "package.json", content: pkg({ scripts: { build: "echo hi" } }) },
    { path: "index.html", content: "<html></html>" },
  ];
  assert.equal(detectPreviewKind(files).kind, "static");
});

test("invalid package.json does not crash detection", () => {
  const files = [
    { path: "package.json", content: "{not json" },
    { path: "index.html", content: "<html></html>" },
  ];
  assert.equal(detectPreviewKind(files).kind, "static");
});

test("entry resolution prefers root index.html, then public, then any root html", () => {
  assert.equal(resolveEntryPath(["style.css", "index.html"]), "index.html");
  assert.equal(resolveEntryPath(["public/index.html", "src/app.js"]), "public/index.html");
  assert.equal(resolveEntryPath(["about.html", "contact.html"]), "about.html");
  assert.equal(resolveEntryPath(["README.md", "src/app.js"]), null);
});

test("MIME types cover html/css/js/images/json", () => {
  assert.match(mimeTypeFor("index.html"), /^text\/html/);
  assert.match(mimeTypeFor("style.css"), /^text\/css/);
  assert.match(mimeTypeFor("app.js"), /javascript/);
  assert.match(mimeTypeFor("module.mjs"), /javascript/);
  assert.equal(mimeTypeFor("logo.png"), "image/png");
  assert.equal(mimeTypeFor("photo.JPG"), "image/jpeg");
  assert.match(mimeTypeFor("data.json"), /application\/json/);
  assert.equal(mimeTypeFor("archive.bin"), "application/octet-stream");
  assert.equal(mimeTypeFor("noext"), "application/octet-stream");
});

test("asset path safety rejects traversal and absolute escapes", () => {
  assert.equal(safeAssetPath("style.css"), "style.css");
  assert.equal(safeAssetPath("src/app.js"), "src/app.js");
  assert.equal(safeAssetPath("../secret.txt"), null);
  assert.equal(safeAssetPath("src/../../secret.txt"), null);
  assert.equal(safeAssetPath("..%2fsecret.txt"), null);
  assert.equal(safeAssetPath("a\\b.css"), null);
  assert.equal(safeAssetPath(""), null);
  assert.equal(safeAssetPath("./style.css"), "style.css");
  assert.equal(safeAssetPath("a/./b.css"), "a/b.css");
  assert.equal(safeAssetPath("/style.css"), "style.css");
});

test("html rewriting injects base and rewrites root-absolute assets", () => {
  const html = `<!DOCTYPE html><html><head><title>t</title><link rel="stylesheet" href="/style.css"></head><body><script src="/app.js"></script><a href="https://example.com/x">ext</a><script src="//cdn.example.com/lib.js"></script></body></html>`;
  const out = rewriteHtmlAssets(html, "/api/projects/p1/preview/");
  assert.match(out, /<base href="\/api\/projects\/p1\/preview\/">/);
  assert.match(out, /href="\/api\/projects\/p1\/preview\/style\.css"/);
  assert.match(out, /src="\/api\/projects\/p1\/preview\/app\.js"/);
  assert.match(out, /href="https:\/\/example\.com\/x"/);
  assert.match(out, /src="\/\/cdn\.example\.com\/lib\.js"/);
});

test("html rewriting keeps an existing base and relative refs", () => {
  const html = `<html><head><base href="/custom/"><link href="style.css"></head><body></body></html>`;
  const out = rewriteHtmlAssets(html, "/api/projects/p1/preview/");
  assert.equal((out.match(/<base\b/g) || []).length, 1);
  assert.match(out, /href="style\.css"/);
});
