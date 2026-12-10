ALTER TABLE "EconomyTransaction" ADD COLUMN "freeAmount" INTEGER;

CREATE TABLE "PlayDay" (
    "userId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PlayDay_pkey" PRIMARY KEY ("userId", "day", "source")
);

CREATE INDEX "PlayDay_source_day_idx" ON "PlayDay"("source", "day");

ALTER TABLE "PlayDay" ADD CONSTRAINT "PlayDay_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
