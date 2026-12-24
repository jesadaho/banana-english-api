CREATE TABLE "LlmUsageDaily" (
    "day" DATE NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LlmUsageDaily_pkey" PRIMARY KEY ("day", "provider", "model")
);

CREATE INDEX "LlmUsageDaily_provider_day_idx" ON "LlmUsageDaily"("provider", "day");
