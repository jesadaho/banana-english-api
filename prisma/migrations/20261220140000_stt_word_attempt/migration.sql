-- CreateTable
CREATE TABLE "SttWordAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activity" TEXT NOT NULL,
    "contentId" TEXT,
    "expected" TEXT NOT NULL,
    "heard" TEXT NOT NULL,
    "matched" BOOLEAN NOT NULL,
    "provider" TEXT,
    "reason" TEXT NOT NULL,

    CONSTRAINT "SttWordAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SttWordAttempt_createdAt_idx" ON "SttWordAttempt"("createdAt");

-- CreateIndex
CREATE INDEX "SttWordAttempt_expected_createdAt_idx" ON "SttWordAttempt"("expected", "createdAt");

-- CreateIndex
CREATE INDEX "SttWordAttempt_userId_createdAt_idx" ON "SttWordAttempt"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "SttWordAttempt" ADD CONSTRAINT "SttWordAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
