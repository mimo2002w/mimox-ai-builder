#!/usr/bin/env node
// MIMOX BUILDER AI — Database Backup & Restore System
//
// Usage:
//   node scripts/db-backup.mjs backup [outputFile]
//   node scripts/db-backup.mjs restore <backupFile>
//   node scripts/db-backup.mjs verify <backupFile>
//
// Requires: pg_dump and pg_restore in PATH (PostgreSQL client tools).
// Reads DATABASE_URL from environment. Never stores passwords or connection
// secrets inside backup files, and never prints them to stdout/stderr.
//
// IMPORTANT: Take a backup BEFORE running any destructive migration.
//   node scripts/db-backup.mjs backup
//   npx prisma migrate deploy

import * as fs from "fs";
import * as path from "path";
import * as url from "url";
import { spawnSync } from "child_process";

const BACKUP_DIR = path.join(process.cwd(), "backups");
const DEFAULT_BACKUP_FILE = path.join(
  BACKUP_DIR,
  `mimox-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.custom`,
);

// Tables that must be present in a valid MIMOX backup (subset for integrity
// verification). These are the core business tables.
const CORE_TABLES = [
  "User",
  "Project",
  "ProjectFile",
  "Conversation",
  "ChatMessage",
  "AuditLog",
  "IdempotencyKey",
];

function getDatabaseUrl(): string {
  const urlValue = process.env.DATABASE_URL;
  if (!urlValue) {
    throw new Error("DATABASE_URL is not set. Cannot perform backup/restore.");
  }
  return urlValue;
}

function parseDbUrl(dbUrl: string) {
  const parsed = new url.URL(dbUrl);
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`Unsupported DATABASE_URL protocol: ${parsed.protocol}`);
  }
  return {
    host: parsed.hostname || "localhost",
    port: parsed.port || "5432",
    user: parsed.username || "postgres",
    password: parsed.password || "",
    database: parsed.pathname.replace(/^\//, "") || "postgres",
  };
}

function maskPassword(dbUrl: string): string {
  try {
    const parsed = new url.URL(dbUrl);
    if (parsed.password) parsed.password = "***";
    return parsed.toString();
  } catch {
    return dbUrl.replace(/:([^:@]+)@/, ":***@");
  }
}

function runCommand(command: string, args: string[], env: Record<string, string>) {
  const result = spawnSync(command, args, {
    env: { ...process.env, ...env },
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 100, // 100MB buffer
  });
  return {
    success: result.status === 0,
    output: result.stdout ?? "",
    error: result.stderr ?? "",
    status: result.status,
    signal: result.signal,
  };
}

function ensureBackupDir(): void {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function pgEnv(db: ReturnType<typeof parseDbUrl>): Record<string, string> {
  const env: Record<string, string> = {
    PGHOST: db.host,
    PGPORT: db.port,
    PGUSER: db.user,
    PGDATABASE: db.database,
  };
  if (db.password) env.PGPASSWORD = db.password;
  // Never save the password to disk; it lives only in this process env.
  return env;
}

export function cmdBackup(outputFile?: string): void {
  const dbUrl = getDatabaseUrl();
  const db = parseDbUrl(dbUrl);
  const backupFile = outputFile || DEFAULT_BACKUP_FILE;
  ensureBackupDir();

  // Log only the masked URL — never the raw password.
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "db_backup_start",
      service: "mimox",
      database: db.database,
      host: db.host,
      port: db.port,
      output: backupFile,
      connection: maskPassword(dbUrl),
    }),
  );

  const result = runCommand("pg_dump", [
    "--no-password",
    "--verbose",
    "--format=custom",
    "--blobs",
    "--file",
    backupFile,
    db.database,
  ], pgEnv(db));

  if (!result.success) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_backup_failed",
        service: "mimox",
        error: result.error,
      }),
    );
    process.exit(1);
  }

  let stat;
  try {
    stat = fs.statSync(backupFile);
  } catch {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_backup_failed",
        service: "mimox",
        error: "Backup file was not created.",
      }),
    );
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "db_backup_complete",
      service: "mimox",
      file: backupFile,
      sizeBytes: stat.size,
      sizeMB: (stat.size / 1024 / 1024).toFixed(2),
    }),
  );
}

