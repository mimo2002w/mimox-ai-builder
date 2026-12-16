// Idempotent migration: Mock JSON (.mimox_dev_db.json) -> PostgreSQL (Prisma).
// Usage:
//   node scripts/migrate-mock-to-postgres.mjs          // run migration
//   node scripts/migrate-mock-to-postgres.mjs --dry-run // print expected counts, no writes
//
// Safe to re-run: records already present in PostgreSQL (matched by id) are skipped.
import * as fs from "fs";
import * as path from "path";

const STORE_FILE = path.resolve(process.cwd(), ".mimox_dev_db.json");
const DRY_RUN = process.argv.includes("--dry-run");

function fail(msg) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: "fatal", event: "migrate_failed", service: "mimox", error: msg }));
  process.exit(1);
}

if (!fs.existsSync(STORE_FILE)) fail("mock store not found: " + STORE_FILE);
if (!process.env.DATABASE_URL) fail("DATABASE_URL is required");

const store = JSON.parse(fs.readFileSync(STORE_FILE, "utf-8"));

function toDate(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

function cleanRecord(model, rec) {
  const out = { ...rec };
  // Convert DateTime string fields to Date objects.
  const dateFields = [
    "createdAt", "updatedAt", "expires", "expiresAt", "joinedAt", "lastActivity",
    "startedAt", "completedAt", "lastOpenedAt", "lastModifiedAt", "acceptedAt",
  ];
  for (const f of dateFields) {
    if (f in out && out[f] !== null && out[f] !== undefined) out[f] = toDate(out[f]);
  }
  return out;
}

const TABLES = [
  { key: "users", model: "user", unique: ["id", "email"] },
  { key: "accounts", model: "account", unique: ["id"] },
  { key: "sessions", model: "session", unique: ["id"] },
  { key: "verificationTokens", model: "verificationToken", unique: ["identifier", "token"] },
  { key: "workspaces", model: "workspace", unique: ["id"] },
  { key: "projectMembers", model: "projectMember", unique: ["id"] },
  { key: "projects", model: "project", unique: ["id"] },
  { key: "projectFiles", model: "projectFile", unique: ["id"] },
  { key: "aiActivities", model: "aIActivity", unique: ["id"] },
  { key: "projectInvites", model: "projectInvite", unique: ["id"] },
  { key: "auditLogs", model: "auditLog", unique: ["id"] },
  { key: "settings", model: "setting", unique: ["id"] },
  { key: "conversations", model: "conversation", unique: ["id"] },
  { key: "chatMessages", model: "chatMessage", unique: ["id"] },
];

const SOURCE_COUNTS = {};
for (const t of TABLES) {
  SOURCE_COUNTS[t.key] = Array.isArray(store[t.key]) ? store[t.key].length : 0;
}

let migrated = 0;
let skipped = 0;

async function main() {
  const { PrismaClient } = await import("@prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");

  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  await prisma.$connect();
  try {
    // Verify connectivity.
    await prisma.$queryRaw`SELECT 1`;

    const expected = {};
    for (const t of TABLES) {
      const model = prisma[t.model];
      if (!model) {
        console.warn(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event: "model_missing", model: t.model }));
        continue;
      }
      const source = Array.isArray(store[t.key]) ? store[t.key] : [];
      expected[t.key] = source.length;
      let written = 0;
      for (const rec of source) {
        const data = cleanRecord(t.model, rec);
        // Build the idempotency lookup from the table's unique fields.
        const where = {};
        for (const f of t.unique) {
          if (data[f] !== undefined && data[f] !== null) where[f] = data[f];
        }
        const existing = Object.keys(where).length > 0 ? await model.findUnique({ where }) : null;
        if (existing) {
          skipped += 1;
          continue;
        }
        if (DRY_RUN) {
          written += 1;
          continue;
        }
        await model.create({ data });
        written += 1;
        migrated += 1;
      }
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "migrate_table", table: t.key, source: source.length, written, skipped: skipped }));
    }

    if (DRY_RUN) {
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "migrate_dry_run_complete", expected }));
      return;
    }

    // Final verification: every source record id must exist in destination.
    // Existing PostgreSQL data is never deleted, so destination counts may be
    // >= source counts for tables that predate the migration.
    const missing = [];
    for (const t of TABLES) {
      const model = prisma[t.model];
      if (!model) continue;
      const source = Array.isArray(store[t.key]) ? store[t.key] : [];
      const destCount = await model.count();
      let present = 0;
      for (const rec of source) {
        const where = {};
        for (const f of t.unique) {
          if (rec[f] !== undefined && rec[f] !== null) where[f] = rec[f];
        }
        const found = Object.keys(where).length > 0 ? await model.findUnique({ where }) : null;
        if (found) present += 1;
        else missing.push({ table: t.key, id: rec.id });
      }
      console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "migrate_verify_table", table: t.key, source: source.length, destination: destCount, present }));
    }
    console.log(JSON.stringify({
      ts: new Date().toISOString(), level: "info", event: "migration_complete",
      migrated, skipped, missing,
    }));
    if (missing.length > 0) {
      fail("records missing from destination after migration: " + JSON.stringify(missing));
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
