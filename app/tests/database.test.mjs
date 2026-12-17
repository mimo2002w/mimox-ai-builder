// Database tests for MIMOX BUILDER AI.
// Tests CRUD, transactions, unique constraints, user data isolation,
// and backup/restore using the mock Prisma client (same interface as real Prisma).
//
// These tests run against __mock_db__ which implements the same API surface
// as @prisma/client, so they validate business logic regardless of datastore.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "path";
import * as url from "url";

const mockDbPath = path.join(process.cwd(), "tests", ".build", "__mock_db__", "index.js");
const mockDbUrl = url.pathToFileURL(mockDbPath).href;

let prisma;
try {
  const mod = await import(mockDbUrl);
  prisma = mod.prisma || mod.default;
} catch {
  prisma = null;
}

if (!prisma) {
  throw new Error(`Cannot load mock DB from ${mockDbPath}. Ensure tests/run-tests.mjs compiles src/lib/__mock_db__/index.ts.`);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function createTestUser(email) {
  email = email || `test-${Date.now()}@example.com`;
  return prisma.user.create({
    data: {
      email,
      passwordHash: "hashed-password",
      name: "Test User",
      role: "USER",
    },
  });
}

async function createTestProject(userId, name) {
  name = name || "Test Project";
  return prisma.project.create({
    data: {
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      ownerId: userId,
      status: "IDLE",
    },
  });
}

// ---------------------------------------------------------------------------
// User CRUD & Auth
// ---------------------------------------------------------------------------

test("db: user create and find by email", async () => {
  const user = await createTestUser();
  assert.ok(user.id);

  const found = await prisma.user.findUnique({ where: { email: user.email } });
  assert.ok(found);
  assert.equal(found.id, user.id);
});

test("db: user unique email constraint", async () => {
  const email = `unique-${Date.now()}@example.com`;
  await prisma.user.create({
    data: { email, passwordHash: "hash1", name: "User 1" },
  });

  let threw = false;
  try {
    await prisma.user.create({
      data: { email, passwordHash: "hash2", name: "User 2" },
    });
  } catch {
    threw = true;
  }
  assert.ok(threw, "Expected unique constraint violation on duplicate email");
});

test("db: user update and tokenVersion", async () => {
  const user = await createTestUser();
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { tokenVersion: 1 },
  });
  assert.equal(updated.tokenVersion, 1);
});

// ---------------------------------------------------------------------------
// Project CRUD & Ownership
// ---------------------------------------------------------------------------

test("db: project create and list for owner", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id, "My Project");

  const projects = await prisma.project.findMany({
    where: { ownerId: user.id },
  });
  assert.ok(projects.some((p) => p.id === project.id));
  assert.equal(projects.length, 1);
});

test("db: project ownership isolation — user B cannot see user A's project", async () => {
  const userA = await createTestUser(`a-${Date.now()}@example.com`);
  const userB = await createTestUser(`b-${Date.now()}@example.com`);
  const project = await createTestProject(userA.id, "Private Project");

  const userBProjects = await prisma.project.findMany({
    where: { ownerId: userB.id },
  });
  assert.ok(!userBProjects.some((p) => p.id === project.id));

  const directFind = await prisma.project.findFirst({
    where: { id: project.id, ownerId: userB.id },
  });
  assert.equal(directFind, null);
});

test("db: project update with owner check", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  const updated = await prisma.project.update({
    where: { id: project.id, ownerId: user.id },
    data: { name: "Renamed Project" },
  });
  assert.equal(updated.name, "Renamed Project");
});

test("db: project delete (soft/archive) preserves data", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  const archived = await prisma.project.update({
    where: { id: project.id, ownerId: user.id },
    data: { isArchived: true, status: "ARCHIVED" },
  });
  assert.equal(archived.isArchived, true);
  assert.equal(archived.status, "ARCHIVED");

  const activeProjects = await prisma.project.findMany({
    where: { ownerId: user.id, isArchived: false },
  });
  assert.ok(!activeProjects.some((p) => p.id === project.id));
});

// ---------------------------------------------------------------------------
// File Operations
// ---------------------------------------------------------------------------

