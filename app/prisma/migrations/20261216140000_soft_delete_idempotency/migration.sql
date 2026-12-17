-- Migration: soft delete for Project + IdempotencyKey table + supporting indexes
-- Safe (non-destructive): only adds columns, tables, and indexes.
-- Run `prisma migrate deploy` AFTER taking a PostgreSQL backup (see scripts/db-backup.mjs).

-- AlterTable: add soft-delete tombstone to Project
ALTER TABLE "Project" ADD COLUMN "deletedAt" TIMESTAMP(3);

-- CreateTable: IdempotencyKey
CREATE TABLE "IdempotencyKey" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "userId" TEXT,
    "projectId" TEXT,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PROCESSED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyKey_key_key" ON "IdempotencyKey"("key");

-- CreateIndex
CREATE INDEX "IdempotencyKey_userId_idx" ON "IdempotencyKey"("userId");

-- CreateIndex
CREATE INDEX "IdempotencyKey_expiresAt_idx" ON "IdempotencyKey"("expiresAt");

-- CreateIndex: Project composite index for owner + archived list queries
CREATE INDEX "Project_ownerId_isArchived_idx" ON "Project"("ownerId", "isArchived");

-- CreateIndex: Project deletedAt index for soft-delete sweeps
CREATE INDEX "Project_deletedAt_idx" ON "Project"("deletedAt");

-- CreateIndex: ProjectFile composite index for project + archived list queries
CREATE INDEX "ProjectFile_projectId_isArchived_idx" ON "ProjectFile"("projectId", "isArchived");

-- AddForeignKey
ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
