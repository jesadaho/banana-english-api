CREATE TABLE "YearRecapSnapshot" (
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "cutoffAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    CONSTRAINT "YearRecapSnapshot_pkey" PRIMARY KEY ("userId", "year")
);
CREATE INDEX "YearRecapSnapshot_year_idx" ON "YearRecapSnapshot"("year");
ALTER TABLE "YearRecapSnapshot" ADD CONSTRAINT "YearRecapSnapshot_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
