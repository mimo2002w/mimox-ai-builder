// PostgreSQL database tests for MIMOX BUILDER AI.
//
// These tests run against a REAL PostgreSQL instance via @prisma/client and
// DATABASE_URL. They cover CRUD, transactions/rollback, unique constraints,
// and user data isolation.
//
// GUARD: If PostgreSQL client tools or DATABASE_URL are unavailable in this
// environment, every test skips with a clear message. No test claims success
// for PostgreSQL unless it actually executed against a live database.
// Never run these against a production database; use a disposable test DB.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let PrismaClient;
try {
  const mod = require("@prisma/client");
  PrismaClient = mod.PrismaClient;
} catch {
  PrismaClient = null;
}

function pgToolsAvailable() {
  try {
    const r = spawnSync("pg_dump", ["--version"], { encoding: "utf8" });
    return r.status === 0;
  } catch {
    return false;
  }
}

let pgAvailable = false;
try { pgAvailable = pgToolsAvailable(); } catch { pgAvailable = false; }

function databaseName(url) {
  try {
    const u = new URL(url);
    return u.pathname.replace(/^\//, "") || "postgres";
  } catch {
    return "";
  }
}

function prismaFor() {
  if (!process.env.DATABASE_URL) return null;
  if (!PrismaClient) return null;
  const { PrismaPg } = require("@prisma/adapter-pg");
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  return new PrismaClient({ adapter });
}

async function withClient(fn) {
  const prisma = prismaFor();
  if (!prisma) throw new Error("No Prisma client available");
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const REQUIRES_PG =
  "Skipped: PostgreSQL is not available in this environment (DATABASE_URL/pg_dump/@prisma/client missing). No PostgreSQL success claimed.";

test("db:postgres prerequisites reported", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  assert.ok(process.env.DATABASE_URL.startsWith("postgresql://"), "DATABASE_URL must be postgresql");
});

test("db:postgres user create and find", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  await withClient(async (prisma) => {
    const email = `pg-test-${Date.now()}@example.com`;
    const user = await prisma.user.create({
      data: { email, passwordHash: "hash", name: "PG Tester", role: "USER" },
    });
    assert.ok(user.id);
    const found = await prisma.user.findUnique({ where: { email } });
    assert.ok(found);
    assert.equal(found.id, user.id);
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  });
});

test("db:postgres unique email constraint", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  await withClient(async (prisma) => {
    const email = `pg-unique-${Date.now()}@example.com`;
    await prisma.user.create({
      data: { email, passwordHash: "hash1", name: "U1" },
    });
    let threw = false;
    try {
      await prisma.user.create({
        data: { email, passwordHash: "hash2", name: "U2" },
      });
    } catch {
      threw = true;
    }
    assert.ok(threw, "Expected unique constraint violation on duplicate email");
    await prisma.user.deleteMany({ where: { email } }).catch(() => {});
  });
});

test("db:postgres project CRUD and ownership isolation", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  await withClient(async (prisma) => {
    const owner = await prisma.user.create({
      data: { email: `pg-owner-${Date.now()}@example.com`, passwordHash: "h", name: "Owner" },
    });
    const other = await prisma.user.create({
      data: { email: `pg-other-${Date.now()}@example.com`, passwordHash: "h", name: "Other" },
    });
    const project = await prisma.project.create({
      data: { name: "PG Project", slug: "pg-project", ownerId: owner.id, status: "IDLE" },
    });

    const ownerProjects = await prisma.project.findMany({ where: { ownerId: owner.id } });
    assert.ok(ownerProjects.some((p) => p.id === project.id));

    const otherProjects = await prisma.project.findMany({ where: { ownerId: other.id } });
    assert.ok(!otherProjects.some((p) => p.id === project.id));

    const direct = await prisma.project.findFirst({ where: { id: project.id, ownerId: other.id } });
    assert.equal(direct, null);

    await prisma.project.update({
      where: { id: project.id, ownerId: owner.id },
      data: { isArchived: true, status: "ARCHIVED" },
    });
    const active = await prisma.project.findMany({ where: { ownerId: owner.id, isArchived: false } });
    assert.ok(!active.some((p) => p.id === project.id));

    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: owner.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: other.id } }).catch(() => {});
  });
});

test("db:postgres transaction rollback leaves no partial data", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  await withClient(async (prisma) => {
    const user = await prisma.user.create({
      data: { email: `pg-tx-${Date.now()}@example.com`, passwordHash: "h", name: "Tx User" },
    });
    const before = await prisma.project.count();
    let threw = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.project.create({
          data: { name: "Rollback", slug: "rollback", ownerId: user.id, status: "IDLE" },
        });
        throw new Error("forced rollback");
      });
    } catch {
      threw = true;
    }
    assert.ok(threw);
    const after = await prisma.project.count();
    assert.equal(after, before, "Rollback should leave no partial data");
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  });
});

test("db:postgres idempotency key prevents duplicate processing", async (t) => {
  if (!process.env.DATABASE_URL || !PrismaClient || !pgAvailable) {
    t.skip(REQUIRES_PG);
    return;
  }
  await withClient(async (prisma) => {
    const user = await prisma.user.create({
      data: { email: `pg-ide-${Date.now()}@example.com`, passwordHash: "h", name: "Ide" },
    });
    const key = `idem-test-${Date.now()}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const first = await prisma.$transaction(async (tx) => {
      return tx.idempotencyKey.create({
        data: { key, userId: user.id, action: "test.op", status: "PROCESSED", expiresAt },
      });
    });
    assert.ok(first.id);
    let threw = false;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.idempotencyKey.create({
          data: { key, userId: user.id, action: "test.op", status: "PROCESSED", expiresAt },
        });
      });
    } catch {
      threw = true;
    }
    assert.ok(threw, "Duplicate idempotency key should violate uniqueness");
    await prisma.idempotencyKey.delete({ where: { id: first.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
  });
});
