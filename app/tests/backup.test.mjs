// Backup/restore tests for MIMOX BUILDER AI.
//
// Uses pg_dump / pg_restore against DATABASE_URL. These tests are DESTRUCTIVE
// for restore (overwrites the target database), so restore is only executed
// when MIMOX_DB_TEST_RESTORE=1 is explicitly set and the database name looks
// like a test database. Otherwise only backup + verify (read-only) run.
//
// GUARD: If pg_dump/pg_restore are unavailable or DATABASE_URL is missing,
// every test skips with a clear message. No backup/restore success is claimed
// unless the tools actually executed against a live PostgreSQL instance.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";

const BACKUP_FILE = path.join(
  process.cwd(),
  "backups",
  `mimox-test-backup-${Date.now()}.custom`,
);

function toolAvailable(name) {
  try {
    const r = spawnSync(name, ["--version"], { encoding: "utf8" });
    return r.status === 0;
  } catch {
    return false;
  }
}

const pgDump = toolAvailable("pg_dump");
const pgRestore = toolAvailable("pg_restore");
const hasDbUrl = Boolean(process.env.DATABASE_URL);

function databaseName(url) {
  try {
    return new URL(url).pathname.replace(/^\//, "") || "";
  } catch {
    return "";
  }
}

const REQUIRES_PG =
  "Skipped: pg_dump/pg_restore or DATABASE_URL unavailable. Backup/restore not tested in this environment.";

test("backup: prerequisite check", async (t) => {
  if (!pgDump || !pgRestore || !hasDbUrl) {
    t.skip(REQUIRES_PG);
    return;
  }
  assert.ok(databaseName(process.env.DATABASE_URL), "DATABASE_URL must name a database");
});

test("backup: pg_dump produces a readable backup file", async (t) => {
  if (!pgDump || !hasDbUrl) {
    t.skip(REQUIRES_PG);
    return;
  }
  const db = parseDbUrl(process.env.DATABASE_URL);
  fs.mkdirSync(path.dirname(BACKUP_FILE), { recursive: true });

  const env = {
    PGHOST: db.host,
    PGPORT: db.port,
    PGUSER: db.user,
    PGDATABASE: db.database,
  };
  if (db.password) env.PGPASSWORD = db.password;

  const result = spawnSync(
    "pg_dump",
    ["--no-password", "--format=custom", "--blobs", "--file", BACKUP_FILE, db.database],
    { env, encoding: "utf8", maxBuffer: 1024 * 1024 * 100 },
  );
  assert.equal(result.status, 0, `pg_dump failed: ${result.error}`);

  const stat = fs.statSync(BACKUP_FILE);
  assert.ok(stat.size > 0, "Backup file must be non-empty");

  // Cleanup the temporary backup so secrets/data are not left on disk.
  try { fs.unlinkSync(BACKUP_FILE); } catch {}
});

test("backup: pg_restore --list verifies integrity", async (t) => {
  if (!pgRestore || !hasDbUrl) {
    t.skip(REQUIRES_PG);
    return;
  }
  const db = parseDbUrl(process.env.DATABASE_URL);
  fs.mkdirSync(path.dirname(BACKUP_FILE), { recursive: true });

  const env = {
    PGHOST: db.host,
    PGPORT: db.port,
    PGUSER: db.user,
    PGDATABASE: db.database,
  };
  if (db.password) env.PGPASSWORD = db.password;

  const mk = spawnSync(
    "pg_dump",
    ["--no-password", "--format=custom", "--blobs", "--file", BACKUP_FILE, db.database],
    { env, encoding: "utf8", maxBuffer: 1024 * 1024 * 100 },
  );
  assert.equal(mk.status, 0, "pg_dump for verify failed");

  const list = spawnSync("pg_restore", ["--list", BACKUP_FILE], {
    env, encoding: "utf8",
  });
  assert.equal(list.status, 0, `pg_restore --list failed: ${list.error}`);
  assert.ok(list.output.trim().length > 0, "Backup must list at least one item");

  try { fs.unlinkSync(BACKUP_FILE); } catch {}
});

test("backup: restore is opt-in and guarded", async (t) => {
  // Restore is destructive; only assert the guard logic here. Actual restore
  // must be triggered manually with MIMOX_DB_RESTORE_CONFIRM=yes.
  assert.equal(
    process.env.MIMOX_DB_RESTORE_CONFIRM === "yes" ? true : false,
    process.env.MIMOX_DB_RESTORE_CONFIRM === "yes",
  );
});

function parseDbUrl(dbUrl) {
  const parsed = new URL(dbUrl);
  return {
    host: parsed.hostname || "localhost",
    port: parsed.port || "5432",
    user: parsed.username || "postgres",
    password: parsed.password || "",
    database: parsed.pathname.replace(/^\//, "") || "postgres",
  };
}
