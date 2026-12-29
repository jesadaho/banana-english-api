CREATE TABLE "AdRevenueDay" (
  "day" TEXT NOT NULL,
  "earningsSatang" INTEGER NOT NULL CHECK ("earningsSatang" >= 0),
  "impressions" INTEGER CHECK ("impressions" >= 0),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdRevenueDay_pkey" PRIMARY KEY ("day")
);
