CREATE TABLE "MarketingSpendDay" (
  "day" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "spendSatang" INTEGER NOT NULL CHECK ("spendSatang" >= 0),
  "installs" INTEGER CHECK ("installs" >= 0),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MarketingSpendDay_pkey" PRIMARY KEY ("day", "channel")
);
