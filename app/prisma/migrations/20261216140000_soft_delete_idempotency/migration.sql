-- Migration: soft delete for Project + IdempotencyKey table + supporting indexes
-- Safe (non-destructive) and idempotent.

-- AlterTable: ensure missing schema columns exist on Project and ProjectFile
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "ProjectFile" ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProjectFile" ADD COLUMN IF NOT EXISTS "isBinary" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProjectFile" ADD COLUMN IF NOT EXISTS "mimeType" TEXT;

-- CreateTable: IdempotencyKey
CREATE TABLE IF NOT EXISTS "IdempotencyKey" (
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
CREATE UNIQUE INDEX IF NOT EXISTS "IdempotencyKey_key_key" ON "IdempotencyKey"("key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "IdempotencyKey_userId_idx" ON "IdempotencyKey"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "IdempotencyKey_expiresAt_idx" ON "IdempotencyKey"("expiresAt");

-- CreateIndex: Project composite index for owner + archived list queries
CREATE INDEX IF NOT EXISTS "Project_ownerId_isArchived_idx" ON "Project"("ownerId", "isArchived");

-- CreateIndex: Project deletedAt index for soft-delete sweeps
CREATE INDEX IF NOT EXISTS "Project_deletedAt_idx" ON "Project"("deletedAt");

-- CreateIndex: ProjectFile composite index for project + archived list queries
CREATE INDEX IF NOT EXISTS "ProjectFile_projectId_isArchived_idx" ON "ProjectFile"("projectId", "isArchived");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "IdempotencyKey" ADD CONSTRAINT "IdempotencyKey_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
