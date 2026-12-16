import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ancestorDirPaths,
  applyFileChangeToList,
  buildExplorerTree,
  classifyDiskChange,
  fileChangeFromEvent,
  isValidFileChange,
  resolveRemoteContent,
} from "./.build/file-sync.js";

test("explorer list: created inserts sorted, updated keeps entry", () => {
  const start = [{ path: "index.html", name: "index.html" }];
  const created = applyFileChangeToList(start, { path: "about.html", action: "created" });
  assert.deepEqual(created, [
    { path: "about.html", name: "about.html" },
    { path: "index.html", name: "index.html" },
  ]);
  const updated = applyFileChangeToList(created, { path: "about.html", action: "updated", content: "x" });
  assert.deepEqual(updated, created);
});

test("explorer list: deleted removes, renamed moves path and name", () => {
  const start = [
    { path: "a.html", name: "a.html" },
    { path: "src/app.js", name: "app.js" },
  ];
  assert.deepEqual(
    applyFileChangeToList(start, { path: "a.html", action: "deleted" }),
    [{ path: "src/app.js", name: "app.js" }]
  );
  assert.deepEqual(
    applyFileChangeToList(start, { path: "src/main.js", action: "renamed", oldPath: "src/app.js" }),
    [
      { path: "a.html", name: "a.html" },
      { path: "src/main.js", name: "main.js" },
    ]
  );
  // Rename of a path not in the list still adds the new path.
  const added = applyFileChangeToList(start, { path: "new.html", action: "renamed", oldPath: "missing.html" });
  assert.ok(added.some((f) => f.path === "new.html"));
});

test("remote content resolution protects unsaved edits", () => {
  // Clean buffer + new remote content → apply (live agent edit shows up).
  assert.equal(resolveRemoteContent("v1", "v1", "v2"), "apply");
  // Dirty buffer + remote equals what the user based edits on → ignore.
  assert.equal(resolveRemoteContent("user edits", "v1", "v1"), "ignore");
  // Dirty buffer + remote already equals buffer → ignore (echo of own save).
  assert.equal(resolveRemoteContent("v2", "v1", "v2"), "ignore");
  // Dirty buffer + divergent remote → conflict, never silent overwrite.
  assert.equal(resolveRemoteContent("user edits", "v1", "agent edits"), "conflict");
});

test("disk change classification drives watcher publishing", () => {
  assert.equal(classifyDiskChange(null, null), "unchanged");
  assert.equal(classifyDiskChange(null, "h1"), "created");
  assert.equal(classifyDiskChange("h1", null), "deleted");
  assert.equal(classifyDiskChange("h1", "h1"), "unchanged");
  assert.equal(classifyDiskChange("h1", "h2"), "updated");
});

test("file change validation rejects malformed payloads", () => {
  assert.equal(isValidFileChange({ path: "a.html", action: "created" }), true);
  assert.equal(isValidFileChange({ path: "a.html", action: "updated", content: "x" }), true);
  assert.equal(isValidFileChange({ path: "a.html", action: "bogus" }), false);
  assert.equal(isValidFileChange({ action: "created" }), false);
  assert.equal(isValidFileChange({ path: "a.html", action: "created", content: 42 }), false);
  assert.equal(isValidFileChange(null), false);
  assert.equal(isValidFileChange("file"), false);
});

test("fileChangeFromEvent accepts bus and run-stream shapes only", () => {
  assert.deepEqual(
    fileChangeFromEvent({ type: "FILE_CHANGED", payload: { path: "a.css", action: "updated", content: "b{}" } }),
    { path: "a.css", action: "updated", content: "b{}" }
  );
  const runShape = fileChangeFromEvent({ type: "file", path: "a.css", action: "deleted", content: null });
  assert.equal(runShape?.action, "deleted");
  assert.equal(fileChangeFromEvent({ type: "delta", content: "hi" }), null);
  assert.equal(fileChangeFromEvent({ type: "completed" }), null);
  assert.equal(fileChangeFromEvent(null), null);
});

test("explorer tree derives folders from nested agent-created paths", () => {
  const files = [
    { path: "index.html", name: "index.html" },
    { path: "src/main.tsx", name: "main.tsx" },
    { path: "src/lib/users.ts", name: "users.ts" },
    { path: "src/lib/api.ts", name: "api.ts" },
    { path: "assets/css/main.css", name: "main.css" },
  ];
  const tree = buildExplorerTree(files);
  // Directories first at the root; folders exist even though the flat list
  // has no directory rows.
  assert.deepEqual(tree.map((n) => n.name), ["assets", "src", "index.html"]);
  const src = tree.find((n) => n.path === "src");
  assert.ok(src?.isDirectory);
  assert.deepEqual(src.children.map((n) => n.name), ["lib", "main.tsx"]);
  const lib = src.children.find((n) => n.path === "src/lib");
  assert.deepEqual(lib.children.map((n) => n.path), ["src/lib/api.ts", "src/lib/users.ts"]);
  const css = tree.find((n) => n.path === "assets")?.children[0];
  assert.equal(css.path, "assets/css");
  assert.equal(css.children[0].path, "assets/css/main.css");
});

test("ancestorDirPaths lists every parent folder for auto-expand", () => {
  assert.deepEqual(ancestorDirPaths("a/b/c.ts"), ["a", "a/b"]);
  assert.deepEqual(ancestorDirPaths("index.html"), []);
  assert.deepEqual(ancestorDirPaths("/src/main.tsx"), ["src"]);
});
