// Integration check for the filesystem watcher against the real compiled
// modules + mock JSON DB. Enabled explicitly (it mutates the dev DB):
//   MIMOX_WATCHER_TEST=1 npm test
// Compiled graph is produced by tests/run-tests.mjs into tests/.build-watcher.
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";

const require = createRequire(import.meta.url);
let failures = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { ensureWatching, stopWatching, mirrorFileToWorkspace } = require("./.build-watcher/fs-watcher.js");
  const { workspaceDir } = require("./.build-watcher/kilo-workspace.js");
  const { readProjectFile, deleteProjectFile } = require("./.build-watcher/project-files.js");
  const { subscribeAgentEvents } = require("./.build-watcher/agent-bus.js");

  const projectId = `watcher-test-${Date.now()}`;
  const userId = "watcher-test-user";
  const dir = workspaceDir(projectId, userId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "a.txt"), "v1", "utf-8");

  const busEvents = [];
  const liveChanges = [];
  const unsub = subscribeAgentEvents(projectId, (e) => {
    if (e.type === "FILE_CHANGED") busEvents.push(e);
  });

  await ensureWatching(projectId, userId, dir, (c) => liveChanges.push(c));
  await sleep(300);

  // Simulate agent writes during a run: edit, create, then delete.
  fs.writeFileSync(path.join(dir, "a.txt"), "v2-live-edit", "utf-8");
  await sleep(900);
  fs.writeFileSync(path.join(dir, "b.txt"), "created-by-agent", "utf-8");
  await sleep(900);

  const aRec = await readProjectFile(projectId, "a.txt");
  check("disk edit synced to DB during run", aRec?.content === "v2-live-edit", JSON.stringify(aRec?.content));
  const bRec = await readProjectFile(projectId, "b.txt");
  check("disk creation synced to DB during run", bRec?.content === "created-by-agent");
  check(
    "live callback fired for edit+create",
    liveChanges.some((c) => c.path === "a.txt" && c.action === "updated" && c.content === "v2-live-edit") &&
      liveChanges.some((c) => c.path === "b.txt" && c.action === "created")
  );
  check(
    "FILE_CHANGED bus events published immediately",
    busEvents.some((e) => e.payload.path === "a.txt" && e.payload.content === "v2-live-edit") &&
      busEvents.some((e) => e.payload.path === "b.txt" && e.payload.action === "created")
  );

  fs.rmSync(path.join(dir, "a.txt"));
  await sleep(900);
  const aAfter = await readProjectFile(projectId, "a.txt");
  check("disk deletion synced to DB during run", aAfter === null);
  check("deletion event published", busEvents.some((e) => e.payload.path === "a.txt" && e.payload.action === "deleted"));

  // Editor-side mirror must NOT echo back as a watcher change.
  const eventsBefore = busEvents.length;
  await mirrorFileToWorkspace(projectId, userId, "c.txt", "from-editor");
  await sleep(900);
  check("mirrored editor write suppressed (no echo event)", busEvents.length === eventsBefore);
  check("mirrored file exists on disk", fs.readFileSync(path.join(dir, "c.txt"), "utf-8") === "from-editor");

  stopWatching(projectId);
  unsub();
  await deleteProjectFile(projectId, "b.txt").catch(() => {});
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(failures === 0 ? "\nWATCHER CHECKS PASSED" : `\n${failures} WATCHER CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("watcher verification crashed:", e);
  process.exit(1);
});