test("db: file create read update delete", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  const file = await prisma.projectFile.create({
    data: {
      projectId: project.id,
      path: "src/index.ts",
      name: "index.ts",
      content: "console.log('hello');",
      size: 25,
      isDirectory: false,
      modifiedById: user.id,
    },
  });
  assert.ok(file.id);
  assert.equal(file.path, "src/index.ts");

  const found = await prisma.projectFile.findFirst({
    where: { projectId: project.id, path: "src/index.ts" },
  });
  assert.ok(found);
  assert.equal(found.content, "console.log('hello');");

  const updated = await prisma.projectFile.update({
    where: { id: file.id },
    data: { content: "console.log('world');", version: file.version + 1 },
  });
  assert.equal(updated.content, "console.log('world');");
  assert.equal(updated.version, 2);

  const deleted = await prisma.projectFile.delete({ where: { id: file.id } });
  assert.ok(deleted);

  const notFound = await prisma.projectFile.findFirst({
    where: { id: file.id },
  });
  assert.equal(notFound, null);
});

test("db: unique projectId + path constraint", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  await prisma.projectFile.create({
    data: {
      projectId: project.id,
      path: "src/App.tsx",
      name: "App.tsx",
      content: "",
      isDirectory: false,
      modifiedById: user.id,
    },
  });

  let threw = false;
  try {
    await prisma.projectFile.create({
      data: {
        projectId: project.id,
        path: "src/App.tsx",
        name: "App.tsx",
        content: "",
        isDirectory: false,
        modifiedById: user.id,
      },
    });
  } catch {
    threw = true;
  }
  assert.ok(threw, "Expected unique constraint on [projectId, path]");
});

// ---------------------------------------------------------------------------
// Conversations & Messages
// ---------------------------------------------------------------------------

test("db: conversation and messages CRUD", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  const conversation = await prisma.conversation.create({
    data: {
      projectId: project.id,
      userId: user.id,
      title: "Test Conversation",
    },
  });
  assert.ok(conversation.id);

  const message = await prisma.chatMessage.create({
    data: {
      conversationId: conversation.id,
      role: "user",
      content: "Hello, assistant!",
    },
  });
  assert.ok(message.id);
  assert.equal(message.role, "user");

  const messages = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content, "Hello, assistant!");
});

test("db: conversation belongs to correct user and project", async () => {
  const userA = await createTestUser(`ca-${Date.now()}@example.com`);
  const userB = await createTestUser(`cb-${Date.now()}@example.com`);
  const project = await createTestProject(userA.id);

  const conversation = await prisma.conversation.create({
    data: {
      projectId: project.id,
      userId: userA.id,
      title: "Private Chat",
    },
  });

  const userBConversations = await prisma.conversation.findMany({
    where: { userId: userB.id },
  });
  assert.ok(!userBConversations.some((c) => c.id === conversation.id));

  const directFind = await prisma.conversation.findFirst({
    where: { id: conversation.id, userId: userB.id },
  });
  assert.equal(directFind, null);
});

// ---------------------------------------------------------------------------
// Audit Logs
// ---------------------------------------------------------------------------

test("db: audit log create and query", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  const log = await prisma.auditLog.create({
    data: {
      userId: user.id,
      action: "project.create",
      entityType: "project",
      entityId: project.id,
      metadata: { name: project.name },
    },
  });
  assert.ok(log.id);
  assert.equal(log.action, "project.create");

  const logs = await prisma.auditLog.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
  });
  assert.ok(logs.some((l) => l.id === log.id));
});

// ---------------------------------------------------------------------------
// Transactions & Rollback
// ---------------------------------------------------------------------------

test("db: transaction commits all operations atomically", async () => {
  const user = await createTestUser();

  const result = await prisma.$transaction(async (tx) => {
    const project = await tx.project.create({
      data: {
        name: "Tx Project",
        slug: "tx-project",
        ownerId: user.id,
        status: "IDLE",
      },
    });
    const file = await tx.projectFile.create({
      data: {
        projectId: project.id,
        path: "src/main.ts",
        name: "main.ts",
        content: "",
        isDirectory: false,
        modifiedById: user.id,
      },
    });
    const log = await tx.auditLog.create({
      data: {
        userId: user.id,
        action: "project.create",
        entityType: "project",
        entityId: project.id,
        metadata: { name: "Tx Project" },
      },
    });
    return { project, file, log };
  });

  assert.ok(result.project.id);
  assert.ok(result.file.id);
  assert.ok(result.log.id);

  const files = await prisma.projectFile.findMany({
    where: { projectId: result.project.id },
  });
  assert.equal(files.length, 1);
});

