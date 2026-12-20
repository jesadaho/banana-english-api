-- CreateIndex
CREATE INDEX "TtsLiveLine_firstSeenAt_idx" ON "TtsLiveLine"("firstSeenAt");

-- CreateTable
CREATE TABLE "TtsLiveHitDay" (
    "day" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TtsLiveHitDay_pkey" PRIMARY KEY ("day","source")
);

-- CreateIndex
CREATE INDEX "TtsLiveHitDay_day_idx" ON "TtsLiveHitDay"("day");
