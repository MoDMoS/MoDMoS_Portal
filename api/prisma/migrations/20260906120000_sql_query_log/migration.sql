-- CreateTable
CREATE TABLE "SqlQueryLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "databaseId" TEXT NOT NULL,
    "sql" TEXT NOT NULL,
    "classification" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL,
    "errorMessage" TEXT,
    "rowCount" INTEGER,
    "durationMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SqlQueryLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SqlQueryLog_createdAt_idx" ON "SqlQueryLog"("createdAt");

-- CreateIndex
CREATE INDEX "SqlQueryLog_userId_idx" ON "SqlQueryLog"("userId");

-- CreateIndex
CREATE INDEX "SqlQueryLog_databaseId_idx" ON "SqlQueryLog"("databaseId");

-- AddForeignKey
ALTER TABLE "SqlQueryLog" ADD CONSTRAINT "SqlQueryLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
