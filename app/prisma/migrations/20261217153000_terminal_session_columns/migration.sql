-- Add missing TerminalSession columns to match Prisma schema
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "name" TEXT;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "pid" INTEGER;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "processId" TEXT;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "exitCode" INTEGER;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "cols" INTEGER NOT NULL DEFAULT 80;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "rows" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "TerminalSession" ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "TerminalSession_isActive_idx" ON "TerminalSession"("isActive");
