-- CreateTable
CREATE TABLE "KiloSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "providerSessionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "title" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KiloSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KiloSessionMessage" (
    "id" TEXT NOT NULL,
    "kiloSessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KiloSessionMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KiloSession_userId_idx" ON "KiloSession"("userId");

-- CreateIndex
CREATE INDEX "KiloSession_projectId_idx" ON "KiloSession"("projectId");

-- CreateIndex
CREATE INDEX "KiloSessionMessage_kiloSessionId_idx" ON "KiloSessionMessage"("kiloSessionId");

-- AddForeignKey
ALTER TABLE "KiloSession" ADD CONSTRAINT "KiloSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KiloSession" ADD CONSTRAINT "KiloSession_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KiloSessionMessage" ADD CONSTRAINT "KiloSessionMessage_kiloSessionId_fkey" FOREIGN KEY ("kiloSessionId") REFERENCES "KiloSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
