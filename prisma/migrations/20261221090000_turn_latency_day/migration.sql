-- CreateTable
CREATE TABLE "TurnLatencyDay" (
    "day" TEXT NOT NULL,
    "sessionType" TEXT NOT NULL,
    "audio" TEXT NOT NULL,
    "turns" INTEGER NOT NULL DEFAULT 0,
    "handlerMsSum" BIGINT NOT NULL DEFAULT 0,
    "llmTurns" INTEGER NOT NULL DEFAULT 0,
    "llmMsSum" BIGINT NOT NULL DEFAULT 0,
    "handlerBuckets" INTEGER[] DEFAULT ARRAY[]::INTEGER[],

    CONSTRAINT "TurnLatencyDay_pkey" PRIMARY KEY ("day","sessionType","audio")
);

-- CreateIndex
CREATE INDEX "TurnLatencyDay_day_idx" ON "TurnLatencyDay"("day");