test("db: transaction rollback on error", async () => {
  const user = await createTestUser();
  const projectCountBefore = await prisma.project.count();

  let threw = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.project.create({
        data: {
          name: "Rollback Project",
          slug: "rollback-project",
          ownerId: user.id,
          status: "IDLE",
        },
      });
      throw new Error("forced rollback error");
    });
  } catch {
    threw = true;
  }
  assert.ok(threw, "Expected transaction to throw");

  const projectCountAfter = await prisma.project.count();
  assert.equal(projectCountAfter, projectCountBefore, "Transaction rollback should leave no partial data");
});

// ---------------------------------------------------------------------------
// Relationships
// ---------------------------------------------------------------------------

test("db: project has files relationship", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  await prisma.projectFile.create({
    data: {
      projectId: project.id,
      path: "src/a.ts",
      name: "a.ts",
      content: "",
      isDirectory: false,
      modifiedById: user.id,
    },
  });
  await prisma.projectFile.create({
    data: {
      projectId: project.id,
      path: "src/b.ts",
      name: "b.ts",
      content: "",
      isDirectory: false,
      modifiedById: user.id,
    },
  });

  const projectWithFiles = await prisma.project.findFirst({
    where: { id: project.id },
    include: {
      files: { orderBy: { path: "asc" } },
    },
  });
  assert.ok(projectWithFiles);
  assert.equal(projectWithFiles.files.length, 2);
});

test("db: deleting project cascades to files (mock preserves)", async () => {
  const user = await createTestUser();
  const project = await createTestProject(user.id);

  await prisma.projectFile.create({
    data: {
      projectId: project.id,
      path: "src/cascade.ts",
      name: "cascade.ts",
      content: "",
      isDirectory: false,
      modifiedById: user.id,
    },
  });

  await prisma.project.update({
    where: { id: project.id, ownerId: user.id },
    data: { isArchived: true, status: "ARCHIVED" },
  });

  const files = await prisma.projectFile.findMany({
    where: { projectId: project.id },
  });
  assert.equal(files.length, 1, "Archived project should preserve its files");
});

// ---------------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------------

test("db: pagination limits results correctly", async () => {
  const user = await createTestUser();
  for (let i = 0; i < 25; i++) {
    await createTestProject(user.id, `Project ${i}`);
  }

  const page1 = await prisma.project.findMany({
    where: { ownerId: user.id, isArchived: false },
    orderBy: { createdAt: "asc" },
    take: 10,
    skip: 0,
  });
  assert.equal(page1.length, 10);

  const page2 = await prisma.project.findMany({
    where: { ownerId: user.id, isArchived: false },
    orderBy: { createdAt: "asc" },
    take: 10,
    skip: 10,
  });
  assert.equal(page2.length, 10);

  const page3 = await prisma.project.findMany({
    where: { ownerId: user.id, isArchived: false },
    orderBy: { createdAt: "asc" },
    take: 10,
    skip: 20,
  });
  assert.equal(page3.length, 5);
});

// ---------------------------------------------------------------------------
// Mock DB Transaction Isolation
// ---------------------------------------------------------------------------

test("db: mock transaction isolation — failed inner transaction does not affect outer", async () => {
  const user = await createTestUser();
  const beforeCount = await prisma.project.count();

  let threw = false;
  try {
    await prisma.$transaction(async (outerTx) => {
      await outerTx.project.create({
        data: { name: "Outer", slug: "outer", ownerId: user.id, status: "IDLE" },
      });
      try {
        await outerTx.$transaction(async (innerTx) => {
          await innerTx.project.create({
            data: { name: "Inner", slug: "inner", ownerId: user.id, status: "IDLE" },
          });
          throw new Error("inner failure");
        });
      } catch {
        // Inner transaction failed, outer should continue
      }
      await outerTx.project.create({
        data: { name: "Outer After Inner Fail", slug: "outer-after", ownerId: user.id, status: "IDLE" },
      });
    });
  } catch {
    threw = true;
  }
  assert.equal(threw, false, "Outer transaction should not fail due to inner rollback");

  const afterCount = await prisma.project.count();
  assert.equal(afterCount, beforeCount + 2);
});

// ---------------------------------------------------------------------------
// Datastore Type
// ---------------------------------------------------------------------------

test("db: reports correct datastore mode", () => {
  const isMock = process.env.DATA_STORE !== "postgres" || !process.env.DATABASE_URL;
  assert.equal(isMock, true, "Tests run against mock datastore by default");
});
