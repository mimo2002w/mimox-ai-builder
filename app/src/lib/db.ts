// Database primitives for MIMOX BUILDER AI.
//
// - withTransaction: executes a callback inside a Prisma transaction so
//   multi-model writes commit atomically or roll back entirely (no partial data).
// - updateProjectFileOptimistic: optimistic locking on ProjectFile.version to
//   prevent lost updates when two clients save the same file concurrently.
// - consumeIdempotencyKey: records a client-supplied idempotency key inside a
//   transaction; returns false when the key was already processed (duplicate
//   request / retry), true when it is newly recorded.
//
// All helpers work against both the real Prisma client (PostgreSQL) and the
// mock store (__mock_db__), which implements the same $transaction surface.

import { prisma } from "./prisma";

export class DatabaseError extends Error {
  constructor(message: string, public readonly code?: string) {
    super(message);
    this.name = "DatabaseError";
  }
}

export class NotFoundError extends DatabaseError {
  constructor(entity = "record") {
    super(`${entity} not found`, "P2025");
    this.name = "NotFoundError";
  }
}

export class OptimisticLockError extends DatabaseError {
  constructor() {
    super("Concurrent modification detected. The record was changed by another request. Please reload and retry.", "OPTIMISTIC_LOCK");
    this.name = "OptimisticLockError";
  }
}

export class DuplicateRequestError extends DatabaseError {
  constructor() {
    super("This operation was already processed. Duplicate request ignored.", "IDEMPOTENCY_DUPLICATE");
    this.name = "DuplicateRequestError";
  }
}

// Prisma unique-constraint violation code.
const UNIQUE_CONSTRAINT_CODE = "P2002";

// ---------------------------------------------------------------------------
// Transaction helper
// ---------------------------------------------------------------------------

/**
 * Runs `fn` inside a database transaction. If `fn` throws, every change made
 * within the transaction is rolled back, preventing partial data.
 *
 * Usage:
 *   const result = await withTransaction(prisma, async (tx) => {
 *     const project = await tx.project.create({ data: {...} });
 *     await tx.auditLog.create({ data: {...} });
 *     return project;
 *   });
 */
export async function withTransaction<T>(
  fn: (tx: any) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx: any) => fn(tx));
}

// ---------------------------------------------------------------------------
// Optimistic locking for ProjectFile
// ---------------------------------------------------------------------------

/**
 * Updates a ProjectFile with optimistic locking.
 *
 * - `expectedVersion` must equal the current version the caller read.
 * - The update is conditional on `id` AND `version`, so a concurrent save that
 *   bumped the version will make the update match zero rows → OptimisticLockError.
 * - Returns the updated file on success.
 */
export async function updateProjectFileOptimistic({
  fileId,
  expectedVersion,
  data,
  modifiedById,
}: {
  fileId: string;
  expectedVersion: number;
  data: Record<string, any>;
  modifiedById?: string;
}) {
  const updated = await prisma.projectFile.update({
    where: { id: fileId, version: expectedVersion },
    data: {
      ...data,
      version: { increment: 1 },
      ...(modifiedById ? { modifiedById } : {}),
      lastModifiedAt: new Date(),
    },
  });

  if (!updated) {
    // Distinguish "not found" from "version mismatch".
    const exists = await prisma.projectFile.findUnique({
      where: { id: fileId },
      select: { id: true, version: true },
    });
    if (!exists) {
      throw new NotFoundError("projectFile");
    }
    throw new OptimisticLockError();
  }

  return updated;
}

// ---------------------------------------------------------------------------
// Idempotency key
// ---------------------------------------------------------------------------

/**
 * Records an idempotency key within an active transaction `tx`.
 * Returns `true` if the key was newly recorded (operation should proceed),
 * `false` if the key was already processed (duplicate request → caller should
 * short-circuit and return the cached/not-found response without side effects).
 *
 * The key is scoped to (userId, projectId, action) and expires at `expiresAt`
 * so keys can be reused after their TTL.
 */
export async function consumeIdempotencyKey(
  tx: any,
  {
    key,
    userId,
    projectId,
    action,
    expiresAt,
  }: {
    key: string;
    userId?: string;
    projectId?: string;
    action: string;
    expiresAt: Date;
  },
): Promise<boolean> {
  try {
    await tx.idempotencyKey.create({
      data: {
        key,
        userId: userId ?? null,
        projectId: projectId ?? null,
        action,
        status: "PROCESSED",
        expiresAt,
      },
    });
    return true;
  } catch (e: any) {
    if (e?.code === UNIQUE_CONSTRAINT_CODE) {
      // Key already exists → duplicate request.
      return false;
    }
    throw e;
  }
}

export { prisma };
