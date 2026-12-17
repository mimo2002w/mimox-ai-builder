// Compiles the pure TS modules under test (no DB/Next imports) into
// tests/.build, then runs node:test suites against the real compiled code.
import { execFileSync } from "node:child_process";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

const root = process.cwd();

execFileSync(
  process.execPath,
  [
    path.join(root, "node_modules", "typescript", "bin", "tsc"),
    "src/lib/file-sync.ts",
    "src/lib/preview-utils.ts",
    "src/lib/agent-bus.ts",
    "src/lib/agent-stream.ts",
    "src/lib/project-index-core.ts",
    "src/lib/diff.ts",
    "src/lib/agent-activity.ts",
    "src/lib/security.ts",
    "src/lib/__mock_db__/index.ts",
    "--outDir",
    "tests/.build",
    "--rootDir",
    "src/lib",
    "--module",
    "esnext",
    "--target",
    "es2022",
    "--moduleResolution",
    "bundler",
    "--skipLibCheck",
  ],
  { cwd: root, stdio: "inherit" }
);

const result = spawnSync(
  process.execPath,
  ["--test", "tests/file-sync.test.mjs", "tests/preview-utils.test.mjs", "tests/agent-bus.test.mjs", "tests/agent-stream.test.mjs", "tests/project-index.test.mjs", "tests/diff.test.mjs", "tests/agent-activity.test.mjs", "tests/security.test.mjs", "tests/database.test.mjs", "tests/database.postgres.test.mjs", "tests/backup.test.mjs"],
  { cwd: root, stdio: "inherit" }
);

if (result.status !== 0) process.exit(result.status ?? 1);

// Optional watcher integration check (mutates the mock dev DB, so it is
// opt-in): compile the watcher module graph to CommonJS, fix the "@/"
// alias emitted for kilo-workspace, then run the scenario.
if (process.env.MIMOX_WATCHER_TEST === "1") {
  // tsc reports the "@/lib/prisma" alias as unresolved in this ad-hoc
  // compile (exit code 2) but still emits JS; the alias is rewritten below.
  spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules", "typescript", "bin", "tsc"),
      "src/lib/fs-watcher.ts",
      "--outDir",
      "tests/.build-watcher",
      "--rootDir",
      "src/lib",
      "--module",
      "commonjs",
      "--target",
      "es2022",
      "--moduleResolution",
      "node",
      "--esModuleInterop",
      "--skipLibCheck",
    ],
    { cwd: root, stdio: "inherit" }
  );
  const kwPath = path.join(root, "tests", ".build-watcher", "kilo-workspace.js");
  if (!fs.existsSync(kwPath)) {
    console.error("watcher build failed: kilo-workspace.js was not emitted");
    process.exit(1);
  }
  const kw = fs.readFileSync(kwPath, "utf-8").replace(`"@/lib/prisma"`, `"./prisma"`);
  fs.writeFileSync(kwPath, kw);

  const watcherResult = spawnSync(process.execPath, ["tests/watcher-verify.mjs"], {
    cwd: root,
    stdio: "inherit",
  });
  process.exit(watcherResult.status ?? 1);
}

process.exit(0);