export function cmdRestore(backupFile: string): void {
  if (!fs.existsSync(backupFile)) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_restore_failed",
        service: "mimox",
        error: `Backup file not found: ${backupFile}`,
      }),
    );
    process.exit(1);
  }

  const dbUrl = getDatabaseUrl();
  const db = parseDbUrl(dbUrl);

  console.error(
    `WARNING: This will RESTORE database "${db.database}" from ${backupFile}\n` +
      `ALL EXISTING DATA WILL BE OVERWRITTEN.\n` +
      `Host: ${db.host}:${db.port}, User: ${db.user}\n`,
  );

  // Safety: require explicit confirmation via environment variable
  if (process.env.MIMOX_DB_RESTORE_CONFIRM !== "yes") {
    console.error(
      'Restore requires confirmation. Set MIMOX_DB_RESTORE_CONFIRM=yes to proceed.',
    );
    process.exit(1);
  }

  // Verify integrity before restoring.
  const listResult = runCommand("pg_restore", ["--list", backupFile], pgEnv(db));
  if (!listResult.success) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_restore_failed",
        service: "mimox",
        error: "Backup integrity check failed: file appears corrupt or unreadable.",
        detail: listResult.error,
      }),
    );
    process.exit(1);
  }

  const result = runCommand("pg_restore", [
    "--no-password",
    "--verbose",
    "--clean",
    "--if-exists",
    "--no-owner",
    "--dbname",
    db.database,
    backupFile,
  ], pgEnv(db));

  if (!result.success) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_restore_failed",
        service: "mimox",
        error: result.error,
      }),
    );
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "db_restore_complete",
      service: "mimox",
      database: db.database,
      file: backupFile,
    }),
  );
}

export function cmdVerify(backupFile: string): void {
  if (!fs.existsSync(backupFile)) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_verify_failed",
        service: "mimox",
        error: `Backup file not found: ${backupFile}`,
      }),
    );
    process.exit(1);
  }

  const stat = fs.statSync(backupFile);
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "db_verify_start",
      service: "mimox",
      file: backupFile,
      sizeBytes: stat.size,
      sizeMB: (stat.size / 1024 / 1024).toFixed(2),
    }),
  );

  const dbUrl = getDatabaseUrl();
  const db = parseDbUrl(dbUrl);

  const result = runCommand("pg_restore", ["--list", backupFile], pgEnv(db));
  if (!result.success) {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: "error",
        event: "db_verify_failed",
        service: "mimox",
        error: "Backup file appears to be corrupt or unreadable.",
        detail: result.error,
      }),
    );
    process.exit(1);
  }

  const lines = result.output.trim().split("\n").filter((l) => l.length > 0);

  // Integrity: confirm core tables are present in the archive.
  const presentTables = new Set<string>();
  for (const line of lines) {
    // pg_restore --list lines look like:
    //   1; 2351 1843 TABLE - public User
    // We match table entries whose name appears at the end.
    for (const table of CORE_TABLES) {
      if (line.includes(`TABLE ${table}`) || line.includes(` TABLE ` + table)) {
        presentTables.add(table);
      }
    }
  }

  const missing = CORE_TABLES.filter((t) => !presentTables.has(t));

  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "db_verify_complete",
      service: "mimox",
      items: lines.length,
      coreTablesPresent: [...presentTables],
      missingCoreTables: missing,
      valid: missing.length === 0,
    }),
  );

  if (missing.length > 0) {
    console.error(
      `Verification WARNING: backup is missing core tables: ${missing.join(", ")}`,
    );
    process.exit(1);
  }

  console.log("Verification passed. Backup is readable and contains core tables.");
}

// CLI entry point
const [command, arg1] = process.argv.slice(2);

try {
  switch (command) {
    case "backup":
      cmdBackup(arg1);
      break;
    case "restore":
      if (!arg1) {
        console.error("Usage: node scripts/db-backup.mjs restore <backupFile>");
        process.exit(1);
      }
      cmdRestore(arg1);
      break;
    case "verify":
      if (!arg1) {
        console.error("Usage: node scripts/db-backup.mjs verify <backupFile>");
        process.exit(1);
      }
      cmdVerify(arg1);
      break;
    default:
      console.log("MIMOX DB Backup/Restore Tool");
      console.log("");
      console.log("Usage:");
      console.log("  node scripts/db-backup.mjs backup [outputFile]");
      console.log("  node scripts/db-backup.mjs restore <backupFile>");
      console.log("  node scripts/db-backup.mjs verify <backupFile>");
      console.log("");
      console.log("Environment:");
      console.log("  DATABASE_URL                 — PostgreSQL connection string (required)");
      console.log("  MIMOX_DB_RESTORE_CONFIRM=yes — required to confirm restore operations");
      console.log("");
      console.log("Safety:");
      console.log("  - Take a backup before running migrations: `npm run db:backup`");
      console.log("  - Restore overwrites ALL existing data; confirmation is mandatory.");
      process.exit(1);
  }
} catch (e: any) {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "fatal",
      event: "db_backup_fatal",
      service: "mimox",
      error: e?.message || String(e),
    }),
  );
  process.exit(1);
}
