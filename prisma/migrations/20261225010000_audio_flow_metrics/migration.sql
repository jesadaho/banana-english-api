CREATE TABLE "AudioFlowMeasurement" (
  "id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "flow" TEXT NOT NULL,
  "route" TEXT NOT NULL,
  "codec" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "latencyMs" INTEGER NOT NULL,
  "serverSttMs" INTEGER,
  "serverTurnMs" INTEGER,
  CONSTRAINT "AudioFlowMeasurement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AudioFlowMeasurement_createdAt_flow_route_idx" ON "AudioFlowMeasurement"("createdAt", "flow", "route");
